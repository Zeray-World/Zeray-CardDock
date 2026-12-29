"""
Zeray-CardDock 桌面壳
==============
Zeray-CardDock 桌面壳：卡片式分类管理启动器，pywebview 套原生窗口（界面源自 NexBox，GPL-3.0）。

窗口行为全部交给 pywebview 处理：
  - 拖动窗口：由系统标题栏 / pywebview 自带能力负责
  - 最大化 / 还原 / 最小化：通过 JS API 桥接
  - 关闭：支持三种行为（询问 / 直接退出 / 最小化到托盘），
    由前端写入的配置文件决定，跟界面上「关闭按钮行为」设置保持一致

前端通过 window.pywebview.api.* 调用本文件末尾的 Api 类。

运行前提
--------
1. 已执行过 `pnpm install` 与 `pnpm build`，存在 dist/index.html
2. 已安装 pywebview（pip install pywebview）

用法
----
    python main.py            # 正常启动
    python main.py --dev      # 加载 Vite 开发服务器（需先运行 pnpm dev）
    python main.py --debug    # 打开 WebView 调试工具
"""

from __future__ import annotations

import argparse
import organizer
import studio
import ctypes
import functools
import http.server
import importlib.util
import json
import mimetypes
import os
import shutil
import socket
import socketserver
import subprocess
import sys
import threading
import time
import zipfile
from pathlib import Path

# Windows 控制台默认 GBK，中文提示会乱码，强制切到 UTF-8。
# ⚠️ pythonw / 无黑窗口 exe 启动时没有控制台（stdout/stderr 为 None），
#    此时不能调用 os.system("chcp")，否则会闪一个黑色 cmd 窗口。
try:
    if os.name == "nt" and sys.stdout is not None:
        os.system("chcp 65001 >nul 2>&1")
    if sys.stdout is not None:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if sys.stderr is not None:
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

APP_TITLE = "Zeray-CardDock"
APP_DIR = Path(__file__).resolve().parent
DIST_DIR = APP_DIR / "dist"
DEV_URL = "http://127.0.0.1:5199/"
# 程序图标（托盘 / 任务栏）：
#   DEFAULT 是仓库自带的默认图标（Zeray-CardDock.ico）；
#   CUSTOM 是用户在「设置 → 外观」里选图后自动转出来的图标。
# 自定义图标放在根目录，不进仓库（个人图片不应该跟着项目走）。
DEFAULT_ICON_FILE = APP_DIR / "Zeray-CardDock.ico"
CUSTOM_ICON_FILE = APP_DIR / "程序图标.ico"
# 生产模式固定的本地服务端口。
# 浏览器按 origin（含端口）隔离 localStorage，而前端把主题、语言、关闭行为
# 等设置全存在 localStorage 里。以前每次启动都随机取端口，
# origin 每次都不同 → 上次保存的设置这次读不到，表现为「设置每次重启都被重置」。
# 固定端口后 origin 稳定，设置才能真正持久化；端口被占用时才退回随机端口。
# 用 5200（紧邻 dev 的 5199，但不冲突）。
FIXED_PORT = 5200

# 「导入目录 → 复制模式」一次最多拷多少个文件。
# 导入向导本身的上限是 20000（reflect.MAX_ENTRIES），但复制是**真实磁盘写入**，
# 20000 个文件可能好几 GB、耗时几分钟。给一个更保守的上限，超出的告诉用户而不是拖死。
MAX_COPY_FILES = 5000

# ---- 复制进度（给前端轮询用）-----------------------------------------------
# 为什么需要：`shutil.copytree` 拷 20GB 游戏要十几分钟，中间前端拿不到任何反馈，
# 用户会以为程序卡死。这里把它包一层，用 `copy_function` 钩子按文件累计进度。
#
# 为什么要全局变量而不是 return：pywebview 的每个调用是**独立线程**，长耗时调用
# 会一直挂着不返回；前端没法等它，只能另开一个 `get_copy_progress` 轮询。
# 用锁保护，避免轮询线程读到半个状态。
_COPY_PROGRESS: dict = {
    "active": False,
    "label": "",          # 人类可读：正在拷哪个目录
    "done_bytes": 0,
    "total_bytes": 0,
    "done_files": 0,
    "total_files": 0,
    "current": "",        # 当前文件（相对路径，太长的话前端自己截）
    "started_at": 0.0,
    "error": "",
}
_COPY_PROGRESS_LOCK = threading.Lock()


def webview_storage_path() -> str:
    """本程序专属的 WebView2 数据目录（localStorage / 会话就存这里）。

    ⭐ 便携版规则：**永远放在项目根 `.webview_data/`** —— 整个文件夹拷到哪里，
    设置就带到哪里，同一台电脑上放两份程序也互不串数据。

    以前放在 %LOCALAPPDATA%\\ZerayUI，有两个问题：
      · 不便携：换电脑 / 换目录 / 重新解压后，只存 localStorage 的设置
        （导航顺序、侧栏标签、启动页、语言缓存等）全部重置；
      · 会串数据：同一台电脑放两份程序（如旧的 NexBox 和新的分类管理），
        两份共用同一个 LOCALAPPDATA 目录，localStorage 互相覆盖。

    为什么必须显式指定（private_mode=False + 固定目录）：
    pywebview 的 private_mode 默认是 True（见 webview/_state），此时
    winforms.init_storage() 会把 UserDataFolder 设成一个**临时目录**
    （tempfile.TemporaryDirectory），程序一退出就没了。前端把主题、语言、
    关闭行为等设置全存在 localStorage，于是每次重启
    全部丢失——表现为「设置点了保存，重启又变回默认」。

    老版本数据的迁移见 _migrate_webview_data()（只搬一次，失败不影响主流程）。
    """
    try:
        path = APP_DIR / ".webview_data"
        path.mkdir(parents=True, exist_ok=True)
    except OSError:
        # 极端环境（程序目录只读 / 权限不足）才退回用户目录：便携性让位于可用性
        base = os.environ.get("LOCALAPPDATA") or os.environ.get("APPDATA") or ""
        path = (Path(base) / "ZerayUI") if base else (APP_DIR / ".webview_data_fallback")
        try:
            path.mkdir(parents=True, exist_ok=True)
        except OSError:
            pass
        return str(path)
    _migrate_webview_data(path)
    return str(path)


def _migrate_webview_data(new_dir: Path) -> None:
    """把老版本放在 %LOCALAPPDATA%\\ZerayUI 的 WebView2 数据搬到项目根（只搬一次）。

    为什么搬：localStorage 里除了设置镜像（权威在 设置.json），还存着导航顺序、
    侧栏标签、启动页、闪屏 Logo 等只写 localStorage 的项，不搬的话升级后这些全重置。

    安全性：
      · 只在「根目录还没有 EBWebView」时搬，绝不覆盖根目录已有的数据；
      · 只复制不删除 —— 旧目录原样保留，用户想删自己删；
      · 任何失败只记日志，绝不影响主流程（localStorage 本来就只是镜像）。
    """
    marker = new_dir / ".migrated_from_localappdata"
    if marker.exists():
        return
    try:
        marker.touch()
    except OSError:
        pass
    base = os.environ.get("LOCALAPPDATA") or os.environ.get("APPDATA") or ""
    if not base:
        return
    # ⚠️ 用 os.path.join 构造，理由同 _migrate_old_backgrounds：
    #    打包器注入的 sitecustomize 会重写 pathlib.__truediv__，把不存在的
    #    拼接路径静默改写成 exe 根目录的路径，绝不能让迁移目标被改写。
    old_dir = Path(os.path.join(base, "ZerayUI", "EBWebView"))
    if not old_dir.is_dir():
        return
    target = new_dir / "EBWebView"
    if target.exists():
        # 根目录已经有自己的数据：不覆盖，保持现状
        return
    try:
        shutil.copytree(old_dir, target, dirs_exist_ok=True)
        log(f"[数据] 已把旧 WebView2 数据迁移到 {target}（localStorage 设置随项目走）")
    except OSError as exc:
        # 迁移失败不影响主流程：localStorage 只是镜像，权威在项目根 设置.json
        log(f"[数据] WebView2 数据迁移失败（不影响 设置.json，可忽略）：{exc}")
# 前端把「关闭行为」写到这里，Python 端启动时读一次
WINDOW_PREFS_FILE = APP_DIR / "窗口设置.json"


def _user_backgrounds_dir() -> Path:
    """用户上传的背景图 / 视频存放目录：**项目根下的 backgrounds/**。
    为什么放这里而不是 %LOCALAPPDATA%：
    - 这些是大文件（实测 87MB 视频），用户需要自己看得见、能管理、
      能直接删、能拷到别的机器。
    - %LOCALAPPDATA%\\ZerayUI\\backgrounds 藏得太深，用户根本找不到，
      想清理只能靠程序，体验很差。

    注意与 `public/backgrounds/`（内建预设壁纸）区分：
    那个是随程序分发的静态资源，这个是用户自己的数据，两者不同。
    URL 上也分开：预设走 `/backgrounds/*`，用户壁纸走 `/user-backgrounds/*`。
    """
    d = APP_DIR / "backgrounds"
    try:
        d.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
    _migrate_old_backgrounds(d)
    return d


# backups/ 下属于**程序自己**用的子目录：不能出现在用户备份面板里，
# 也不能被「全部删除 / 删除选中」当成用户备份删掉。
# （backgrounds_backup 是背景资产的防丢副本，删了背景就再也自动还原不回来）
_INTERNAL_BACKUP_DIRS = ("backgrounds_backup",)


def _backgrounds_backup_dir() -> Path:
    """背景资产的**隐藏备份目录**：项目根 backups/backgrounds_backup/。

    为什么需要：实测发现 backgrounds/ 下的视频会被**程序之外的进程反复删除**
    （排除了应用自身全部读写路径、回收站、已装杀软；删除者身份未定，
    疑似桌面同步/清理工具）。为不让用户辛苦上传的背景「凭空消失」，
    复制背景时在这里留一份同名副本 —— 文件名本身带内容哈希（见
    copy_background_asset 的命名规则），同一文件永远只备份一次，不占双倍空间。

    放在 backups/ 子目录而不是独立目录：backups/ 已经是用户认知里的
    「程序自己的备份区」，被外部清理波及的概率和 backgrounds/ 不同。
    还原由 resolve_background_assets 在启动校验时自动完成，用户无感。
    """
    d = APP_DIR / "backups" / "backgrounds_backup"
    try:
        d.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
    return d


def _user_icons_dir() -> Path:
    """快捷方式图标目录：**项目根下的 icons/**。

    和 backgrounds/ 同样的理由：文件要用户看得见、能删、能拷走。
    用户自己选的图标和从 exe 抽出来的缓存图标都放这里，
    URL 前缀走 `/user-icons/*`（和 `/backgrounds/*`、`/user-backgrounds/*` 都不撞）。
    """
    d = APP_DIR / "icons"
    try:
        d.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
    return d


def thumbnails_dir() -> Path:
    """卡片缩略图缓存目录：**项目根下的 thumbnails/**。

    这里是纯缓存：删了不影响功能，下次用到会自动重新生成。
    放在项目根而不是临时目录，是因为它跟着项目走 —— 换机器拷贝整个
    文件夹时缩略图一起带走，不用重新生成几百张。

    URL 前缀 `/user-thumbs/*`。注意它和 `/user-backgrounds`、
    `/user-icons`、`/user-library` 必须是**不同前缀**，否则会互相劫持
    （早期 `/backgrounds/` 劫持过预设壁纸，见维护文档 §2.7）。
    """
    d = APP_DIR / "thumbnails"
    try:
        d.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
    return d


def _user_library_dir() -> Path:
    """程序自带的文件库：**项目根下的 library/**。

    用户点「复制程序 / 复制目录」或者开着「添加时复制」时，文件会被搬一份到这里。
    目的很直白：整个文件夹拷到另一台机器就能直接用，原文件删了也不影响。
    URL 前缀 `/user-library/*`（和 /backgrounds、/user-backgrounds、/user-icons 都不撞）。
    """
    d = APP_DIR / "library"
    try:
        d.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
    return d


# ---- 本地 Wallpaper Engine 壁纸（local-wallpapers 库）----------------------
# 作者自发布库：https://github.com/Zeray-World/local-wallpapers-lib
# 安装：pip install local-wallpapers（导入名 local_wallpapers）
_WORKSHOP_APP_ID = "431960"
# 只复用 WebView2 可直接解码的视频格式（场景 / 网页类条目库里返回的是预览图，不算视频壁纸）
_WORKSHOP_VIDEO_EXTS = {".mp4", ".webm"}


def _wallpaper_engine_workshop_dirs() -> list[Path]:
    """定位本机所有 Wallpaper Engine 工坊内容目录（steamapps/workshop/content/431960）。

    同时读注册表与 libraryfolders.vdf 里的扩展库目录；找不到 Steam / 没装
    Wallpaper Engine / 工坊目录不存在时返回空列表，不抛异常。
    """
    if os.name != "nt":
        return []
    import re
    import winreg

    def _reg_value(root, subkey: str, name: str) -> str | None:
        try:
            with winreg.OpenKey(root, subkey) as key:
                value, _ = winreg.QueryValueEx(key, name)
            return value if isinstance(value, str) else None
        except OSError:
            return None

    roots: list[str] = []
    for root, subkey, name in (
        (winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam", "SteamPath"),
        (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Valve\Steam", "InstallPath"),
        (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Valve\Steam", "InstallPath"),
    ):
        value = _reg_value(root, subkey, name)
        if value:
            roots.append(os.path.normpath(value))
    program_files_x86 = os.environ.get("ProgramFiles(x86)")
    if program_files_x86:
        roots.append(os.path.join(program_files_x86, "Steam"))

    candidates: list[str] = []
    for steam in roots:
        if not os.path.isdir(steam):
            continue
        candidates.append(os.path.join(steam, "steamapps", "workshop", "content", _WORKSHOP_APP_ID))
        try:
            with open(
                os.path.join(steam, "steamapps", "libraryfolders.vdf"),
                "r",
                encoding="utf-8",
                errors="ignore",
            ) as fh:
                text = fh.read()
        except OSError:
            text = ""
        for match in re.findall(r'"path"\s+"([^"]+)"', text, re.IGNORECASE):
            library = match.replace("\\\\", "\\")
            if os.path.isdir(library):
                candidates.append(
                    os.path.join(library, "steamapps", "workshop", "content", _WORKSHOP_APP_ID)
                )

    result: list[Path] = []
    seen: set[str] = set()
    for candidate in candidates:
        try:
            p = Path(candidate).resolve()
        except (OSError, ValueError):
            continue
        marker = os.path.normcase(str(p))
        if marker in seen or not p.is_dir():
            continue
        seen.add(marker)
        result.append(p)
    return result


def _resolve_workshop_wallpaper_file(raw: str) -> Path | None:
    """校验路径是否为本机工坊 431960 目录内的视频文件（只读路由用，防越权读取）。

    只能读 Steam 工坊目录里的 .mp4 / .webm；目录穿越、任意文件、非视频一律返回 None。
    """
    if not isinstance(raw, str) or not raw.strip():
        return None
    try:
        target = Path(raw).resolve()
    except (OSError, ValueError):
        return None
    if not target.is_file() or target.suffix.lower() not in _WORKSHOP_VIDEO_EXTS:
        return None
    for root in _wallpaper_engine_workshop_dirs():
        if target == root or root in target.parents:
            return target
    return None


# ---- 已下载工坊壁纸（复制进程序内部的 wallpapers/ 目录）----------------------
# 下载 = 把工坊视频壁纸**复制**到程序根 wallpapers/。复制完成后不再依赖 Steam 工坊
# 原文件（取消订阅 / 卸载 Wallpaper Engine 也能继续播放）。
# 设置里只存**相对文件名**（同 audio/ 的做法），整个程序文件夹拷到别的机器、
# 改名、搬盘后都还能找到文件。
class _WallpaperDownloadCancelled(Exception):
    """用户取消下载：在复制进度回调里抛出，由 _copy_atomic 的 finally 清理 .part。"""


def _user_wallpapers_dir() -> Path:
    """已下载工坊壁纸目录：项目根下的 wallpapers/。"""
    d = APP_DIR / "wallpapers"
    try:
        d.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
    return d


def _resolve_downloaded_wallpaper_file(file_name: str) -> Path | None:
    """校验并解析 wallpapers/ 内的壁纸文件（只接受纯文件名，防目录穿越）。"""
    if not isinstance(file_name, str) or not file_name.strip():
        return None
    if "/" in file_name or "\\" in file_name or ".." in file_name:
        return None
    try:
        root = _user_wallpapers_dir().resolve()
        target = (root / file_name).resolve()
    except (OSError, ValueError):
        return None
    if target.parent != root or not target.is_file():
        return None
    if target.suffix.lower() not in _WORKSHOP_VIDEO_EXTS:
        return None
    return target


def _gpu_acceleration_enabled_from_settings() -> bool:
    """读 设置.json 的 gpu-acceleration-enabled（默认 False = 保持禁用 GPU 的稳定模式）。"""
    try:
        text, _ = _read_text_tolerant_impl(APP_DIR / "设置.json")
        data = json.loads(text) if text and text.strip() else {}
        return isinstance(data, dict) and data.get("gpu-acceleration-enabled") is True
    except Exception:
        return False


def _cleanup_wallpaper_partials() -> None:
    """清理上次下载中断（程序被杀 / 断电）残留的 .part / .conv.tmp.mp4 半成品。"""
    try:
        root = _user_wallpapers_dir()
        entries = list(root.iterdir())
    except OSError:
        return
    removed = 0
    for f in entries:
        try:
            if not f.is_file():
                continue
            lower = f.name.lower()
            if lower.endswith(".part") or ".conv.tmp.mp4" in lower:
                f.unlink()
                removed += 1
        except OSError:
            continue
    if removed:
        log(f"[工坊壁纸] 已清理 {removed} 个上次下载中断残留的半成品文件")


# ---- 优化：背景视频压缩（1080P 上限 + 指定帧率，ffmpeg 重编码）----------------
_VIDEO_COMPRESS_FPS_OPTIONS = (15, 30, 45, 60)
_VIDEO_COMPRESS_TEMP_PREFIX = ".zopt_"


def _find_ffprobe() -> str:
    """找 ffprobe（优先和 ffmpeg 同目录）；没有返回空串（扫描仍可用，只是不显示分辨率/帧率）。"""
    ffmpeg = _find_ffmpeg()
    if ffmpeg:
        cand = Path(ffmpeg).with_name("ffprobe.exe" if os.name == "nt" else "ffprobe")
        if cand.is_file():
            return str(cand)
    return _first_on_path(["ffprobe", "ffprobe.exe"])


def _cleanup_video_compress_temps() -> None:
    """启动清理上次压缩中断残留的临时文件（backgrounds/ 与 wallpapers/ 下的 .zopt_*.mp4）。"""
    removed = 0
    for base in (APP_DIR / "backgrounds", APP_DIR / "wallpapers"):
        try:
            entries = list(base.iterdir()) if base.is_dir() else []
        except OSError:
            continue
        for f in entries:
            try:
                if f.is_file() and f.name.startswith(_VIDEO_COMPRESS_TEMP_PREFIX) and f.name.lower().endswith(".mp4"):
                    f.unlink()
                    removed += 1
            except OSError:
                continue
    if removed:
        log(f"[视频压缩] 已清理 {removed} 个上次中断残留的临时文件")


def _resolve_background_video_for_compress(raw) -> Path | None:
    """校验目标是否为程序 backgrounds/ 目录内可直接压缩的视频文件（只允许 backgrounds/ 直接子文件）。"""
    if not isinstance(raw, str) or not raw.strip():
        return None
    p = _resolve_app_path(raw.strip())
    if p is None or not p.is_file():
        return None
    try:
        root = _user_backgrounds_dir().resolve()
        rp = p.resolve()
    except (OSError, ValueError):
        return None
    if rp.parent != root or rp.suffix.lower() not in _WORKSHOP_VIDEO_EXTS:
        return None
    return rp


def _collect_video_compress_candidates() -> list[dict]:
    """扫描程序内可压缩视频：动态背景视频 / 时间变换视频 / 已下载工坊壁纸副本。"""
    settings: dict = {}
    try:
        text, _ = _read_text_tolerant_impl(APP_DIR / "设置.json")
        data = json.loads(text) if text and text.strip() else {}
        if isinstance(data, dict):
            settings = data
    except Exception:
        settings = {}
    out: list[dict] = []
    seen: set[str] = set()

    def add_background(raw) -> None:
        p = _resolve_background_video_for_compress(raw)
        if p is None:
            return
        key = os.path.normcase(str(p))
        if key in seen:
            return
        seen.add(key)
        out.append(
            {
                "kind": "background",
                "target": str(p),
                "name": p.name,
                "playingKey": str(p),
                "sourcePath": str(p),
            }
        )

    dv = settings.get("dynamic-bg-videos")
    if isinstance(dv, list):
        for v in dv:
            add_background(v)
    elif isinstance(settings.get("dynamic-bg-video"), str):
        add_background(settings.get("dynamic-bg-video"))
    tg = settings.get("time-bg-groups")
    if isinstance(tg, list):
        for g in tg:
            if isinstance(g, dict) and isinstance(g.get("videos"), dict):
                for v in g["videos"].values():
                    add_background(v)
    dls = settings.get("wallpaper-downloaded-items")
    if isinstance(dls, list):
        for it in dls:
            if not isinstance(it, dict):
                continue
            file_name = it.get("file")
            p = _resolve_downloaded_wallpaper_file(file_name if isinstance(file_name, str) else "")
            if p is None:
                continue
            key = os.path.normcase(str(p))
            if key in seen:
                continue
            seen.add(key)
            nm = it.get("name")
            name = nm.strip() if isinstance(nm, str) and nm.strip() else p.name
            out.append(
                {
                    "kind": "wallpaper",
                    "target": p.name,
                    "name": name,
                    "playingKey": f"wpdl://{p.name}",
                    "sourcePath": str(p),
                }
            )
    return out


def _user_audio_dir() -> Path:
    """候选音乐存放目录：**项目根下的 audio/**（随程序文件夹一起拷贝即可换电脑）。

    URL 前缀 `/user-audio/*`（和 /user-backgrounds、/user-icons、/user-library、/user-thumbs 都不撞）。
    """
    d = APP_DIR / "audio"
    try:
        d.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
    return d


_AUDIO_EXTS = {".mp3"}


def _resolve_audio_file(file_name: str) -> Path | None:
    """校验并解析 audio/ 目录内的音频文件（防目录穿越，只允许 audio/ 内存在的文件）。"""
    if not isinstance(file_name, str) or not file_name.strip():
        return None
    if "/" in file_name or "\\" in file_name or ".." in file_name:
        return None
    try:
        audio_dir = _user_audio_dir().resolve()
        target = (audio_dir / file_name).resolve()
    except (OSError, ValueError):
        return None
    if target.parent != audio_dir or not target.is_file():
        return None
    return target


_AUDIO_NAME_MAX_LEN = 80


def _audio_filename_issue(name: str) -> str:
    """检查音乐文件名是否「过于离谱」（过长 / 控制字符 / 不可见字符等），返回原因；正常返回空串。

    这类文件名写进设置.json、列表 UI、日志时容易引发显示/兼容问题，宁可提前拒绝并提醒用户改名。
    """
    import re as _re

    if not isinstance(name, str) or not name.strip():
        return "文件名为空"
    if len(name) > _AUDIO_NAME_MAX_LEN:
        return f"文件名过长（{len(name)} 个字符，建议不超过 {_AUDIO_NAME_MAX_LEN} 个）"
    hidden = "\u200b\u200c\u200d\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2060\ufeff"
    if any(ord(ch) < 32 or ch in hidden for ch in name):
        return "文件名包含不可见或控制字符"
    if name != name.strip() or name.endswith("."):
        return "文件名首尾有多余空格或点"
    if "\ufffd" in name:
        return "文件名包含乱码字符"
    stem = Path(name).stem
    if not stem or stem.strip(". ") == "":
        return "文件名只有符号"
    if _re.search(r"[._\-—~·\s]{12,}", name):
        return "文件名含大段连续符号或空格，容易引发兼容问题"
    return ""


def _ensure_audio_dir_writable() -> tuple[Path | None, str]:
    """确保 audio/ 存在且可写；不可写返回 (None, 中文错误)。"""
    try:
        audio_dir = _user_audio_dir()
        audio_dir.mkdir(parents=True, exist_ok=True)
        probe = audio_dir / f".write_test_{os.getpid()}"
        probe.write_bytes(b"")
        probe.unlink()
        return audio_dir, ""
    except OSError as exc:
        log(f"[音频] 程序目录不可写：{exc}")
        return None, f"程序目录不可写，无法保存音乐：{exc}"


def _copy_audio_file_to_dir(src: Path, audio_dir: Path) -> dict:
    """把单个 MP3 复制进 audio/（快速复制 + 原子替换 + 已存在同大小直接复用）。

    返回 {"ok", "code"?, "file", "name", "size", "message"}；
    code: not_mp3 / bad_name / missing / copy_failed。
    """
    try:
        if not src.is_file():
            return {
                "ok": False,
                "code": "missing",
                "file": "",
                "name": src.name,
                "size": 0,
                "message": "文件不存在或无法访问",
            }
    except OSError:
        return {
            "ok": False,
            "code": "missing",
            "file": "",
            "name": src.name,
            "size": 0,
            "message": "文件不存在或无法访问",
        }
    if src.suffix.lower() not in _AUDIO_EXTS:
        return {
            "ok": False,
            "code": "not_mp3",
            "file": "",
            "name": src.name,
            "size": 0,
            "message": "不是 MP3 文件，未添加",
        }
    issue = _audio_filename_issue(src.name)
    if issue:
        return {
            "ok": False,
            "code": "bad_name",
            "file": "",
            "name": src.name,
            "size": 0,
            "message": issue,
        }

    import hashlib
    import re

    try:
        st = src.stat()
        src_size = st.st_size
        digest = hashlib.sha1(
            f"{src.resolve()}-{src_size}-{st.st_mtime_ns}".encode()
        ).hexdigest()[:10]
    except OSError:
        src_size = 0
        digest = hashlib.sha1(str(src).encode()).hexdigest()[:10]
    ascii_stem = re.sub(r"[^A-Za-z0-9_-]", "", src.stem)[:40] or "music"
    # 源文件本身就在输出目录 audio/ 里：直接复用原文件，绝不再复制成「原名_<新哈希>.mp3」
    try:
        # 含连续两点 ".." 的文件名虽不含路径分隔符，但会被 _resolve_audio_file 防穿越规则拒绝，
        # 不能直接复用原名（否则加成功却 404、重启被剔除），落到下面哈希重命名复制分支。
        if src.resolve().parent == audio_dir.resolve() and ".." not in src.name:
            return {
                "ok": True,
                "file": src.name,
                "name": src.name,
                "size": src_size,
                "message": "",
            }
    except OSError:
        pass
    dst = audio_dir / f"{ascii_stem}_{digest}.mp3"
    # 同一源文件已复制过（目标同名且大小一致）→ 直接复用，重复添加 / 批量重扫秒完成
    if dst.is_file() and src_size > 0:
        try:
            if dst.stat().st_size == src_size:
                return {
                    "ok": True,
                    "file": dst.name,
                    "name": src.name,
                    "size": src_size,
                    "message": "",
                }
        except OSError:
            pass

    tmp = dst.with_name(f"{dst.name}.{os.getpid()}.{threading.get_ident()}.part")
    try:
        # 直接用 copyfile（不做 copystat），比 copy2 略快；写临时文件再原子替换并校验字节数
        shutil.copyfile(str(src), str(tmp))
        actual = tmp.stat().st_size
        if actual != src_size:
            raise OSError(f"复制不完整（期望 {src_size} 字节，实际 {actual} 字节）")
        os.replace(tmp, dst)
        log(f"[音频] 已复制 {src.name} -> {dst}（{actual} 字节）")
        return {
            "ok": True,
            "file": dst.name,
            "name": src.name,
            "size": actual,
            "message": "",
        }
    finally:
        try:
            if tmp.exists():
                tmp.unlink()
        except OSError:
            pass


def _resolve_app_path(raw: str) -> Path | None:
    """把「程序目录内的相对路径」解析成绝对路径。

    为什么复制进 library 的条目要存**相对路径**（如 `library\\tool.exe`）：
    用户要的是"整个文件夹拷到另一台电脑照样能用"。存绝对路径的话，
    换台机器盘符一变就全失效了，复制就白做了。
    绝对路径原样返回（用户添加的普通程序本来就是绝对路径）。
    """
    if not raw:
        return None
    try:
        p = Path(raw)
        if not p.is_absolute():
            p = APP_DIR / p
        return p.resolve()
    except (OSError, ValueError):
        return None


def _expand_env_text(text: str) -> str:
    """展开 `%SystemRoot%` 这类环境变量（未定义的保持原样，永不抛异常）。

    快捷方式里的目标 / 图标路径经常写成环境变量形式（`%ProgramFiles%\\App\\a.exe`），
    直接用 Path() 会当成一个字面名字带百分号的相对路径 → 文件"不存在"。
    """
    if not text or "%" not in text:
        return text or ""
    try:
        return os.path.expandvars(text)
    except Exception:
        return text


def _shortcut_expand(p: Path) -> dict:
    """把 `.lnk` 展开成它真正指向的东西。**永不抛异常。**

    实现在 shortcuts.py（纯 Python 解析 MS-SHLLINK，孤例才退回 PowerShell）。

    为什么要在 main.py 里包这么一层而不是各处直接 import shortcuts：
      1. `shortcuts` 是可选能力（第三方精简环境里可能缺），这里统一吞掉 ImportError；
      2. 调用点有七八个，统一形状 `{ok, is_shortcut, target, ...}` 才不会各写一套判断。

    返回同 shortcuts.resolve()：{ok, is_shortcut, source, target, exists, is_dir,
    args, work_dir, icon, description, run_as_admin, method, chain, message}
    """
    empty = {
        "ok": False, "is_shortcut": False, "source": str(p or ""), "target": "",
        "exists": False, "is_dir": False, "args": "", "work_dir": "", "icon": "",
        "description": "", "run_as_admin": False, "method": "", "chain": [],
        "message": "",
    }
    try:
        if p is None:
            return empty
        if Path(p).suffix.lower() != ".lnk":
            return empty
        import shortcuts

        return shortcuts.resolve(str(p))
    except ImportError:
        # 没有 shortcuts.py：退回「按 lnk 自己启动」（老行为），不能让功能整个坏掉
        empty["is_shortcut"] = True
        empty["message"] = "缺少 shortcuts.py，无法展开快捷方式"
        return empty
    except Exception as exc:  # noqa: BLE001
        empty["is_shortcut"] = True
        empty["message"] = f"展开快捷方式失败：{exc}"
        return empty


def _unwrap_shortcut(p: Path | None, want: str = "file") -> Path | None:
    """拿到「真正该操作的那个路径」：`.lnk` 就展开，其它原样返回。

    这是本项目所有"用到卡片路径"的地方**必须**走的一层。

    参数
    ----
    want : "file"   → 只要目标是文件/可执行文件才替换（抽图标、复制、启动都用这个）
           "any"    → 目标是目录也替换（目录快捷方式定位时用）
           "exists" → 只要目标存在就替换

    为什么要区分：一个指向目录的 .lnk，如果拿来当 exe 去抽图标 / 启动会失败；
    这种时候保留 lnk 本身走系统默认行为反而更稳。
    """
    if p is None:
        return None
    try:
        if Path(p).suffix.lower() != ".lnk":
            return p
    except (TypeError, ValueError):
        return p

    info = _shortcut_expand(Path(p))
    if not info.get("ok"):
        # 展开不出来：**保留原 lnk**，交给系统自己按 lnk 处理（可能只是目标暂时离线）
        return p

    try:
        target = Path(info["target"])
    except (KeyError, TypeError, ValueError):
        return p
    if not info.get("exists"):
        return p
    if want == "file" and info.get("is_dir"):
        return p
    return target


def _user_backup_dir() -> Path:
    """删除 / 重定向的备份目录：**项目根下的 backups/**。

    为什么放项目根：用户要能自己看见、能直接打开翻、能自己删。
    备份目录里一个子目录 = 一份备份，名字就是时间戳，用户一眼认得出。

    注意：library 和 backups 都在 APP_DIR 下（同一个卷），所以备份用
    `shutil.move` 是**同卷重命名**，2GB 的游戏目录也是毫秒级，不会真的拷一份。
    """
    d = APP_DIR / "backups"
    try:
        d.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
    return d


def _same_volume(a: Path, b: Path) -> bool:
    """两个路径是否在同一个卷上（跨卷时 shutil.move 会退化成真实复制）。

    为什么需要它：
    `backup_path` 的注释写着「backups/ 和 library/ 都在程序根目录下，同一个卷
    → move 是重命名，2GB 的游戏目录也是毫秒级」。但同一份文件的 `_rel_to_app`
    注释又在明确鼓励用户把 library/ 挪到别的盘、原位置建 junction
    （`mklink /J <程序目录>\\library D:\\gameslib`）。

    这两个前提是矛盾的：library 一旦指向别的盘，move 就变成 copytree + rmtree，
    20GB 游戏要拷十几分钟，而 backup_path 完全不写进度 —— 界面表现为"点了删除
    卡死"，用户强杀进程后留下半截备份且源目录没删，下次再删又拷一遍。
    """
    try:
        return a.stat().st_dev == b.stat().st_dev
    except OSError:
        # 判断不了就当作同卷（走原来的 move 路径，行为和以前一致）
        return True


def _move_with_progress(src: Path, dst: Path, label: str = "") -> None:
    """把 src 移到 dst：同卷直接 rename；跨卷走「拷进 .part 再改名，最后删源」。

    ⚠️ 跨卷时绝不能直接 shutil.move：
      它是 copy2 + rmtree(src)，中途失败/被杀会留下「目标半截 + 源还在」或更糟的
      状态。这里改成显式的三段式，失败时目标只留一个可识别的 .part 残骸，
      源目录完好无损，用户重试即可。
    """
    if _same_volume(src, dst.parent):
        shutil.move(str(src), str(dst))
        return

    # 跨卷：先拷到同目录下的 .part，成功后再改名，最后删源
    tmp = dst.with_name(f"{dst.name}.moving.part")
    try:
        _copy_progress_reset(label or src.name)
        try:
            if src.is_dir():
                _copytree_with_progress(src, tmp, label=label or src.name)
            else:
                with _COPY_PROGRESS_LOCK:
                    _COPY_PROGRESS.update({
                        "active": True,
                        "label": label or src.name,
                        "done_bytes": 0,
                        "total_bytes": src.stat().st_size,
                        "done_files": 0,
                        "total_files": 1,
                        "current": src.name,
                        "started_at": time.monotonic(),
                        "error": "",
                    })
                (dst.parent).mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, tmp)
                size = tmp.stat().st_size
                with _COPY_PROGRESS_LOCK:
                    _COPY_PROGRESS["done_bytes"] = size
                    _COPY_PROGRESS["done_files"] = 1
            os.replace(tmp, dst)
        finally:
            _copy_progress_finish()
        # 目标已就位，这时才删源。删失败只记日志（备份在那里，数据没丢）
        try:
            if src.is_dir():
                shutil.rmtree(src)
            else:
                src.unlink()
        except OSError as exc:
            log(f"[备份] 跨卷搬移后清理源失败（备份已就位，可手动删）：{exc}")
    except Exception:
        # 失败只清自己建的 .part，源目录一动不动
        try:
            if tmp.is_dir():
                shutil.rmtree(tmp, ignore_errors=True)
            elif tmp.exists():
                tmp.unlink()
        except OSError:
            pass
        raise


# ---- 备份压缩（zip / 7z）---------------------------------------------------
#
# 设计原则：
#   1. **先找系统里的压缩工具**（7-Zip / Bandizip），找不到才退回第三方库 py7zr；
#      zip 用 Python 标准库就够，不需要装任何东西。
#   2. 找不到就**明确告诉用户**（设置页给出安装按钮），绝不静默把备份降级成
#      不压缩 —— 用户以为开了压缩、实际没有，是最难排查的那种"功能没生效"。
#   3. 压缩完成之后才删源文件。压缩失败时源文件必须原封不动（宁可备份失败，
#      也不能把用户的东西弄丢）。


def _env_file(var: str, *parts: str) -> Path | None:
    """拼一个环境变量目录下的文件路径；环境变量不存在时返回 None。"""
    base = os.environ.get(var) or ""
    if not base:
        return None
    try:
        return Path(base).joinpath(*parts)
    except (OSError, ValueError):
        return None


def _first_existing_file(cands: list[Path | None]) -> str:
    for p in cands:
        if p is None:
            continue
        try:
            if p.is_file():
                return str(p)
        except OSError:
            continue
    return ""


def _first_on_path(names: list[str]) -> str:
    for n in names:
        try:
            p = shutil.which(n)
        except OSError:
            p = None
        if p:
            return p
    return ""


def _find_7z_tool() -> dict:
    """找一个能读写 7z 的后端。

    返回 {ok, kind, tool, label, message}
      kind = "7z"       7-Zip 命令行（7z.exe / 7za / 7zz）
      kind = "bandizip" Bandizip 的 bz.exe
      kind = "py7zr"    第三方 Python 库（需要在设置里点按钮安装）
    """
    seven = _first_existing_file(
        [
            _env_file("ProgramW6432", "7-Zip", "7z.exe"),
            _env_file("ProgramFiles", "7-Zip", "7z.exe"),
            _env_file("ProgramFiles(x86)", "7-Zip", "7z.exe"),
            _env_file("LOCALAPPDATA", "Programs", "7-Zip", "7z.exe"),
        ]
    ) or _first_on_path(["7z", "7za", "7zz"])
    if seven:
        return {"ok": True, "kind": "7z", "tool": seven, "label": "7-Zip", "message": ""}

    bz = _first_existing_file(
        [
            _env_file("ProgramW6432", "Bandizip", "bz.exe"),
            _env_file("ProgramFiles", "Bandizip", "bz.exe"),
            _env_file("ProgramFiles(x86)", "Bandizip", "bz.exe"),
            _env_file("LOCALAPPDATA", "Bandizip", "bz.exe"),
        ]
    ) or _first_on_path(["bz", "bandizip"])
    if bz:
        return {"ok": True, "kind": "bandizip", "tool": bz, "label": "Bandizip", "message": ""}

    try:
        if importlib.util.find_spec("py7zr") is not None:
            return {
                "ok": True,
                "kind": "py7zr",
                "tool": "",
                "label": "py7zr（第三方库）",
                "message": "",
            }
    except (ImportError, ValueError):
        pass

    return {
        "ok": False,
        "kind": "",
        "tool": "",
        "label": "",
        "message": "没有找到可用的 7z 压缩工具（7-Zip / Bandizip / py7zr 都没有）",
    }


def _archive_backend_for(fmt: str) -> dict:
    """某种格式对应的后端；zip 永远可用（标准库）。"""
    if fmt == "zip":
        return {"ok": True, "kind": "zipfile", "tool": "", "label": "Python 内置 zip", "message": ""}
    return _find_7z_tool()


def _archive_rel(p: Path, base: Path) -> str:
    """归档内部路径统一用正斜杠（7-Zip / Bandizip / zipfile 都认）。"""
    try:
        return str(p.relative_to(base)).replace("\\", "/")
    except ValueError:
        return p.name


def _walk_archive_entries(src: Path):
    """遍历要归档的条目，产出 (绝对路径, 归档内相对路径)。

    归档根就是源文件/目录**本身的名字** —— 和原来的备份目录结构一致
    （backups/<id>/<原名>），还原时才能原样放回 library。
    不跟随 junction / 符号链接目录，避免死循环。
    """
    base = src.parent
    if src.is_dir():
        for root, _dirs, files in os.walk(src):
            rootp = Path(root)
            for f in files:
                fp = rootp / f
                yield fp, _archive_rel(fp, base)
    else:
        yield src, src.name


def _walk_empty_dirs(src: Path):
    """产出目录树里的空目录（归档内相对路径，以 / 结尾），保留空目录用。"""
    if not src.is_dir():
        return
    base = src.parent
    for root, _dirs, files in os.walk(src):
        rootp = Path(root)
        try:
            if not files and not any(True for _ in os.scandir(rootp)):
                yield _archive_rel(rootp, base).rstrip("/") + "/"
        except OSError:
            continue


def _create_zip_archive(src: Path, arc: Path) -> None:
    # ⚠️ 任何一个文件没能写进压缩包，整份压缩都必须算失败（抛 OSError）。
    #    以前这里是「记一条日志然后继续」，压缩包缺文件却照样返回成功 →
    #    backup_path 紧接着把源目录 rmtree 掉：被占用/无权限的文件既不在备份里、
    #    原件也被删了，**永久丢失**，界面还提示「已移到备份（可还原）」。
    #    现在把跳过的文件收集起来，最后统一抛错；backup_path 的 except 会清掉
    #    半成品备份目录并返回失败，源文件一个都不动。
    skipped: list[tuple[str, str]] = []
    with zipfile.ZipFile(str(arc), "w", compression=zipfile.ZIP_DEFLATED, allowZip64=True) as zf:
        if src.is_dir():
            # 保留空目录条目：有些项目/游戏依赖空目录（logs、save 之类），
            # 解压后少了它们会在启动时报错，而用户完全看不出是备份造成的。
            base = src.parent
            for root, dirs, files in os.walk(src):
                rootp = Path(root)
                if not dirs and not files:
                    zf.writestr(_archive_rel(rootp, base).rstrip("/") + "/", "")
                for f in files:
                    fp = rootp / f
                    try:
                        zf.write(str(fp), _archive_rel(fp, base))
                    except OSError as exc:
                        skipped.append((str(fp), str(exc)))
                        log(f"[备份] 压缩失败（文件无法写入压缩包）：{fp}：{exc}")
        else:
            zf.write(str(src), src.name)
    if skipped:
        preview = "；".join(f"{p}（{e}）" for p, e in skipped[:3])
        raise OSError(
            f"有 {len(skipped)} 个文件没能写进压缩包，已中止备份（源文件未动）：{preview}"
        )


def _create_7z_py7zr(src: Path, arc: Path) -> None:
    import py7zr  # 只有找到后端时才会走到这里

    # 同 _create_zip_archive：跳过文件 = 备份不完整，必须抛错让调用方放弃删源
    skipped: list[tuple[str, str]] = []
    written = 0
    with py7zr.SevenZipFile(str(arc), "w") as zf:
        for fp, rel in _walk_archive_entries(src):
            try:
                zf.write(str(fp), rel)
                written += 1
            except OSError as exc:
                skipped.append((str(fp), str(exc)))
                log(f"[备份] 7z 写入失败（文件无法写入压缩包）：{fp}：{exc}")
        # ‼️ py7zr 只写文件不会自动带入空目录；有些项目/游戏依赖空目录
        #    （logs、save 之类），缺了还原后启动会报错，必须显式写空目录条目。
        if src.is_dir():
            for rel in _walk_empty_dirs(src):
                try:
                    zf.write(str(src.parent / rel.rstrip("/")), rel)
                except OSError as exc:
                    skipped.append((str(src.parent / rel), str(exc)))
                    log(f"[备份] 7z 写入空目录失败：{rel}：{exc}")
    if skipped:
        preview = "；".join(f"{p}（{e}）" for p, e in skipped[:3])
        raise OSError(
            f"有 {len(skipped)} 个文件没能写进 7z 压缩包，已中止备份（源文件未动）：{preview}"
        )
    if src.is_dir() and written == 0:
        # 空目录（或只有空子目录）：py7zr 这条路径只会写文件，压缩包里没有任何条目，
        # 还原时会报「备份里没有内容」。宁可拒绝备份也不能压缩完把源删掉。
        raise OSError("目录里没有可压缩的文件（空目录），无法生成可还原的 7z 备份")


def _create_7z_external(src: Path, arc: Path, tool: dict) -> None:
    exe = str(tool.get("tool") or "")
    if not exe:
        raise OSError("7z 工具路径为空")
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
    if tool.get("kind") == "bandizip":
        # Bandizip 命令行：bz c -t:7z <archive> <相对 cwd 的路径>
        args = [exe, "c", "-t:7z", "-y", str(arc), src.name]
    else:
        # 7-Zip 命令行：7z a -t7z <archive> <相对 cwd 的路径>
        args = [exe, "a", "-t7z", "-y", str(arc), src.name]
    proc = subprocess.run(
        args,
        cwd=str(src.parent),
        capture_output=True,
        creationflags=flags,
    )
    if proc.returncode != 0 or not arc.is_file():
        raw = proc.stderr or proc.stdout or b""
        try:
            tail = raw.decode("utf-8", errors="replace").strip()
        except Exception:
            tail = ""
        raise OSError(f"{tool.get('label') or '7z'} 返回 {proc.returncode}：{tail[-400:]}")


def _create_archive(src: Path, arc: Path, fmt: str, tool: dict) -> None:
    if fmt == "zip":
        _create_zip_archive(src, arc)
        return
    kind = tool.get("kind")
    if kind == "py7zr":
        _create_7z_py7zr(src, arc)
    else:
        _create_7z_external(src, arc, tool)


def _safe_extract_zip(arc: Path, dest: Path) -> None:
    """解压 zip，拒绝越界条目（备份包理论上都是自己生成的，但不给坏包机会）。"""
    dest_res = dest.resolve()
    with zipfile.ZipFile(str(arc)) as zf:
        for member in zf.infolist():
            name = member.filename.replace("\\", "/")
            parts = [p for p in name.split("/") if p not in ("", ".")]
            if not parts or ".." in parts or name.startswith("/") or ":" in parts[0]:
                raise OSError(f"压缩包里有不安全的路径：{member.filename}")
            target = (dest / Path(*parts)).resolve()
            if target != dest_res and dest_res not in target.parents:
                raise OSError(f"压缩包里有不安全的路径：{member.filename}")
        zf.extractall(str(dest))


def _extract_archive(arc: Path, fmt: str, dest: Path) -> None:
    """把备份压缩包解到 dest（还原时用）。"""
    dest.mkdir(parents=True, exist_ok=True)
    if fmt == "zip":
        _safe_extract_zip(arc, dest)
        return

    tool = _find_7z_tool()
    if not tool.get("ok"):
        raise RuntimeError(
            "没有找到可用的 7z 解压工具（7-Zip / Bandizip / py7zr 都没有），"
            "请到 设置 → 高级 → 备份压缩 里安装第三方库后再还原"
        )
    kind = tool.get("kind")
    if kind == "py7zr":
        import py7zr

        with py7zr.SevenZipFile(str(arc), "r") as zf:
            zf.extractall(path=str(dest))
        return

    exe = str(tool.get("tool") or "")
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
    if kind == "bandizip":
        args = [exe, "x", "-y", f"-o:{dest}", str(arc)]
    else:
        args = [exe, "x", "-y", f"-o{dest}", str(arc)]
    proc = subprocess.run(args, capture_output=True, creationflags=flags)
    if proc.returncode != 0:
        raw = proc.stderr or proc.stdout or b""
        try:
            tail = raw.decode("utf-8", errors="replace").strip()
        except Exception:
            tail = ""
        raise OSError(f"{tool.get('label') or '7z'} 解压返回 {proc.returncode}：{tail[-400:]}")


def _free_bytes(path: Path) -> int:
    """目标盘剩余可用字节数；取不到返回 -1（调用方据此放弃阻止，不要误拦用户）。

    用标准库 shutil.disk_usage：以前这里是手写的
    GetDiskFreeSpaceExW（ctypes + 三个 c_ulonglong 出参 + 错误码判断，18 行），
    换成标准库只要一行，而且跨平台 —— 手写那版对 UNC 路径和刚拔插的盘符
    边界情况还得自己兜。
    """
    try:
        return int(shutil.disk_usage(str(path)).free)
    except OSError:
        return -1


def _path_size(p: Path, timeout: float | None = None) -> int:
    """文件 / 目录的总字节数（目录递归累加）。算不出来就返回 0，不要因此报错。

    参数 timeout（秒）：目录体积的**时间上限**。给了上限时，超时就返回
    已经累加到的值（偏小的不完整值），并在 _path_size_partial 里标记。

    为什么需要上限（实测踩到的真卡死）：
    `path_info` 在「复制目录」之前被调用来显示「这一坨多大」。
    用户完全可能选中 `C:\\Windows` / `D:\\Games` 这种几十 GB、几十万文件的目录，
    全量 os.walk 在机械盘或网络盘上要**几分钟**，而这是 pywebview 的一个
    js_api 调用 —— 调用方 await 一直等不到，弹窗就停在「正在读目录…」，
    用户只能杀进程。实测 path_info("C:\\Windows") 递归到 186 亿字节仍未返回。
    """
    try:
        if p.is_file():
            return p.stat().st_size
        total = 0
        deadline = (time.monotonic() + timeout) if timeout else None
        for root, _dirs, files in os.walk(p):
            for name in files:
                try:
                    total += (Path(root) / name).stat().st_size
                except OSError:
                    continue
            # 每层目录检查一次：比每个文件都取一次时间便宜得多，
            # 而且目录层级数远小于文件数，精度足够
            if deadline is not None and time.monotonic() > deadline:
                return total
        return total
    except OSError:
        return 0


def _path_size_partial(p: Path, timeout: float | None = None) -> tuple[int, bool]:
    """体积 + 是否「没数完」。给 path_info 用：界面必须能区分
    「真的这么大」和「没数完就先返回了」，否则用户会把偏小的数字当成真实体积。

    返回 (bytes, partial)。partial=True 表示 bytes 只是下限。
    """
    try:
        if p.is_file():
            return p.stat().st_size, False
    except OSError:
        return 0, False

    total = 0
    deadline = (time.monotonic() + timeout) if timeout else None
    try:
        for root, _dirs, files in os.walk(p):
            for name in files:
                try:
                    total += (Path(root) / name).stat().st_size
                except OSError:
                    continue
            if deadline is not None and time.monotonic() > deadline:
                return total, True
    except OSError:
        return total, True
    return total, False


def _human_bytes(n: int) -> str:
    """给用户看的体积说明（MB / GB），避免提示里出现一串难读的字节数。"""
    size = float(max(0, n))
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if size < 1024 or unit == "TB":
            return f"{size:.0f} {unit}" if unit in ("B", "KB") else f"{size:.1f} {unit}"
        size /= 1024
    return f"{size:.1f} TB"


# ---- 背景视频编码探测 / 转码（HEVC 在 WebView2 里放不出来）-----------------
#
# 用户实测：抖音下载的 mp4 多是 H.265/HEVC（MP4 里视频轨 fourcc 是 hvc1 / hev1）。
# Windows 默认没装「HEVC 视频扩展」时，WebView2 的 <video> 解不了这种流：
# 加载失败 → 背景区什么都看不到，以前 <video> 的 error 又只打了 console.error，
# 用户看到的就是「选进去了但啥都没有、程序静默失败」。
#
# 这里在导入背景视频时先读 MP4 盒结构识别视频轨编码：
#   · HEVC（hvc1 / hev1）→ 系统有 ffmpeg 就自动转成 H.264/MP4 再入库；
#     没有 ffmpeg 就返回明确原因，不把放不出来的文件静默存进去
#   · 其它编码（avc1 等）→ 原样复制，行为不变
_MP4_VIDEO_CODECS_UNSUPPORTED = {"hvc1", "hev1"}


def _mp4_video_codec(path: Path) -> str:
    """读 MP4/MOV 里视频轨的编码 fourcc（如 hvc1 / avc1）；不是 MP4 / 读不出返回 ""。

    纯标准库按盒结构 seek 解析（不整文件读入内存，几十 GB 也只读盒头 + stsd），
    不依赖 ffprobe。解析容错：任何一步异常都当作「未知编码」返回 ""。
    """
    import struct as _struct

    def read_at(f, off: int, n: int) -> bytes:
        f.seek(off)
        return f.read(n)

    def iter_boxes(f, start: int, end: int):
        """逐个产出 start..end 范围内的直接子盒 (类型, 负载起点, 盒子终点)。"""
        off = start
        while off + 8 <= end:
            head = read_at(f, off, 8)
            if len(head) < 8:
                return
            size, typ = _struct.unpack(">I4s", head)
            hdr = 8
            if size == 1:
                ext = read_at(f, off + 8, 8)
                if len(ext) < 8:
                    return
                size = _struct.unpack(">Q", ext)[0]
                hdr = 16
            elif size == 0:
                size = end - off
            if size < hdr or off + size > end:
                return
            yield typ, off + hdr, off + size
            off += size

    def codec_of_trak(f, body: int, box_end: int) -> str:
        for typ, b2, e2 in iter_boxes(f, body, box_end):
            if typ != b"mdia":
                continue
            handler = b""
            minf = None
            for t2, mb, me in iter_boxes(f, b2, e2):
                if t2 == b"hdlr":
                    # version/flags(4) + pre_defined(4) + handler_type(4)
                    h = read_at(f, mb, 12)
                    if len(h) >= 12:
                        handler = h[8:12]
                elif t2 == b"minf":
                    minf = (mb, me)
            if handler != b"vide" or minf is None:
                continue
            for t3, sb, se in iter_boxes(f, minf[0], minf[1]):
                if t3 != b"stbl":
                    continue
                for t4, db, de in iter_boxes(f, sb, se):
                    if t4 != b"stsd":
                        continue
                    # version/flags(4) + entry_count(4) 之后：entry_size(4) + format(4)
                    entry = read_at(f, db + 8, 8)
                    if len(entry) < 8:
                        continue
                    fmt = entry[4:8]
                    if len(fmt) == 4 and all(32 <= c < 127 for c in fmt):
                        return fmt.decode("ascii")
        return ""

    try:
        with open(path, "rb") as f:
            total = f.seek(0, 2)
            if total <= 8:
                return ""
            for typ, body, box_end in iter_boxes(f, 0, total):
                if typ != b"moov":
                    continue
                for t2, b2, e2 in iter_boxes(f, body, box_end):
                    if t2 == b"trak":
                        codec = codec_of_trak(f, b2, e2)
                        if codec:
                            return codec
                return ""
    except Exception:
        return ""
    return ""


def _find_ffmpeg() -> str:
    """找一个可用的 ffmpeg 可执行文件（PATH 或常见安装目录）；没有返回 ""。"""
    return _first_existing_file(
        [
            _env_file("LOCALAPPDATA", "Programs", "ffmpeg", "bin", "ffmpeg.exe"),
            _env_file("ProgramFiles", "ffmpeg", "bin", "ffmpeg.exe"),
        ]
    ) or _first_on_path(["ffmpeg", "ffmpeg.exe"])


def _transcode_to_h264_mp4(src: Path, dst: Path) -> tuple[bool, str]:
    """把视频转成 H.264/AAC 的 MP4（WebView2 稳定可播）；成功返回 (True, "")。

    先写同目录 `.conv.tmp.mp4` 临时文件，ffmpeg 成功后再 os.replace 到目标，
    失败就删临时文件 —— 绝不留下半截视频。宽高压成偶数（H.264 要求 yuv420p 宽高偶数，
    部分手机/剪辑导出是奇数尺寸，不处理会直接编码失败）。
    """
    ffmpeg = _find_ffmpeg()
    if not ffmpeg:
        return False, "没找到 ffmpeg"
    tmp = dst.with_name(dst.name + ".conv.tmp.mp4")
    cmd = [
        ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
        "-i", str(src),
        "-map", "0:v:0", "-map", "0:a:0?",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "21",
        "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k",
        "-movflags", "+faststart",
        str(tmp),
    ]
    try:
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
        proc = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=600,
            creationflags=flags,
        )
        if proc.returncode != 0 or not tmp.is_file() or tmp.stat().st_size <= 0:
            lines = (proc.stderr or b"").decode("utf-8", "replace").strip().splitlines()
            reason = lines[-1][:200] if lines else f"ffmpeg 退出码 {proc.returncode}"
            return False, reason
        # 目标若因同名同 hash 已存在且为只读，Windows 下 os.replace 会失败，先去只读位
        try:
            if dst.exists() and not (dst.stat().st_mode & 0o222):
                os.chmod(dst, 0o666)
        except OSError:
            pass
        os.replace(tmp, dst)
        return True, ""
    except Exception as exc:
        return False, str(exc)
    finally:
        try:
            if tmp.exists():
                tmp.unlink()
        except OSError:
            pass


def _rel_to_app(p: Path) -> str:
    """取相对程序目录的路径字符串（不在程序目录内返回空串）。

    ⚠️ 为什么**不能**用 `p.resolve().relative_to(APP_DIR.resolve())`：

    用户为了省 C 盘，很可能把 `library/` 挪到别的盘、再在原位置建一个
    junction（`mklink /J <程序目录>\\library D:\\gameslib`）—— 这是启动器类
    软件的常规做法，而且本项目「整个文件夹拷走就能换机器用」的卖点鼓励用户
    把数据搬来搬去。

    此时 `dst` 是 `APP_DIR\\library\\Game`（字面路径仍在程序目录内），
    但 `resolve()` 会**跟穿 junction** 得到 `D:\\gameslib\\Game`，
    于是 `relative_to(APP_DIR)` 抛 ValueError → 本函数返回空串 →
    卡片存下**空路径**：打不开、点路径行没反应、`paths_exist` 还会跳过空串
    导致它永远不被描红（用户完全没有线索，只能删卡重加）。

    正确做法：**先按字面路径算相对**，只有字面算不出来时（真的在程序目录外）
    再退回 resolve 版本。这样 junction 场景得到正常相对路径，
    真正越界的路径仍然返回空串。
    """
    candidates: list[Path] = []
    # 1) 字面路径（不跟穿 junction / 符号链接）—— junction 场景靠这一条
    try:
        candidates.append(Path(os.path.abspath(str(p))))
    except (OSError, ValueError):
        pass
    # 2) resolve 后的路径 —— 非 junction 的普通场景（也处理 .. 之类的归一化）
    try:
        candidates.append(p.resolve())
    except (OSError, ValueError):
        pass

    app_resolved = None
    try:
        app_resolved = APP_DIR.resolve()
    except OSError:
        pass
    app_abspath = Path(os.path.abspath(str(APP_DIR)))

    for cand in candidates:
        for base in (app_abspath, app_resolved):
            if base is None:
                continue
            try:
                return str(cand.relative_to(base))
            except ValueError:
                continue
    return ""


def _is_within(child: Path, parent: Path) -> bool:
    """child 是否在 parent 里面（含同路径）。用 relative_to 判断，不依赖 3.9+ 的
    Path.is_relative_to，免得把程序的 Python 版本要求悄悄抬上去。"""
    try:
        child.relative_to(parent)
        return True
    except ValueError:
        return False


def _safe_file_name(name: str) -> str:
    """把文件名收敛成 Windows 允许的形式（保留中文，去掉路径分隔符与非法字符）。

    这里**不清洗成纯 ASCII**：library/ 是给用户自己看的目录，
    把「哔哩哔哩.exe」改成「bilibili.exe」只会让人找不到东西。
    中文名在 URL 上由 library_url() 统一做 percent-encode。

    ⚠️ 截断必须**保留扩展名**：
    以前是 `cleaned[:120]` 对整串（含 .exe）直接切。一个名字很长的程序复制进来后
    扩展名可能被切掉 → 卡片变成无扩展名文件 → isExecutablePath() 判成 file 而不是
    program → 点一下不再启动，而是走「打开方式」。而且库目录自己是按扩展名决定
    用什么程序打开的，没了后缀连双击都打不开。
    """
    import re

    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).strip(" .")
    if not cleaned:
        return "file"

    # 拆出扩展名单独拼接，保证后缀一定完整（Windows 文件名上限 255，这里留 120 足够）
    p = Path(cleaned)
    stem, suffix = p.stem, p.suffix
    # 后缀本身异常长时（不是合法扩展名）整体当 stem 处理
    if len(suffix) > 16:
        stem, suffix = cleaned, ""
    keep = max(1, 120 - len(suffix))
    return f"{stem[:keep] or 'file'}{suffix}"


def _unique_dest(base: Path, name: str) -> Path:
    """同名不覆盖：xxx.exe 已存在就变成 xxx (2).exe。

    为什么不覆盖：用户可能两次拖同一个程序进来，
    覆盖会悄悄毁掉之前那份（万一还引用着它）。
    """
    dst = base / name
    if not dst.exists():
        return dst
    stem = dst.stem
    suffix = dst.suffix
    for i in range(2, 1000):
        candidate = base / f"{stem} ({i}){suffix}"
        if not candidate.exists():
            return candidate
    return base / f"{stem} ({int(time.time())}){suffix}"


def _claim_file(base: Path, name: str) -> Path | None:
    """**原子地**认领一个不存在的文件名（同名不覆盖）。

    和 `_claim_dst` 同一个道理，只是目标是文件而不是目录：

    `_unique_dest` 是「先 exists() 判断、再返回名字」，两步之间有窗口期。
    并发时两个线程会拿到同一个名字，都往同一个路径写 → 最后到的赢，
    另一个的副本根本没落地，但两个都返回 ok=True 和同一个 rel
    → 两张卡片指向同一份文件（实测复现）。

    本函数用 `open(..., "xb")`（独占创建）抢名字：谁创建成功谁就拥有它，
    失败就换 `xxx (2).ext` 重试。返回的是**已经建好的空文件**。

    ⚠️ 调用方拿到之后用 `_copy_atomic` 之类的方式填内容；失败清理时只许删
       这个路径（一定是自己创建的）。
    """
    base.mkdir(parents=True, exist_ok=True)
    stem = Path(name).stem
    suffix = Path(name).suffix
    candidates = [name] + [f"{stem} ({i}){suffix}" for i in range(2, 1000)]
    for cand_name in candidates:
        cand = base / cand_name
        try:
            # "xb" = 独占创建，文件已存在就抛 FileExistsError（原子）
            with open(cand, "xb"):
                pass
            return cand
        except FileExistsError:
            continue
        except OSError:
            return None
    fallback = base / f"{stem} ({int(time.time())}){suffix}"
    try:
        with open(fallback, "xb"):
            pass
        return fallback
    except OSError:
        return None


def _claim_dst(base: Path, name: str) -> Path | None:
    """**原子地**认领一个不存在的目标名（同名不覆盖）。

    和 `_unique_dest` 的区别（这是修一个真的丢数据 Bug 引入的）：

    `_unique_dest` 是「先 exists() 判断、再返回名字」，调用方拿到名字之后才真正
    创建文件/目录。**两步之间有窗口期**，pywebview 每个调用一个线程，并发时：

        A: exists(library/Game)=False → 决定用 library/Game
        B: exists(library/Game)=False → 也决定用 library/Game
        A: copy 完成 → ok=True, rel="library\\Game"
        B: copy 撞 WinError 183 → except 里 rmtree(library/Game) → **删掉 A 的成品**
        A 的卡片随后指向一个不存在的路径

    本函数把「判断 + 占位」合成一步：循环 `mkdir(exist_ok=False)`，
    谁 mkdir 成功谁就拥有这个名字，失败就换 `Game (2)` 重试。
    返回的是**已经建好的空目录**（或 None = 试了 1000 个名字都被占）。

    调用方约定：
      - 拿到目录后往里写东西；
      - **失败清理时只许删这个目录**（它一定是自己建的）；
      - `_unique_dest` 仍然保留给「单个文件」的场景（那里用 `_copy_atomic`，
        临时文件名带 pid+线程 id，本来就不会撞）。
    """
    base.mkdir(parents=True, exist_ok=True)
    stem = Path(name).stem
    suffix = Path(name).suffix
    candidates = [name] + [f"{stem} ({i}){suffix}" for i in range(2, 1000)]
    for cand_name in candidates:
        cand = base / cand_name
        try:
            cand.mkdir(parents=True, exist_ok=False)
            return cand
        except FileExistsError:
            continue
        except OSError:
            # 盘满 / 无权限：这时候还没建出任何东西，直接放弃
            return None
    # 极端：1000 个名字都被占，加时间戳兜底
    fallback = base / f"{stem} ({int(time.time())}){suffix}"
    try:
        fallback.mkdir(parents=True, exist_ok=False)
        return fallback
    except OSError:
        return None


def _copy_progress_reset(label: str = "") -> None:
    with _COPY_PROGRESS_LOCK:
        _COPY_PROGRESS.update(
            {
                "active": False,
                "label": label,
                "done_bytes": 0,
                "total_bytes": 0,
                "done_files": 0,
                "total_files": 0,
                "current": "",
                "started_at": time.monotonic(),
                "error": "",
            }
        )


def _copy_progress_finish(error: str = "") -> None:
    with _COPY_PROGRESS_LOCK:
        if error:
            _COPY_PROGRESS["error"] = error
        _COPY_PROGRESS["active"] = False
        _COPY_PROGRESS["current"] = ""


def _copy_progress_begin_file(name: str) -> None:
    """标记「正在复制哪个文件」（批量文件复制时前端要显示文件名）。"""
    with _COPY_PROGRESS_LOCK:
        _COPY_PROGRESS["active"] = True
        _COPY_PROGRESS["current"] = name


def _copy_progress_add_file(size: int) -> None:
    """单个文件复制完成后累计进度。"""
    with _COPY_PROGRESS_LOCK:
        _COPY_PROGRESS["done_files"] = int(_COPY_PROGRESS.get("done_files") or 0) + 1
        _COPY_PROGRESS["done_bytes"] = int(_COPY_PROGRESS.get("done_bytes") or 0) + max(
            0, int(size or 0)
        )


def _copytree_with_progress(
    src: Path, dst: Path, dirs_exist_ok: bool = False, label: str = ""
) -> None:
    """`shutil.copytree`，但把进度写进 `_COPY_PROGRESS` 供前端轮询。

    为什么不用 copytree 的 dirs_exist_ok / ignore 等一堆参数：
    我们要的只是「按文件累计字节数」，用 `copy_function` 钩子最省事 ——
    copytree 每拷一个文件就调一次我们的函数，顺手把累计值更新掉。

    为什么 total 要提前算一遍：
    进度条需要分母。先 walk 一遍统计总字节数是**纯元数据**操作（不读文件内容），
    几万个文件也就几百毫秒，比「拷到一半发现不知道进度到哪了」值得多。
    统计失败（权限等问题）就退化成「只报已拷字节数」，前端显示不确定进度。

    参数 dirs_exist_ok：`_claim_dst` 会先原子地建好空目录，这里要允许写进已存在的目录。
    """
    total_bytes = 0
    total_files = 0
    try:
        for root, _dirs, files in os.walk(src):
            for f in files:
                try:
                    total_bytes += os.path.getsize(os.path.join(root, f))
                    total_files += 1
                except OSError:
                    continue
    except OSError as exc:
        log(f"[文件库] 统计目录体积失败（进度条会不完整）：{exc}")

    with _COPY_PROGRESS_LOCK:
        _COPY_PROGRESS.update(
            {
                "active": True,
                # ⚠️ label 优先用调用方传进来的（批量复制会传 "[2/5] 游戏名"），
                # 没传才退回目录名。以前这里无条件写 src.name，把批量复制
                # 精心拼好的「第几个 / 共几个」前缀**整个覆盖掉** ——
                # 前端 Modal 只能看到目录名，用户排队拷三个大目录时
                # 根本判断不出整体进度到哪了（实测的 Bug）。
                "label": label or src.name,
                "done_bytes": 0,
                "total_bytes": total_bytes,
                "done_files": 0,
                "total_files": total_files,
                "current": "",
                "started_at": time.monotonic(),
                "error": "",
            }
        )

    def _hook(a: str, b: str, **_kwargs) -> str:
        """copytree 的 copy_function 钩子：拷一个文件、记一次进度。

        ⚠️ 返回值必须是目标路径（copytree 会拿它去改 mtime / copystat），
           忘了 return 会让 copytree 报 `TypeError`（踩过类似坑）。
        """
        r = shutil.copy2(a, b)
        try:
            size = os.path.getsize(b)
        except OSError:
            size = 0
        try:
            rel = str(Path(b).relative_to(dst))
        except ValueError:
            rel = Path(b).name
        with _COPY_PROGRESS_LOCK:
            _COPY_PROGRESS["done_bytes"] = int(_COPY_PROGRESS["done_bytes"]) + size
            _COPY_PROGRESS["done_files"] = int(_COPY_PROGRESS["done_files"]) + 1
            _COPY_PROGRESS["current"] = rel
        return r

    shutil.copytree(src, dst, copy_function=_hook, dirs_exist_ok=dirs_exist_ok)


def _copy_atomic(src: Path, dst: Path, on_progress=None) -> None:
    """把 src 复制到 dst：先写临时文件、成功后再原子替换。

    ⚠️ 为什么不能直接 `if not dst.exists(): shutil.copy2(src, dst)`：
    复制大文件时如果中途失败（磁盘满、U 盘拔出、进程被杀），会在 dst 留下
    **半截文件**。下次用户对同一个源再选一次时，`dst.exists()` 为真 → 跳过复制
    → 直接返回成功。结果用户拿到一个坏文件却收到"成功"提示：
    背景视频黑屏、图标破图，而且没有任何途径发现（实测过）。

    这里的做法：
      1. 内容先写到同目录的临时文件（`.part` 后缀）
      2. 校验字节数与源一致（防"写了一半却报成功"）
      3. 用 os.replace 原子替换到目标名
      4. 任何一步失败都清掉临时文件，不让残骸留在目录里

    on_progress：可选，按已写字节数回调（单文件大文件复制进度用）。
    """
    tmp = dst.with_name(f"{dst.name}.{os.getpid()}.{threading.get_ident()}.part")
    try:
        if on_progress is None:
            shutil.copy2(src, tmp)
        else:
            with open(src, "rb") as fsrc, open(tmp, "wb") as fdst:
                while True:
                    chunk = fsrc.read(1024 * 1024)
                    if not chunk:
                        break
                    fdst.write(chunk)
                    on_progress(len(chunk))
                fdst.flush()
                os.fsync(fdst.fileno())
            try:
                shutil.copystat(src, tmp)
            except OSError:
                pass
        expected = src.stat().st_size
        actual = tmp.stat().st_size
        if actual != expected:
            raise OSError(f"复制不完整（期望 {expected} 字节，实际 {actual} 字节）")
        # copy2/copystat 会把源文件的「只读」属性一起带过来：必须清掉，否则落盘后的文件
        # 删除（unlink）和下次覆盖（os.replace 到只读目标）都会抛 PermissionError [WinError 5]。
        try:
            os.chmod(tmp, 0o666)
        except OSError:
            pass
        try:
            if dst.exists() and not (dst.stat().st_mode & 0o222):
                os.chmod(dst, 0o666)
        except OSError:
            pass
        os.replace(tmp, dst)
    finally:
        try:
            if tmp.exists():
                os.chmod(tmp, 0o666)
                tmp.unlink()
        except OSError:
            pass


# 旧版本把背景存在这里，改到根目录后要自动搬过来，否则用户之前上传的壁纸/视频
# 会「凭空消失」（界面上还记着路径，但文件已经不在新目录 → 显示不出来）。
_BG_MIGRATED = False


def _migrate_old_backgrounds(new_dir: Path) -> None:
    """把旧版 %LOCALAPPDATA%\\ZerayUI\\backgrounds 里的文件搬到项目根 backgrounds/。

    只在第一次调用时执行（模块级 _BG_MIGRATED 标记），避免每次请求都扫一遍。
    搬迁失败不影响主流程：文件留在原地，最多是那个背景显示不出来。
    """
    global _BG_MIGRATED
    if _BG_MIGRATED:
        return
    _BG_MIGRATED = True

    try:
        base = os.environ.get("LOCALAPPDATA") or os.environ.get("APPDATA") or ""
        if not base:
            return
        # ⚠️⚠️ 必须用 os.path.join 构造，绝对不能用 Path(base) / "ZerayUI" / "backgrounds"！
        #
        # 「启动-需PY.exe」（PY脚本打包器·模式5）会给 Python 注入 sitecustomize，
        # 它重写了 pathlib.PurePath.__truediv__：当拼接出的路径**不存在**、
        # 而 exe 根目录（PYPACKER_ROOT）存在同名路径时，会**静默改写**成 exe 根目录的路径。
        #
        # %LOCALAPPDATA%\ZerayUI\backgrounds 通常不存在，而 exe 根目录的
        # backgrounds/（用户正在用的目录）存在 → old_dir 被重定向成**用户自己的
        # backgrounds/** → 下面的迁移循环把用户刚上传的背景全部当成
        # 「旧目录的重复项」unlink 掉，再把空目录 rmdir —— 表现为：
        #   源码直启（studio_start.py / Start.cmd）完全正常（无 sitecustomize）。
        # （2026-12-13 实测抓包确认：patch 后 Path(LOCALAPPDATA)/'ZerayUI'/'backgrounds'
        #   直接解析为项目根 backgrounds，文件全灭 + 目录被删。）
        # os.path.join 不走 pathlib，不受该补丁影响。
        old_dir = Path(os.path.join(base, "ZerayUI", "backgrounds"))
        # 双保险：旧目录绝不允许就是当前正在使用的目录（哪怕未来出现新的路径改写）
        try:
            if old_dir.resolve() == Path(new_dir).resolve():
                return
        except OSError:
            return
        if not old_dir.is_dir():
            return
        moved = 0
        for f in old_dir.iterdir():
            if not f.is_file():
                continue
            target = new_dir / f.name
            if target.exists():
                # 新目录已有同名文件：保留新的，删掉旧的重复项
                try:
                    f.unlink()
                except OSError:
                    pass
                continue
            try:
                shutil.move(str(f), str(target))
                moved += 1
            except (OSError, shutil.Error) as exc:
                log(f"[背景] 迁移旧文件失败 {f.name}：{exc}")
        if moved:
            log(f"[背景] 已从旧目录迁移 {moved} 个背景文件到 {new_dir}")
        # 旧目录空了就删掉
        try:
            if not any(old_dir.iterdir()):
                old_dir.rmdir()
        except OSError:
            pass
    except Exception as exc:
        log(f"[背景] 迁移检查异常：{exc}")


# pywebview 的每个 js_api 调用跑在独立线程里（前端可能连续调 get/set），
# 两个线程同时写同一个 .tmp 再 os.replace 会互相踩，这里串行化。
_PREFS_LOCK = threading.Lock()

# 让 WebView2 能正确识别 webp / woff2 等静态资源
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("font/woff", ".woff")
mimetypes.add_type("font/ttf", ".ttf")
mimetypes.add_type("font/otf", ".otf")
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")


# 后端日志固定放项目根：便携版的一部分（整个文件夹拷走，日志也跟着走）。
# 以前放 %LOCALAPPDATA%\ZerayUI\main.log，用户既难找到也不便携；
# ⚠️ 故意不依赖 webview_storage_path()：迁移/取存储目录的过程中也要能记日志，
#    耦合在一起会在启动早期互相递归。
LOG_FILE = APP_DIR / "main.log"

# ---- 开机自启（HKCU Run 键，不依赖第三方库）-------------------------------
_AUTOSTART_RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
_AUTOSTART_VALUE_NAME = "Zeray-CardDock"


def _autostart_command(minimized_start: bool = False) -> str:
    """开机自启要执行的命令行。

    打包成 exe 时 sys.executable 就是程序自己；源码运行时优先用 pythonw.exe
    （登录后拉起不弹黑框），没有就退回当前解释器，并带上 studio_start.py。
    minimized_start=True 时追加 --autostart，启动后直接收进托盘。
    """
    if getattr(sys, "frozen", False):
        base = f'"{sys.executable}"'
    else:
        launcher = APP_DIR / "studio_start.py"
        exe = Path(sys.executable)
        pythonw = exe.with_name("pythonw.exe")
        if pythonw.is_file():
            exe = pythonw
        base = f'"{exe}" "{launcher}"'
    return f"{base} --autostart" if minimized_start else base


def read_autostart_command() -> str | None:
    """读 Run 键里的自启命令；未开启 / 非 Windows 返回 None。"""
    if os.name != "nt":
        return None
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _AUTOSTART_RUN_KEY) as key:
            value, _kind = winreg.QueryValueEx(key, _AUTOSTART_VALUE_NAME)
        return value if isinstance(value, str) and value.strip() else None
    except OSError:
        return None


def write_autostart(enable: bool, command: str) -> bool:
    """写入 / 删除自启项，返回是否成功。"""
    if os.name != "nt":
        return False
    try:
        import winreg

        with winreg.OpenKey(
            winreg.HKEY_CURRENT_USER, _AUTOSTART_RUN_KEY, 0, winreg.KEY_SET_VALUE
        ) as key:
            if enable:
                winreg.SetValueEx(key, _AUTOSTART_VALUE_NAME, 0, winreg.REG_SZ, command)
            else:
                try:
                    winreg.DeleteValue(key, _AUTOSTART_VALUE_NAME)
                except FileNotFoundError:
                    pass
        return True
    except OSError as exc:
        log(f"[自启] 写入开机自启失败：{exc}")
        return False


_LOG_LOCK = threading.RLock()


def log(msg: str) -> None:
    """打印日志，同时追加到项目根 main.log。

    为什么要落文件：窗口启动后 stdout 就看不到了（双击启动时连控制台都没有），
    用户报「点了没反应」这类问题时，唯一能定位的依据就是后端有没有收到调用。
    日志按大小滚动（超过 1MB 截断重来），避免无限增长。加锁防多线程并发滚动互相覆盖。
    """
    print(msg, flush=True)
    try:
        with _LOG_LOCK:
            # 简单滚动：超过 1MB 就只保留最近的部分
            if LOG_FILE.exists() and LOG_FILE.stat().st_size > 1024 * 1024:
                tail = LOG_FILE.read_text(encoding="utf-8", errors="replace")[-200_000:]
                LOG_FILE.write_text(tail, encoding="utf-8")
            with LOG_FILE.open("a", encoding="utf-8") as f:
                f.write(time.strftime("[%Y-%m-%d %H:%M:%S] ") + msg + "\n")
    except Exception:
        # 写日志失败绝不能影响主流程
        pass


def _port_has_listener(port: int) -> bool:
    """127.0.0.1:port 上是否真有程序在监听。

    不能拿「直接 bind 能不能成功」当判断：Windows 上，上一次运行关闭后残留的
    TIME_WAIT 连接也会让不带 SO_REUSEADDR 的 bind 失败，而真正启动静态服务的
    _ThreadingHTTPServer 开了 allow_reuse_address 可以正常绑定 —— 这就是以前
    每次重启都误报「固定端口 5200 被占用」、白等 8 秒后换成随机端口的根源。
    只有连接确实能建立，才说明有别的实例/程序在监听这个端口。
    """
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.3):
            return True
    except OSError:
        return False


def _is_addr_in_use(exc: OSError) -> bool:
    """bind 失败是不是「端口已被占用 / 处于 TIME_WAIT」这一类（可等待重试）。"""
    winerr = getattr(exc, "winerror", None)
    return winerr == 10048 or exc.errno in (98, 48, 10048)


def pick_free_port(preferred: int | None = None, wait_seconds: float = 8.0) -> int:
    """向系统申请一个空闲端口，避免与其它程序冲突。

    preferred 不为空时优先用它。为什么需要固定端口：
    浏览器把 localStorage / IndexedDB 按 **origin（含端口）** 隔离，
    而前端把主题、语言、关闭行为等设置全存在 localStorage。
    以前每次启动都随机取端口，origin 每次都变 → 上次存的设置这次一律读不到，
    表现就是「设置每次重启都被重置」。所以这里优先固定端口，
    只有该端口被占用（比如开了两个实例）时才退回随机端口。

    ⚠️ 为什么被占用时要**等一会儿**再放弃：
    「一键提权」是先用 runas 拉起管理员实例、1.2 秒后才关掉自己，这中间
    旧实例还占着端口。新实例立刻抢不到就退回随机端口 → origin 一变，
    主题/壁纸/问候语全部读不到（用户实测踩过）。旧实例退出只要 1~2 秒，
    所以这里先等几秒（每 0.2 秒试一次），等到就继续用固定端口。
    真被别的程序长期占用时，等满 wait_seconds 后才退回随机端口。
    """
    if preferred:
        deadline = time.monotonic() + max(0.0, wait_seconds)
        complained = False
        while True:
            free = False
            bind_err: OSError | None = None
            # 先直接试绑（不带 SO_REUSEADDR）：正常情况下端口空闲，这一步就成功。
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                try:
                    s.bind(("127.0.0.1", preferred))
                    free = True
                except OSError as exc:
                    bind_err = exc
            if bind_err is None:
                free = True
            elif _is_addr_in_use(bind_err):
                # bind 失败不一定是真有程序占用：Windows 上上次运行残留的
                # TIME_WAIT 连接也会让 bind 失败，但真正的 HTTPServer 带
                # allow_reuse_address 能正常绑定。用连接探测确认是否真有监听者。
                # （不要用 SO_REUSEADDR 试绑：Windows 上它会绕过正在监听的
                #   端口，把真占用误判成空闲。）
                free = not _port_has_listener(preferred)
            else:
                # 比如 Hyper-V / WSL 保留端口段（WinError 10013）：等待也不会好，
                # 直接退回随机端口，不能把它当成空闲交给 start_static_server 去崩。
                log(f"[信息] 固定端口 {preferred} 无法绑定（{bind_err}），改用随机端口")
                break
            if free:
                if complained:
                    log(f"[信息] 端口 {preferred} 已释放，继续使用固定端口（设置不会丢）")
                return int(preferred)
            if time.monotonic() >= deadline:
                break
            if not complained:
                complained = True
                log(f"[信息] 固定端口 {preferred} 被占用，先等上一个实例退出…")
            time.sleep(0.2)
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


# 新实例双击启动时通知已有实例唤出窗口的回调（main() 里绑定到 Api 实例）
_ON_ACTIVATE_REQUEST = None


def _try_activate_running_instance(port: int) -> bool:
    """若固定端口上跑的是本程序的已有实例，请它把主窗口唤到前台。

    只有收到约定的 token 才返回 True：如果 5200 端口只是被其它无关软件占用，
    会返回 404 / SPA 页面 / 非约定内容，返回 False 让调用方走原来的换随机端口逻辑。
    """
    import urllib.request

    try:
        req = urllib.request.Request(f"http://127.0.0.1:{port}/__zeray_activate", method="GET")
        with urllib.request.urlopen(req, timeout=3) as resp:
            body = resp.read(256).decode("utf-8", errors="ignore")
        return "zeray-activated-ok" in body
    except Exception as exc:
        log(f"[实例] 尝试唤醒已有实例失败（将按原流程换端口）：{type(exc).__name__}: {exc}")
        return False


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    """静默的静态文件处理器 + SPA 回退。

    为什么要 SPA 回退：
    前端用的是 BrowserRouter，`/settings` 是前端路由，磁盘上并没有对应文件。
    若不回退，直接访问或刷新这个地址会 404 白屏。
    规则：只对「不是文件、也没有扩展名」的 GET 请求回退到 index.html。

    另外负责两条**不在 dist/ 里**的资源路由：
      /user-backgrounds/*  → 项目根 backgrounds/（用户上传的壁纸/视频）
      /user-icons/*        → 项目根 icons/（快捷方式图标）
    它们不经 dist/，靠这两条路由才能被 <img>/<video> 加载。
    """

    # 每个请求独立的待发送文件（在 _try_spa_fallback 里设置）
    _bg_serve_path: str | None = None

    def log_message(self, fmt: str, *args) -> None:  # noqa: D401
        pass

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store, must-revalidate")
        super().end_headers()

    def _try_spa_fallback(self) -> bool:
        """把前端路由请求改写为 index.html，交给后面默认的静态处理。

        注意返回值语义：**只有真的「需要提前结束请求」时才返回 True**。
        本函数靠改写 `self.path` 生效，改写完必须返回 False，让调用方继续
        `super().do_GET()` 去把 index.html 读出来发出去。
        如果这里改成 return True，调用方会直接 return，什么都不发 → 白屏。
        """
        from urllib.parse import unquote, urlparse

        raw_path = urlparse(self.path).path
        path = unquote(raw_path)

        # ── /workshop-wallpapers?path=... 只读提供 Wallpaper Engine 工坊视频壁纸 ──
        # 不复制用户文件，直接复用 Steam 工坊原文件；严格校验必须位于工坊 431960 目录内。
        if path == "/workshop-wallpapers":
            from urllib.parse import parse_qs

            target_raw = (parse_qs(urlparse(self.path).query).get("path") or [""])[0]
            target = _resolve_workshop_wallpaper_file(target_raw)
            if target is None:
                self.send_error(404)
                return True
            self._bg_serve_path = str(target)
            return False

        # ── /user-audio/* 映射到程序根 audio/（候选音乐）──
        # 支持 Range 请求（由 _serve_background_file 统一发送），<audio> 可正常拖动进度。
        if path.startswith("/user-audio/"):
            rel = path[len("/user-audio/") :]
            target = _resolve_audio_file(rel)
            if target is None:
                self.send_error(404)
                return True
            self._bg_serve_path = str(target)
            return False

        # ── /user-wallpapers/* 映射到项目根 wallpapers/（已下载进程序的工坊壁纸）──
        # 与 /user-backgrounds、/user-audio 同理：单独前缀，防目录穿越，支持 Range。
        if path.startswith("/user-wallpapers/"):
            rel = path[len("/user-wallpapers/") :]
            target = _resolve_downloaded_wallpaper_file(rel)
            if target is None:
                self.send_error(404)
                return True
            self._bg_serve_path = str(target)
            return False

        # ── /user-backgrounds/* 映射到程序数据目录里的用户上传背景 ──
        # ⚠️ 前缀必须和 public/backgrounds 区分开！
        # 预设壁纸的 URL 是 `/backgrounds/preset1.webp`（来自 dist/backgrounds/），
        # 早期这里用 `/backgrounds/` 做前缀，把预设壁纸也劫持到了用户目录，
        # 结果 4 张预设全部 404 破图（踩过）。用户上传的走 /user-backgrounds/。
        if path.startswith("/user-backgrounds/"):
            rel = path[len("/user-backgrounds/") :]
            bg_dir = _user_backgrounds_dir().resolve()
            try:
                target = (bg_dir / rel).resolve()
            except OSError:
                self.send_error(404)
                return True
            # 防目录穿越：必须严格在 backgrounds/ 内
            if target != bg_dir and bg_dir not in target.parents:
                log(f"[背景] 拒绝越界请求：{target}")
                self.send_error(404)
                return True
            if not target.is_file():
                self.send_error(404)
                return True
            # 不改写 self.path：直接把绝对路径交给 _serve_background_file 发送。
            # （早期这里写过 self.path = "/@bg/" + rel，但那个路径根本不存在，
            #   只会让后来的人以为有个 @bg 目录，已删掉。）
            self._bg_serve_path = str(target)
            return False

        # 根路径交给默认处理（会返回 index.html）
        if path in ("/", ""):
            return False

        # ── /user-icons/* 映射到项目根 icons/（快捷方式图标）──
        # 与上面的 /user-backgrounds/ 完全同理：文件不在 dist/ 里，
        # 必须靠这条路由才能被 <img> 加载。前缀故意和 /backgrounds/ 分开，
        # 否则会劫持随程序分发的静态资源（踩过一次，见 §23）。
        if path.startswith("/user-icons/"):
            rel = path[len("/user-icons/") :]
            icon_dir = _user_icons_dir().resolve()
            try:
                target = (icon_dir / rel).resolve()
            except OSError:
                self.send_error(404)
                return True
            if target != icon_dir and icon_dir not in target.parents:
                log(f"[图标] 拒绝越界请求：{target}")
                self.send_error(404)
                return True
            if not target.is_file():
                self.send_error(404)
                return True
            # 复用同一个发送逻辑（图标很小，但共用一套代码少一处 bug）
            self._bg_serve_path = str(target)
            return False

        # ── /user-library/* 映射到项目根 library/（随程序走的文件库）──
        # 内置查看器要 <img>/<video> 直接加载图片视频，就必须有这条路由：
        # 浏览器不允许 file:// 读本地文件，只能由本地 HTTP 服务发出去。
        if path.startswith("/user-library/"):
            rel = path[len("/user-library/") :]
            lib_dir = _user_library_dir().resolve()
            try:
                target = (lib_dir / rel).resolve()
            except OSError:
                self.send_error(404)
                return True
            if target != lib_dir and lib_dir not in target.parents:
                log(f"[文件库] 拒绝越界请求：{target}")
                self.send_error(404)
                return True
            if not target.is_file():
                self.send_error(404)
                return True
            self._bg_serve_path = str(target)
            return False

        # ── /user-thumbs/* 映射到项目根 thumbnails/（卡片缩略图缓存）──
        # 与 /user-icons/ 同理：缩略图在运行时生成，不在 dist/ 里，
        # 必须靠这条路由才能被 <img> 加载。前缀再单独一个，避免和
        # /backgrounds、/user-backgrounds、/user-icons、/user-library 撞。
        if path.startswith("/user-thumbs/"):
            rel = path[len("/user-thumbs/") :]
            thumb_dir = thumbnails_dir().resolve()
            try:
                target = (thumb_dir / rel).resolve()
            except OSError:
                self.send_error(404)
                return True
            if target != thumb_dir and thumb_dir not in target.parents:
                log(f"[缩略图] 拒绝越界请求：{target}")
                self.send_error(404)
                return True
            if not target.is_file():
                self.send_error(404)
                return True
            self._bg_serve_path = str(target)
            return False

        # 带扩展名的按静态资源处理（找不到就让它 404，便于发现缺资源）
        last = path.rsplit("/", 1)[-1]
        if "." in last:
            return False

        # 真实存在的文件/目录也走默认处理
        target = Path(self.directory) / path.lstrip("/")
        if target.exists():
            return False

        # 其余一律回退到 index.html，由前端路由接管（改写路径，返回 False）
        self.path = "/index.html"
        return False

    def do_GET(self) -> None:  # noqa: N802
        self._bg_serve_path = None
        # 单实例唤醒内部接口：已有实例收到后把主窗口切到前台，新实例收到 token 后直接退出
        if self.path.split("?", 1)[0] == "/__zeray_activate":
            cb = _ON_ACTIVATE_REQUEST
            if cb is not None:
                try:
                    threading.Thread(target=cb, name="activate-existing", daemon=True).start()
                except Exception:
                    pass
            body = b"zeray-activated-ok"
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return
        try:
            if self._try_spa_fallback():
                return
            if self._bg_serve_path:
                self._serve_background_file(self._bg_serve_path)
                return
            super().do_GET()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            # 用户关窗口 / 刷新 / 切走页面时浏览器会直接断开连接，
            # 服务端写响应就会抛这几个异常。这是**完全正常**的客户端行为，
            # 不吞掉的话每次关窗都会在日志里刷一大段 traceback（实测过）。
            pass
        except Exception as exc:
            # 其它异常也别让 socketserver 打整页 traceback 把日志淹了
            log(f"[静态服务] 请求处理异常：{type(exc).__name__}: {exc}")

    def do_HEAD(self) -> None:  # noqa: N802
        self._bg_serve_path = None
        try:
            if self._try_spa_fallback():
                return
            if self._bg_serve_path:
                self._serve_background_file(self._bg_serve_path, head_only=True)
                return
            super().do_HEAD()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        except Exception as exc:
            log(f"[静态服务] HEAD 处理异常：{type(exc).__name__}: {exc}")

    def _serve_background_file(self, file_path: str, head_only: bool = False) -> None:
        """把 backgrounds/ 下的文件发出去（支持 Range，让 <video> 能拖动进度）。"""
        p = Path(file_path)
        try:
            size = p.stat().st_size
        except OSError:
            self.send_error(404)
            return

        ctype = mimetypes.guess_type(p.name)[0] or "application/octet-stream"
        range_header = self.headers.get("Range")

        try:
            if range_header and range_header.startswith("bytes="):
                spec = range_header[len("bytes=") :].split(",")[0].strip()
                start_s, _, end_s = spec.partition("-")

                # ⚠️ RFC 7233 的三种形式必须分开处理：
                #   bytes=100-200   → 从 100 到 200
                #   bytes=100-      → 从 100 到末尾
                #   bytes=-100      → **最后 100 字节**（后缀区间！）
                # 早期实现把 `bytes=-100` 也当成 `start=0, end=100`，
                # 返回的是文件**开头**的字节却声明成别的区间 ——
                # HTML5 <video> 读 MP4 尾部 moov、拖进度条时常发这种请求，
                # 拿到错误数据就会花屏/卡住。
                try:
                    if not start_s and end_s:
                        # 后缀区间：最后 N 字节
                        suffix_len = max(0, int(end_s))
                        if suffix_len == 0:
                            # 非法的 bytes=-0：按规范忽略 Range，回整文件
                            start, end = 0, size - 1
                        else:
                            start = max(0, size - suffix_len)
                            end = size - 1
                    else:
                        start = int(start_s) if start_s else 0
                        end = int(end_s) if end_s else size - 1
                except ValueError:
                    # ⚠️ 非法的 Range（bytes=abc / 1-2-3 / -abc）：按 RFC 7233 忽略
                    #    Range 头，回完整文件 200。以前 int() 抛 ValueError 一路冒到
                    #    do_GET/do_HEAD 的兜底 except，只写日志不发响应，客户端连接
                    #    被直接断开（实测 RemoteDisconnected），视频背景拖进度条直接卡死。
                    range_header = None

                if range_header is not None:
                    # 超出末尾的区间按规范回 416（早期会错报 206 + 1 字节）
                    if start >= size or start < 0 or end < start:
                        self.send_response(416)
                        self.send_header("Content-Range", f"bytes */{size}")
                        self.send_header("Content-Length", "0")
                        self.end_headers()
                        return

                    start = max(0, min(start, size - 1))
                    end = max(start, min(end, size - 1))
                    length = end - start + 1

                    self.send_response(206)
                    self.send_header("Content-Type", ctype)
                    self.send_header("Accept-Ranges", "bytes")
                    self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
                    self.send_header("Content-Length", str(length))
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    if head_only:
                        return
                    with p.open("rb") as f:
                        f.seek(start)
                        remaining = length
                        while remaining > 0:
                            chunk = f.read(min(256 * 1024, remaining))
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                            remaining -= len(chunk)
                    return

            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(size))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if head_only:
                return
            with p.open("rb") as f:
                while True:
                    chunk = f.read(256 * 1024)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            # 浏览器切页/切壁纸/关窗口时会主动中断 Range 请求，这是**正常行为**。
            # 10053 (ConnectionAbortedError) 必须一起捕获，否则会落到下面的
            # `except OSError` 分支打一堆错误日志（之前就漏了它，日志里刷屏）。
            pass
        except OSError as exc:
            # 其它 OSError 才可能真有问题（磁盘读失败等）
            errno_val = getattr(exc, "errno", None)
            if errno_val in (10053, 10054, 10058, 32, 104, 103):
                # 这些都是"连接被对端关闭"类，正常
                pass
            else:
                log(f"[背景] 发送文件失败：{exc}")


class _ThreadingHTTPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    """多线程 HTTP 服务。

    ⚠️ 必须多线程，不能用裸 TCPServer！
    裸 TCPServer 是**串行**的：一次只处理一个请求，处理完才接下一个。
    视频背景播放时浏览器会持续发 Range 请求拉流，一个 90MB 视频会把处理线程
    占住几十秒，期间**所有**其它请求（CSS/JS/图片/API）全部排队阻塞 ——
    表现就是"视频播着播着整个界面卡死不动"（实测踩过）。

    ⚠️⚠️ `request_queue_size` 必须调大（默认只有 5）！
    4K 视频播放时浏览器会同时发起多个 Range 请求（前后预读、seek 预取等），
    加上前端资源请求，**待处理连接很容易超过 5 个**。
    队列一满，OS 直接拒绝新连接 → 视频数据流被打断 →
    画面卡在最后一帧不动（日志里表现为刷屏的 WinError 10053）。
    调到 128 留足余量。

    allow_reuse_address：关掉再启动时端口可能还在 TIME_WAIT，不复用会 bind 失败。
    daemon_threads：主程序退出时别等这些线程。
    """

    allow_reuse_address = True
    daemon_threads = True
    # 默认 5 太小，4K 视频并发 Range 请求会被拒（详见类说明）
    request_queue_size = 128


def start_static_server(root: Path, port: int) -> socketserver.TCPServer:
    """在后台线程启动静态文件服务器（多线程，见 _ThreadingHTTPServer 的说明）。"""
    handler = functools.partial(QuietHandler, directory=str(root))
    httpd = _ThreadingHTTPServer(("127.0.0.1", port), handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd



# 数据文件读取时的编码尝试顺序。
# utf-8-sig 放最前（能吃掉 BOM），然后纯 utf-8，再 GBK（中文老记事本），
# 最后 UTF-16 变体（PowerShell 的 `>` 重定向默认写 UTF-16LE）。
_DATA_ENCODINGS: tuple = ("utf-8-sig", "utf-8", "gbk", "utf-16", "utf-16-le", "utf-16-be")


def _read_text_tolerant_impl(path: Path, encodings=None) -> tuple:
    """按多种编码尝试读文本，返回 (内容, 实际用的编码)；全失败抛 UnicodeDecodeError。

    ⚠️ 单靠「能 decode 成功」不足以判断编码对：UTF-16LE 的字节里常混着
    ASCII 的 0x00，用 utf-8 也能"成功"解出一串带 NUL 的垃圾。
    所以额外要求：解出来的文本**不能含 NUL 字符**，且**必须能当 JSON 解析**。

    为什么要有这个模块级版本：
    `read_window_prefs()` 是模块级函数，而 `窗口设置.json` 同样在项目根、
    同样允许用户记事本手改。它以前直接 read_text(encoding="utf-8")，
    被另存成带 BOM / ANSI(GBK) / UTF-16 后就读不出来，
    `get_close_behavior()` 拿到 None → 回落 "ask" →
    用户设的「直接退出 / 最小化到托盘」静默失效。
    """
    raw = path.read_bytes()
    if not raw:
        return "", "utf-8"

    encs = encodings if encodings is not None else _DATA_ENCODINGS
    fallback = None
    for enc in encs:
        try:
            text = raw.decode(enc)
        except (UnicodeDecodeError, LookupError):
            continue
        # 剥掉可能残留的 BOM
        if text.startswith("﻿"):
            text = text.lstrip("﻿")
        # 解出 NUL 说明编码选错了（典型：UTF-16LE 被当成 utf-8）
        if "\x00" in text:
            continue
        try:
            json.loads(text)
            return text, enc
        except (json.JSONDecodeError, ValueError):
            if fallback is None:
                fallback = (text, enc)
            continue

    if fallback is not None:
        return fallback
    raise UnicodeDecodeError("utf-8", raw, 0, min(1, len(raw)), "无法用任何已知编码解码")



def read_window_prefs() -> dict:
    """读取前端保存的窗口偏好（目前只有关闭行为）。

    必须保证**永远返回 dict**：文件里是合法 JSON 但顶层不是对象（被别的工具
    改过、被旧版本写坏、用户手改）时，json.loads 会返回 list/str/int/None，
    调用方一 .get() 就抛 AttributeError。close() 里就是这个调用点 ——
    点窗口关闭按钮直接抛异常，窗口关不掉（最小化/退出设置也读不到）。
    """
    try:
        if WINDOW_PREFS_FILE.exists():
            # ⚠️ 必须走多编码容错，不能直接 read_text(encoding="utf-8")。
            #
            # 这个文件和 程序列表.json / 设置.json 一样在**项目根目录**，
            # 使用说明里也写了「记事本可打开、可手改」。而记事本另存会写成
            #   「UTF-8」→ 带 BOM、 「ANSI」→ GBK、PowerShell `>` → UTF-16LE
            # 三种都不是纯 UTF-8，直接读全部抛异常 → 落到下面的 except → 返回 {} →
            # get_close_behavior() 拿到 None → 回落 "ask" →
            # 用户设的「直接退出 / 最小化到托盘」**静默失效**，点关闭变成弹确认框。
            #
            # 实测：同一份 {"close_behavior":"close"} 用 4 种编码写入，
            # 只有「UTF-8 无 BOM」能读出 'close'，其余三种全是 'ask'。
            # 而 程序列表.json / 设置.json 走 _read_text_tolerant，4 种编码都正常。
            text, _enc = _read_text_tolerant_impl(WINDOW_PREFS_FILE)
            data = json.loads(text) if text and text.strip() else {}
            if isinstance(data, dict):
                return data
            log("[窗口] 窗口设置.json 顶层不是对象，已忽略并回退默认值")
    except Exception as exc:
        log(f"[窗口] 读取窗口偏好失败（回退默认值）：{exc}")
    return {}


def write_window_prefs(prefs: dict) -> bool:
    """写入窗口偏好，返回是否真的写成功。

    必须把失败回报给调用方：以前这里 `except Exception: pass`，
    set_close_behavior 又无条件 return True，于是文件写不进去（只读/被占用/
    磁盘满）时前端照样提示「已保存」，而 close() 读到的还是旧值 ——
    用户设的「最小化到托盘 / 直接退出」静默不生效。

    另外必须**原子写**：以前直接 write_text，它会先把文件截成 0 字节再写，
    这中间进程被杀/断电（用户点完设置立刻关程序正是高发时机），磁盘上就留下
    空文件或半个 JSON。下次启动读取失败 → 关闭行为回退 ask，
    用户明明设过「直接退出」却被弹框问。
    做法：先写同目录临时文件并 fsync，再用 os.replace 原子替换。
    """
    # 临时名带 pid + 线程 id：_PREFS_LOCK 只是进程内锁，跨进程多实例并发写时
    # 固定 .tmp 会互相截断/覆盖内容，或一方 replace 后另一方找不到 .tmp。
    tmp_file = WINDOW_PREFS_FILE.with_name(
        f"{WINDOW_PREFS_FILE.name}.{os.getpid()}.{threading.get_ident()}.tmp"
    )
    try:
        text = json.dumps(prefs, ensure_ascii=False, indent=2)
    except (TypeError, ValueError) as exc:
        log(f"[窗口] 窗口偏好无法序列化：{exc}")
        return False
    with _PREFS_LOCK:
        try:
            with open(tmp_file, "w", encoding="utf-8", newline="\n") as f:
                f.write(text)
                f.flush()
                os.fsync(f.fileno())
            # Windows 上另一个进程正在读目标文件时 os.replace 可能抛 WinError 5/32，短重试几次
            last_exc: OSError | None = None
            for attempt in range(6):
                try:
                    os.replace(tmp_file, WINDOW_PREFS_FILE)  # 原子替换：磁盘上只有旧内容或新内容
                    last_exc = None
                    break
                except OSError as exc:
                    last_exc = exc
                    time.sleep(0.05 * (attempt + 1))
            if last_exc is not None:
                raise last_exc
            return True
        except OSError as exc:
            log(f"[窗口] 保存窗口偏好失败：{exc}")
            try:
                tmp_file.unlink(missing_ok=True)
            except OSError:
                pass
            return False


# ── 全局热键（设置 → 高级）─────────────────────────────────────────────
# 只支持一个动作：唤出 / 隐藏主窗口；可同时绑定多个组合键（防止某个组合被
# 系统或其它软件吞掉）。每个组合最多 3 个键（含修饰键），且必须有修饰键。
# 注册走 Win32 RegisterHotKey + 独立线程消息循环（WM_HOTKEY 投递到注册线程）。
_HK_SUSPENDED = False
_HK_MOD_ALT = 0x0001
_HK_MOD_CONTROL = 0x0002
_HK_MOD_SHIFT = 0x0004
_HK_MOD_WIN = 0x0008
_HK_MOD_NOREPEAT = 0x4000
_HK_WM_HOTKEY = 0x0312
_HK_WM_QUIT = 0x0012

_HK_MOD_ALIASES = {
    "ctrl": _HK_MOD_CONTROL,
    "control": _HK_MOD_CONTROL,
    "alt": _HK_MOD_ALT,
    "shift": _HK_MOD_SHIFT,
    "win": _HK_MOD_WIN,
    "meta": _HK_MOD_WIN,
    "super": _HK_MOD_WIN,
}
_HK_MOD_ORDER = (
    ("Ctrl", _HK_MOD_CONTROL),
    ("Alt", _HK_MOD_ALT),
    ("Shift", _HK_MOD_SHIFT),
    ("Win", _HK_MOD_WIN),
)
_HK_NAMED_KEYS = {
    "space": (0x20, "Space"),
    "tab": (0x09, "Tab"),
    "enter": (0x0D, "Enter"),
    "esc": (0x1B, "Esc"),
    "escape": (0x1B, "Esc"),
    "backspace": (0x08, "Backspace"),
    "delete": (0x2E, "Delete"),
    "del": (0x2E, "Delete"),
    "insert": (0x2D, "Insert"),
    "ins": (0x2D, "Insert"),
    "home": (0x24, "Home"),
    "end": (0x23, "End"),
    "pageup": (0x21, "PageUp"),
    "pagedown": (0x22, "PageDown"),
    "left": (0x25, "Left"),
    "arrowleft": (0x25, "Left"),
    "up": (0x26, "Up"),
    "arrowup": (0x26, "Up"),
    "right": (0x27, "Right"),
    "arrowright": (0x27, "Right"),
    "down": (0x28, "Down"),
    "arrowdown": (0x28, "Down"),
}


def parse_global_hotkey(combo):
    """「Ctrl+Alt+Z」→ (modifiers, vk, 规范化文本)；非法返回 None。

    规则：最多 3 个键（含修饰键）、必须有修饰键、且只有一个主键（字母 / 数字 /
    F1~F24 / 常用功能键）。纯单键不允许，避免把用户打字全局吞掉。
    """
    if not isinstance(combo, str):
        return None
    raw = combo.strip()
    if not raw or len(raw) > 60:
        return None
    parts = [p.strip() for p in raw.split("+") if p.strip()]
    if not parts or len(parts) > 3:
        return None
    mods = 0
    keys = []
    for part in parts:
        low = part.lower()
        if low in _HK_MOD_ALIASES:
            mods |= _HK_MOD_ALIASES[low]
        else:
            keys.append(part)
    if mods == 0 or len(keys) != 1:
        return None
    if bin(mods).count("1") + 1 > 3:
        return None
    key = keys[0]
    vk = None
    canonical_key = None
    if len(key) == 1:
        ch = key.upper()
        if "A" <= ch <= "Z" or "0" <= ch <= "9":
            vk = ord(ch)
            canonical_key = ch
    elif key.lower() in _HK_NAMED_KEYS:
        vk, canonical_key = _HK_NAMED_KEYS[key.lower()]
    elif key.upper().startswith("F") and key[1:].isdigit():
        n = int(key[1:])
        if 1 <= n <= 24:
            vk = 0x70 + (n - 1)
            canonical_key = f"F{n}"
    if vk is None or canonical_key is None:
        return None
    names = [name for name, bit in _HK_MOD_ORDER if mods & bit]
    return mods, vk, "+".join(names + [canonical_key])


class Api:
    """暴露给前端 JS 的窗口控制接口。

    前端调用方式：window.pywebview.api.minimize() / toggle_maximize() / close()

    注意：pywebview 的 Window 没有 is_maximized()，
    因此最大化状态由 Python 侧自行记录（_maximized 标志），
    并同时参考窗口尺寸是否等于屏幕尺寸做兜底。
    """

    def studio_action(self, action, arg=None):
        try:
            return {"ok":True, **studio.dispatch(self, action, arg)}
        except Exception as exc:
            return {"ok":False, "message":str(exc)}

    def scan_organizer(self, paths=None):
        return self._organizer.scan(paths)

    def collect_organizer(self, tasks=None):
        return self._organizer.collect(tasks)

    def organizer_progress(self):
        return self._organizer.progress.copy()

    def __init__(self, window=None):
        self._organizer = organizer.Organizer(_user_library_dir, _claim_dst, _claim_file,
                                               _copy_atomic, _rel_to_app)
        self._window = window
        self._maximized = False
        self._always_on_top = False
        # 退出流程：_exit_confirmed 用来放行真正销毁窗口；
        # _exit_dialog_open 防止连续点关闭时重复弹前端确认框。
        self._exit_confirmed = False
        self._exit_dialog_open = False
        # 托盘图标（WinForms NotifyIcon）。None = 创建失败/未创建，
        # 此时「最小化到托盘」退化成普通最小化，避免窗口藏起来找不回。
        self._tray = None
        self._tray_ready = False
        # 托盘右键菜单是「打开时现画」的无边框窗口，这里只留当前打开的那份引用，
        # 退出 / 销毁时一起关掉。
        self._tray_menu = None
        self._icon_handles: list[int] = []
        # 拖动：后台线程 + 起点（光标 x/y、窗口 x/y）
        self._drag_thread: threading.Thread | None = None
        self._drag_origin: tuple[int, int, int, int] | None = None
        # 开机自启带 --autostart 时，原生初始化完成后直接收进托盘
        self._start_minimized = False
        # 全局热键（设置 → 高级）：当前绑定、每个组合的注册结果、监听线程
        self._studio_bindings=[]
        self._hotkey_lock = threading.Lock()
        self._hotkey_thread: threading.Thread | None = None
        self._hotkey_thread_id: int | None = None
        self._hotkey_combos: list[str] = []
        self._hotkey_results: list[dict] = []
        # 已下载工坊壁纸：后台下载任务表（job_id → 状态/进度），前端轮询进度
        self._wallpaper_jobs: dict[str, dict] = {}
        self._wallpaper_jobs_lock = threading.Lock()
        # 优化：视频压缩任务表（同一时间只跑一个 ffmpeg 任务）+ 探测缓存
        self._compress_jobs: dict[str, dict] = {}
        self._compress_lock = threading.Lock()
        self._compress_active_job: str = ""
        self._video_probe_cache: dict = {}
        # 程序名（任务栏 / 托盘显示）：空 = 用默认 APP_TITLE
        self._app_display_name: str = ""
        # 托盘右键菜单配置（前端推送的已解析条目：打开/退出文案 + 收藏/最近/自定义入口各前 3 条）
        self._tray_menu_config: dict | None = None
        # 全屏（铺满整屏含任务栏）
        self._fullscreen: bool = False
        self._fullscreen_prev_rect: tuple[int, int, int, int] | None = None
        self._fullscreen_prev_style: int | None = None
        self._fullscreen_prev_maximized: bool = False

    # ---- 设置 / 程序列表持久化：存到项目根目录，不进 localStorage ----------------
    # 为什么要放在根目录：
    #   localStorage 存在 WebView2 的数据目录里（项目根 .webview_data\EBWebView\...），
    #   那是个多层嵌套的 leveldb 二进制文件，用户既看不见也搬不走；
    #   而「设置」和「我的程序」是用户最想自己掌控的数据 —— 放在项目根目录就能
    #   直接看、直接备份、直接拷到另一台机器。
    #   现在这些 JSON 文件是**权威存储**，localStorage 只留一份镜像做首帧加速。
    def _data_file(self, name: str) -> Path:
        """项目根下的数据文件路径（只允许固定的几个名字，防路径穿越）。"""
        allowed = {
            "settings": APP_DIR / "设置.json",
            # 首页程序启动器：分页 + 每个分页里的快捷方式
            "launchers": APP_DIR / "程序列表.json",
        }
        return allowed[name]

    # ── 数据文件读取的关键容错（务必看完再改）─────────────────────────
    # 用户被明确告知「这两个 JSON 能用记事本打开、手改」（见 使用说明.md）。
    # 一旦他们用记事本 / PowerShell 5.1 另存过，编码就可能变成：
    #   ① ANSI(GBK)         —— 中文系统记事本的默认「ANSI」
    #   ② UTF-8 带 BOM      —— 记事本「UTF-8」实际会写 BOM
    # 早期实现只 `read_text(encoding="utf-8")` 且只捕获 OSError：
    #   · GBK 文件 → UnicodeDecodeError（不是 OSError，没被捕获）→ 抛到前端
    #   · BOM 文件 → 返回 "\ufeff{...}" → 前端 JSON.parse 失败
    # 两种情况前端都会回落到 localStorage 镜像 / 默认空数据；而用户之后
    # 只要切一次分页就会 persist 写盘，把空数据覆盖到原文件上 ——
    # **全部分页卡片丢失**。这是本项目唯一会静默丢光用户数据的路径。
    #
    # 所以这里改成：多编码尝试 + 去 BOM + 解析失败时**自动备份坏文件**再返回。
    _DATA_ENCODINGS = ("utf-8-sig", "utf-8", "gbk", "utf-16", "utf-16-le", "utf-16-be")

    def _read_text_tolerant(self, path: Path) -> tuple[str, str]:
        """按多种编码尝试读文本，返回 (内容, 实际用的编码)；全失败抛 UnicodeDecodeError。

        顺序讲究：先 utf-8-sig（能吃掉 BOM），再纯 utf-8，然后 GBK（中文老记事本），
        最后 UTF-16 变体（PowerShell 的 `>` 重定向默认就写 UTF-16LE）。

        ⚠️ 单靠「能 decode 成功」不足以判断编码对：UTF-16LE 的字节里常混着
        ASCII 的 0x00，用 utf-8 也能"成功"解出一串带 \\x00 的垃圾。
        所以额外要求：解出来的文本**不能含 NUL 字符**，且**必须能当 JSON 解析**
        （调用方要的就是 JSON）。这样能可靠地把 UTF-16 交给正确的编码处理。
        """
        raw = path.read_bytes()
        if not raw:
            return "", "utf-8"

        fallback: tuple[str, str] | None = None
        for enc in self._DATA_ENCODINGS:
            try:
                text = raw.decode(enc)
            except (UnicodeDecodeError, LookupError):
                continue
            # utf-8-sig 只在有 BOM 时才有意义；纯 utf-8 遇到 BOM 会留下 \\ufeff，
            # 这里统一兜底剥掉，免得前端 JSON.parse 报「Unexpected token」
            if text.startswith("\ufeff"):
                text = text.lstrip("\ufeff")
            # 解出 NUL 说明编码选错了（典型：UTF-16LE 被当成 utf-8）
            if "\x00" in text:
                continue
            # 优先返回"能当 JSON 解析"的那个
            try:
                json.loads(text)
                return text, enc
            except (json.JSONDecodeError, ValueError):
                if fallback is None:
                    fallback = (text, enc)
                continue

        if fallback is not None:
            # 都不是合法 JSON，但至少有一种编码能把文本读出来 —— 交给调用方
            # 走「JSON 损坏 → 备份 + 返回空」的逻辑（比直接报编码错更有用）
            return fallback
        raise UnicodeDecodeError("utf-8", raw, 0, min(1, len(raw)), "无法用任何已知编码解码")

    def load_app_data(self, kind: str) -> str:
        """读取设置/程序列表 JSON，返回字符串（前端自己 JSON.parse）。

        返回空串表示「没有数据」——首次启动就是这个状态，前端会用默认值。

        ⚠️ 绝不能在「文件存在但读不出来」时默默返回空串：
        那会让前端以为没有数据、用默认值，然后下次保存把空的写回去。
        （编码不兼容的道理见上面 _read_text_tolerant 上方的说明。）
        """
        try:
            path = self._data_file(kind)
        except KeyError:
            return ""
        if not path.is_file():
            return ""

        text = ""
        try:
            text, enc = self._read_text_tolerant(path)
            if enc not in ("utf-8", "utf-8-sig"):
                # 能读出来但编码不对（记事本存成 ANSI=GBK / PowerShell 写成 UTF-16）。
                #
                # ⚠️ 这里**只记日志，不写盘**。以前是顺手转存成 UTF-8，但那是个
                #    危险的写路径 —— 实测能丢数据：
                #      load: 读到旧文本（GBK）→ 解码 → 准备写回
                #      save: 在这个窗口里把用户刚改的新内容写进 设置.json
                #      load: os.replace(tmp, path) → **用旧文本覆盖掉刚存的新内容**
                #      用户这次保存静默丢失，前端还收到 ok=True
                #    加锁只能让两次写不交错，**救不回**这个逻辑覆盖 ——
                #    因为 load 手里的文本本来就是旧的。
                #
                # 正确做法：读取路径绝不写盘。转码放到「保存」时做（save_app_data
                # 本来就是全量覆盖写，写的时候自然就是 UTF-8）。
                # 代价：每次启动都要再猜一遍编码 —— 那是纯内存操作，几毫秒，
                # 比「偶尔静默丢一次用户数据」划算得多。
                log(f"[数据] {kind} 是 {enc} 编码（读取已自动兼容，保存时会写成标准 UTF-8）")
        except UnicodeDecodeError as exc:
            log(f"[数据] {kind} 编码无法识别：{exc}")
            self._quarantine_bad_data(path, kind, "编码无法识别")
            return ""
        except OSError as exc:
            log(f"[数据] 读取 {kind} 失败：{exc}")
            return ""

        # 内容本身不是合法 JSON（手改漏了逗号/括号）也要保护：
        # 备份坏文件、返回空串，让前端用默认值而不是在下次保存时把坏的写成好的。
        # 但空文件不算坏（就是"没有数据"）。
        if text.strip():
            try:
                json.loads(text)
            except json.JSONDecodeError as exc:
                log(f"[数据] {kind} 不是合法 JSON：{exc}")
                self._quarantine_bad_data(path, kind, f"JSON 损坏：{exc}")
                return ""
        return text

    # 本次进程已经隔离过的坏文件（path -> 备份路径）。
    #
    # ⚠️ 为什么需要：`data_status`（前端启动时诊断）和 `load_app_data`（真正读取）
    #    都会走到 `_quarantine_bad_data`。时间戳只精确到秒，两次调用一旦跨秒，
    #    就会给同一份坏文件生成**两份**隔离副本，在项目根目录留下一堆
    #    `程序列表.json.bad_xxx`（实测：一次启动 2~3 份）。
    #    用这个表保证「同一份坏文件、同一次运行」只备份一次，且两处拿到同一个路径。
    _QUARANTINED: dict = {}

    def _quarantine_bad_data(self, path: Path, kind: str, why: str) -> str:
        """把读不出来的数据文件另存一份带时间戳的副本，避免用户数据被直接覆盖。

        不删除原文件（万一我们的判断错了），只是复制一份带时间戳的备份，
        并写进日志让用户能在界面上看到"你的数据文件坏了，已备份到 xxx"。

        返回备份文件的绝对路径（失败返回空串），`data_status` 会把它带给前端，
        由界面明确告诉用户「原文件已备份到这里」，而不是静默清空。
        """
        key = str(path)
        # 同一次运行里已经隔离过 → 直接返回同一个路径，不再重复复制
        cached = self._QUARANTINED.get(key)
        if cached:
            return cached
        try:
            import time as _t

            stamp = _t.strftime("%Y%m%d_%H%M%S")
            bak = path.with_name(f"{path.name}.bad_{stamp}")
            # 同一秒内重复诊断也不要反复生成副本
            if not bak.exists():
                shutil.copy2(path, bak)
            self._QUARANTINED[key] = str(bak)
            log(f"[数据] {kind} 已备份到 {bak}（原因：{why}）")
            return str(bak)
        except OSError as exc:
            log(f"[数据] {kind} 备份失败：{exc}")
            return ""


    def save_app_data(self, kind: str, payload: str) -> dict:
        """保存会话/设置 JSON 到项目根目录（原子写 + fsync + 保留上一版）。

        返回 {"ok": bool, "path": str, "bytes": int, "message": str}

        ⚠️ 为什么必须 fsync + 留上一版（这是本项目最核心的数据文件）：
        以前只 `tmp.write_text(...)` 然后 `os.replace`。Windows 上 write_text 返回
        只代表数据进了**系统缓存**，掉电/蓝屏/任务管理器结束进程时，磁盘上完全可能
        是 0 字节或半截内容。而 `程序列表.json` 就是用户所有的分页和卡片 ——
        坏一次等于整套配置归零，且**没有任何上一版可回滚**
        （`backups/` 只覆盖删除/重定向，从不覆盖 save）。

        现在的顺序：
          1. 写同目录临时文件 → flush → fsync（真正落盘）
          2. 把**现有的**文件复制一份到 backups/（按分钟粒度去重，只留最近几份）
          3. os.replace 原子替换
        任何一步失败都不会破坏原文件。

        ⚠️ 临时文件名必须**每进程唯一**（带 pid），不能固定叫 `.tmp`：
           同时开两个 Zeray-CardDock 实例时（UAC 提权瞬间会有两个、或者用户手滑双击两次），
           两个进程会抢同一个 `程序列表.json.tmp` —— 实测直接抛
           `[WinError 32] 另一个程序正在使用此文件`，这次保存整个失败，
           而前端那边用户的操作已经在内存里生效了。
        """
        try:
            path = self._data_file(kind)
        except KeyError:
            return {"ok": False, "path": "", "bytes": 0, "message": f"未知数据类型：{kind}"}

        if not isinstance(payload, str):
            return {"ok": False, "path": "", "bytes": 0, "message": "数据必须是字符串"}

        # 先校验是不是合法 JSON：写进去一个坏 JSON 会让下次启动读不出来
        try:
            json.loads(payload)
        except json.JSONDecodeError as exc:
            return {"ok": False, "path": "", "bytes": 0, "message": f"JSON 格式错误：{exc}"}

        # 临时名带 pid + 线程 id：同进程内 pywebview 是多线程，跨进程还会多实例
        tmp = path.with_name(
            f"{path.name}.{os.getpid()}.{threading.get_ident()}.tmp"
        )
        try:
            with _PREFS_LOCK:
                with open(tmp, "w", encoding="utf-8", newline="\n") as f:
                    f.write(payload)
                    f.flush()
                    os.fsync(f.fileno())
                # 替换前留一份上一版。备份失败不阻止保存（宁可没备份也要存住新数据）
                self._snapshot_prev_data(path)
                removed = []
                if kind == "launchers" and path.is_file():
                    try:
                        removed = studio.removed_cards(json.loads(path.read_text("utf-8-sig")),json.loads(payload))
                    except Exception as exc:
                        log(f"[回收站] 无法计算本次删除记录：{exc}")
                # os.replace 在 Windows 上对「目标正被另一个进程读取」也可能抛
                # WinError 5/32。重试几次：另一个实例的读取窗口只有几毫秒，
                # 而这里放弃一次就等于用户这次改动没存住。
                last_exc = None
                for attempt in range(6):
                    try:
                        os.replace(tmp, path)  # 原子替换：磁盘上只有旧内容或新内容
                        last_exc = None
                        break
                    except OSError as exc:
                        last_exc = exc
                        time.sleep(0.05 * (attempt + 1))
                if last_exc is not None:
                    raise last_exc
                if removed:
                    try:
                        out = _user_backup_dir() / f"card-records-{time.time_ns()}.json"
                        out.write_text(json.dumps(removed, ensure_ascii=False),encoding="utf-8")
                    except OSError as exc:
                        log(f"[回收站] 未能写入删除记录：{exc}")
            size = path.stat().st_size
            return {"ok": True, "path": str(path), "bytes": size, "message": ""}
        except OSError as exc:
            log(f"[数据] 保存 {kind} 失败：{exc}")
            try:
                tmp.unlink(missing_ok=True)
            except OSError:
                pass
            return {"ok": False, "path": str(path), "bytes": 0, "message": f"写入失败：{exc}"}
        except Exception as exc:
            log(f"[数据] 保存 {kind} 异常：{exc}")
            try:
                tmp.unlink(missing_ok=True)
            except OSError:
                pass
            return {"ok": False, "path": str(path), "bytes": 0, "message": f"保存失败：{exc}"}

    # 程序列表与设置各保留 30 份滚动快照。
    _PREV_DATA_KEEP = 30

    def _snapshot_prev_data(self, path: Path) -> None:
        """把现有的数据文件复制一份到 backups/，防止写坏后彻底没救。

        命名 `程序列表.prev_20261202_1912.json`，按**分钟**粒度去重 ——
        用户拖主题色滑杆时一秒能触发好几次保存，不节流会把 backups/ 撑爆。
        """
        try:
            if not path.is_file() or path.stat().st_size <= 0:
                return
            bak_dir = _user_backup_dir()
            stem = path.stem
            suffix = path.suffix
            # 精确到秒：同分钟内连续两次保存（如多窗口/连续操作）也能各留一份上一版
            stamp = time.strftime("%Y%m%d_%H%M%S")
            target = bak_dir / f"{stem}.prev_{stamp}_{time.time_ns()}{suffix}"
            if not target.exists():
                shutil.copy2(path, target)
            self._trim_prev_data(bak_dir, stem, suffix)
        except (OSError, shutil.Error) as exc:
            # 备份失败绝不影响保存本身
            log(f"[数据] 上一版备份失败（不影响本次保存）：{exc}")

    def _trim_prev_data(self, bak_dir: Path, stem: str, suffix: str) -> None:
        """只保留最近 N 份上一版数据，旧的删掉。"""
        try:
            prefix = f"{stem}.prev_"
            olds = sorted(
                (p for p in bak_dir.iterdir()
                 if p.is_file() and p.name.startswith(prefix) and p.name.endswith(suffix)),
                key=lambda p: p.name,
                reverse=True,
            )
            for stale in olds[self._PREV_DATA_KEEP:]:
                try:
                    stale.unlink()
                except OSError:
                    pass
        except OSError:
            pass

    def data_status(self, kind: str) -> dict:
        """诊断一个数据文件的健康状态。

        为什么前端需要它
        ----------------
        前端必须能区分三种情况，否则「一次解析失败 = 整份配置被空数据覆盖」：
          ① 文件不存在      → 首次启动，用默认值，正常写盘
          ② 文件存在且健康  → 正常读写
          ③ 文件存在但读不出来（编码坏 / JSON 坏 / 0 字节）→ **禁止写回**，
             先把原文备份好、界面提示用户，由用户确认后才允许覆盖

        `load_app_data` 对前两种都返回空串/正常内容，前端无法自己分辨 ② 和 ③，
        所以单开这个方法。

        返回 {"ok","exists","bytes","healthy","quarantinePath","message"}
        """
        try:
            path = self._data_file(kind)
        except KeyError:
            return {"ok": False, "exists": False, "bytes": 0, "healthy": False,
                    "quarantinePath": "", "message": f"未知数据类型：{kind}"}

        if not path.is_file():
            # 不存在 = 首次启动，属于正常状态（healthy=True 表示"可以正常写盘"）
            return {"ok": True, "exists": False, "bytes": 0, "healthy": True,
                    "quarantinePath": "", "message": ""}

        try:
            size = path.stat().st_size
        except OSError as exc:
            return {"ok": False, "exists": True, "bytes": 0, "healthy": False,
                    "quarantinePath": "", "message": f"读取文件信息失败：{exc}"}

        # 0 字节：既不是"没有数据"也不是合法内容，是写坏了
        if size <= 0:
            q = self._quarantine_bad_data(path, kind, "文件是空的（0 字节）")
            return {"ok": True, "exists": True, "bytes": 0, "healthy": False,
                    "quarantinePath": q,
                    "message": f"{path.name} 是空文件（可能上次保存时断电或进程被结束）"}

        try:
            text, _enc = self._read_text_tolerant(path)
        except UnicodeDecodeError as exc:
            q = self._quarantine_bad_data(path, kind, "编码无法识别")
            return {"ok": True, "exists": True, "bytes": size, "healthy": False,
                    "quarantinePath": q,
                    "message": f"{path.name} 编码无法识别：{exc}"}
        except OSError as exc:
            return {"ok": False, "exists": True, "bytes": size, "healthy": False,
                    "quarantinePath": "", "message": f"读取失败：{exc}"}

        # ⚠️ 「内容全是空白」也等于坏了，不能只看 size<=0。
        #    实测：只有 BOM（3 字节）、或只剩几个空格/换行的文件，size 都不为 0，
        #    但里面没有任何 JSON —— 这就是写坏之后最典型的形态。
        #    以前只判 `size <= 0`，这种文件会被误判成 healthy=True，
        #    前端于是正常写盘，把用户原本还能抢救的数据彻底冲掉。
        if not text.strip():
            q = self._quarantine_bad_data(path, kind, "内容为空或只有空白字符")
            return {"ok": True, "exists": True, "bytes": size, "healthy": False,
                    "quarantinePath": q,
                    "message": f"{path.name} 里没有任何内容（可能上次保存时断电或进程被结束）"}

        if text.strip():
            try:
                json.loads(text)
            except json.JSONDecodeError as exc:
                q = self._quarantine_bad_data(path, kind, f"JSON 损坏：{exc}")
                return {"ok": True, "exists": True, "bytes": size, "healthy": False,
                        "quarantinePath": q,
                        "message": f"{path.name} 不是合法 JSON：{exc}"}

        return {"ok": True, "exists": True, "bytes": size, "healthy": True,
                "quarantinePath": "", "message": ""}

    # ---- 背景资源（图片 / 视频）：复制到程序目录，避免依赖原文件 ----------
    def pick_background_file(self, kind: str = "image") -> dict:
        """弹出原生文件对话框选一张背景图 / 一个背景视频。

        返回 {"ok": bool, "path": str, "name": str, "size": int, "message": str}
        path 是**用户原始文件**路径；真正的复制由 copy_background_asset 做。
        为什么要拆两步：前端可以先把选中的文件名/大小显示出来，
        再决定要不要复制（也方便用户取消）。
        """
        if self._window is None:
            return {"ok": False, "path": "", "name": "", "size": 0, "message": "窗口未就绪"}
        try:
            import webview  # type: ignore

            # pywebview 的 file_types 格式有严格正则校验：
            #   '描述 (*.ext1;*.ext2)'   —— 描述里不能有括号，扩展名必须是 *.xxx，
            #   **不能带换行**（'xxx\n*.png' 会被判成非法过滤器，实测踩过）。
            # 最后一个 '所有文件 (*.*)' 让用户能绕过过滤（选非标准扩展名）。
            if kind == "video":
                file_types = (
                    "视频文件 (*.mp4;*.webm;*.mkv;*.mov;*.avi)",
                    "所有文件 (*.*)",
                )
            else:
                file_types = (
                    "图片文件 (*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp;*.avif)",
                    "所有文件 (*.*)",
                )

            # pywebview 新版本用 FileDialog.OPEN，旧的 OPEN_DIALOG 已弃用
            # （会打一条 deprecation 警告）。这里做兼容：有 FileDialog 用新的。
            dialog_type = getattr(
                getattr(webview, "FileDialog", None), "OPEN", None
            ) or webview.OPEN_DIALOG

            result = self._window.create_file_dialog(
                dialog_type, allow_multiple=False, file_types=file_types
            )
            if not result:
                return {"ok": False, "path": "", "name": "", "size": 0, "message": "已取消"}

            chosen = result[0] if isinstance(result, (list, tuple)) else result
            p = Path(chosen)
            try:
                size = p.stat().st_size
            except OSError:
                size = 0
            return {"ok": True, "path": str(p), "name": p.name, "size": size, "message": ""}
        except Exception as exc:
            log(f"[背景] 选择文件失败：{exc}")
            return {"ok": False, "path": "", "name": "", "size": 0, "message": f"选择文件失败：{exc}"}

    def pick_audio_file(self) -> dict:
        """弹出原生文件对话框选择候选音乐（MP3）。不复制，复制走 copy_audio_asset。"""
        if self._window is None:
            return {"ok": False, "path": "", "name": "", "size": 0, "message": "窗口未就绪"}
        try:
            import webview  # type: ignore

            file_types = (
                "音频文件 (*.mp3)",
                "所有文件 (*.*)",
            )
            dialog_type = getattr(
                getattr(webview, "FileDialog", None), "OPEN", None
            ) or webview.OPEN_DIALOG
            result = self._window.create_file_dialog(
                dialog_type, allow_multiple=False, file_types=file_types
            )
            if not result:
                return {"ok": False, "path": "", "name": "", "size": 0, "message": "已取消"}
            chosen = result[0] if isinstance(result, (list, tuple)) else result
            p = Path(chosen)
            try:
                size = p.stat().st_size
            except OSError:
                size = 0
            return {"ok": True, "path": str(p), "name": p.name, "size": size, "message": ""}
        except Exception as exc:  # noqa: BLE001
            log(f"[音频] 选择文件失败：{exc}")
            return {"ok": False, "path": "", "name": "", "size": 0, "message": f"选择音乐失败：{exc}"}

    def copy_audio_asset(self, source: str) -> dict:
        """把选中的 MP3 快速复制到程序根 audio/ 目录（换电脑也能用）。

        返回 {"ok", "code"?, "file": 相对文件名, "name": 原始文件名, "size", "message"}。
        目录不可写 / 非 MP3 / 文件名过于离谱 / 复制失败都返回明确中文原因，不崩溃。
        """
        try:
            src = Path(source)
        except (TypeError, ValueError):
            return {
                "ok": False,
                "code": "invalid_path",
                "file": "",
                "name": "",
                "size": 0,
                "message": "路径无效",
            }
        if not src.is_file():
            return {
                "ok": False,
                "code": "missing",
                "file": "",
                "name": src.name,
                "size": 0,
                "message": "文件不存在或无法访问",
            }
        if src.suffix.lower() not in _AUDIO_EXTS:
            return {
                "ok": False,
                "code": "not_mp3",
                "file": "",
                "name": src.name,
                "size": 0,
                "message": "只支持 MP3 格式的音乐文件",
            }
        issue = _audio_filename_issue(src.name)
        if issue:
            return {
                "ok": False,
                "code": "bad_name",
                "file": "",
                "name": src.name,
                "size": 0,
                "message": issue,
            }
        audio_dir, err = _ensure_audio_dir_writable()
        if audio_dir is None:
            return {
                "ok": False,
                "code": "not_writable",
                "file": "",
                "name": src.name,
                "size": 0,
                "message": err,
            }
        try:
            return _copy_audio_file_to_dir(src, audio_dir)
        except OSError as exc:
            log(f"[音频] 复制失败：{exc}")
            return {
                "ok": False,
                "code": "copy_failed",
                "file": "",
                "name": src.name,
                "size": 0,
                "message": f"复制音乐失败：{exc}",
            }

    def pick_and_copy_audio_file(self) -> dict:
        """一步完成：弹窗选 MP3 + 立即复制到 audio/（减少一次 IPC 往返，添加更快）。"""
        picked = self.pick_audio_file()
        if not picked.get("ok"):
            cancelled = picked.get("message") == "已取消"
            return {
                "ok": False,
                "cancelled": cancelled,
                "code": "cancelled" if cancelled else "pick_failed",
                "file": "",
                "name": picked.get("name", ""),
                "size": 0,
                "message": picked.get("message", ""),
            }
        return self.copy_audio_asset(str(picked.get("path", "")))

    def copy_audio_folder(self, folder: str) -> dict:
        """批量把文件夹（含子文件夹）里的所有 MP3 复制进 audio/，并统计跳过的非 MP3 / 异常文件名。

        返回 {"ok","items":[{file,name,size}],"added","skipped_non_mp3",
              "skipped_bad_name":[{name,reason}],"failed":[{name,message}],"message"}。
        一个 IPC 调用完成整批扫描+复制，比前端逐个调用快得多；同一文件已复制过直接复用。
        """
        empty = {
            "ok": False,
            "items": [],
            "added": 0,
            "skipped_non_mp3": 0,
            "skipped_bad_name": [],
            "failed": [],
            "message": "",
        }
        try:
            root = Path(folder)
        except (TypeError, ValueError):
            return {**empty, "message": "文件夹路径无效"}
        if not root.is_dir():
            return {**empty, "message": "文件夹不存在或无法访问"}
        audio_dir, err = _ensure_audio_dir_writable()
        if audio_dir is None:
            return {**empty, "message": err}

        items: list[dict] = []
        seen_files: set[str] = set()
        skipped_non_mp3 = 0
        skipped_bad_name: list[dict] = []
        failed: list[dict] = []
        try:
            audio_root = audio_dir.resolve()
        except OSError:
            audio_root = audio_dir
        for dirpath, dirnames, filenames in os.walk(root):
            # 跳过隐藏目录（.git 等）按名称排序保证结果稳定；同时剔除输出目录 audio/，
            # 防止用户选程序根目录或上级目录时把已入库歌曲当新源反复复制。
            kept_dirs: list[str] = []
            for d in sorted(d for d in dirnames if not d.startswith(".")):
                try:
                    if (Path(dirpath) / d).resolve() == audio_root:
                        continue
                except OSError:
                    pass
                kept_dirs.append(d)
            dirnames[:] = kept_dirs
            for fname in sorted(filenames):
                fpath = Path(dirpath) / fname
                try:
                    if not fpath.is_file():
                        continue
                except OSError:
                    continue
                if fpath.suffix.lower() not in _AUDIO_EXTS:
                    skipped_non_mp3 += 1
                    continue
                try:
                    res = _copy_audio_file_to_dir(fpath, audio_dir)
                except OSError as exc:
                    failed.append({"name": fname, "message": f"复制失败：{exc}"})
                    continue
                if res.get("ok"):
                    file_name = str(res.get("file") or "")
                    if file_name and file_name not in seen_files:
                        seen_files.add(file_name)
                        items.append(
                            {
                                "file": file_name,
                                "name": str(res.get("name") or fname),
                                "size": int(res.get("size") or 0),
                            }
                        )
                elif res.get("code") == "bad_name":
                    skipped_bad_name.append(
                        {"name": str(res.get("name") or fname), "reason": str(res.get("message") or "")}
                    )
                else:
                    failed.append(
                        {"name": str(res.get("name") or fname), "message": str(res.get("message") or "")}
                    )
        log(
            f"[音频] 批量添加完成：成功 {len(items)}，跳过非 MP3 {skipped_non_mp3}，"
            f"文件名异常 {len(skipped_bad_name)}，失败 {len(failed)}（目录：{root}）"
        )
        return {
            "ok": True,
            "items": items,
            "added": len(items),
            "skipped_non_mp3": skipped_non_mp3,
            "skipped_bad_name": skipped_bad_name,
            "failed": failed,
            "message": f"成功添加 {len(items)} 首",
        }

    def pick_and_copy_audio_folder(self) -> dict:
        """一步完成：弹窗选文件夹 + 批量复制里面所有 MP3 到 audio/。"""
        if self._window is None:
            return {
                "ok": False,
                "cancelled": False,
                "items": [],
                "added": 0,
                "skipped_non_mp3": 0,
                "skipped_bad_name": [],
                "failed": [],
                "message": "窗口未就绪",
            }
        try:
            import webview  # type: ignore

            dialog_type = (
                getattr(getattr(webview, "FileDialog", None), "FOLDER", None)
                or getattr(webview, "FOLDER_DIALOG", None)
            )
            result = self._window.create_file_dialog(dialog_type, allow_multiple=False)
            if not result:
                return {
                    "ok": False,
                    "cancelled": True,
                    "items": [],
                    "added": 0,
                    "skipped_non_mp3": 0,
                    "skipped_bad_name": [],
                    "failed": [],
                    "message": "已取消",
                }
            chosen = result[0] if isinstance(result, (list, tuple)) else result
            res = self.copy_audio_folder(str(chosen))
            res["folder"] = Path(chosen).name
            return res
        except Exception as exc:  # noqa: BLE001
            log(f"[音频] 选择文件夹失败：{exc}")
            return {
                "ok": False,
                "cancelled": False,
                "items": [],
                "added": 0,
                "skipped_non_mp3": 0,
                "skipped_bad_name": [],
                "failed": [],
                "message": f"选择文件夹失败：{exc}",
            }

    def delete_audio_asset(self, file_name: str) -> dict:
        """删除 audio/ 里的候选音乐文件（只允许 audio/ 目录内的文件）。"""
        target = _resolve_audio_file(file_name)
        if target is None:
            return {"ok": False, "message": "文件不存在或路径不合法"}
        try:
            try:
                os.chmod(target, 0o666)  # 只读 MP3 先去只读位，否则 Windows 下 unlink 抛 WinError 5
            except OSError:
                pass
            target.unlink()
            log(f"[音频] 已删除 {target}")
            return {"ok": True, "message": ""}
        except OSError as exc:
            log(f"[音频] 删除失败：{exc}")
            return {"ok": False, "message": f"删除失败：{exc}"}

    def validate_audio_tracks(self, items=None) -> dict:
        """启动时校验候选音乐文件是否仍存在（换电脑 / 手动删文件后的自愈）。"""
        if not isinstance(items, list):
            return {"ok": True, "items": []}
        kept: list[dict] = []
        seen: set[str] = set()
        for raw in items:
            if not isinstance(raw, dict):
                continue
            file_name = raw.get("file")
            target = _resolve_audio_file(file_name if isinstance(file_name, str) else "")
            if target is None:
                continue
            if target.name in seen:
                continue
            seen.add(target.name)
            name = raw.get("name")
            clean_name = name if isinstance(name, str) and name.strip() else target.stem
            track_id = raw.get("id")
            clean_id = track_id if isinstance(track_id, str) and track_id.strip() else target.name
            kept.append({"id": clean_id, "name": clean_name, "file": target.name})
        return {"ok": True, "items": kept}

    def copy_background_asset(self, source: str, kind: str = "image") -> dict:
        """把用户选中的背景文件复制到程序数据目录，返回可长期使用的本地路径。

        为什么必须复制：用户选完就把原文件删掉/移动/重命名是常事，
        直接引用原路径会导致「上次好好的壁纸这次打不开」。
        复制到**项目根目录的 backgrounds/** 之后，只有用户主动清数据才会消失。

        返回 {"ok": bool, "path": str, "name": str, "size": int, "converted": bool, "message": str}
        kind="video" 时：HEVC/H.265 会自动用 ffmpeg 转成 H.264（converted=True）；
        没有 ffmpeg 或转码失败则 ok=False 并说明原因（不能静默存一个 WebView2 放不出的视频）。
        """
        try:
            src = Path(source)
        except (TypeError, ValueError):
            return {"ok": False, "path": "", "name": "", "size": 0, "message": "路径无效"}

        if not src.is_file():
            return {"ok": False, "path": "", "name": "", "size": 0, "message": "文件不存在或无法访问"}

        # 体积无需设上限：这里只做文件复制，不进 localStorage、不做 base64，
        # 10MB 视频、甚至几 GB 的素材都只是磁盘拷贝，不受浏览器配额限制。
        try:
            dst_dir = _user_backgrounds_dir()
            dst_dir.mkdir(parents=True, exist_ok=True)

            # 文件名策略：**只用 ASCII 安全字符**。
            # 中文/emoji 文件名虽然能存，但要在「磁盘路径 → URL 编码 → HTTP 请求 →
            # urllib 解码 → 磁盘查表」这一整条链路上保证每一环都对，任何一环
            # 处理不好就是 404（实测踩过：中文名视频取不到）。
            # 用户看到的名字（在前端 toast 里）用的是原名，磁盘上用什么无所谓。
            import hashlib
            import re

            try:
                stat = src.stat()
                stem_hash = hashlib.sha1(
                    f"{src.resolve()}-{stat.st_size}-{stat.st_mtime_ns}".encode()
                ).hexdigest()[:10]
            except OSError:
                stem_hash = hashlib.sha1(str(src).encode()).hexdigest()[:10]

            # 只保留 ASCII 字母数字，其余一律丢掉（中文名会变成空 → 用 bg 兜底）
            ascii_stem = re.sub(r"[^A-Za-z0-9_-]", "", src.stem)[:40] or "bg"
            suffix = src.suffix.lower()
            # 后缀也限制成 ASCII 字母/数字，防止奇形怪状的后缀
            if not re.fullmatch(r"\.[A-Za-z0-9]{1,8}", suffix):
                suffix = ""
            dst = dst_dir / f"{ascii_stem}_{stem_hash}{suffix}"

            # ── 背景视频：HEVC/H.265 自动转成 H.264 再入库 ────────────────
            # WebView2 在没装「HEVC 视频扩展」的 Windows 上放不出 HEVC 视频，
            # 存进去只会让背景区一片空（用户实测的「静默失败」）。
            # 有 ffmpeg 就转成 H.264；没有就明确报错让用户自己转，绝不静默入库。
            converted = False
            if kind == "video":
                # WebView2（Chromium）原生只支持 MP4 / WebM 容器：MKV / AVI / MOV 等即便编码是
                # H.264 也放不出来（直接复制会报成功但背景黑屏/404）。非 MP4/WebM 统一转 H.264 MP4。
                container_unsupported = suffix not in (".mp4", ".webm")
                codec = _mp4_video_codec(src) if not container_unsupported else ""
                if container_unsupported or codec in _MP4_VIDEO_CODECS_UNSUPPORTED:
                    is_hevc = not container_unsupported and codec in _MP4_VIDEO_CODECS_UNSUPPORTED
                    reason_label = (
                        "HEVC（H.265）编码"
                        if is_hevc
                        else f"{suffix or '该'} 容器格式"
                    )
                    if not _find_ffmpeg():
                        if is_hevc:
                            msg = (
                                "这个视频是 HEVC（H.265）编码，Windows 自带的 WebView 无法解码播放。"
                                "请把它转成 H.264 编码的 MP4 再选（剪映 / 格式工厂 / HandBrake 都可以），"
                                "或安装微软「HEVC 视频扩展」后再试。"
                            )
                        else:
                            msg = (
                                f"这个视频是 {suffix} 容器格式，WebView 无法直接播放，需要 ffmpeg 自动转换（当前未检测到 ffmpeg）。"
                                "请手动转成 H.264 编码的 MP4 再选。"
                            )
                        log(f"[背景] 拒绝不兼容视频（没有 ffmpeg 可转码）：{src}（{reason_label}）")
                        return {"ok": False, "path": "", "name": src.name, "size": 0, "message": msg}
                    # 转码产物固定是 .mp4（H.264 + AAC），文件名带 _h264 后缀：
                    # 和历史上直接拷进来的 HEVC 同名副本区分开，前端靠路径变化重新加载 <video>。
                    dst = dst_dir / f"{ascii_stem}_{stem_hash}_h264.mp4"
                    ok_conv, conv_err = _transcode_to_h264_mp4(src, dst)
                    if not ok_conv:
                        msg = (
                            f"这个视频是{reason_label}，自动转成兼容格式失败：{conv_err}。"
                            "请手动转成 H.264 编码的 MP4 再选。"
                        )
                        log(f"[背景] 视频转码失败 {src}：{conv_err}")
                        return {"ok": False, "path": "", "name": src.name, "size": 0, "message": msg}
                    converted = True
                    log(f"[背景] 视频已自动转成兼容 H.264 MP4（{reason_label}）：{src} -> {dst}")

            # 内容文件名里带 hash（路径+大小+mtime），所以同名必然同内容。
            # 但**不能**因为 exists 就跳过：可能是上次复制中断留下的半截文件。
            # 用 _copy_atomic 覆盖它（原子替换，中途失败不会破坏已有文件）。
            if not converted:
                _copy_atomic(src, dst)

            # ── 隐藏备份：防外部删除的兜底 ─────────────────────────────
            # 实测 backgrounds/ 下的文件会被程序之外的进程反复删除（删除者身份
            # 未定，应用自身代码已全面排除）。这里在 backups/backgrounds_backup/
            # 留一份同名副本。备份失败绝不影响主流程（它只是保险）。
            try:
                bak = _backgrounds_backup_dir() / dst.name
                if not bak.exists() or bak.stat().st_size != dst.stat().st_size:
                    _copy_atomic(dst, bak)
                    log(f"[背景] 已留备份副本 {bak}")
            except OSError as exc:
                log(f"[背景] 备份副本失败（不影响使用）：{exc}")

            size = dst.stat().st_size if dst.exists() else 0
            log(f"[背景] 已复制 {src.name} -> {dst}（{size} 字节）")
            # name 必须是用户能看懂的原文件名（toast 直接展示它）；磁盘名是哈希
            return {"ok": True, "path": str(dst), "name": src.name, "size": size, "converted": converted, "message": ""}
        except OSError as exc:
            log(f"[背景] 复制失败：{exc}")
            return {"ok": False, "path": "", "name": "", "size": 0, "message": f"复制失败：{exc}"}
        except Exception as exc:
            log(f"[背景] 复制异常：{exc}")
            return {"ok": False, "path": "", "name": "", "size": 0, "message": f"复制失败：{exc}"}

    def delete_background_asset(self, path: str) -> dict:
        """删除之前复制到程序目录的背景文件（用户从列表里移除时调用）。

        只允许删程序自己的 backgrounds 目录下的文件，防止前端传个任意路径把用户文件删了。
        """
        try:
            target = Path(path)
        except (TypeError, ValueError):
            return {"ok": False, "message": "路径无效"}

        try:
            allowed_dir = _user_backgrounds_dir().resolve()
            resolved = target.resolve()
        except OSError as exc:
            return {"ok": False, "message": f"路径解析失败：{exc}"}

        # 必须严格位于 backgrounds/ 之内（resolve 后再比，防 ../ 逃逸）
        if allowed_dir != resolved.parent and allowed_dir not in resolved.parents:
            log(f"[背景] 拒绝删除越界路径：{resolved}")
            return {"ok": False, "message": "该文件不在程序数据目录内，已拒绝删除"}

        try:
            if resolved.exists():
                # <video> 经本地 HTTP 流式播放时后端仍持有文件句柄；替换/淡出期间立即删
                # 容易撞 PermissionError，这里做短重试（25×0.2s=5s，覆盖 1.5s 淡出与断流关闭）。
                last_unlink_exc: OSError | None = None
                for attempt in range(25):
                    try:
                        try:
                            os.chmod(resolved, 0o666)  # 只读文件先去掉只读位再删
                        except OSError:
                            pass
                        resolved.unlink()
                        last_unlink_exc = None
                        break
                    except OSError as exc:
                        last_unlink_exc = exc
                        time.sleep(0.2)
                if last_unlink_exc is not None:
                    raise last_unlink_exc
                log(f"[背景] 已删除 {resolved}")
            # 同步清理隐藏备份：否则用户删除的壁纸会永远残留在
            # backups/backgrounds_backup（界面不允许清理），且下次启动
            # resolve_background_assets 还会把它从备份自动复活。
            try:
                bak = _backgrounds_backup_dir() / resolved.name
                if bak.is_file():
                    try:
                        os.chmod(bak, 0o666)
                    except OSError:
                        pass
                    bak.unlink()
                    log(f"[背景] 已同步删除备份副本 {bak}")
            except OSError as exc:
                log(f"[背景] 备份副本删除失败（不影响移除）：{exc}")
            return {"ok": True, "message": ""}
        except OSError as exc:
            log(f"[背景] 删除失败：{exc}")
            return {"ok": False, "message": f"删除失败：{exc}"}

    def resolve_background_assets(self, stored_list=None) -> dict:
        """批量校验背景资源（图片/视频）是否真实存在，悬空路径尽力自愈。

        背景：dynamic-bg-video / custom-bg-images 存的是「复制进项目根 backgrounds/
        时的**绝对路径**」。项目文件夹改名 / 搬动 / 从旧项目继承设置之后，这些绝对
        路径会悬空 —— 前端只拿文件名走 /user-backgrounds/* 路由，文件不在当前项目
        的 backgrounds/ 里就 404，表现为「背景无声消失」。
        （2026-12-13 实测：设置.json 里留着已删除的
         Zeray-CardDock\\backgrounds\\Win11Pro_*.mp4，不管 exe 还是源码直启
         启动背景都是黑的，用户只能删掉重新上传。）

        返回 {"ok", "results": [{stored, exists, path, healed}]}：
          · data:URL / http(s)/blob/file: / /backgrounds/presetN.webp → 天然有效
            （builtin=True，前端不用转换也不用写回）
          · 本地路径存在 → exists=True，path=原路径
          · 本地路径不存在 → 拿 basename 到项目根 backgrounds/ 里找**同名文件**
            （自愈）：找到返回新绝对路径（healed=True，前端应把新路径写回设置）
          · backgrounds/ 里也没有 → **从 backups/backgrounds_backup/ 的隐藏副本
            自动还原**（防外部删除的兜底，还原成功同样算 healed）
          · 彻底找不到 → exists=False，前端清掉该项；动态背景丢失时回退预设壁纸

        安全：basename 查找严格限定在 _user_backgrounds_dir() 与备份目录内，
        还原也只写到 backgrounds/ 里，绝不触碰其它路径。
        """
        if not isinstance(stored_list, list):
            stored_list = []

        bg_files: dict[str, Path] = {}
        bg_dir: Path | None = None
        try:
            bg_dir = _user_backgrounds_dir().resolve()
            if bg_dir.is_dir():
                for f in bg_dir.iterdir():
                    if f.is_file():
                        # setdefault：同名多文件时保留第一个（Windows 不区分大小写，统一小写比较）
                        bg_files.setdefault(f.name.lower(), f)
        except OSError as exc:
            bg_dir = None
            log(f"[背景] backgrounds 目录不可用，跳过自愈：{exc}")

        # 隐藏备份清单（防外部删除的还原源）
        bak_files: dict[str, Path] = {}
        try:
            bak_dir = _backgrounds_backup_dir().resolve()
            if bak_dir.is_dir():
                for f in bak_dir.iterdir():
                    if f.is_file():
                        bak_files.setdefault(f.name.lower(), f)
        except OSError:
            pass

        results: list[dict] = []
        for raw in stored_list:
            item: dict = {"stored": raw, "exists": False, "path": None, "healed": False, "builtin": False}
            results.append(item)
            if not isinstance(raw, str) or not raw.strip():
                continue
            s = raw.strip()
            if s.startswith(("data:", "http://", "https://", "blob:", "file:", "/backgrounds/")):
                item["exists"] = True
                item["builtin"] = True
                continue
            try:
                p = Path(s)
                if p.exists() and bg_dir is not None and p.resolve().parent == bg_dir:
                    # 只有文件确实直接位于当前 backgrounds/ 根目录才能直接放行：
                    # 前端只取 basename 拼 /user-backgrounds/<name>，外部目录或子目录里的
                    # 文件即使 exists() 为 True 也会 404，必须走下面的同名自愈 / 判不存在。
                    item["exists"] = True
                    item["path"] = str(p.resolve())
                    continue
            except (OSError, ValueError):
                p = None  # 解析失败就当纯文本处理，下面用 basename 兜底
            # 路径悬空：尝试用项目 backgrounds/ 里的同名文件自愈
            # （basename 直接对字符串切，与 Path(s).name 等价，且不怕 Path 构造失败）
            name = s.replace("\\", "/").rstrip("/").rsplit("/", 1)[-1] if s else ""
            key = name.lower() if name else ""
            hit = bg_files.get(key) if key else None
            if hit is not None:
                item["exists"] = True
                item["healed"] = True
                item["path"] = str(hit)
                log(f"[背景] 悬空路径已自愈：{s} -> {hit}")
                continue
            # backgrounds/ 里也没有：从隐藏备份自动还原（防外部删除的兜底）
            # ⚠️ 先确保目录存在：极端情况下 backgrounds/ 整个目录被外部删掉时，
            #    不 mkdir 的话 copy 会报 WinError 3（找不到路径）。
            bak = bak_files.get(key) if key else None
            if bak is not None and bg_dir is not None:
                try:
                    bg_dir.mkdir(parents=True, exist_ok=True)
                    restored = bg_dir / name
                    _copy_atomic(bak, restored)
                    item["exists"] = True
                    item["healed"] = True
                    item["path"] = str(restored)
                    bg_files[key] = restored
                    log(f"[背景] 背景文件丢失，已从备份自动还原：{restored}")
                    continue
                except OSError as exc:
                    log(f"[背景] 从备份还原失败：{exc}")
            log(f"[背景] 背景文件已丢失且无备份（将回退）：{s}")
        return {"ok": True, "results": results}

    def check_local_wallpapers(self) -> dict:
        """快速检查作者自发布库 local-wallpapers 是否可用（启动时调用，不做扫描）。

        有些用户用 AI 直接构建、没跑 安装依赖.py；此时前端把 Wallpaper Engine
        启用开关置灰并显示红字提示，主程序其它功能不受影响。
        """
        try:
            import local_wallpapers

            version = str(getattr(local_wallpapers, "__version__", "") or "")
            return {"ok": True, "version": version, "message": ""}
        except Exception as exc:  # ImportError / 库自身异常
            log(f"[工坊壁纸] 检查 local-wallpapers 失败：{type(exc).__name__}: {exc}")
            return {
                "ok": False,
                "version": "",
                "message": "没有安装 local_wallpapers，请运行 安装依赖.py",
                "install": "pip install local-wallpapers",
            }

    def scan_wallpaper_engine(self) -> dict:
        """用作者自发布库 local-wallpapers 扫描本机 Wallpaper Engine 工坊视频壁纸。

        返回 {"ok", "items": [{name, path, size}], "skipped", "total", "message", "code"?}：
          · 库未安装 → ok=False / code="not_installed"（主程序照常运行，前端给安装提示）
          · 没 Steam / 没 Wallpaper Engine / 工坊为空 → ok=True / items=[] + 友好提示
          · 场景 / 网页类条目库里给的是预览图，不是视频，计入 skipped 并提示
        """
        try:
            from local_wallpapers import WallpaperOptions, get_wallpapers
        except Exception as exc:  # ImportError 或库自身导入异常
            log(f"[工坊壁纸] 未安装 local-wallpapers：{exc}")
            return {
                "ok": False,
                "code": "not_installed",
                "items": [],
                "skipped": 0,
                "total": 0,
                "message": (
                    "未安装 local-wallpapers 库，无法扫描 Wallpaper Engine 壁纸。"
                    "可运行 安装依赖.py，或手动执行：pip install local-wallpapers"
                ),
                "install": "pip install local-wallpapers",
            }
        try:
            workshop_dirs = _wallpaper_engine_workshop_dirs()
            options = WallpaperOptions(
                include_desktop=False,
                include_system=False,
                include_spotlight=False,
                include_workshop=True,
            )
            found = get_wallpapers(options)
            items: list[dict] = []
            skipped = 0
            for name, path in found.items():
                p = Path(path)
                if p.suffix.lower() in _WORKSHOP_VIDEO_EXTS and p.is_file():
                    try:
                        size = p.stat().st_size
                    except OSError:
                        size = 0
                    try:
                        resolved = str(p.resolve())
                    except (OSError, ValueError):
                        resolved = str(p)
                    items.append({"name": str(name), "path": resolved, "size": size})
                else:
                    skipped += 1
            items.sort(key=lambda it: it["name"].lower())

            if not workshop_dirs:
                message = "未检测到 Steam / Wallpaper Engine 工坊目录，请确认已安装 Steam 和 Wallpaper Engine。"
            elif not items:
                message = (
                    f"工坊里有 {skipped} 个条目，但没有可直接作为动态背景的视频壁纸（场景/网页类已跳过）。"
                    if skipped
                    else "已检测到 Wallpaper Engine 工坊目录，但里面还没有订阅壁纸。"
                )
            else:
                message = f"已扫描到 {len(items)} 个视频壁纸" + (
                    f"（已跳过 {skipped} 个场景/网页类条目）" if skipped else ""
                )
            log(
                f"[工坊壁纸] 扫描完成：视频 {len(items)}，跳过 {skipped}，工坊目录 {len(workshop_dirs)}"
            )
            return {
                "ok": True,
                "items": items,
                "skipped": skipped,
                "total": len(items) + skipped,
                "message": message,
            }
        except Exception as exc:  # noqa: BLE001 - 库/磁盘异常绝不能拖垮主程序
            log(f"[工坊壁纸] 扫描失败：{type(exc).__name__}: {exc}")
            return {
                "ok": False,
                "code": "scan_failed",
                "items": [],
                "skipped": 0,
                "total": 0,
                "message": f"扫描 Wallpaper Engine 壁纸失败：{exc}",
            }

    def validate_wallpaper_engine_items(self, items=None) -> dict:
        """过滤掉已不存在 / 不在工坊目录内的壁纸条目（取消订阅、Steam 卸载后的启动自愈）。"""
        if not isinstance(items, list):
            return {"ok": True, "items": []}
        kept: list[dict] = []
        seen: set[str] = set()
        for raw in items:
            if isinstance(raw, dict):
                name = raw.get("name")
                path = raw.get("path")
            else:
                name, path = "", raw
            target = _resolve_workshop_wallpaper_file(path if isinstance(path, str) else "")
            if target is None:
                continue
            marker = os.path.normcase(str(target))
            if marker in seen:
                continue
            seen.add(marker)
            clean_name = name if isinstance(name, str) and name.strip() else target.stem
            kept.append({"name": clean_name, "path": str(target)})
        return {"ok": True, "items": kept}

    # ---- 已下载工坊壁纸：下载任务 / 进度 / 取消 / 删除 / 校验 ----------
    def _prune_wallpaper_jobs_locked(self) -> None:
        """只保留最近 30 个已结束任务，避免长时间运行后任务表无限增长。"""
        finished = [
            jid
            for jid, j in self._wallpaper_jobs.items()
            if j.get("state") in ("done", "error", "cancelled")
        ]
        if len(finished) <= 30:
            return
        finished.sort(key=lambda jid: self._wallpaper_jobs[jid].get("created", 0))
        for jid in finished[: len(finished) - 30]:
            self._wallpaper_jobs.pop(jid, None)

    def start_wallpaper_download(self, source: str = "", name: str = "") -> dict:
        """把工坊视频壁纸复制进程序 wallpapers/（后台线程任务，前端轮询进度）。

        返回 {"ok", "job_id", "file", "name", "size", "reused", "message", "code"?}：
          · 源不在工坊目录 / 已消失 → ok=False / code="invalid_source"
          · 同一源已经下载过（内容哈希同名）→ reused=True 直接成功，不再复制
          · HEVC 且没装 ffmpeg 可转 → ok=False / code="unsupported_codec"
        """
        src = _resolve_workshop_wallpaper_file(source)
        if src is None:
            return {
                "ok": False,
                "code": "invalid_source",
                "job_id": "",
                "file": "",
                "name": "",
                "size": 0,
                "reused": False,
                "message": "源壁纸不存在或不在 Wallpaper Engine 工坊目录里（可能已取消订阅）",
            }
        display_name = name.strip() if isinstance(name, str) and name.strip() else src.stem
        try:
            dst_dir = _user_wallpapers_dir()
            dst_dir.mkdir(parents=True, exist_ok=True)
            stat = src.stat()
            import hashlib as _hashlib
            import re as _re

            digest = _hashlib.sha1(
                f"{src.resolve()}-{stat.st_size}-{stat.st_mtime_ns}".encode()
            ).hexdigest()[:10]
            ascii_stem = _re.sub(r"[^A-Za-z0-9_-]", "", src.stem)[:40] or "wallpaper"
            suffix = src.suffix.lower()
            if suffix not in _WORKSHOP_VIDEO_EXTS:
                suffix = ".mp4"
            dst = dst_dir / f"{ascii_stem}_{digest}{suffix}"
            converted = False
            if suffix == ".mp4":
                codec = _mp4_video_codec(src)
                if codec in _MP4_VIDEO_CODECS_UNSUPPORTED:
                    if not _find_ffmpeg():
                        return {
                            "ok": False,
                            "code": "unsupported_codec",
                            "job_id": "",
                            "file": "",
                            "name": display_name,
                            "size": 0,
                            "reused": False,
                            "message": (
                                "这个壁纸是 HEVC（H.265）编码，Windows 自带的 WebView 无法解码播放。"
                                "请安装 ffmpeg 后重试，或换一个 H.264 编码的壁纸。"
                            ),
                        }
                    dst = dst_dir / f"{ascii_stem}_{digest}_h264.mp4"
                    converted = True
            # 已经下载过（同内容哈希同名且文件存在）：直接复用
            if dst.is_file():
                try:
                    return {
                        "ok": True,
                        "job_id": "",
                        "file": dst.name,
                        "name": display_name,
                        "size": dst.stat().st_size,
                        "reused": True,
                        "message": "",
                    }
                except OSError:
                    pass

            job_id = f"wpdl-{int(time.time() * 1000)}-{os.urandom(3).hex()}"
            job: dict = {
                "job_id": job_id,
                "state": "copying",
                "stage": "copying",
                "percent": 0.0,
                "bytes": 0,
                "total": int(stat.st_size),
                "file": dst.name,
                "name": display_name,
                "source": str(src),
                "size": int(stat.st_size),
                "message": "",
                "cancel": False,
                "created": time.time(),
            }
            with self._wallpaper_jobs_lock:
                self._prune_wallpaper_jobs_locked()
                self._wallpaper_jobs[job_id] = job

            def _worker() -> None:
                try:
                    if job.get("cancel"):
                        raise _WallpaperDownloadCancelled()
                    if converted:
                        job["stage"] = "converting"
                        ok_c, err = _transcode_to_h264_mp4(src, dst)
                        if job.get("cancel"):
                            raise _WallpaperDownloadCancelled()
                        if not ok_c:
                            raise OSError(f"转码失败：{err}")
                        final_size = dst.stat().st_size if dst.is_file() else 0
                        job["bytes"] = final_size
                        job["total"] = final_size or job["total"]
                    else:
                        acc = 0
                        total = max(1, int(job["total"]))

                        def _on_progress(n: int) -> None:
                            nonlocal acc
                            if job.get("cancel"):
                                raise _WallpaperDownloadCancelled()
                            acc += n
                            job["bytes"] = acc
                            job["percent"] = min(99.0, round(acc * 100.0 / total, 1))

                        _copy_atomic(src, dst, on_progress=_on_progress)
                        if job.get("cancel"):
                            raise _WallpaperDownloadCancelled()
                        final_size = dst.stat().st_size if dst.is_file() else 0
                        job["bytes"] = final_size
                        job["total"] = final_size or job["total"]
                    job["percent"] = 100.0
                    job["size"] = final_size
                    job["state"] = "done"
                    log(f"[工坊壁纸] 下载完成：{dst.name}（{final_size} 字节）")
                except _WallpaperDownloadCancelled:
                    # 取消发生在原子替换之后：删掉刚写好的目标，不留半成品条目
                    try:
                        if dst.is_file():
                            dst.unlink()
                    except OSError:
                        pass
                    job["state"] = "cancelled"
                    job["message"] = "已取消下载"
                    log(f"[工坊壁纸] 已取消下载：{display_name}")
                except OSError as exc:
                    import errno as _errno

                    if exc.errno == _errno.ENOSPC:
                        msg = "磁盘空间不足，下载失败"
                    else:
                        msg = f"下载失败：{exc}"
                    job["state"] = "error"
                    job["message"] = msg
                    log(f"[工坊壁纸] 下载失败 {src}：{exc}")
                except Exception as exc:  # noqa: BLE001 - 后台线程异常必须落到任务状态里
                    job["state"] = "error"
                    job["message"] = f"下载失败：{exc}"
                    log(f"[工坊壁纸] 下载异常 {src}：{type(exc).__name__}: {exc}")

            threading.Thread(
                target=_worker, name=f"wallpaper-dl-{job_id}", daemon=True
            ).start()
            log(f"[工坊壁纸] 开始下载：{src.name} -> {dst.name}（{job['total']} 字节）")
            return {
                "ok": True,
                "job_id": job_id,
                "file": dst.name,
                "name": display_name,
                "size": job["total"],
                "reused": False,
                "message": "",
            }
        except OSError as exc:
            return {
                "ok": False,
                "code": "start_failed",
                "job_id": "",
                "file": "",
                "name": display_name,
                "size": 0,
                "reused": False,
                "message": f"无法开始下载：{exc}",
            }

    def get_wallpaper_download_progress(self, job_id: str = "") -> dict:
        """查询下载任务进度（前端约 300ms 轮询一次）。"""
        with self._wallpaper_jobs_lock:
            job = self._wallpaper_jobs.get(job_id)
            if not job:
                return {
                    "ok": False,
                    "job_id": job_id,
                    "state": "missing",
                    "stage": "",
                    "percent": 0,
                    "bytes": 0,
                    "total": 0,
                    "file": "",
                    "name": "",
                    "size": 0,
                    "message": "下载任务不存在（可能程序已重启）",
                }
            return {
                "ok": True,
                "job_id": job_id,
                "state": job["state"],
                "stage": job.get("stage", "copying"),
                "percent": job["percent"],
                "bytes": job["bytes"],
                "total": job["total"],
                "file": job["file"],
                "name": job["name"],
                "size": job.get("size", 0),
                "message": job["message"],
            }

    def cancel_wallpaper_download(self, job_id: str = "") -> dict:
        """取消下载任务：后台线程在下一个分块前发现标记后中止并清理 .part。"""
        with self._wallpaper_jobs_lock:
            job = self._wallpaper_jobs.get(job_id)
            if not job:
                return {"ok": False, "message": "下载任务不存在"}
            if job["state"] in ("done", "error", "cancelled"):
                return {"ok": True, "message": ""}
            job["cancel"] = True
            return {"ok": True, "message": ""}

    def delete_downloaded_wallpaper(self, file_name: str = "") -> dict:
        """删除 wallpapers/ 里的已下载壁纸（只允许该目录内的文件）。"""
        if not isinstance(file_name, str) or not file_name.strip():
            return {"ok": False, "message": "文件名无效"}
        if "/" in file_name or "\\" in file_name or ".." in file_name:
            return {"ok": False, "message": "文件名无效"}
        try:
            root = _user_wallpapers_dir().resolve()
            target = (root / file_name).resolve()
        except (OSError, ValueError) as exc:
            return {"ok": False, "message": f"路径解析失败：{exc}"}
        if target.parent != root:
            return {"ok": False, "message": "该文件不在已下载壁纸目录内，已拒绝删除"}
        if not target.exists():
            return {"ok": True, "message": ""}
        last_exc: OSError | None = None
        # 正在播放的 <video> 切走时 Windows 可能还没释放文件句柄：短重试几次
        for _ in range(10):
            try:
                target.unlink()
                log(f"[工坊壁纸] 已删除已下载壁纸：{target.name}")
                return {"ok": True, "message": ""}
            except FileNotFoundError:
                return {"ok": True, "message": ""}
            except OSError as exc:
                last_exc = exc
                time.sleep(0.15)
        return {"ok": False, "message": f"删除失败（文件可能正被占用）：{last_exc}"}

    def validate_downloaded_wallpapers(self, items=None) -> dict:
        """校验已下载壁纸列表：只保留 wallpapers/ 里真实存在的视频文件，字段规范化。"""
        if not isinstance(items, list):
            return {"ok": True, "items": []}
        kept: list[dict] = []
        seen: set[str] = set()
        for raw in items:
            if not isinstance(raw, dict):
                continue
            file_name = raw.get("file")
            if not isinstance(file_name, str):
                continue
            target = _resolve_downloaded_wallpaper_file(file_name)
            if target is None:
                continue
            marker = target.name.lower()
            if marker in seen:
                continue
            seen.add(marker)
            name = raw.get("name")
            clean_name = name if isinstance(name, str) and name.strip() else target.stem
            source_path = raw.get("sourcePath")
            size = raw.get("size")
            added_at = raw.get("addedAt")
            item_id = raw.get("id")
            try:
                actual_size = int(target.stat().st_size)
            except OSError:
                continue
            kept.append(
                {
                    "id": item_id if isinstance(item_id, str) and item_id.strip() else target.stem,
                    "name": clean_name,
                    "file": target.name,
                    "sourcePath": source_path if isinstance(source_path, str) else "",
                    "size": int(size) if isinstance(size, (int, float)) and size >= 0 else actual_size,
                    "addedAt": int(added_at) if isinstance(added_at, (int, float)) else 0,
                }
            )
        return {"ok": True, "items": kept}


    # ---- 优化：背景视频压缩（扫描 / 开始 / 进度 / 取消）----------------
    def _probe_video_meta(self, path: Path) -> dict:
        """ffprobe 读分辨率 / 帧率 / 时长（按路径+大小+mtime 缓存，扫描多次不重复起进程）。"""
        try:
            st = path.stat()
        except OSError:
            return {"width": 0, "height": 0, "fps": 0.0, "duration": 0.0}
        cache = getattr(self, "_video_probe_cache", None)
        if cache is None:
            self._video_probe_cache = {}
            cache = self._video_probe_cache
        key = (str(path), st.st_size, st.st_mtime_ns)
        if key in cache:
            return cache[key]
        meta = {"width": 0, "height": 0, "fps": 0.0, "duration": 0.0}
        ffprobe = _find_ffprobe()
        if ffprobe:
            try:
                flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
                proc = subprocess.run(
                    [
                        ffprobe, "-v", "error", "-select_streams", "v:0",
                        "-show_entries", "stream=width,height,avg_frame_rate,r_frame_rate",
                        "-show_entries", "format=duration", "-of", "json", str(path),
                    ],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    timeout=8,
                    creationflags=flags,
                )
                if proc.returncode == 0:
                    info = json.loads((proc.stdout or b"{}").decode("utf-8", "replace"))
                    streams = info.get("streams") or []
                    if streams:
                        s0 = streams[0]
                        meta["width"] = int(s0.get("width") or 0)
                        meta["height"] = int(s0.get("height") or 0)
                        rate = str(s0.get("avg_frame_rate") or s0.get("r_frame_rate") or "0/0")
                        try:
                            num, _, den = rate.partition("/")
                            f = float(num) / float(den or 1) if float(den or 1) else 0.0
                            meta["fps"] = round(f, 1) if f > 0 else 0.0
                        except Exception:
                            pass
                    try:
                        meta["duration"] = max(0.0, float((info.get("format") or {}).get("duration") or 0.0))
                    except Exception:
                        pass
            except Exception:
                pass
        cache[key] = meta
        return meta

    def scan_compressible_videos(self) -> dict:
        """扫描程序内可压缩视频并附大小 / 分辨率 / 帧率 / 是否支持压缩。"""
        ffmpeg = _find_ffmpeg()
        items: list[dict] = []
        for c in _collect_video_compress_candidates():
            p = Path(c["sourcePath"])
            try:
                size = p.stat().st_size
            except OSError:
                continue
            meta = self._probe_video_meta(p)
            compressible = p.suffix.lower() == ".mp4" and bool(ffmpeg)
            reason = ""
            if not ffmpeg:
                reason = "未检测到 ffmpeg，无法压缩"
            elif p.suffix.lower() != ".mp4":
                reason = "WebM 暂不支持压缩（请先转成 MP4）"
            items.append(
                {
                    "id": f"{c['kind']}:{c['target']}",
                    "kind": c["kind"],
                    "target": c["target"],
                    "name": c["name"],
                    "playingKey": c["playingKey"],
                    "size": int(size),
                    "ext": p.suffix.lower(),
                    "width": int(meta.get("width") or 0),
                    "height": int(meta.get("height") or 0),
                    "fps": float(meta.get("fps") or 0.0),
                    "duration": float(meta.get("duration") or 0.0),
                    "compressible": compressible,
                    "reason": reason,
                }
            )
        return {"ok": True, "ffmpeg": bool(ffmpeg), "items": items}

    def start_video_compress(self, kind: str = "", target: str = "", fps: int = 30) -> dict:
        """开始压缩一个视频（同一时间只允许一个任务）。

        1080P 上限（长边 ≤1920 等比缩小、不放大）+ 指定帧率（15/30/45/60）
        H.264 CRF23 veryfast + AAC 160k + faststart；先写 .zopt_ 临时文件，
        成功后校验并原子替换原文件；失败 / 取消原文件不动。
        """
        ffmpeg = _find_ffmpeg()
        if not ffmpeg:
            return {"ok": False, "job_id": "", "message": "未检测到 ffmpeg，无法压缩视频"}
        try:
            fps_int = int(fps)
        except (TypeError, ValueError):
            fps_int = 30
        if fps_int not in _VIDEO_COMPRESS_FPS_OPTIONS:
            fps_int = 30
        if kind == "background":
            src = _resolve_background_video_for_compress(target)
        elif kind == "wallpaper":
            src = _resolve_downloaded_wallpaper_file(target)
        else:
            src = None
        if src is None:
            return {"ok": False, "job_id": "", "message": "目标视频不存在或不在可压缩目录内（仅支持 backgrounds/ 的背景视频与 wallpapers/ 的已下载壁纸副本）"}
        if src.suffix.lower() != ".mp4":
            return {"ok": False, "job_id": "", "message": "WebM 暂不支持压缩（请先转成 MP4）"}
        with self._compress_lock:
            active_id = self._compress_active_job
            if active_id:
                ja = self._compress_jobs.get(active_id)
                if ja and ja.get("state") == "running":
                    return {"ok": False, "job_id": "", "message": "已有压缩任务在进行，请等它完成或先取消"}
            job_id = f"vopt-{int(time.time() * 1000)}-{os.urandom(3).hex()}"
            tmp = src.with_name(f"{_VIDEO_COMPRESS_TEMP_PREFIX}{src.stem}_{os.urandom(2).hex()}.mp4")
            try:
                old_size = src.stat().st_size
            except OSError as exc:
                return {"ok": False, "job_id": "", "message": f"读取视频失败：{exc}"}
            meta = self._probe_video_meta(src)
            job = {
                "job_id": job_id,
                "state": "running",
                "percent": 0.0,
                "kind": kind,
                "target": target,
                "name": src.name,
                "src": str(src),
                "tmp": str(tmp),
                "old_size": int(old_size),
                "new_size": 0,
                "fps": fps_int,
                "duration": float(meta.get("duration") or 0.0),
                "message": "",
                "cancel": False,
                "proc": None,
                "created": time.time(),
            }
            self._compress_jobs[job_id] = job
            self._compress_active_job = job_id
        threading.Thread(
            target=self._run_video_compress_job,
            args=(job, ffmpeg, src, tmp, fps_int),
            name=f"video-compress-{job_id}",
            daemon=True,
        ).start()
        log(f"[视频压缩] 开始：{src.name} → 1080P / {fps_int}fps（{old_size} 字节）")
        return {"ok": True, "job_id": job_id, "name": src.name, "old_size": int(old_size), "fps": fps_int, "message": ""}

    def _run_video_compress_job(self, job: dict, ffmpeg: str, src: Path, tmp: Path, fps: int) -> None:
        """后台线程：调 ffmpeg 转码，解析 -progress 更新百分比，成功原子替换原视频。"""
        duration = float(job.get("duration") or 0.0)
        # 两维都必须取偶：-2 只保证「-2 那一维」为偶数，另一维若原样保留 min(1920,iw)
        # 遇到奇数宽/高（如 1001x600）会配合 yuv420p 报 width/height not divisible by 2。
        vf = (
            "scale=w='if(gte(iw,ih),trunc(min(1920,iw)/2)*2,-2)':"
            "h='if(gte(iw,ih),-2,trunc(min(1920,ih)/2)*2)',"
            f"fps={fps}"
        )
        cmd = [
            ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-nostats",
            "-progress", "pipe:1",
            "-i", str(src),
            "-map", "0:v:0", "-map", "0:a:0?",
            "-vf", vf,
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "160k",
            "-movflags", "+faststart",
            str(tmp),
        ]
        try:
            flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                creationflags=flags,
            )
            job["proc"] = proc
            err_chunks: list[bytes] = []

            def _drain() -> None:
                try:
                    for line in proc.stderr:  # type: ignore[union-attr]
                        if len(err_chunks) < 40:
                            err_chunks.append(line)
                except Exception:
                    pass

            threading.Thread(target=_drain, daemon=True).start()
            try:
                for raw_line in proc.stdout:  # type: ignore[union-attr]
                    line = raw_line.decode("utf-8", "replace").strip()
                    if line.startswith("out_time_us=") or line.startswith("out_time_ms="):
                        try:
                            micros = float(line.split("=", 1)[1])
                            sec = micros / 1_000_000.0
                            if duration > 0 and sec >= 0:
                                job["percent"] = max(0.0, min(99.0, round(sec * 100.0 / duration, 1)))
                        except Exception:
                            pass
                    elif line == "progress=end":
                        job["percent"] = 99.0
            except Exception:
                pass
            proc.wait()
            if job.get("cancel"):
                job["state"] = "cancelled"
                job["message"] = "已取消压缩"
                try:
                    if tmp.exists():
                        tmp.unlink()
                except OSError:
                    pass
                log(f"[视频压缩] 已取消：{src.name}")
                return
            if proc.returncode != 0 or not tmp.is_file() or tmp.stat().st_size <= 0:
                err_lines = [
                    ln.strip()
                    for ln in b"".join(err_chunks).decode("utf-8", "replace").strip().splitlines()
                    if ln.strip()
                ]
                # 末尾几行常只是通用的「Nothing was written / Conversion failed」，优先露出真实报错行
                meaningful = [
                    ln for ln in err_lines
                    if not any(k in ln for k in ("Nothing was written", "Conversion failed", "Error opening output file"))
                ]
                tail = (meaningful or err_lines)[-2:]
                reason = " | ".join(tail)[:200] if tail else f"ffmpeg 退出码 {proc.returncode}"
                raise OSError(f"转码失败：{reason}")
            new_size = int(tmp.stat().st_size)
            # 原子替换：目标若还被 <video> 占用会 PermissionError，短重试（前端开始前已先释放播放）
            last_exc = None
            replaced = False
            for _ in range(15):
                try:
                    os.replace(tmp, src)
                    replaced = True
                    break
                except PermissionError as exc:
                    last_exc = exc
                    time.sleep(0.2)
            if not replaced:
                raise OSError(f"替换原视频失败（文件可能仍被占用）：{last_exc}")
            job["new_size"] = new_size
            job["percent"] = 100.0
            job["state"] = "done"
            log(f"[视频压缩] 完成：{src.name} {job['old_size']} → {new_size} 字节（1080P/{fps}fps）")
        except Exception as exc:
            job["state"] = "error"
            job["message"] = str(exc) or "压缩失败"
            try:
                if tmp.exists():
                    tmp.unlink()
            except OSError:
                pass
            log(f"[视频压缩] 失败 {src.name}：{exc}")
        finally:
            job["proc"] = None
            with self._compress_lock:
                if self._compress_active_job == job["job_id"]:
                    self._compress_active_job = ""
                finished = [kv for kv in self._compress_jobs.items() if kv[1].get("state") != "running"]
                if len(finished) > 20:
                    finished.sort(key=lambda kv: kv[1].get("created", 0))
                    for jid, _ in finished[: len(finished) - 20]:
                        self._compress_jobs.pop(jid, None)

    def get_video_compress_progress(self, job_id: str = "") -> dict:
        job = self._compress_jobs.get(job_id)
        if not job:
            return {
                "ok": False, "job_id": job_id, "state": "missing", "percent": 0,
                "name": "", "kind": "", "target": "", "old_size": 0, "new_size": 0,
                "fps": 0, "message": "压缩任务不存在（可能程序已重启）",
            }
        return {
            "ok": True,
            "job_id": job["job_id"],
            "state": job["state"],
            "percent": round(float(job.get("percent") or 0.0), 1),
            "name": job["name"],
            "kind": job["kind"],
            "target": job["target"],
            "old_size": int(job.get("old_size") or 0),
            "new_size": int(job.get("new_size") or 0),
            "fps": int(job.get("fps") or 0),
            "message": job.get("message") or "",
        }

    def cancel_video_compress(self, job_id: str = "") -> dict:
        job = self._compress_jobs.get(job_id)
        if not job:
            return {"ok": False, "message": "压缩任务不存在"}
        if job.get("state") != "running":
            return {"ok": True, "message": ""}
        job["cancel"] = True
        proc = job.get("proc")
        if proc is not None:
            try:
                proc.terminate()
            except Exception:
                pass
        return {"ok": True, "message": ""}

    # ---- 基础窗口操作 -------------------------------------------------
    def _hwnd(self) -> int:
        """取原生窗口句柄（WinForms Form.Handle）。拿不到返回 0。"""
        try:
            return int(self._window.native.Handle.ToInt32())
        except Exception:
            return 0

    def minimize(self) -> bool:
        try:
            self._window.minimize()
            return True
        except Exception as exc:
            log(f"[窗口] 最小化失败：{exc}")
            return False

    def start_drag(self) -> bool:
        """由前端标题栏触发的窗口拖动。

        为什么不用 `WM_NCLBUTTONDOWN + HTCAPTION`（网上最常见的无边框拖动写法）：
        实测在**没有 WS_CAPTION** 的窗口上，系统的标题栏移动循环根本不会启动
        （DefWindowProc 要先确认窗口有标题栏样式），窗口纹丝不动；
        而为了拖动把 WS_CAPTION 加回去，系统标题栏就又出来了。

        所以这里自己跟光标：记下按下时的光标与窗口位置，开一个后台线程轮询
        光标位置去 `SetWindowPos`，直到左键松开。好处是不依赖窗口样式，
        光标移出窗口也不会断；代价是没有 Aero Snap 的贴边分屏。

        最大化时被拖动：先还原再接着拖（和系统行为一致，不会让最大化窗口乱跑）。
        """
        hwnd = self._hwnd()
        if not hwnd:
            return False
        if self._drag_thread is not None and self._drag_thread.is_alive():
            return True
        try:
            user32 = ctypes.windll.user32

            class _POINT(ctypes.Structure):
                _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]

            class _RECT(ctypes.Structure):
                _fields_ = [
                    ("left", ctypes.c_long),
                    ("top", ctypes.c_long),
                    ("right", ctypes.c_long),
                    ("bottom", ctypes.c_long),
                ]

            pt = _POINT()
            rect = _RECT()
            if not user32.GetCursorPos(ctypes.byref(pt)):
                return False
            if not user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                return False

            self._drag_origin = (pt.x, pt.y, rect.left, rect.top)
            self._drag_thread = threading.Thread(
                target=self._drag_loop, args=(hwnd,), daemon=True
            )
            self._drag_thread.start()
            return True
        except Exception as exc:
            log(f"[窗口] 拖动失败：{exc}")
            return False

    def _drag_loop(self, hwnd: int) -> None:
        """拖动线程：跟着光标移动窗口，左键一松就退出。"""
        user32 = ctypes.windll.user32

        class _POINT(ctypes.Structure):
            _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]

        class _RECT(ctypes.Structure):
            _fields_ = [
                ("left", ctypes.c_long),
                ("top", ctypes.c_long),
                ("right", ctypes.c_long),
                ("bottom", ctypes.c_long),
            ]

        VK_LBUTTON = 0x01
        SWP_NOSIZE = 0x0001
        SWP_NOZORDER = 0x0004
        SWP_NOACTIVATE = 0x0010
        origin = self._drag_origin
        if not origin:
            return
        start_cx, start_cy, win_x, win_y = origin
        restored = False
        try:
            while user32.GetAsyncKeyState(VK_LBUTTON) & 0x8000:
                pt = _POINT()
                if not user32.GetCursorPos(ctypes.byref(pt)):
                    time.sleep(0.02)
                    continue
                dx = pt.x - start_cx
                dy = pt.y - start_cy
                # 移动超过阈值才动窗口：单纯点一下标题栏不应该抖
                if not restored and (abs(dx) > 3 or abs(dy) > 3) and self._maximized:
                    self._window.restore()
                    self._maximized = False
                    restored = True
                    rect = _RECT()
                    if user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                        win_x, win_y = rect.left, rect.top
                        start_cx, start_cy = pt.x, pt.y
                        dx = dy = 0
                if abs(dx) > 0 or abs(dy) > 0:
                    user32.SetWindowPos(
                        hwnd,
                        0,
                        win_x + dx,
                        win_y + dy,
                        0,
                        0,
                        SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                    )
                time.sleep(0.012)
        except Exception as exc:
            log(f"[窗口] 拖动中断：{exc}")
        finally:
            self._drag_origin = None

    def minimize_to_tray(self) -> bool:
        """最小化到托盘：有托盘时隐藏窗口，没有托盘时退回普通最小化。

        为什么不直接 hide：托盘创建失败（比如系统策略限制）时 hide 会让
        窗口彻底找不回来，用户只能杀进程。所以必须先确认托盘可用。
        """
        try:
            if self._tray_ready:
                self._window.hide()
                return True
            self._window.minimize()
            return True
        except Exception as exc:
            log(f"[窗口] 最小化到托盘失败：{exc}")
            return False

    def toggle_maximize(self) -> bool:
        """最大化 / 还原，返回操作后是否处于最大化状态。全屏中点击 = 退出全屏。"""
        try:
            if getattr(self, "_fullscreen", False):
                self._exit_fullscreen_via_gui()
                return False
            if self._maximized:
                self._window.restore()
                self._maximized = False
            else:
                self._window.maximize()
                self._maximized = True
            return self._maximized
        except Exception as exc:
            log(f"[窗口] 最大化切换失败：{exc}")
            return self._maximized

    def is_maximized(self) -> bool:
        """返回当前是否最大化（由 Python 侧记录）。"""
        return bool(self._maximized)

    # ---- 全屏（铺满整块屏幕，含任务栏区域）--------------------------
    def _emit_frontend_event(self, name: str, detail_js: str) -> None:
        """后台线程向前端派发 window 自定义事件（GUI 线程里同步 evaluate_js 会自己等自己）。"""
        script = f"window.dispatchEvent(new CustomEvent('{name}',{{detail:{detail_js}}}))"

        def _send() -> None:
            try:
                self._window.evaluate_js(script)
            except Exception:
                pass

        threading.Thread(target=_send, name="frontend-event", daemon=True).start()

    def _enter_fullscreen_sync(self) -> None:
        """**[GUI 线程]** 进入无边框全屏：铺满整块屏幕（含任务栏区域）。"""
        if os.name != "nt":
            return
        try:
            hwnd = self._hwnd()
            if not hwnd:
                log("[全屏] 拿不到窗口句柄，无法进入全屏")
                return
            if getattr(self, "_fullscreen", False):
                return
            from ctypes import wintypes as _wt
            from System.Windows.Forms import Screen as _Screen  # type: ignore

            user32 = ctypes.windll.user32
            rect = _wt.RECT()
            if not user32.GetWindowRect(ctypes.c_void_p(hwnd), ctypes.byref(rect)):
                log("[全屏] 读取窗口位置失败")
                return
            GWL_STYLE = -16
            WS_OVERLAPPEDWINDOW = 0x00CF0000
            WS_POPUP = 0x80000000
            WS_VISIBLE = 0x10000000
            SWP_FRAMECHANGED = 0x0020
            SWP_SHOWWINDOW = 0x0040
            style = int(user32.GetWindowLongW(ctypes.c_void_p(hwnd), GWL_STYLE)) & 0xFFFFFFFF
            self._fullscreen_prev_rect = (int(rect.left), int(rect.top), int(rect.right), int(rect.bottom))
            self._fullscreen_prev_style = style
            self._fullscreen_prev_maximized = bool(self._maximized)
            bounds = _Screen.FromControl(self._window.native).Bounds
            new_style = (style & ~WS_OVERLAPPEDWINDOW) | WS_POPUP | WS_VISIBLE
            signed_style = new_style - 0x100000000 if new_style > 0x7FFFFFFF else new_style
            user32.SetWindowLongW(ctypes.c_void_p(hwnd), GWL_STYLE, ctypes.c_long(signed_style))
            user32.SetWindowPos(
                ctypes.c_void_p(hwnd),
                ctypes.c_void_p(-1),  # HWND_TOPMOST：压过任务栏
                int(bounds.X), int(bounds.Y), int(bounds.Width), int(bounds.Height),
                SWP_FRAMECHANGED | SWP_SHOWWINDOW,
            )
            self._fullscreen = True
            self._maximized = False
            # 通知前端（标题栏图标 / 设置页状态同步）——必须后台线程发，GUI 线程同步 evaluate_js 会卡死
            self._emit_frontend_event("app-fullscreen-changed", "{fullscreen:true}")
            log(f"[全屏] 已进入全屏：({int(bounds.X)},{int(bounds.Y)}) {int(bounds.Width)}x{int(bounds.Height)}")
        except Exception as exc:
            log(f"[全屏] 进入全屏失败：{exc}")

    def _exit_fullscreen_sync(self) -> None:
        """**[GUI 线程]** 退出全屏：还原原来窗口样式 / 位置（进全屏前是最大化就回到最大化）。"""
        if not getattr(self, "_fullscreen", False):
            return
        try:
            hwnd = self._hwnd()
            if hwnd and os.name == "nt":
                user32 = ctypes.windll.user32
                GWL_STYLE = -16
                SWP_FRAMECHANGED = 0x0020
                SWP_SHOWWINDOW = 0x0040
                SWP_NOACTIVATE = 0x0010
                prev_style = getattr(self, "_fullscreen_prev_style", None)
                was_max = bool(getattr(self, "_fullscreen_prev_maximized", False))
                self._fullscreen = False
                if prev_style is not None:
                    signed_style = prev_style - 0x100000000 if prev_style > 0x7FFFFFFF else prev_style
                    user32.SetWindowLongW(ctypes.c_void_p(hwnd), GWL_STYLE, ctypes.c_long(signed_style))
                if was_max:
                    self._window.maximize()
                    self._maximized = True
                else:
                    prev_rect = getattr(self, "_fullscreen_prev_rect", None) or (100, 100, 1380, 920)
                    l, t, r, b = prev_rect
                    insert_after = -1 if self._always_on_top else -2  # TOPMOST / NOTOPMOST
                    user32.SetWindowPos(
                        ctypes.c_void_p(hwnd),
                        ctypes.c_void_p(insert_after),
                        int(l), int(t), int(r - l), int(b - t),
                        SWP_FRAMECHANGED | SWP_SHOWWINDOW | SWP_NOACTIVATE,
                    )
                    self._maximized = False
            else:
                self._fullscreen = False
            self._emit_frontend_event("app-fullscreen-changed", "{fullscreen:false}")
            log("[全屏] 已退出全屏")
        except Exception as exc:
            self._fullscreen = False
            log(f"[全屏] 退出全屏失败：{exc}")

    def _exit_fullscreen_via_gui(self) -> bool:
        if not getattr(self, "_fullscreen", False):
            return False
        return bool(self._gui_invoke(self._exit_fullscreen_sync))

    def set_fullscreen(self, enabled: bool = False) -> dict:
        """开关全屏模式（设置 → 外观 → 全屏）：全屏铺满整块屏幕（含任务栏区域）。"""
        want = bool(enabled)
        if os.name != "nt":
            return {"ok": False, "fullscreen": False, "message": "仅 Windows 支持全屏功能"}
        result: dict = {}

        def _apply() -> None:
            if want:
                self._enter_fullscreen_sync()
            else:
                self._exit_fullscreen_sync()
            result.update(
                {
                    "ok": True,
                    "fullscreen": bool(self._fullscreen),
                    "message": "" if bool(self._fullscreen) == want else "全屏切换未生效（窗口尚未就绪）",
                }
            )

        if not self._gui_invoke(_apply):
            return {
                "ok": False,
                "fullscreen": bool(self._fullscreen),
                "message": "界面尚未就绪，无法切换全屏",
            }
        return result or {"ok": True, "fullscreen": bool(self._fullscreen), "message": ""}

    def get_fullscreen_state(self) -> dict:
        return {
            "ok": True,
            "fullscreen": bool(getattr(self, "_fullscreen", False)),
        }

    def _dispatch_exit_dialog(self) -> None:
        """让前端弹出「确认退出」弹窗（跟随主题的自绘 UI）。

        ⚠️ 必须丢到后台线程里发 evaluate_js：
        系统关闭（Alt+F4 / 任务栏关闭）走的是 WinForms FormClosing，本来就在
        GUI 线程上；而 pywebview 的 evaluate_js 要等 WebView 回包（回包回调
        同样排在 GUI 线程）。在 GUI 线程里同步调用 = 自己等自己，
        表现就是「弹窗出现了，但整个窗口点不动、拖不动、关不掉」。
        """
        if self._exit_dialog_open:
            return
        self._exit_dialog_open = True

        def _worker() -> None:
            # 先让 FormClosing 返回、args.Cancel 生效，再派发前端事件
            time.sleep(0.08)
            try:
                self._window.evaluate_js(
                    "window.dispatchEvent(new CustomEvent('zeray-exit-request'))"
                )
            except Exception as exc:
                log(f"[窗口] 无法通知前端弹退出确认，直接退出：{exc}")
                # ⚠️ 先复位再销毁：destroy() 自己吞异常，万一销毁失败（窗口被
                #    别的线程占着 / 句柄异常），_exit_dialog_open 留在 True 会让
                #    之后所有 close() 都在 `if self._exit_dialog_open: return`
                #    处直接返回 —— 弹窗永远不会再派发，窗口彻底关不掉。
                self._exit_dialog_open = False
                self._exit_confirmed = True
                self.destroy()

        threading.Thread(target=_worker, daemon=True).start()

    def close(self) -> None:
        """按用户设定的关闭行为处理窗口。"""
        # ⚠️ 用 self.get_close_behavior() 而不是直接读文件再 .lower()：
        # 那个方法已经做了类型容错，手改坏的 窗口设置.json 不会让窗口关不掉。
        behavior = self.get_close_behavior()
        log(f"[窗口] 关闭请求，行为={behavior}")

        if behavior == "minimize":
            self.minimize_to_tray()
            return
        if behavior == "close":
            self._exit_confirmed = True
            self.destroy()
            return

        # 默认 ask：交给前端自绘确认框（不再用系统原生对话框）
        if self._exit_dialog_open:
            return
        self._dispatch_exit_dialog()

    def on_window_closing(self) -> bool:
        """Alt+F4 / 任务栏关闭 / 系统关闭统一入口。

        ⚠️ pywebview 这里的返回值语义是「反的」：
        WinForms 后端写的是 `should_cancel = closing.set()`，
        而 `Event.set()` 只有在**某个处理函数返回 False** 时才返回 True，
        随后 `args.Cancel = True` 把这次关闭拦下来。
        所以：返回 False = 取消关闭（自己接手处理），返回 True = 放行。
        （写成 True=取消 会让 Alt+F4 直接退掉，确认弹窗根本弹不出来。）
        """
        if self._exit_confirmed:
            return True

        behavior = self.get_close_behavior()
        log(f"[窗口] 系统关闭事件，行为={behavior}")
        if behavior == "close":
            return True
        if behavior == "minimize":
            # 同样别在 FormClosing 里同步调 GUI：丢后台线程，等这次关闭被取消
            # 之后再由 GUI 线程把窗口藏起来（hide 内部走 Invoke）。
            threading.Thread(target=self.minimize_to_tray, daemon=True).start()
            return False
        if self._exit_dialog_open:
            return False
        self._dispatch_exit_dialog()
        return False

    def confirm_exit(self, minimize: bool = False, remember: bool = False) -> dict:
        """前端确认退出 / 缩小到托盘。

        参数
        ----
        minimize : True = 缩小到托盘；False = 退出程序
        remember : True = 勾了「不再提醒」，把这次的选择写进关闭行为，
                   下次直接按这个行为走，不再弹窗（设置 → 通用 → 关闭行为可改回「每次询问」）
        """
        self._exit_dialog_open = False
        if remember:
            self.set_close_behavior("minimize" if minimize else "close")
        if minimize:
            self.minimize_to_tray()
            return {"ok": True, "action": "minimize", "behavior": self.get_close_behavior()}
        self._exit_confirmed = True
        self.destroy()
        return {"ok": True, "action": "exit", "behavior": self.get_close_behavior()}

    def cancel_exit(self) -> dict:
        """用户点了「取消」：只关闭确认框，什么都不做。"""
        self._exit_dialog_open = False
        return {"ok": True}

    def destroy(self) -> None:
        try:
            self._stop_global_hotkeys()
        except Exception as exc:
            log(f"[全局热键] 退出时停止监听失败：{exc}")
        try:
            self._hide_tray()
            self._window.destroy()
        except Exception as exc:
            log(f"[窗口] 销毁失败：{exc}")

    # ---- 系统托盘（WinForms NotifyIcon，不引入新依赖）------------------
    def _gui_invoke(self, fn) -> bool:
        """把 fn 排到 WinForms 主线程执行（托盘/图标都是 GUI 对象）。"""
        try:
            from System import Action  # type: ignore

            self._window.native.Invoke(Action(fn))
            return True
        except Exception as exc:
            log(f"[窗口] GUI 线程调用失败：{exc}")
            return False

    def _icon_path(self) -> Path:
        if CUSTOM_ICON_FILE.is_file():
            return CUSTOM_ICON_FILE
        return DEFAULT_ICON_FILE

    # ---- 全局热键（设置 → 高级）--------------------------------------
    def _load_global_hotkeys_from_settings(self) -> list[str]:
        """从 设置.json 读已保存的组合键列表（启动时注册用，读坏不抛异常）。"""
        try:
            text, _ = _read_text_tolerant_impl(APP_DIR / "设置.json")
            data = json.loads(text) if text and text.strip() else {}
            raw = data.get("zerayui_global_hotkeys") if isinstance(data, dict) else None
            if isinstance(raw, list):
                return [x.strip() for x in raw if isinstance(x, str) and x.strip()]
        except Exception as exc:
            log(f"[全局热键] 读取设置失败：{exc}")
        return []

    def _stop_global_hotkeys(self) -> None:
        """停掉热键监听线程（线程退出前会自行 UnregisterHotKey）。"""
        th = self._hotkey_thread
        tid = self._hotkey_thread_id
        self._hotkey_thread = None
        self._hotkey_thread_id = None
        if th is not None and th.is_alive():
            try:
                if tid and os.name == "nt":
                    user32 = ctypes.WinDLL("user32", use_last_error=True)
                    user32.PostThreadMessageW.argtypes = [
                        ctypes.c_uint32,
                        ctypes.c_uint,
                        ctypes.c_size_t,
                        ctypes.c_size_t,
                    ]
                    user32.PostThreadMessageW.restype = ctypes.c_bool
                    user32.PostThreadMessageW(tid, _HK_WM_QUIT, 0, 0)
            except Exception as exc:
                log(f"[全局热键] 停止监听线程失败：{exc}")
            th.join(timeout=1.5)

    def _trigger_global_hotkey(self) -> None:
        """WM_HOTKEY 到达：切回 GUI 线程执行窗口显隐（避免跨线程动 WinForms）。"""
        try:
            if not self._gui_invoke(self._toggle_main_window):
                self._toggle_main_window()
        except Exception as exc:
            log(f"[全局热键] 触发切换失败：{exc}")

    def _toggle_main_window(self) -> None:
        """全局热键动作：主窗口可见且在前台 → 隐藏；否则唤出并抢前台。"""
        try:
            hwnd = self._hwnd()
            user32 = ctypes.WinDLL("user32", use_last_error=True)
            user32.GetForegroundWindow.restype = ctypes.c_void_p
            user32.IsWindowVisible.argtypes = [ctypes.c_void_p]
            user32.IsWindowVisible.restype = ctypes.c_bool
            user32.IsIconic.argtypes = [ctypes.c_void_p]
            user32.IsIconic.restype = ctypes.c_bool
            visible = bool(user32.IsWindowVisible(hwnd)) if hwnd else False
            iconic = bool(user32.IsIconic(hwnd)) if hwnd else False
            fg = int(user32.GetForegroundWindow() or 0)
            if visible and not iconic and hwnd and fg == hwnd:
                # 正在使用主窗口：隐藏到托盘（托盘不可用时退回最小化，别把窗口藏丢）
                if self._tray_ready:
                    self._window.hide()
                else:
                    self._window.minimize()
                return
            if iconic:
                try:
                    self._window.restore()
                except Exception:
                    pass
            # 从托盘隐藏 / 最小化 / 被其它窗口盖住 → 显示并激活
            self._on_tray_open()
        except Exception as exc:
            log(f"[全局热键] 切换主窗口显示/隐藏失败：{exc}")

    def _apply_global_hotkeys(self, combos: list[str]) -> dict:
        """（重新）注册全部全局热键；每个组合独立注册，失败项不影响其它项。"""
        if os.name != "nt":
            return {
                "ok": False,
                "supported": False,
                "combos": [],
                "results": [],
                "message": "全局热键仅支持 Windows",
            }
        cleaned = [c.strip() for c in (combos or []) if isinstance(c, str) and c.strip()]
        if len(cleaned) > 32:
            cleaned = cleaned[:32]
        with self._hotkey_lock:
            self._stop_global_hotkeys()
            regular_count=len(cleaned)
            bindings=list(self._studio_bindings)
            cleaned.extend(pair[0] for pair in bindings)
            if not cleaned:
                self._hotkey_combos = []
                self._hotkey_results = []
                return {"ok": True, "supported": True, "combos": [], "results": [], "message": ""}

            results: list[dict] = [{} for _ in cleaned]
            ready = threading.Event()
            holder: dict = {}

            def worker() -> None:
                try:
                    from ctypes import wintypes

                    user32 = ctypes.WinDLL("user32", use_last_error=True)
                    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
                    user32.RegisterHotKey.argtypes = [
                        wintypes.HWND,
                        ctypes.c_int,
                        wintypes.UINT,
                        wintypes.UINT,
                    ]
                    user32.RegisterHotKey.restype = wintypes.BOOL
                    user32.UnregisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int]
                    user32.UnregisterHotKey.restype = wintypes.BOOL
                    user32.GetMessageW.argtypes = [
                        ctypes.POINTER(wintypes.MSG),
                        wintypes.HWND,
                        wintypes.UINT,
                        wintypes.UINT,
                    ]
                    user32.GetMessageW.restype = ctypes.c_int
                    kernel32.GetCurrentThreadId.restype = wintypes.DWORD
                    tid = int(kernel32.GetCurrentThreadId())
                    holder["tid"] = tid
                    self._hotkey_thread_id = tid

                    registered: list[int] = []
                    seen: set[str] = set()
                    for idx, combo in enumerate(cleaned):
                        parsed = parse_global_hotkey(combo)
                        if parsed is None:
                            results[idx] = {
                                "combo": combo,
                                "ok": False,
                                "message": "组合键无效：最多 3 个键，且至少需要一个修饰键 + 一个主键",
                            }
                            continue
                        mods, vk, norm = parsed
                        if norm in seen:
                            results[idx] = {
                                "combo": norm,
                                "ok": False,
                                "message": "与前面的组合键重复",
                            }
                            continue
                        hid = idx + 1
                        ctypes.set_last_error(0)
                        ok = bool(user32.RegisterHotKey(None, hid, mods | _HK_MOD_NOREPEAT, vk))
                        if ok:
                            seen.add(norm)
                            registered.append(hid)
                            results[idx] = {"combo": norm, "ok": True, "message": ""}
                        else:
                            err = ctypes.get_last_error()
                            if err == 1409:
                                msg = "已被系统或其他程序占用"
                            elif err:
                                msg = f"注册失败（错误码 {err}）"
                            else:
                                msg = "注册失败（可能被系统或其他程序占用）"
                            results[idx] = {"combo": norm, "ok": False, "message": msg}

                    ready.set()
                    msg = wintypes.MSG()
                    # 阻塞等消息：WM_HOTKEY 由系统投递到本线程消息队列，
                    # PostThreadMessageW(WM_QUIT) 会让 GetMessageW 返回 0 退出。
                    while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
                        if msg.message == _HK_WM_HOTKEY and not _HK_SUSPENDED:
                            index=int(msg.wParam)-1
                            if regular_count<=index<len(cleaned):
                                studio.trigger(self,bindings[index-regular_count][1])
                            else:
                                self._trigger_global_hotkey()
                        else:
                            user32.TranslateMessage(ctypes.byref(msg))
                            user32.DispatchMessageW(ctypes.byref(msg))
                    for hid in registered:
                        try:
                            user32.UnregisterHotKey(None, hid)
                        except Exception:
                            pass
                except Exception as exc:
                    log(f"[全局热键] 监听线程异常：{exc}")
                    if not ready.is_set():
                        for idx, combo in enumerate(cleaned):
                            if not results[idx]:
                                results[idx] = {
                                    "combo": combo,
                                    "ok": False,
                                    "message": "全局热键初始化失败",
                                }
                        ready.set()
                finally:
                    if self._hotkey_thread_id == holder.get("tid"):
                        self._hotkey_thread_id = None

            th = threading.Thread(target=worker, name="zeray-global-hotkey", daemon=True)
            self._hotkey_thread = th
            th.start()
            ready.wait(timeout=2.0)
            if not ready.is_set():
                results = [{"combo": c, "ok": False, "message": "注册超时"} for c in cleaned]
            normalized = [r.get("combo", c) for r, c in zip(results, cleaned)]
            self._hotkey_combos = normalized[:regular_count]
            self._hotkey_results = results[:regular_count]
            return {
                "ok": True,
                "supported": True,
                "combos": self._hotkey_combos,
                "results": self._hotkey_results,
                "studio": results[regular_count:],
                "message": "",
            }

    def get_global_hotkeys(self) -> dict:
        """读取当前全局热键绑定与每个组合的注册状态。"""
        return {
            "ok": True,
            "supported": os.name == "nt",
            "combos": list(self._hotkey_combos),
            "results": list(self._hotkey_results),
            "message": "" if os.name == "nt" else "全局热键仅支持 Windows",
        }

    def set_hotkey_suspended(self, suspended: bool = False) -> dict:
        """临时挂起 / 恢复全局热键触发（录制组合键时调用，避免按下旧热键直接隐藏窗口）。"""
        global _HK_SUSPENDED
        _HK_SUSPENDED = bool(suspended)
        log(f"[全局热键] 临时挂起触发：{_HK_SUSPENDED}")
        return {"ok": True, "suspended": _HK_SUSPENDED}

    def set_global_hotkeys(self, combos=None) -> dict:
        """更新全局热键绑定（只能用于「唤出 / 隐藏主窗口」）。"""
        supported = os.name == "nt"
        if not isinstance(combos, (list, tuple)):
            return {
                "ok": False,
                "supported": supported,
                "combos": list(self._hotkey_combos),
                "results": list(self._hotkey_results),
                "message": "参数格式错误：需要组合键数组",
            }
        try:
            return self._apply_global_hotkeys([c for c in combos if isinstance(c, str)])
        except Exception as exc:
            log(f"[全局热键] 应用绑定失败：{exc}")
            return {
                "ok": False,
                "supported": supported,
                "combos": list(self._hotkey_combos),
                "results": list(self._hotkey_results),
                "message": f"应用失败：{exc}",
            }

    def _on_tray_open(self, sender=None, args=None) -> None:
        """从托盘恢复主界面（左键单击 / 菜单「打开主界面」/ 双击都会走这里）。"""
        try:
            self._window.show()
            if self._maximized:
                self._window.maximize()
            # show() 只保证可见，不保证抢到前台（最小化到托盘后尤其明显，
            # 窗口会出现在其它窗口后面）。这里再显式激活一次。
            try:
                self._window.native.Activate()
            except Exception:
                pass
        except Exception as exc:
            log(f"[托盘] 打开主界面失败：{exc}")

    def _on_tray_mouse_up(self, sender=None, args=None) -> None:
        """托盘图标的鼠标动作：左键 = 打开主界面，右键 = 弹自绘菜单。"""
        try:
            from System.Windows.Forms import MouseButtons  # type: ignore
        except Exception:
            return
        if args is None:
            return
        if args.Button == MouseButtons.Right:
            self._show_tray_menu()
        elif args.Button == MouseButtons.Left:
            self._on_tray_open()

    def _show_tray_menu(self) -> None:
        """在光标位置弹出跟随主题的托盘菜单。"""
        try:
            from System.Drawing import Point  # type: ignore
            from System.Windows.Forms import Cursor, Screen  # type: ignore

            self._close_tray_menu()
            menu = self._build_tray_menu(self._tray_palette())
            pos = Cursor.Position
            area = Screen.FromPoint(pos).WorkingArea
            x = min(max(area.Left + 4, pos.X - menu.Width + 8), area.Right - menu.Width - 4)
            # 默认弹在光标上方（任务栏在下面时才是"向上"）；上面放不下就往下弹
            y = pos.Y - menu.Height - 8
            if y < area.Top + 4:
                y = pos.Y + 8
            menu.Location = Point(x, y)
            self._tray_menu = menu
            menu.Show()
            menu.Activate()
        except Exception as exc:
            log(f"[托盘] 打开菜单失败：{exc}")

    def _close_tray_menu(self) -> None:
        menu = getattr(self, "_tray_menu", None)
        self._tray_menu = None
        if menu is None:
            return
        try:
            # Form.Close() 会自己 Dispose，这里不要再手动 Dispose：
            # 在菜单项 Click 事件里销毁自己容易踩到 CLR 的访问冲突。
            menu.Close()
        except Exception:
            pass

    def _on_tray_exit(self, sender=None, args=None) -> None:
        # 托盘里的「退出」是用户明确的退出动作，不再弹确认框
        self._exit_confirmed = True
        self.destroy()

    # ---- 程序名 / 托盘菜单配置 ------------------------------------------
    @staticmethod
    def _normalize_display_name(name) -> str:
        """程序名清洗：去首尾空白 / 换行压成空格 / 最长 40 字；空 = 默认 APP_TITLE。"""
        text = str(name or "").replace("\r", " ").replace("\n", " ").strip()
        text = " ".join(text.split())
        return text[:40] if text else APP_TITLE

    def _apply_app_display_name_sync(self, name: str) -> str:
        """**[GUI 线程内调用]** 把程序名应用到原生窗口标题（任务栏 / Alt-Tab）与托盘提示。"""
        display = self._normalize_display_name(name)
        self._app_display_name = display
        hwnd = self._hwnd()
        if hwnd:
            try:
                ctypes.windll.user32.SetWindowTextW(ctypes.c_void_p(hwnd), ctypes.c_wchar_p(display))
            except Exception as exc:
                log(f"[窗口] 设置程序名失败：{exc}")
        try:
            if self._tray is not None:
                self._tray.Text = display[:63]
        except Exception as exc:
            log(f"[托盘] 更新程序名失败：{exc}")
        return display

    def set_app_display_name(self, name: str = "") -> dict:
        """设置程序自定义名称：窗口标题（任务栏显示）与托盘提示同步更新。传空 = 恢复默认。"""
        display = self._normalize_display_name(name)
        ok = self._gui_invoke(lambda: self._apply_app_display_name_sync(display))
        if not ok:
            return {"ok": False, "name": self._app_display_name or APP_TITLE, "message": "无法应用到窗口/托盘（界面尚未就绪）"}
        log(f"[窗口] 程序名已更新为：{display}")
        return {"ok": True, "name": display, "message": ""}

    def get_app_display_name(self) -> str:
        return self._app_display_name or APP_TITLE

    @staticmethod
    def _normalize_tray_entry(raw) -> dict | None:
        if not isinstance(raw, dict):
            return None
        path = raw.get("path")
        if not isinstance(path, str) or not path.strip():
            return None
        name = raw.get("name")
        return {
            "name": name.strip() if isinstance(name, str) and name.strip() else path.strip(),
            "path": path.strip(),
            "kind": raw.get("kind") if isinstance(raw.get("kind"), str) else "program",
            "args": raw.get("args") if isinstance(raw.get("args"), str) else "",
            "workDir": raw.get("workDir") if isinstance(raw.get("workDir"), str) else "",
            "admin": bool(raw.get("admin")),
            "isDir": bool(raw.get("isDir")),
        }

    def set_tray_menu_config(self, config=None) -> dict:
        """接收前端推送的托盘右键菜单配置（前端已按程序列表 / 最近使用解析好条目）。

        config = {
          "openLabel": "打开主界面", "exitLabel": "退出",
          "showFavorites": bool, "favorites": [entry...],
          "showRecent": bool, "recent": [entry...],
          "showCustom": bool, "custom": [entry...],
        }
        每组最多取前 3 条（前端也会截断，后端再兜一层）。
        """
        if not isinstance(config, dict):
            config = {}

        def clean_label(value, fallback: str) -> str:
            text = " ".join(str(value or "").split())
            return text[:24] if text else fallback

        groups: list[dict] = []
        for list_key, flag_key, title in (
            ("favorites", "showFavorites", "收藏内容"),
            ("recent", "showRecent", "最近使用"),
            ("custom", "showCustom", "自定义程序入口"),
        ):
            if not config.get(flag_key):
                continue
            raw_list = config.get(list_key)
            if not isinstance(raw_list, list):
                continue
            entries: list[dict] = []
            seen: set[str] = set()
            for raw in raw_list:
                entry = self._normalize_tray_entry(raw)
                if entry is None:
                    continue
                marker = os.path.normcase(entry["path"])
                if marker in seen:
                    continue
                seen.add(marker)
                entries.append(entry)
                if len(entries) >= 3:
                    break
            if entries:
                groups.append({"title": title, "entries": entries})
        self._tray_menu_config = {
            "openLabel": clean_label(config.get("openLabel"), "打开主界面"),
            "exitLabel": clean_label(config.get("exitLabel"), "退出"),
            "groups": groups,
        }
        return {"ok": True, "groups": len(groups)}

    def _tray_launch_entry(self, entry: dict) -> None:
        """托盘菜单点中「收藏 / 最近 / 自定义入口」条目：后台线程启动，不卡菜单。"""
        def _run() -> None:
            try:
                path = str(entry.get("path") or "")
                if not path:
                    return
                if path.startswith('carddock://'):
                    studio.trigger(self,path.split('/')[-1])
                    return
                kind = entry.get("kind") or "program"
                if kind == "file" or entry.get("isDir"):
                    # 文件 / 目录：与卡片「系统默认方式打开」一致（资源管理器 / 默认程序）。
                    # 卡片 path 可能是相对程序根目录的路径（如 library\xxx），必须先按 APP_DIR 解析，
                    # 否则从其它工作目录启动时 os.startfile 找不到文件、静默失败只写日志。
                    resolved = _resolve_app_path(path)
                    if resolved is None:
                        log(f"[托盘菜单] 路径无效：{path}")
                        return
                    os.startfile(str(resolved))  # type: ignore[attr-defined]
                    return
                r = self.launch_program(
                    path,
                    str(entry.get("args") or ""),
                    str(entry.get("workDir") or ""),
                    bool(entry.get("admin")),
                )
                if isinstance(r, dict) and not r.get("ok"):
                    log(f"[托盘菜单] 启动失败 {path}：{r.get('message')}")
            except Exception as exc:
                log(f"[托盘菜单] 启动异常：{type(exc).__name__}: {exc}")

        threading.Thread(target=_run, name="tray-menu-launch", daemon=True).start()

    def _build_tray(self) -> None:
        """在 GUI 线程里创建托盘图标。失败只记日志，不影响主程序。"""
        try:
            from System.Windows.Forms import NotifyIcon  # type: ignore
            from System.Drawing import Icon as SysIcon  # type: ignore

            icon = NotifyIcon()
            icon.Icon = SysIcon(str(self._icon_path()))
            icon.Text = (self._app_display_name or APP_TITLE)[:63]

            # 菜单不挂给 NotifyIcon（那是系统样式的原生菜单，改不动配色），
            # 右键时我们自己弹一个跟随主题的窗口。
            icon.MouseUp += self._on_tray_mouse_up
            icon.Visible = True
            self._tray = icon
            self._tray_ready = True
            log("[托盘] 已创建系统托盘图标")
        except Exception as exc:
            self._tray = None
            self._tray_ready = False
            log(f"[托盘] 创建失败（最小化将退回任务栏）：{exc}")

    # ---- 托盘菜单：跟随主题（深/浅底 + 主题色悬停）-------------------------
    @staticmethod
    def _system_uses_light_theme() -> bool:
        """读 Windows「应用使用浅色主题」开关。

        为什么需要：设置里的 `theme-mode` 可能是 system（默认），
        托盘菜单拿不到浏览器的 prefers-color-scheme，只能直接问注册表。
        """
        try:
            import winreg

            with winreg.OpenKey(
                winreg.HKEY_CURRENT_USER,
                r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
            ) as key:
                value, _ = winreg.QueryValueEx(key, "AppsUseLightTheme")
                return bool(value)
        except Exception:
            return False

    @staticmethod
    def _normalize_hex(value) -> str:
        """把设置里的主题色洗成 `#RRGGBB`，不合法就回到默认青色。"""
        text = str(value or "").strip()
        if text.startswith("#"):
            text = text[1:]
        if len(text) == 3:
            text = "".join(ch * 2 for ch in text)
        if len(text) != 6:
            return "#98DDD0"
        try:
            int(text, 16)
        except ValueError:
            return "#98DDD0"
        return "#" + text.upper()

    @staticmethod
    def _mix_hex(fg: str, bg: str, alpha: float) -> str:
        """把 fg 按 alpha 混到 bg 上，得到不透明的十六进制色。

        WinForms 菜单项悬停必须是实色（不支持半透明），
        所以要自己算一遍「主题色淡淡铺在底色上」的结果。
        """
        a = max(0.0, min(1.0, alpha))
        out = []
        for i in (1, 3, 5):
            f = int(fg[i : i + 2], 16)
            b = int(bg[i : i + 2], 16)
            out.append(round(f * a + b * (1 - a)))
        return "#{:02X}{:02X}{:02X}".format(*out)

    def _tray_palette(self, settings: dict | None = None) -> dict:
        """算托盘菜单的一套颜色。

        `settings` 传 None 时读磁盘上的 设置.json（启动时）；
        保存设置成功后由调用方直接把新内容传进来，省一次读盘。
        """
        if settings is None:
            settings = {}
            try:
                text, _ = _read_text_tolerant_impl(APP_DIR / "设置.json")
                data = json.loads(text) if text.strip() else {}
                if isinstance(data, dict):
                    settings = data
            except Exception:
                settings = {}

        mode = str(settings.get("theme-mode") or "system")
        if mode == "system":
            light = self._system_uses_light_theme()
        else:
            light = mode == "light"

        accent = self._normalize_hex(settings.get("theme-primary-color"))
        if light:
            bg, fg, border, sep = "#FFFFFF", "#16202E", "#D8DDE6", "#E8EBF1"
            hover = self._mix_hex(accent, "#FFFFFF", 0.22)
        else:
            bg, fg, border, sep = "#1C1F26", "#F2F5FA", "#3A3F4B", "#31353F"
            hover = self._mix_hex(accent, "#1C1F26", 0.32)
        return {
            "light": light,
            "accent": accent,
            "bg": bg,
            "fg": fg,
            "hover": hover,
            "border": border,
            "sep": sep,
        }

    def _build_tray_menu(self, palette: dict):
        """构建一份「跟随主题」的托盘菜单（无边框窗口，不是原生菜单）。

        为什么不用 ContextMenuStrip：
        原生菜单的底色/高亮由系统渲染器决定，Python(pythonnet) 侧对
        `ToolStripRenderer` 的 OnRender* 覆盖和 `ProfessionalColorTable`
        的颜色覆盖都不可靠（实测菜单还是白底、悬停还是系统蓝），
        只能改到 `BackColor`——底色能变，但一悬停又露出系统蓝高亮。
        所以这里用 WinForms 自己画一个小窗口：底色、文字、悬停、边框
        全部来自主题（深/浅 + 主题色），和界面是同一套观感。
        """
        from System.Drawing import Color, ContentAlignment, Font, Region, Size  # type: ignore
        from System.Drawing.Drawing2D import GraphicsPath  # type: ignore
        from System.Windows.Forms import (  # type: ignore
            Button,
            Cursors,
            DockStyle,
            FlatStyle,
            Form,
            FormBorderStyle,
            FormStartPosition,
            Keys,
            Padding,
            Panel,
            Timer,
        )

        def color(hex_str: str) -> Color:
            h = hex_str.lstrip("#")
            return Color.FromArgb(255, int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))

        bg = color(palette["bg"])
        fg = color(palette["fg"])
        hover = color(palette["hover"])
        border = color(palette["border"])
        muted = color(self._mix_hex(palette["fg"], palette["bg"], 0.55))

        # 菜单行：打开主界面 / 退出 / 收藏内容（前 3）/ 最近使用（前 3）/ 自定义程序入口（最多 3）
        cfg = getattr(self, "_tray_menu_config", None) or {}
        rows: list[dict] = [
            {"kind": "action", "text": cfg.get("openLabel") or "打开主界面", "action": self._on_tray_open},
            {"kind": "action", "text": cfg.get("exitLabel") or "退出", "action": self._on_tray_exit},
        ]
        for group in cfg.get("groups") or []:
            entries = group.get("entries") or []
            if not entries:
                continue
            rows.append({"kind": "header", "text": str(group.get("title") or "")})
            for entry in entries:
                rows.append(
                    {
                        "kind": "action",
                        "text": str(entry.get("name") or entry.get("path") or "未命名"),
                        "action": (lambda e=entry: self._tray_launch_entry(e)),
                    }
                )

        item_h = 32
        header_h = 22
        pad = 5
        width = 212
        height = pad * 2 + sum(header_h if r["kind"] == "header" else item_h for r in rows) + len(rows)

        form = Form()
        # .NET 的枚举成员叫 None，和 Python 关键字同名，只能 getattr 取
        form.FormBorderStyle = getattr(FormBorderStyle, "None")
        form.ShowInTaskbar = False
        form.TopMost = True
        form.StartPosition = FormStartPosition.Manual
        # 外圈 1px 用主题边框色，里面盖一块底色 → 相当于画了一圈描边
        form.BackColor = border
        form.Padding = Padding(1)
        form.ClientSize = Size(width, height)
        form.Font = Font("Microsoft YaHei UI", 9.0)

        # 圆角（Region 裁切，四角透出桌面）
        r = 10
        path = GraphicsPath()
        path.AddArc(0, 0, r, r, 180, 90)
        path.AddArc(width - r, 0, r, r, 270, 90)
        path.AddArc(width - r, height - r, r, r, 0, 90)
        path.AddArc(0, height - r, r, r, 90, 90)
        path.CloseFigure()
        form.Region = Region(path)

        body = Panel()
        body.Dock = DockStyle.Fill
        body.BackColor = bg
        form.Controls.Add(body)

        def close_menu() -> None:
            self._close_tray_menu()

        def add_item(text: str, action):
            # 用扁平 Button 而不是 Label：Button 自带 MouseOverBackColor，
            # 悬停高亮由控件自己处理，不依赖 MouseEnter 事件（Label 实测收不到）。
            btn = Button()
            btn.Text = text
            btn.FlatStyle = FlatStyle.Flat
            btn.FlatAppearance.BorderSize = 0
            btn.FlatAppearance.MouseOverBackColor = hover
            btn.FlatAppearance.MouseDownBackColor = hover
            # 不关掉视觉样式时，Flat 按钮会忽略 MouseOverBackColor（还是系统高亮）
            btn.UseVisualStyleBackColor = False
            btn.TextAlign = ContentAlignment.MiddleLeft
            btn.BackColor = bg
            btn.ForeColor = fg
            btn.Padding = Padding(8, 0, 0, 0)
            btn.Cursor = Cursors.Hand
            btn.TabStop = False

            def on_click(sender, e):
                close_menu()
                action()

            btn.Click += on_click
            body.Controls.Add(btn)
            return btn

        def add_header(text: str):
            """分组标题（不可点，灰一点的小字）"""
            lbl = Button()
            lbl.Text = text
            lbl.FlatStyle = FlatStyle.Flat
            lbl.FlatAppearance.BorderSize = 0
            lbl.FlatAppearance.MouseOverBackColor = bg
            lbl.FlatAppearance.MouseDownBackColor = bg
            lbl.UseVisualStyleBackColor = False
            lbl.TextAlign = ContentAlignment.MiddleLeft
            lbl.BackColor = bg
            lbl.ForeColor = muted
            lbl.Padding = Padding(10, 2, 0, 0)
            lbl.TabStop = False
            lbl.Cursor = Cursors.Default
            body.Controls.Add(lbl)
            return lbl

        y_cursor = pad
        for row in rows:
            if row["kind"] == "header":
                hdr = add_header(row["text"])
                hdr.SetBounds(pad, y_cursor, width - pad * 2 - 2, header_h)
                y_cursor += header_h + 1
            else:
                btn = add_item(row["text"], row["action"])
                btn.SetBounds(pad, y_cursor, width - pad * 2 - 2, item_h)
                y_cursor += item_h + 1

        # 失焦自动收起。刚弹出的一瞬间会先收到一次 Deactivate，
        # 用 220ms 的定时器"上膛"，避免菜单一闪就没了。
        armed = {"v": False}

        def on_deactivate(sender, e):
            if armed["v"]:
                close_menu()

        def on_key(sender, e):
            if e.KeyCode == Keys.Escape:
                close_menu()

        form.Deactivate += on_deactivate
        form.KeyPreview = True
        form.KeyDown += on_key

        timer = Timer()
        timer.Interval = 220

        def on_tick(sender, e):
            armed["v"] = True
            timer.Stop()

        timer.Tick += on_tick
        timer.Start()
        return form

    def _apply_tray_icon(self) -> None:
        try:
            from System.Drawing import Icon as SysIcon  # type: ignore

            if self._tray is not None:
                self._tray.Icon = SysIcon(str(self._icon_path()))
        except Exception as exc:
            log(f"[托盘] 更新图标失败：{exc}")

    def _hide_tray(self) -> None:
        self._close_tray_menu()
        try:
            if self._tray is not None:
                self._tray.Visible = False
                self._tray.Dispose()
        except Exception:
            pass
        self._tray = None
        self._tray_ready = False
        self._tray_menu = None

    # ---- 无边框 / 程序图标 -------------------------------------------
    def _strip_caption(self) -> None:
        """去掉系统标题栏（外层的最小化/最大化/关闭）。

        原理：Windows 只为带 `WS_CAPTION` 的窗口绘制标题栏和系统按钮。
        把这个样式位去掉，标题栏就没了；但保留 `WS_THICKFRAME` 等样式，
        窗口仍然是普通窗口 —— 边缘缩放、最大化/还原、阴影、Alt+F4 都照旧。
        """
        hwnd = self._hwnd()
        if not hwnd:
            log("[窗口] 拿不到窗口句柄，跳过无边框处理")
            return
        try:
            user32 = ctypes.windll.user32
            GWL_STYLE = -16
            WS_CAPTION = 0x00C00000
            SWP_NOMOVE = 0x0002
            SWP_NOSIZE = 0x0001
            SWP_NOZORDER = 0x0004
            SWP_FRAMECHANGED = 0x0020
            style = user32.GetWindowLongW(hwnd, GWL_STYLE)
            user32.SetWindowLongW(hwnd, GWL_STYLE, style & ~WS_CAPTION)
            user32.SetWindowPos(
                hwnd,
                0,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED,
            )
            log("[窗口] 已移除系统标题栏（保留原生缩放/最大化）")
        except Exception as exc:
            log(f"[窗口] 去标题栏失败：{exc}")

    def _apply_window_icon(self) -> None:
        """把 .ico 设为窗口图标（任务栏/Alt+Tab 跟着变）。"""
        hwnd = self._hwnd()
        path = str(self._icon_path())
        if not hwnd or not Path(path).is_file():
            return
        try:
            user32 = ctypes.windll.user32
            IMAGE_ICON = 1
            LR_LOADFROMFILE = 0x10
            WM_SETICON = 0x0080
            big = int(user32.LoadImageW(0, path, IMAGE_ICON, 32, 32, LR_LOADFROMFILE))
            small = int(user32.LoadImageW(0, path, IMAGE_ICON, 16, 16, LR_LOADFROMFILE))
            if big:
                user32.SendMessageW(hwnd, WM_SETICON, 1, big)
                self._icon_handles.append(big)
            if small:
                user32.SendMessageW(hwnd, WM_SETICON, 0, small)
                self._icon_handles.append(small)
        except Exception as exc:
            log(f"[窗口] 设置窗口图标失败：{exc}")

    def gui_ready(self) -> None:
        """GUI 起来之后（pywebview.start 的回调）一次性完成原生初始化。

        ⚠️ 两个坑：
        1. pywebview 的回调可能早于 BrowserView 创建（此时 window.native 还是 None）；
        2. `window.native` 有了、但 WinForms 控件**还没创建句柄**时调 Invoke 会抛
           「在创建窗口句柄之前，不能在控件上调用 Invoke」—— 那时去标题栏/托盘
           全都没做，窗口会带着系统标题栏和双份按钮出现。
        所以等到 native 存在 **且 IsHandleCreated 为真** 再排到 GUI 线程；
        万一 Invoke 还是失败（极端时序），退化成轮询重试而不是直接放弃。
        """
        native = None
        for _ in range(200):  # 最多等 10 秒
            native = getattr(self._window, "native", None)
            if native is not None:
                try:
                    if bool(getattr(native, "IsHandleCreated", True)):
                        break
                except Exception:
                    break
            time.sleep(0.05)
        else:
            log("[窗口] 等待原生窗口超时，跳过无边框 / 托盘初始化")
            return

        def _setup() -> None:
            self._strip_caption()
            # 去掉标题栏后 WinForms 默认会把「最大化」算成整块屏幕（会盖住任务栏），
            # 显式把最大化边界限制在工作区，行为和普通窗口一致。
            try:
                from System.Windows.Forms import Screen  # type: ignore

                form = self._window.native
                form.MaximizedBounds = Screen.FromControl(form).WorkingArea
            except Exception as exc:
                log(f"[窗口] 设置最大化边界失败：{exc}")
            self._apply_window_icon()
            self._build_tray()
            # 启动时恢复用户自定义程序名（设置.json 的 app-display-name → 窗口标题 / 托盘提示）
            try:
                text, _ = _read_text_tolerant_impl(APP_DIR / "设置.json")
                saved_settings = json.loads(text) if text and text.strip() else {}
                saved_name = saved_settings.get("app-display-name") if isinstance(saved_settings, dict) else ""
                if isinstance(saved_name, str) and saved_name.strip():
                    self._apply_app_display_name_sync(saved_name)
            except Exception as exc:
                log(f"[窗口] 读取自定义程序名失败（用默认名）：{exc}")
            # 启动恢复全屏模式（设置.json：fullscreen-mode-enabled）
            try:
                text, _ = _read_text_tolerant_impl(APP_DIR / "设置.json")
                fs_settings = json.loads(text) if text and text.strip() else {}
                if isinstance(fs_settings, dict) and fs_settings.get("fullscreen-mode-enabled") is True:
                    self._enter_fullscreen_sync()
            except Exception as exc:
                log(f"[全屏] 启动恢复全屏失败：{exc}")
            try:
                self._apply_global_hotkeys(self._load_global_hotkeys_from_settings())
            except Exception as exc:
                log(f"[全局热键] 启动注册失败：{exc}")
            if self._start_minimized:
                # 开机自启 + 勾了「开机最小化启动」：窗口刚建好就收进托盘
                self.minimize_to_tray()

        for _ in range(20):
            if self._gui_invoke(_setup):
                return
            time.sleep(0.1)
        log("[窗口] 原生初始化多次重试仍失败（不影响使用，但会保留系统标题栏）")

    # ---- 程序图标（设置 → 外观）--------------------------------------
    def _icon_data_url(self) -> str:
        try:
            from io import BytesIO
            import base64

            from PIL import Image  # type: ignore

            with Image.open(self._icon_path()) as im:
                im = im.convert("RGBA")
                im.thumbnail((96, 96), Image.LANCZOS)
                buf = BytesIO()
                im.save(buf, format="PNG")
            return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
        except Exception:
            return ""

    def get_app_icon(self) -> dict:
        return {
            "ok": DEFAULT_ICON_FILE.is_file() or CUSTOM_ICON_FILE.is_file(),
            "custom": CUSTOM_ICON_FILE.is_file(),
            "path": str(self._icon_path()),
            "preview": self._icon_data_url(),
        }

    def set_app_icon(self, image_path: str) -> dict:
        """把用户选的图片转成根目录的 .ico，并立刻应用为托盘/窗口图标。"""
        try:
            src = Path(image_path)
        except (TypeError, ValueError):
            return {"ok": False, "message": "路径无效"}
        if not src.is_file():
            return {"ok": False, "message": "图片不存在或无法访问"}
        try:
            from PIL import Image  # type: ignore

            with Image.open(src) as im:
                im = im.convert("RGBA")
                # 正方形裁切（居中），避免非正方形图片被拉伸成怪比例
                w, h = im.size
                side = min(w, h)
                if w != h:
                    left = (w - side) // 2
                    top = (h - side) // 2
                    im = im.crop((left, top, left + side, top + side))
                im.save(
                    CUSTOM_ICON_FILE,
                    format="ICO",
                    sizes=[(256, 256), (64, 64), (48, 48), (32, 32), (16, 16)],
                )
        except Exception as exc:
            return {"ok": False, "message": f"图片转 ico 失败：{exc}"}

        def _apply() -> None:
            self._apply_window_icon()
            self._apply_tray_icon()

        self._gui_invoke(_apply)
        log(f"[图标] 已更新程序图标：{CUSTOM_ICON_FILE}")
        return {"ok": True, "path": str(CUSTOM_ICON_FILE), "preview": self._icon_data_url()}

    def reset_app_icon(self) -> dict:
        try:
            if CUSTOM_ICON_FILE.is_file():
                CUSTOM_ICON_FILE.unlink()
        except OSError as exc:
            return {"ok": False, "message": f"删除自定义图标失败：{exc}"}

        def _apply() -> None:
            self._apply_window_icon()
            self._apply_tray_icon()

        self._gui_invoke(_apply)
        log("[图标] 已恢复默认程序图标")
        return {"ok": True, "path": str(self._icon_path()), "preview": self._icon_data_url()}

    # ---- 置顶（灵动岛常驻用）-----------------------------------------
    @staticmethod
    def _read_topmost(hwnd: int) -> bool:
        """读取窗口真实的置顶位（WS_EX_TOPMOST），而不是我们自己的缓存标志。

        为什么要读真实位：缓存标志一旦和系统状态不一致，
        界面就会出现「开关显示关、窗口其实置顶」这类鬼状态。
        """
        if os.name != "nt" or not hwnd:
            return False
        try:
            GWL_EXSTYLE = -20
            WS_EX_TOPMOST = 0x00000008
            ex = ctypes.windll.user32.GetWindowLongW(
                ctypes.c_void_p(hwnd), GWL_EXSTYLE
            )
            return bool(int(ex) & WS_EX_TOPMOST)
        except Exception:
            return False

    def set_always_on_top(self, enabled: bool) -> dict:
        """把主窗口设为置顶 / 取消置顶，返回真实结果。

        不能用 pywebview 的 window.on_top：它会去调 gui.set_on_top，
        而 js_api 方法跑在独立线程里，与 GUI 主线程互等会造成界面无响应（卡死）。
        这里直接用 Win32 的 SetWindowPos 操作 HWND，最稳且不阻塞。

        返回 {"ok": bool, "enabled": bool, "message": str}：
        必须显式区分「操作是否成功」和「操作后的置顶状态」。
        历史 Bug：这里以前直接返回置顶状态，而取消置顶后状态本来就是 False，
        前端把返回值当成功标志 → 每次关闭都判为失败，开关点不动。
        """
        if os.name != "nt":
            return {
                "ok": False,
                "enabled": False,
                "message": "当前系统不支持窗口置顶（仅 Windows）",
            }

        hwnd = self._get_hwnd()
        if not hwnd:
            log("[窗口] 置顶失败：拿不到窗口句柄")
            return {
                "ok": False,
                "enabled": bool(self._always_on_top),
                "message": "未找到主窗口句柄，无法置顶",
            }

        HWND_TOPMOST = -1
        HWND_NOTOPMOST = -2
        SWP_NOSIZE = 0x0001
        SWP_NOMOVE = 0x0002
        SWP_NOACTIVATE = 0x0010
        insert_after = HWND_TOPMOST if enabled else HWND_NOTOPMOST

        err = 0
        try:
            kernel32 = ctypes.windll.kernel32
            user32 = ctypes.windll.user32
            kernel32.SetLastError(0)
            ok = user32.SetWindowPos(
                ctypes.c_void_p(hwnd),
                ctypes.c_void_p(insert_after),
                0,
                0,
                0,
                0,
                SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE,
            )
            err = int(kernel32.GetLastError())
        except Exception as exc:
            log(f"[窗口] 置顶异常：{exc}")
            return {
                "ok": False,
                "enabled": self._read_topmost(hwnd),
                "message": f"置顶操作异常：{exc}",
            }

        # 无论成败都回读真实置顶位，保证前端拿到的是系统实际状态
        real = self._read_topmost(hwnd)
        self._always_on_top = real
        if ok:
            log(f"[窗口] 置顶请求 enabled={enabled} 成功，当前真实置顶位={real}")
            return {"ok": True, "enabled": real}

        log(f"[窗口] 置顶失败：SetWindowPos 返回 0，GetLastError={err}，真实置顶位={real}")
        return {
            "ok": False,
            "enabled": real,
            "message": f"设置窗口置顶失败（SetWindowPos 返回 0，GetLastError={err}）",
        }

    def _get_hwnd(self) -> int:
        """取主窗口的 HWND（多种途径兜底）。

        pywebview 6.x（Windows / WinForms 后端）会把 WinForms 窗体挂到
        window.native 上，window.native.Handle.ToInt32() 就是本窗口 HWND，
        这是最可靠的来源（实测与本进程顶层窗口枚举结果一致）。
        其余途径（标题查找 / 按 pid 枚举）仅作兜底。
        """
        # 1) 首选 pywebview 6.x 暴露的 WinForms 窗体句柄
        try:
            win = self._window
            native = getattr(win, "native", None)
            if native is not None:
                handle = getattr(native, "Handle", None)
                if handle is not None:
                    v = int(handle.ToInt32())
                    if v:
                        return v
        except Exception:
            pass

        # 2) 某些后端/版本会把句柄直接挂出来
        try:
            win = self._window
            for attr in ("hwnd", "_hwnd"):
                v = getattr(win, attr, None)
                if v:
                    return int(v)
            gui = getattr(win, "gui", None)
            if gui is not None:
                for attr in ("hwnd", "_hwnd"):
                    v = getattr(gui, attr, None)
                    if v:
                        return int(v)
        except Exception:
            pass

        if os.name != "nt":
            return 0

        try:
            user32 = ctypes.windll.user32
            # 句柄是无符号指针，不声明 restype 会按 32 位 int 截断，必须显式声明
            user32.FindWindowW.restype = ctypes.c_void_p
            user32.FindWindowW.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p]

            # 3) 先按当前窗口标题精确查找
            title = ""
            try:
                title = self._window.title or ""
            except Exception:
                title = ""
            for t in (title, APP_TITLE):
                if not t:
                    continue
                h = user32.FindWindowW(None, t)
                if h:
                    return int(h)

            # 4) 枚举顶层窗口，找属于本进程且可见、有标题的那个
            pid_self = os.getpid()
            found = []

            WNDENUMPROC = ctypes.WINFUNCTYPE(
                ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p
            )

            def callback(hwnd, _lparam):
                try:
                    pid = ctypes.c_ulong()
                    user32.GetWindowThreadProcessId(
                        ctypes.c_void_p(hwnd), ctypes.byref(pid)
                    )
                    if pid.value != pid_self:
                        return True
                    if not user32.IsWindowVisible(ctypes.c_void_p(hwnd)):
                        return True
                    # 只要有标题就认为是主窗口
                    length = user32.GetWindowTextLengthW(ctypes.c_void_p(hwnd))
                    if length > 0:
                        found.append(int(hwnd))
                    return True
                except Exception:
                    return True

            user32.EnumWindows(WNDENUMPROC(callback), None)
            if found:
                return found[0]
        except Exception as exc:
            log(f"[窗口] 枚举句柄失败：{exc}")

        return 0

    def get_always_on_top(self) -> bool:
        """返回窗口**真实**的置顶状态（读 WS_EX_TOPMOST，不靠缓存标志）。"""
        hwnd = self._get_hwnd()
        if hwnd:
            real = self._read_topmost(hwnd)
            self._always_on_top = real
            return real
        return bool(self._always_on_top)

    # ---- 关闭行为偏好 -------------------------------------------------
    #
    # ⚠️ `窗口设置.json` 是**用户可以手改**的文件。里面 close_behavior 可能是
    #    数字 / 布尔 / 列表 / 字典（手滑、别的工具写过、旧版本写坏）。
    #    以前这里直接 `.lower()`，非字符串就抛 AttributeError →
    #    `close()` 和 `get_close_behavior()` 两个入口一起崩 →
    #    **点关闭按钮窗口关不掉**，设置页也读不到当前行为。
    #    所以统一在一个地方做类型判断，非法值一律回落 "ask"。
    _CLOSE_BEHAVIORS = ("ask", "close", "minimize", "exit")

    def get_close_behavior(self) -> str:
        raw = read_window_prefs().get("close_behavior")
        if not isinstance(raw, str):
            return "ask"
        value = raw.strip().lower()
        return value if value in self._CLOSE_BEHAVIORS else "ask"

    def set_close_behavior(self, behavior: str) -> bool:
        raw = behavior if isinstance(behavior, str) else ""
        value = raw.strip().lower()
        if value not in self._CLOSE_BEHAVIORS:
            value = "ask"
        prefs = read_window_prefs()
        prefs["close_behavior"] = value
        # 只有真的落盘成功才回 True，否则前端会显示「已保存」但实际不生效
        if not write_window_prefs(prefs):
            return False
        log(f"[窗口] 关闭行为已保存：{value}")
        return True

    # ---- 开机自启（设置 → 通用）----------------------------------------
    def check_nexbox_auto_start(self) -> dict:
        """查询开机自启状态。

        返回 {"ok", "supported", "enabled", "minimizedStart", "message"}。
        非 Windows 时 supported=False，前端据此禁用开关并提示「不支持」。
        """
        if os.name != "nt":
            return {"ok": True, "supported": False, "enabled": False,
                    "minimizedStart": False, "message": "当前系统不支持开机自启"}
        command = read_autostart_command()
        if command and "启动.py" in command and "studio_start.py" not in command:
            if write_autostart(True, _autostart_command("--autostart" in command)):
                command = read_autostart_command()
        return {
            "ok": True,
            "supported": True,
            "enabled": bool(command),
            "minimizedStart": bool(command and "--autostart" in command),
            "message": "",
        }

    def set_nexbox_auto_start(self, enable: bool = False, minimizedStart: bool = False) -> dict:
        """写入 / 删除 HKCU Run 自启项。"""
        if os.name != "nt":
            return {"ok": False, "enabled": False, "message": "当前系统不支持开机自启"}
        want = bool(enable)
        mini = bool(minimizedStart) if want else False
        command = _autostart_command(mini)
        if not write_autostart(want, command):
            return {"ok": False, "enabled": bool(read_autostart_command()),
                    "message": "写入开机自启失败，请检查杀毒软件或权限设置"}
        log(f"[自启] 开机自启已{'开启' if want else '关闭'}"
            + ("（开机最小化启动）" if mini else ""))
        return {"ok": True, "enabled": want, "message": ""}

    # ---- 系统用户名（首页问候语「晚上好，XXX」用）-----------------------
    def get_system_username(self) -> str:
        try:
            import getpass

            return getpass.getuser()
        except Exception:
            return "User"

    # ---- 首页「我的程序」：分页 + 快捷方式 ---------------------------------
    # 前端把分页/快捷方式整份存成 JSON（项目根\程序列表.json），后端只负责
    # 前端做不到的三件事：弹原生选择框、启动程序、在资源管理器里定位文件。
    #
    # ⚠️ 返回值一律是 dict（带 ok / message），不要改成裸 bool：
    #    「操作是否成功」和「操作后的状态」混在一个布尔里最容易判反
    #    （维护文档 §2.5、§2.6 两个真实翻车案例）。
    def pick_program_file(self, mode: str = "program") -> dict:
        """选一个要启动的程序 / 快捷方式 / 脚本，或者任意文件。

        mode:
          - "program"（默认）只列可执行类型
          - "any"           一律放开（添加图片/视频/文档时用）
        返回 {"ok", "path", "name", "dir", "message"}
        name 去掉扩展名，直接拿来当默认显示名（用户还能改）。
        """
        if self._window is None:
            return {"ok": False, "path": "", "name": "", "dir": "", "message": "窗口未就绪"}
        try:
            import webview  # type: ignore

            # pywebview 的过滤器格式有严格校验：描述里不能有括号嵌套，
            # 扩展名必须是 *.xxx，且不能带换行（踩过）。
            if mode == "any":
                file_types = ("所有文件 (*.*)",)
            else:
                file_types = (
                    "程序 (*.exe;*.lnk;*.bat;*.cmd;*.msc)",
                    "所有文件 (*.*)",
                )
            dialog_type = (
                getattr(getattr(webview, "FileDialog", None), "OPEN", None)
                or webview.OPEN_DIALOG
            )
            result = self._window.create_file_dialog(
                dialog_type, allow_multiple=False, file_types=file_types
            )
            if not result:
                return {"ok": False, "path": "", "name": "", "dir": "", "message": "已取消"}

            chosen = result[0] if isinstance(result, (list, tuple)) else result
            p = Path(chosen)
            return {
                "ok": True,
                "path": str(p),
                "name": p.stem or p.name,
                "dir": str(p.parent),
                "message": "",
            }
        except Exception as exc:
            log(f"[启动器] 选择程序失败：{exc}")
            return {
                "ok": False,
                "path": "",
                "name": "",
                "dir": "",
                "message": f"选择程序失败：{exc}",
            }

    def save_launcher_icon(self, source: str) -> dict:
        """把用户选的图标复制到 项目根/icons/，返回 {"ok","url","path","message"}。

        为什么要复制：用户选完把原图删掉/移走很常见，直接引用原路径会变成破图。
        文件名只用 ASCII —— 中文名要经过「磁盘路径 → URL 编码 → HTTP 请求 →
        urllib 解码 → 磁盘查表」整条链路，任何一环没处理好就是 404（踩过）。
        """
        try:
            src = Path(source)
        except (TypeError, ValueError):
            return {"ok": False, "url": "", "path": "", "message": "路径无效"}
        if not src.is_file():
            return {"ok": False, "url": "", "path": "", "message": "文件不存在或无法访问"}

        import hashlib
        import re

        try:
            stat = src.stat()
            stem_hash = hashlib.sha1(
                f"{src.resolve()}-{stat.st_size}-{stat.st_mtime_ns}".encode()
            ).hexdigest()[:10]
        except OSError:
            stem_hash = hashlib.sha1(str(src).encode()).hexdigest()[:10]

        ascii_stem = re.sub(r"[^A-Za-z0-9_-]", "", src.stem)[:30] or "icon"
        suffix = src.suffix.lower()
        if not re.fullmatch(r"\.[A-Za-z0-9]{1,8}", suffix):
            suffix = ".png"

        try:
            dst_dir = _user_icons_dir()
            dst_dir.mkdir(parents=True, exist_ok=True)
            dst = dst_dir / f"{ascii_stem}_{stem_hash}{suffix}"
            # 同背景图：不能因为同名文件存在就跳过（可能是上次复制的半截残骸），
            # 用原子复制覆盖它。
            _copy_atomic(src, dst)
            return {
                "ok": True,
                "url": f"/user-icons/{dst.name}",
                "path": str(dst),
                "message": "",
            }
        except OSError as exc:
            log(f"[启动器] 复制图标失败：{exc}")
            return {"ok": False, "url": "", "path": "", "message": f"复制图标失败：{exc}"}

    def extract_program_icon(self, program: str) -> dict:
        """从 exe 里抽一个图标缓存成 png，返回 {"ok","url","message"}。

        实现用 PowerShell + System.Drawing（Windows 自带 .NET），**不引入 Pillow**。
        抽不出来不算故障：前端会退化成「首字母色块」，所以失败只记日志不报错。
        结果按「路径+大小+修改时间」缓存，同一个 exe 不会反复调 PowerShell。
        """
        if os.name != "nt":
            return {"ok": False, "url": "", "message": "仅支持 Windows"}
        # ⚠️ 必须走 _resolve_app_path，不能裸 Path(program)。
        #
        # 卡片里最常见的是 `library\xxx\die.exe` 这种**相对程序目录**的路径
        # （复制进库的条目一律存相对路径，这样整个文件夹拷到别的电脑还能用）。
        # 裸 Path() 会按**进程当前工作目录**去找：
        #   · 从桌面快捷方式的「起始位置」启动、
        #   · 命令行在别的目录下 `python D:\某处\main.py`、
        #   · 一键提权重启后父进程的 cwd 不同、
        #   · 换一台电脑后从任意位置双击 ——
        # 只要 cwd 不是程序目录，is_file() 就是 False，
        # 于是**所有程序卡的图标都抽不出来**，卡片集体退化成首字母色块，
        # 而且用户完全无从察觉（只是"图标没了"）。
        # 实测：同一份 library\...\die.exe，cwd=程序目录时 ok=True，
        #       cwd=C:\Windows 时 ok=False（message="文件不存在"）。
        # 本文件里 path_info / paths_exist / path_stats / diff_dir / make_thumbnail
        # 早就都做了这个解析，只有这里漏了。
        src = _resolve_app_path(program) if isinstance(program, str) else None
        if src is None:
            return {"ok": False, "url": "", "message": "路径无效"}

        # ⭐ 快捷方式：先展开成真身再抽图标（用户要求：lnk 要展开找真正的路径）。
        #
        # 为什么 lnk 不能直接抽：ExtractAssociatedIcon(某个.lnk) 抽到的是
        # **lnk 文件类型自己的图标**（一张白纸带箭头），几乎所有 lnk 抽出来都一样，
        # 卡片上一排一模一样的图标，用户完全分不清哪个是哪个。
        # 展开成目标 exe 之后每个程序才有自己的图标。
        #
        # lnk 自带自定义 IconLocation（用户手动换过图标）时优先用它 —— 那才是
        # 用户自己挑的样子，比目标程序的图标更符合预期。
        if src.suffix.lower() == ".lnk":
            info = _shortcut_expand(src)
            icon_hint = (info.get("icon") or "").split(",")[0].strip()
            picked = None
            if icon_hint:
                try:
                    cand = Path(_expand_env_text(icon_hint))
                    if cand.is_file():
                        picked = cand
                except (OSError, ValueError):
                    picked = None
            if picked is None:
                picked = _unwrap_shortcut(src, want="file")
            if picked is not None and Path(picked) != src:
                log(f"[启动器] 抽图标前展开快捷方式：{src} -> {picked}")
                src = Path(picked)

        if not src.is_file():
            return {"ok": False, "url": "", "message": "文件不存在"}

        import hashlib

        try:
            stat = src.stat()
            key = hashlib.sha1(
                f"{src.resolve()}-{stat.st_size}-{int(stat.st_mtime)}".encode()
            ).hexdigest()[:12]
        except OSError:
            return {"ok": False, "url": "", "message": "读取文件信息失败"}

        try:
            dst_dir = _user_icons_dir()
            dst_dir.mkdir(parents=True, exist_ok=True)
            dst = dst_dir / f"exe_{key}.png"
            if dst.is_file() and dst.stat().st_size > 0:
                return {"ok": True, "url": f"/user-icons/{dst.name}", "message": ""}

            # 单引号转义：PowerShell 里用 '' 表示一个字面单引号
            src_ps = str(src).replace("'", "''")
            dst_ps = str(dst).replace("'", "''")
            script = (
                "Add-Type -AssemblyName System.Drawing;"
                f"$i=[System.Drawing.Icon]::ExtractAssociatedIcon('{src_ps}');"
                "if($i -eq $null){exit 2};"
                f"$i.ToBitmap().Save('{dst_ps}',[System.Drawing.Imaging.ImageFormat]::Png);"
                "$i.Dispose()"
            )
            flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            proc = subprocess.run(
                [
                    "powershell.exe",
                    "-NoProfile",
                    "-NonInteractive",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-Command",
                    script,
                ],
                capture_output=True,
                timeout=10,
                creationflags=flags,
            )
            if proc.returncode != 0 or not dst.is_file() or dst.stat().st_size == 0:
                return {"ok": False, "url": "", "message": "该程序没有可提取的图标"}
            return {"ok": True, "url": f"/user-icons/{dst.name}", "message": ""}
        except (OSError, subprocess.SubprocessError) as exc:
            log(f"[启动器] 提取图标失败：{exc}")
            return {"ok": False, "url": "", "message": f"提取图标失败：{exc}"}
        except Exception as exc:
            log(f"[启动器] 提取图标异常：{exc}")
            return {"ok": False, "url": "", "message": f"提取图标失败：{exc}"}

    def launch_program(
        self,
        path: str,
        args: str = "",
        work_dir: str = "",
        admin: bool = False,
    ) -> dict:
        """启动一个程序 / 快捷方式 / 脚本。

        用 ShellExecute 的 "open" 谓词（`os.startfile` 走的就是它），
        不用 subprocess.Popen：后者对 .lnk、带空格的路径、需要 UAC 清单的 exe
        都不如 ShellExecute 靠谱（.lnk 会直接报「不是有效的 Win32 应用」）。

        支持相对路径（`library\\xxx.exe`），会自动按程序目录解析。

        参数（args / work_dir / admin）都只有「真的填了才生效」：
          - 三个都没填 → 走以前的老路子 os.startfile，行为完全不变
          - 填了任意一个 → 改用 ShellExecuteW（要带参数只能靠它）
        之所以不统一用 ShellExecuteW：老路径被大量实测过（.lnk / UAC 清单 /
        带空格路径都能起），没必要为了新功能去改一条已经稳定的路。

        admin=True 走 "runas" 谓词（会弹 UAC），只对 .exe 有意义；
        用户点「取消」时 ShellExecuteW 返回 <= 32，按失败报出去。

        ⭐ 快捷方式（.lnk）会被**先展开再启动**（用户明确要求）：
        拿到 lnk 不要拿 lnk 自己去 startfile，而是解析出它真正指向的目标，
        然后启动那个目标。好处：
          · 换台电脑后 lnk 里记的相对路径 / 环境变量仍能被正确展开；
          · 「以管理员身份启动」对 lnk 本来无效（runas 作用在 lnk 上会报
            "该文件没有与之关联的应用"），展开成 exe 之后才真的能提权；
          · 用户在卡片里配的参数能正常拼给目标程序。

        展开失败（目标已被删除 / 不是普通路径）时**退回原 lnk 启动** ——
        那说明系统自己可能还有别的解释方式，比直接报错更接近用户预期。
        """
        p = _resolve_app_path(path)
        if p is None:
            return {"ok": False, "message": "路径无效"}
        if not p.exists():
            return {"ok": False, "message": "文件不存在，可能已被移动或删除"}

        raw_args = args.strip() if isinstance(args, str) else ""
        raw_dir = work_dir.strip() if isinstance(work_dir, str) else ""
        use_admin = bool(admin)

        # 快捷方式展开：拿到真身再往下走（这一段是本次改动的核心）
        link_info = _shortcut_expand(p)
        if link_info.get("is_shortcut"):
            if link_info.get("ok"):
                try:
                    real = Path(link_info["target"])
                except (KeyError, TypeError, ValueError):
                    real = p
                if real != p:
                    log(
                        f"[启动器] 快捷方式已展开：{p} -> {real}"
                        f"（来源 {link_info.get('method') or '未知'}）"
                    )
                    # lnk 里自带的参数 / 工作目录：用户没在卡片上单独填时继承它。
                    # 这是「双击 lnk」的原始语义，不能丢。
                    if not raw_args and link_info.get("args"):
                        raw_args = str(link_info["args"])
                    if not raw_dir and link_info.get("work_dir"):
                        raw_dir = str(link_info["work_dir"])
                    if not use_admin and link_info.get("run_as_admin"):
                        use_admin = True
                        log("[启动器] 该快捷方式勾选了「以管理员身份运行」，已继承")
                    p = real
            else:
                # 展开不出来：保留 lnk 走系统默认行为，只记一条日志。
                # 绝不能因此判卡片失效 —— 目标可能只是暂时离线（U 盘没插）。
                log(
                    f"[启动器] 快捷方式展开失败，改用原 lnk 启动：{p}"
                    f"（{link_info.get('message') or '未知原因'}）"
                )

        if not p.exists():
            return {
                "ok": False,
                "message": f"快捷方式指向的目标不存在，可能已被移动或删除：{p}",
            }

        # 老路径：什么都没配，保持原样（用 os.startfile）
        if not raw_args and not raw_dir and not use_admin:
            try:
                if os.name == "nt":
                    os.startfile(str(p))  # type: ignore[attr-defined]
                else:
                    subprocess.Popen(["xdg-open", str(p)])
                log(f"[启动器] 已启动：{p}")
                return {"ok": True, "message": ""}
            except OSError as exc:
                log(f"[启动器] 启动失败：{exc}")
                return {"ok": False, "message": f"启动失败：{exc}"}
            except Exception as exc:
                log(f"[启动器] 启动异常：{exc}")
                return {"ok": False, "message": f"启动失败：{exc}"}

        # 配了参数 / 工作目录 / 管理员：走 ShellExecuteW
        if os.name != "nt":
            # 非 Windows 没有 ShellExecute，退回 subprocess 并拼上参数
            try:
                cmd = [str(p)]
                if raw_args:
                    cmd.extend(raw_args.split())
                subprocess.Popen(cmd, cwd=raw_dir or str(p.parent))
                log(f"[启动器] 已启动（带参数）：{p} {raw_args}")
                return {"ok": True, "message": ""}
            except OSError as exc:
                return {"ok": False, "message": f"启动失败：{exc}"}

        try:
            # 工作目录：没填就用程序所在目录（比继承主程序目录更符合预期）
            cwd = raw_dir or str(p.parent)
            if raw_dir:
                try:
                    cwd_path = Path(raw_dir)
                    if not cwd_path.is_absolute():
                        cwd_path = APP_DIR / cwd_path
                    cwd = str(cwd_path.resolve())
                except (OSError, ValueError):
                    cwd = str(p.parent)
            # 参数原样拼：用户写什么就是什么（引号由用户自己负责，避免我们改写坏路径）
            params = raw_args or None
            verb = "runas" if use_admin else "open"
            rc = ctypes.windll.shell32.ShellExecuteW(
                None, verb, str(p), params, cwd, 1
            )
            if rc <= 32:
                # 32 及以下都是失败码；5 常见于用户在 UAC 里点了「否」
                log(f"[启动器] ShellExecute 失败 rc={rc}（{p}）")
                if use_admin:
                    return {
                        "ok": False,
                        "message": "以管理员身份启动失败（可能是你在 UAC 弹窗点了「否」，或这个文件不支持提权启动）",
                    }
                return {"ok": False, "message": f"启动失败（ShellExecute 返回 {rc}）"}
            log(f"[启动器] 已启动{'（管理员）' if use_admin else ''}：{p} {raw_args}")
            return {"ok": True, "message": ""}
        except Exception as exc:
            log(f"[启动器] 启动异常：{exc}")
            return {"ok": False, "message": f"启动失败：{exc}"}

    def open_folder(self, path: str) -> dict:
        """在资源管理器里**打开这个目录本身**（支持 library 相对路径）。

        ⚠️ 和 `reveal_in_folder` 的区别是关键，别混用：

          reveal_in_folder(dir)  → `explorer /select, <dir>`
                                   打开 dir 的**父目录**并选中 dir 这一行
          open_folder(dir)       → `explorer <dir>`
                                   直接进入 dir，看到它里面的东西

        用户的抱怨就是踩了这个：
        「从 A 里选了 B，添加完点那张 B 文件夹卡，结果打开的是 A 的根目录，
          应该是 B 的根目录」
        —— 因为「点文件夹卡」走的是 reveal_in_folder，`/select,` 永远停在上层。

        传文件进来时的行为：打开它所在的目录（文件没有"自己里面"可进）。

        ⭐ 快捷方式同样先展开（本次改动）：
        指向目录的 lnk → 直接进那个目录；
        指向文件的 lnk → 进**目标文件**所在的目录（不是 lnk 所在的桌面/文件夹）。
        「我点快捷方式的路径，想看看它到底在哪」——用户要的从来是目标位置。
        """
        p = _resolve_app_path(path)
        if p is None:
            return {"ok": False, "message": "路径无效"}

        # 快捷方式展开：目录快捷方式展开成目录，文件快捷方式展开成那个文件
        if p.suffix.lower() == ".lnk":
            info = _shortcut_expand(p)
            if info.get("ok"):
                try:
                    real = Path(info["target"])
                except (KeyError, TypeError, ValueError):
                    real = p
                if real != p:
                    log(f"[启动器] 打开目录：快捷方式已展开 {p} -> {real}")
                    p = real

        try:
            if os.name == "nt":
                if p.is_dir():
                    # 目录：直接进去
                    subprocess.Popen(["explorer", str(p)])
                elif p.is_file():
                    # 文件：退化成"打开所在目录"（文件本身不能当目录进）
                    subprocess.Popen(["explorer", str(p.parent)])
                else:
                    # 路径不存在：如果父目录还在，至少让用户看见现场
                    if p.parent.is_dir():
                        subprocess.Popen(["explorer", str(p.parent)])
                        # ⚠️ 必须把「退化了」这件事报给前端。
                        #    以前这里照样 return ok=True，用户点路径行看到的是
                        #    一个不相关的目录（library 根），界面却没有任何提示，
                        #    完全查不到原因（典型场景：重定向后旧副本进了 backups）。
                        log(f"[启动器] 目录不存在，已退化为打开父目录：{p} -> {p.parent}")
                        return {
                            "ok": True,
                            "degraded": True,
                            "opened": str(p.parent),
                            "message": "这个目录已经不存在了（可能被移动、删除，或已移进备份），"
                                       "已为你打开它原本所在的文件夹",
                        }
                    else:
                        return {"ok": False, "message": "这个目录不存在（可能被移动或删除了）"}
            else:
                target = p if p.is_dir() else p.parent
                subprocess.Popen(["xdg-open", str(target)])
            return {"ok": True, "message": ""}
        except OSError as exc:
            log(f"[启动器] 打开目录失败：{exc}")
            return {"ok": False, "message": f"打开目录失败：{exc}"}
        except Exception as exc:
            log(f"[启动器] 打开目录异常：{exc}")
            return {"ok": False, "message": f"打开目录失败：{exc}"}

    def reveal_in_folder(self, path: str) -> dict:
        """在资源管理器里打开文件所在文件夹并选中它（支持 library 相对路径）。

        ⭐ 快捷方式先展开（本次改动）：用户点「在文件夹中打开」时，想看的是
        **快捷方式指向的那个程序放在哪**，而不是桌面上的那个 .lnk 本身。
        所以这里展开后去 `/select,` 目标文件；展开失败才退回选中 lnk 自己。
        """
        p = _resolve_app_path(path)
        if p is None:
            return {"ok": False, "message": "路径无效"}

        if p.suffix.lower() == ".lnk":
            info = _shortcut_expand(p)
            if info.get("ok"):
                try:
                    real = Path(info["target"])
                except (KeyError, TypeError, ValueError):
                    real = p
                if real != p:
                    log(f"[启动器] 定位：快捷方式已展开 {p} -> {real}")
                    p = real

        try:
            if os.name == "nt":
                if p.exists():
                    # ⚠️ "/select," 必须和路径**分开传**，拼成一个参数 explorer 不认
                    subprocess.Popen(["explorer", "/select,", str(p)])
                elif p.parent.is_dir():
                    # 文件被删了：退化成打开所在文件夹，至少让用户看见现场
                    subprocess.Popen(["explorer", str(p.parent)])
                    # 必须把「退化了」报给前端：以前照样 ok=True，用户点路径行
                    # 看到的是所在目录、却没有任何「文件已不存在」的提示。
                    log(f"[启动器] 文件不存在，已退化为打开所在目录：{p} -> {p.parent}")
                    return {
                        "ok": True,
                        "degraded": True,
                        "opened": str(p.parent),
                        "message": "这个文件已经不存在了（可能被移动、删除，或已移进备份），"
                                   "已为你打开它所在的文件夹",
                    }
                else:
                    return {"ok": False, "message": "文件及其所在文件夹都不存在"}
            else:
                target = p.parent if p.is_file() else p
                subprocess.Popen(["xdg-open", str(target)])
            return {"ok": True, "message": ""}
        except OSError as exc:
            log(f"[启动器] 打开文件夹失败：{exc}")
            return {"ok": False, "message": f"打开文件夹失败：{exc}"}
        except Exception as exc:
            log(f"[启动器] 打开文件夹异常：{exc}")
            return {"ok": False, "message": f"打开文件夹失败：{exc}"}

    # ---- 文件库：复制程序 / 复制目录 / 内置查看器用的 URL -------------------
    def pick_folder(self) -> dict:
        """选一个目录（「复制目录」用）。返回 {"ok","path","name","message"}。"""
        if self._window is None:
            return {"ok": False, "path": "", "name": "", "message": "窗口未就绪"}
        try:
            import webview  # type: ignore

            dialog_type = (
                getattr(getattr(webview, "FileDialog", None), "FOLDER", None)
                or getattr(webview, "FOLDER_DIALOG", None)
            )
            result = self._window.create_file_dialog(dialog_type, allow_multiple=False)
            if not result:
                return {"ok": False, "path": "", "name": "", "message": "已取消"}
            chosen = result[0] if isinstance(result, (list, tuple)) else result
            p = Path(chosen)
            return {"ok": True, "path": str(p), "name": p.name, "message": ""}
        except Exception as exc:
            log(f"[文件库] 选择目录失败：{exc}")
            return {"ok": False, "path": "", "name": "", "message": f"选择目录失败：{exc}"}

    def copy_program_to_library(self, source: str) -> dict:
        """把一个程序复制进 程序根/library/，返回副本路径。

        用途：卡片指向副本之后，原文件可以随便删，整个程序目录拷走就能换机器用。

        ⭐ 快捷方式（.lnk）现在**会先展开再复制真身**（本次改动）：
        以前直接拒绝，理由是「lnk 里存的是绝对路径，复制走位就废了」——
        这个理由依然成立，但拒绝不是唯一的解法：lnk 能解析出真正的目标，
        把**目标文件**复制进库，卡片就指向一份真正随拷随用的副本，
        用户想要的效果（拷进来就能用）反而达成了。
        只有展开失败（目标已删 / 不是普通文件）时才回退成"请直接选原程序"。

        返回额外带 `expanded`（原 lnk 路径）与 `targetName`，前端可以据此提示
        「已把快捷方式展开成 xxx.exe 复制进来」。
        """
        try:
            src = Path(source)
        except (TypeError, ValueError):
            return {"ok": False, "path": "", "name": "", "message": "路径无效"}
        if not src.is_file():
            return {"ok": False, "path": "", "name": "", "message": "文件不存在或无法访问"}

        source_lnk = ""
        if src.suffix.lower() == ".lnk":
            info = _shortcut_expand(src)
            if not info.get("ok"):
                return {
                    "ok": False,
                    "path": "",
                    "name": "",
                    "message": (
                        "这个快捷方式展开不出可用的目标，没法复制："
                        f"{info.get('message') or info.get('target') or '未知原因'}"
                        "。请直接选它指向的原程序文件。"
                    ),
                }
            try:
                real = Path(info["target"])
            except (KeyError, TypeError, ValueError):
                return {"ok": False, "path": "", "name": "", "message": "快捷方式目标无效"}
            if not real.is_file():
                return {
                    "ok": False,
                    "path": "",
                    "name": "",
                    "message": (
                        "快捷方式指向的不是一个可复制的文件"
                        f"（{real}{'，是个目录' if info.get('is_dir') else ''}）"
                    ),
                }
            log(f"[文件库] 快捷方式展开后复制：{src} -> {real}")
            source_lnk = str(src)
            src = real

        dst = None
        claimed = False
        try:
            # ⚠️ 用 _claim_file 原子抢名字（不能是 _unique_dest）。
            #
            # 两个原因：
            # 1. **并发同名**：两个线程同时复制不同目录里的同名文件（a/icon.png、
            #    b/icon.png），_unique_dest 都读到不存在 → 拿到同一个名字
            #    → 最后到的赢，另一个的副本根本没落地，但两个都返回 ok=True 和
            #    同一个 rel → 两张卡片指向同一个文件（实测复现）。
            # 2. **中途失败留半截**：裸 copy2 磁盘满/被杀会留半截文件，
            #    下次同名复制变成 xxx (2).exe，用户分不清哪个是好的。
            #
            # _claim_file 用 open("xb") 独占创建抢名字（抢不到自动换 (2)）；
            # 内容用 _copy_atomic 写（临时文件名带 pid+线程 id，失败自动清理，
            # 还会校验字节数）。
            dst = _claim_file(_user_library_dir(), _safe_file_name(src.name))
            if dst is None:
                return {"ok": False, "path": "", "name": "",
                        "message": "复制失败：无法在程序目录里创建文件（可能磁盘满了或没有写权限）"}
            claimed = True
            # 单个文件也写进度：灵动岛要显示「当前文件名 + 百分比」
            try:
                src_size = src.stat().st_size
            except OSError:
                src_size = 0
            _copy_progress_reset(label=src.name)
            with _COPY_PROGRESS_LOCK:
                _COPY_PROGRESS.update(
                    {
                        "active": True,
                        "total_bytes": src_size,
                        "total_files": 1,
                        "current": src.name,
                    }
                )
            def _tick(n: int) -> None:
                with _COPY_PROGRESS_LOCK:
                    _COPY_PROGRESS["done_bytes"] = int(_COPY_PROGRESS.get("done_bytes") or 0) + n

            try:
                _copy_atomic(src, dst, on_progress=_tick)
                with _COPY_PROGRESS_LOCK:
                    _COPY_PROGRESS["done_files"] = 1
                    _COPY_PROGRESS["done_bytes"] = src_size
            finally:
                _copy_progress_finish()
            size = dst.stat().st_size if dst.exists() else 0
            log(f"[文件库] 已复制程序 {src} -> {dst}（{size} 字节）")
            return {
                "ok": True,
                "path": str(dst),
                # 前端要存这个（相对路径），换电脑才还能打开
                "rel": _rel_to_app(dst),
                "name": src.stem,
                "bytes": size,
                # 这一份是不是「快捷方式展开后的真身」：让界面能说清发生了什么
                "expandedFrom": source_lnk,
                "message": "",
            }
        except OSError as exc:
            log(f"[文件库] 复制程序失败：{exc}")
            # 只清自己抢到的那个空文件（claimed），别动别人的
            if claimed and dst is not None:
                try:
                    dst.unlink(missing_ok=True)
                except OSError:
                    pass
            return {"ok": False, "path": "", "name": "", "message": f"复制失败：{exc}"}
        except Exception as exc:
            log(f"[文件库] 复制程序异常：{exc}")
            if claimed and dst is not None:
                try:
                    dst.unlink(missing_ok=True)
                except OSError:
                    pass
            return {"ok": False, "path": "", "name": "", "message": f"复制失败：{exc}"}

    def copy_files_to_library(self, sources: list, base: str = "") -> dict:
        """把多个文件复制进 程序根/library/，**保留源目录里的相对结构**。

        用途：「导入目录」选了**复制**模式时，一次把几百个文件拷进来。
        逐个调 `copy_program_to_library` 会让前端发几百次 IPC，很慢。

        参数
        ----
        sources : 文件绝对路径列表
        base    : 这些文件所属的源根目录。传了它就把源目录里的子目录结构
                  一起复刻到 library 下（`大目录/图片/a.png` → `library/大目录/图片/a.png`）。
                  **不传**则所有文件平铺到 library 根，同名会自动加 (2)。
                  保留结构的必要性：一堆素材目录里往往每个子目录都有同名文件
                  （`icon.png` / `cover.jpg`），平铺会变成 icon.png、icon (2).png…
                  用户根本分不清哪个是哪个。

        返回
        ----
        {"ok","items":[{"src","rel","ok","message"}],"copied","failed","message"}

        ⚠️ 单个文件失败不影响其它文件：用户导 500 张图，坏了 1 张不该整批失败。
           失败项在 items 里标 ok=false，前端只给成功的那些建卡片。
        """
        if not isinstance(sources, list) or not sources:
            return {"ok": False, "items": [], "copied": 0, "failed": 0,
                    "message": "没有要复制的文件"}

        lib_root = _user_library_dir()
        try:
            lib_root.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            return {"ok": False, "items": [], "copied": 0, "failed": 0,
                    "message": f"程序目录不可用：{exc}"}

        # 源根目录（用来算相对结构）。无效/不存在就退化成平铺。
        base_dir: Path | None = None
        if isinstance(base, str) and base.strip():
            try:
                cand = Path(base.strip())
                if cand.is_dir():
                    base_dir = cand.resolve()
            except (OSError, ValueError):
                base_dir = None

        results = []
        copied = 0
        failed = 0

        # 给前端轮询用的进度：逐个文件复制，current 就是"正在传输的文件名"。
        # total 先扫一遍元数据（不读内容），几百个文件也只要几毫秒。
        total_bytes = 0
        total_files = 0
        for raw in sources[:MAX_COPY_FILES]:
            try:
                sp = Path(str(raw))
                if sp.is_file():
                    total_bytes += sp.stat().st_size
                    total_files += 1
            except (OSError, TypeError, ValueError):
                continue
        _copy_progress_reset(label="正在复制文件")
        with _COPY_PROGRESS_LOCK:
            _COPY_PROGRESS.update(
                {
                    "active": True,
                    "total_bytes": total_bytes,
                    "total_files": total_files,
                }
            )

        for raw in sources[:MAX_COPY_FILES]:
            entry = {"src": "", "rel": "", "ok": False, "message": ""}
            try:
                src = Path(str(raw))
            except (TypeError, ValueError):
                entry["message"] = "路径无效"
                results.append(entry)
                failed += 1
                continue

            entry["src"] = str(src)
            if not src.is_file():
                entry["message"] = "文件不存在"
                results.append(entry)
                failed += 1
                continue
            if src.suffix.lower() == ".lnk":
                # ⭐ 快捷方式：展开成真身再复制（和 copy_program_to_library 保持一致）。
                # 以前这里是直接跳过（"快捷方式不能复制"）—— 批量导入时用户目录里
                # 混着几个 lnk，它们就静默消失了，用户只看到"少了几个"。
                # 现在展开成功就复制真身；失败才记一条失败原因，不再静默跳过。
                info = _shortcut_expand(src)
                real = None
                if info.get("ok"):
                    try:
                        cand = Path(info["target"])
                        if cand.is_file():
                            real = cand
                    except (KeyError, TypeError, ValueError):
                        real = None
                if real is None:
                    entry["message"] = (
                        "快捷方式展开失败，已跳过："
                        f"{info.get('message') or info.get('target') or '未知原因'}"
                    )
                    results.append(entry)
                    failed += 1
                    continue
                log(f"[文件库] 批量复制：快捷方式展开 {src} -> {real}")
                src = real

            # 算出副本在 library 里的位置
            #
            # ⚠️ 必须用 _claim_file（原子抢名字），**不能用 _unique_dest**。
            #
            # _unique_dest 是「先 exists() 判断、再返回名字」，判断和真正落地之间
            # 有窗口期。两个线程同时复制同名文件时（前端 Promise.all / 双击导入 /
            # 自动刷新撞手动刷新），两边都读到"不存在"→ 拿到同一个目标名 →
            # 后写的把先写的**覆盖掉**，而调用方两边都报 ok=True。
            # 实测复现：两线程同时 _unique_dest("same.txt") 都返回 same.txt，
            #          目录里只有一个文件；换成 _claim_file 则得到
            #          same.txt + same (2).txt。
            # 用户视角：一次导入 500 张图，其中同名的少了若干张，
            #          界面没有任何提示，事后也无从发现。
            # 本文件的 copy_program_to_library / copy_folder_to_library
            # 早就在用 _claim_* 系列了（注释里还专门写了这个坑），这里漏改。
            try:
                if base_dir is not None:
                    rel_parent = src.resolve().parent.relative_to(base_dir)
                    dst_dir = lib_root / rel_parent
                else:
                    dst_dir = lib_root
                dst_dir.mkdir(parents=True, exist_ok=True)
                dst = _claim_file(dst_dir, _safe_file_name(src.name))
                if dst is None:
                    entry["message"] = "复制失败：无法在程序目录里创建文件（可能磁盘满了或没有写权限）"
                    failed += 1
                    results.append(entry)
                    continue
                # _claim_file 已经建好一个空文件，_copy_atomic 会原子替换掉它。
                # 失败时只删自己抢到的那个路径，绝不碰别人的。
                _copy_progress_begin_file(src.name)
                try:
                    _copy_atomic(src, dst)
                except Exception:
                    try:
                        dst.unlink(missing_ok=True)
                    except OSError:
                        pass
                    raise
                try:
                    _copy_progress_add_file(dst.stat().st_size)
                except OSError:
                    _copy_progress_add_file(0)
                entry["ok"] = True
                entry["rel"] = _rel_to_app(dst)
                copied += 1
            except ValueError:
                # src 不在 base 里面（用户传了不匹配的 base）：退化成平铺
                try:
                    dst = _claim_file(lib_root, _safe_file_name(src.name))
                    if dst is None:
                        entry["message"] = "复制失败：无法在程序目录里创建文件"
                        failed += 1
                        results.append(entry)
                        continue
                    _copy_progress_begin_file(src.name)
                    try:
                        _copy_atomic(src, dst)
                    except Exception:
                        try:
                            dst.unlink(missing_ok=True)
                        except OSError:
                            pass
                        raise
                    try:
                        _copy_progress_add_file(dst.stat().st_size)
                    except OSError:
                        _copy_progress_add_file(0)
                    entry["ok"] = True
                    entry["rel"] = _rel_to_app(dst)
                    copied += 1
                except (OSError, Exception) as exc:  # noqa: BLE001
                    entry["message"] = f"复制失败：{exc}"
                    failed += 1
            except OSError as exc:
                entry["message"] = f"复制失败：{exc}"
                failed += 1
            except Exception as exc:  # noqa: BLE001
                entry["message"] = f"复制失败：{exc}"
                failed += 1
            results.append(entry)

        _copy_progress_finish()

        if len(sources) > MAX_COPY_FILES:
            log(f"[文件库] 一次最多复制 {MAX_COPY_FILES} 个文件，其余已跳过")

        log(f"[文件库] 批量复制完成：成功 {copied}，失败 {failed}")
        return {
            "ok": copied > 0,
            "items": results,
            "copied": copied,
            "failed": failed,
            "skipped": max(0, len(sources) - MAX_COPY_FILES),
            "message": "" if failed == 0 else f"{failed} 个文件没复制成功",
        }

    def map_dirs_to_library(self, base: str, dirs: list, dest_folder: str = "") -> dict:
        """把一批源目录映射成 library 里**已经存在**的对应目录（纯查表，不复制）。

        为什么需要它
        ------------
        「文件夹里的东西 → 复制」这条链路（前端 import-engine.ts）是分两步走的：
          1. `copy_files_to_library(files, base)` —— 把所有**文件**按源目录结构
             铺进 library（`src/sub/a.png` → `library/sub/a.png`）；
          2. 再对每个**子目录条目**调 `copy_folder_to_library(dir)`。

        第 2 步在 recursive 模式下是灾难性的：第 1 步已经把子目录里的文件
        全部铺好了，第 2 步又把每个子目录**整个重新复制一遍**，而且因为
        目标名已被占用，会生成 `sub (2)`、`sub (3)`… 于是：
          · 磁盘占用按目录层数成倍膨胀（实测 4 层 / 5 MB 的目录 →
            library 里 15 MB / 15 个文件，膨胀 3 倍）；
          · library 根目录堆出一堆 `lv0 (2)`、`lv1 (2)` 这种用户完全看不懂的副本；
          · 卡片指向的还是**第二份**副本，用户删掉一份、另一份还在，占用清不掉。

        正确做法：目录卡**只需要一个路径**，不需要再拷内容。只要
        `library/<相对路径>` 存在（第 1 步已经建好了），直接把它当 containerRel 用。

        参数
        ----
        base : 源根目录（和传给 copy_files_to_library 的是同一个）
        dirs : 源目录绝对路径列表
        dest_folder : 可选。**所选文件夹副本**在 library 里的相对路径
                      （如 `library\\游戏 (2)`）。folders 复制模式会先把整个目录
                      拷一次，同名时副本会带 `(2)` 后缀；这时必须按这个真实落点
                      映射，否则第二次导入的目录卡会指到第一次的副本上。

        返回
        ----
        {"ok", "items": {源目录绝对路径: {"ok","rel","existed","message"}}, "message"}
          rel     : `library\\sub\\deep` 这样的相对路径（换机器也能用）
          existed : True = 这个目录在第 1 步就已经铺好了（没重复复制任何字节）
        """
        result: dict = {"ok": True, "items": {}, "message": ""}
        if not isinstance(dirs, list):
            return {"ok": False, "items": {}, "message": "参数必须是目录数组"}

        # dest_folder：所选文件夹副本的真实相对路径（必须是 library 内、无穿越）
        dest_literal: Path | None = None
        if isinstance(dest_folder, str) and dest_folder.strip():
            rel_raw = dest_folder.strip().replace("/", "\\").strip("\\")
            parts = [p for p in rel_raw.split("\\") if p]
            if (
                len(parts) < 2
                or parts[0].lower() != "library"
                or ".." in parts
                or ":" in parts[0]
            ):
                return {"ok": False, "items": {}, "message": "目标目录无效"}
            dest_literal = APP_DIR.joinpath(*parts)

        try:
            lib_root = _user_library_dir().resolve()
        except OSError as exc:
            return {"ok": False, "items": {}, "message": f"库目录不可用：{exc}"}

        # ⚠️ 拼目标路径必须用**未 resolve 的** library 字面路径。
        #
        # 用户完全可能把 library/ 挪到别的盘、原位置建 junction
        # （`mklink /J <程序目录>\library D:\gameslib`，项目自己的注释就在推荐）。
        # 此时 lib_root 会变成 D:\gameslib，拼出来的 target 不在 APP_DIR 下，
        # `_rel_to_app()` 直接返回空串 → 每一张目录卡都映射失败 → 全部退回
        # 「真的复制」→ 磁盘又膨胀回 3 倍，而且用户完全不知道为什么。
        # 用字面路径拼接，`_rel_to_app()` 的字面分支（专为 junction 写的）
        # 就能正常算出 `library\sub`。
        lib_literal = _user_library_dir()

        base_dir: Path | None = None
        if isinstance(base, str) and base.strip():
            try:
                cand = Path(base.strip())
                if cand.is_dir():
                    base_dir = cand.resolve()
            except (OSError, ValueError):
                base_dir = None

        for raw in dirs:
            entry = {"ok": False, "rel": "", "existed": False, "message": ""}
            if not isinstance(raw, str) or not raw.strip():
                entry["message"] = "路径无效"
                result["items"][str(raw)] = entry
                continue
            try:
                src = Path(raw.strip())
            except (TypeError, ValueError):
                entry["message"] = "路径无效"
                result["items"][raw] = entry
                continue

            if not src.is_dir():
                entry["message"] = "不是有效的文件夹"
                result["items"][raw] = entry
                continue

            # 没有 base 就没法算相对结构 → 让调用方退回「真的复制」
            # （平铺模式下 library 根没有子目录可言，硬映射只会指错地方）
            if base_dir is None:
                entry["message"] = "没有源根目录，无法映射"
                result["items"][raw] = entry
                continue

            try:
                rel_parent = src.resolve().relative_to(base_dir)
            except (ValueError, OSError):
                entry["message"] = "不在源根目录里"
                result["items"][raw] = entry
                continue

            target = lib_literal / rel_parent
            if dest_literal is not None:
                # dest_literal 对应「所选文件夹」的副本（可能带 (2) 后缀），
                # rel_parent 的第一段就是它的名字 → 去掉这一段再拼，
                # 否则同名二次导入会把目录卡指到第一次的副本上。
                parts_rel = list(rel_parent.parts)
                if not parts_rel:
                    entry["message"] = "不在源根目录里"
                    result["items"][raw] = entry
                    continue
                target = (
                    dest_literal.joinpath(*parts_rel[1:])
                    if len(parts_rel) > 1
                    else dest_literal
                )
            try:
                if not target.is_dir():
                    entry["message"] = "库里的对应目录不存在（文件可能没铺过来）"
                    result["items"][raw] = entry
                    continue
            except OSError as exc:
                entry["message"] = f"检查失败：{exc}"
                result["items"][raw] = entry
                continue

            rel = _rel_to_app(target)
            if not rel:
                entry["message"] = "无法生成相对路径"
                result["items"][raw] = entry
                continue

            entry.update({"ok": True, "rel": rel, "existed": True})
            result["items"][raw] = entry

        result["ok"] = any(v.get("ok") for v in result["items"].values())
        return result

    def list_entry_candidates(self, dir_path: str, limit: int = 800) -> dict:
        """扫一个目录，列出**所有可以当入口**的文件（不限扩展名）。

        为什么不再只认 .exe
        -------------------
        用户原话：「全认 就算选了个 jpg 也认，毕竟对于一些开发者他们有一些是
        源码文件，然后他们电脑装了环境，他们就能直接双击」。

        真实场景：
          - 游戏 / 工具     → 启动器是 .exe，也可能套一层 .bat
          - 开发者的项目     → 入口是 .py / .js / .jar，装了环境就能双击
          - 一堆素材         → 用户就是把整个目录当文件夹卡用（选「整个目录」）

        所以这里**不按扩展名过滤**，只做分组和排序，让前端把
        「最可能是入口的」排在最前面。分不清的时候交给用户点一下，
        猜错主程序比让用户多看一眼糟得多（这个原则一直没变）。

        扫描范围：**只扫一层**，不递归。
        理由：一个游戏目录递归下去动辄几万个素材文件，全列出来既慢又没用 ——
        真正的入口几乎总在根目录（`game.exe` / `启动.bat` / `run.py`）。
        需要更深的话点「手动选其他文件」自己去挑。

        参数
        ----
        dir_path : 要扫的目录（一般是「复制目录」刚选中的那个源目录）
        limit    : 最多返回多少条（默认 800）。超出会截断并标 truncated

        返回
        ----
        {"ok", "items":[{name,path,rel,kind,ext,bytes}], "total", "hidden",
         "truncated", "message"}
          kind : program（双击能跑）| script（脚本/文档）| other（其它）
          rel  : 相对 dir_path 的路径（目前都是文件名，留给以后递归用）
          hidden: 因为超出 limit 没返回的数量
        """
        empty = {"ok": False, "items": [], "total": 0, "hidden": 0,
                 "truncated": False, "message": ""}

        raw = dir_path.strip() if isinstance(dir_path, str) else ""
        if not raw:
            return {**empty, "message": "路径无效"}
        try:
            src = Path(raw)
        except (TypeError, ValueError):
            return {**empty, "message": "路径无效"}
        if not src.is_dir():
            return {**empty, "message": "不是有效的文件夹"}

        try:
            cap = max(1, min(int(limit or 800), 5000))
        except (TypeError, ValueError):
            cap = 800

        # 能双击直接跑起来的：和前端 isExecutablePath() 保持同一套规则
        program_exts = {
            ".exe", ".lnk", ".bat", ".cmd", ".msc", ".com", ".scr",
            ".ps1", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh",
            ".msi", ".cpl", ".appref-ms",
        }
        # 装好了运行环境就能跑 / 或者双击会用编辑器打开的
        script_exts = {
            ".py", ".pyw", ".jar", ".sh", ".rb", ".pl", ".php", ".lua",
            ".ts", ".tsx", ".jsx", ".java", ".c", ".cpp", ".cs", ".go",
            ".rs", ".html", ".htm", ".url",
        }

        items: list[dict] = []
        total = 0
        try:
            with os.scandir(src) as it:
                for entry in it:
                    try:
                        # 目录本身不列（目录走「整个目录」那条路，不在这里混）
                        if not entry.is_file(follow_symlinks=False):
                            continue
                    except OSError:
                        continue
                    total += 1
                    # 先全量收集再排序、最后按 cap 截断（不能先截断再排序：
                    # 否则排在 cap 之后的 .exe 永远进不了候选，搜索框也搜不到）。
                    try:
                        st = entry.stat(follow_symlinks=False)
                        size = int(st.st_size)
                    except OSError:
                        size = 0
                    ext = Path(entry.name).suffix.lower()
                    if ext in program_exts:
                        kind = "program"
                        rank = 0
                    elif ext in script_exts:
                        kind = "script"
                        rank = 1
                    else:
                        kind = "other"
                        rank = 2
                    items.append(
                        {
                            "name": Path(entry.name).stem or entry.name,
                            "path": str(src / entry.name),
                            "rel": entry.name,
                            "kind": kind,
                            "ext": ext,
                            "bytes": size,
                            "_rank": rank,
                            "_lnk": str(src / entry.name) if ext == ".lnk" else "",
                        }
                    )
        except OSError as exc:
            log(f"[入口] 扫描目录失败：{exc}")
            return {**empty, "message": f"扫描失败：{exc}"}

        # 排序：能双击的在前，同类按名字排（大小写不敏感，避免大小写乱序）；排序后再截断到 cap
        items.sort(key=lambda x: (x["_rank"], x["name"].lower()))
        if cap > 0 and len(items) > cap:
            items = items[:cap]

        # ⭐ 快捷方式补充真实信息（本次改动）：
        # 列表里给 lnk 补上 linkTarget（真身路径）和 targetExists，
        # 前端就能显示「xxx.lnk → D:\Games\yyy.exe」，用户不会再选错。
        # 展开是纯 Python 解析（微秒级），只对 lnk 做，不影响普通文件。
        for x in items:
            lnk = x.pop("_lnk", "")
            if lnk:
                info = _shortcut_expand(Path(lnk))
                x["linkTarget"] = info.get("target", "")
                x["targetExists"] = bool(info.get("ok"))
                if not info.get("ok") and info.get("message"):
                    x["linkMessage"] = info["message"]
            x.pop("_rank", None)

        hidden = max(0, total - len(items))
        log(f"[入口] 扫描 {src}：共 {total} 个文件，返回 {len(items)} 个候选")
        return {
            "ok": True,
            "items": items,
            "total": total,
            "hidden": hidden,
            "truncated": hidden > 0,
            "message": "",
        }

    # ---- 复制进度（前端轮询）--------------------------------------------
    def get_copy_progress(self) -> dict:
        """读当前复制进度。前端每 500ms 轮询一次。

        为什么单独一个方法：`copy_folder_to_library` 拷 20GB 要十几分钟，
        这个调用本身要一直挂着不返回，前端拿不到中间状态。
        所以进度放在全局变量里，靠这个方法独立取。

        返回
        ----
        {"ok","active","label","doneBytes","totalBytes","doneFiles","totalFiles",
         "percent","current","elapsed","speed","eta","error"}
          percent : 0~100；totalBytes 为 0 时返回 -1（不确定进度，前端显示滚动条）
          speed   : 字节/秒；elapsed 太短时为 0
          eta     : 预计剩余秒数；算不出来时为 -1
        """
        with _COPY_PROGRESS_LOCK:
            snap = dict(_COPY_PROGRESS)

        done_b = int(snap.get("done_bytes") or 0)
        total_b = int(snap.get("total_bytes") or 0)
        started = float(snap.get("started_at") or 0.0)
        # 从没复制过时 started_at 是 0，直接减会得到一个巨大的 elapsed（程序运行时长）
        elapsed = max(0.0, time.monotonic() - started) if started > 0 else 0.0

        percent = -1
        if total_b > 0:
            percent = min(100, int(done_b * 100 / total_b))

        # 前 0.5 秒的瞬时速度抖动很大（第一秒可能只拷了几个小文件），直接给 0
        speed = 0.0
        if elapsed > 0.5 and done_b > 0:
            speed = done_b / elapsed

        eta = -1.0
        if speed > 0 and total_b > done_b:
            eta = (total_b - done_b) / speed

        return {
            "ok": True,
            "active": bool(snap.get("active")),
            "label": snap.get("label") or "",
            "doneBytes": done_b,
            "totalBytes": total_b,
            "doneFiles": int(snap.get("done_files") or 0),
            "totalFiles": int(snap.get("total_files") or 0),
            "percent": percent,
            "current": snap.get("current") or "",
            "elapsed": round(elapsed, 1),
            "speed": round(speed, 1),
            "eta": round(eta, 1),
            "error": snap.get("error") or "",
        }

    def batch_copy_folders(self, tasks: list) -> dict:
        """批量复制多个目录进 library（「设置 → 批量」用）。

        和逐个调 `copy_folder_to_library` 的区别
        ----------------------------------------
        1. **一项失败不中断**：拷 5 个游戏坏 1 个不该从头再来（用户明确选的策略）。
           失败项在结果里标 ok=false + 原因，成功的照常返回。
        2. **进度跨任务连续**：`_COPY_PROGRESS` 的 label 会带上「第 N/M 个」，
           前端一个进度条就能看到整体进展，不用自己算。
        3. **最后统一返回所有副本信息**：前端拿到后一次性建卡片、一次落盘，
           避免边拷边写 JSON 把磁盘 IO 拖慢一倍。

        参数
        ----
        tasks : [{"source": 源目录绝对路径, "entryRel": 入口相对路径或空串}]
                可选 "label" 覆盖进度条上显示的名字

        返回
        ----
        {"ok","items":[{"source","entryRel","ok","rel","containerRel","name",
                        "entry","message"}],"done","failed","message"}
        """
        if not isinstance(tasks, list) or not tasks:
            return {"ok": False, "items": [], "done": 0, "failed": 0,
                    "message": "没有要复制的目录"}

        # 一次最多这么多个：再多说明用户该分批了，而且中途出问题损失太大
        cap = 100
        raw_tasks = tasks[:cap]
        total = len(raw_tasks)
        results: list[dict] = []
        done = 0
        failed = 0

        for idx, raw in enumerate(raw_tasks, start=1):
            item = {
                "source": "", "entryRel": "", "ok": False,
                "rel": "", "containerRel": "", "name": "", "entry": None,
                "message": "",
            }
            if not isinstance(raw, dict):
                item["message"] = "任务格式不对"
                results.append(item)
                failed += 1
                continue

            source = raw.get("source")
            entry_rel = raw.get("entryRel")
            item["source"] = source if isinstance(source, str) else ""
            item["entryRel"] = entry_rel if isinstance(entry_rel, str) else ""

            label = raw.get("label")
            if not isinstance(label, str) or not label.strip():
                label = Path(item["source"]).name if item["source"] else f"第 {idx} 个"

            log(f"[批量] ({idx}/{total}) 开始复制：{label}")
            # 把「第几个 / 共几个」拼进 label 传给 copy_folder_to_library。
            # ⚠️ 以前只在这里 _copy_progress_reset，紧接着 copy_folder_to_library
            #    内部的 _copytree_with_progress 又把 label 覆盖成目录名，
            #    前缀等于白拼。现在改成透传（label 参数一路传到进度字典）。
            progress_label = f"[{idx}/{total}] {label}"

            # 用户明确选了入口文件：复制前先在源目录确认它还在（队列可能已存了几天）。
            # 不在源里或越界就标失败留在队列，不复制目录——避免生成无主副本或静默降级成整目录卡。
            want_entry = item["entryRel"].strip()
            if want_entry and item["source"]:
                try:
                    src_root = Path(item["source"]).resolve()
                    cand = (src_root / want_entry).resolve()
                    entry_ok = cand.is_file() and (src_root in cand.parents)
                except (OSError, ValueError):
                    entry_ok = False
                if not entry_ok:
                    item["message"] = f"指定入口文件在源目录中已不存在：{want_entry}（本项未复制，可移除后重选）"
                    results.append(item)
                    failed += 1
                    _copy_progress_finish(error=item["message"])
                    log(f"[批量] ({idx}/{total}) 跳过（入口不存在）：{want_entry}")
                    continue

            try:
                r = self.copy_folder_to_library(
                    item["source"], item["entryRel"],
                    label=progress_label, keep_progress=True,
                )
            except Exception as exc:  # noqa: BLE001 - 一项炸了不能带崩整批
                log(f"[批量] ({idx}/{total}) 异常：{exc}")
                r = {"ok": False, "message": f"复制异常：{exc}"}

            item["ok"] = bool(r.get("ok"))
            item["rel"] = r.get("rel") or ""
            item["containerRel"] = r.get("containerRel") or r.get("rel") or ""
            item["name"] = r.get("name") or ""
            item["entry"] = r.get("entry")
            item["message"] = r.get("message") or ""

            if item["ok"]:
                done += 1
                log(f"[批量] ({idx}/{total}) 完成：{item['containerRel']}")
            else:
                failed += 1
                # 失败也要把进度清掉，否则前端会一直显示上一条的 active
                _copy_progress_finish(error=item["message"])
                log(f"[批量] ({idx}/{total}) 失败（跳过继续）：{item['message']}")

            results.append(item)

        if len(tasks) > cap:
            log(f"[批量] 一次最多复制 {cap} 个目录，其余已跳过")

        _copy_progress_finish()
        log(f"[批量] 全部结束：成功 {done}，失败 {failed}")
        return {
            "ok": done > 0,
            "items": results,
            "done": done,
            "failed": failed,
            "skipped": max(0, len(tasks) - cap),
            "message": "" if failed == 0 else f"{failed} 个目录没复制成功",
        }

    def copy_folder_to_library(
        self, source: str, entry_rel: str = "", label: str = "", keep_progress: bool = False
    ) -> dict:
        """把整个目录复制进 程序根/library/，并解析出「入口文件」在副本里的位置。

        参数
        ----
        source    : 源目录绝对路径
        entry_rel : 入口文件**相对源目录**的路径（`bin/game.exe` 或 `start.bat`）。
                    留空 = 卡片指向整个目录（资源目录走这条）。

        为什么入口是「传进来的」而不是「拷完扫出来的」
        ------------------------------------------------
        老做法是拷完之后扫副本里的 exe 让用户挑，问题有两个：
          1. 用户必须**先等十几分钟复制完**才能选入口，体验极差；
          2. 只认 .exe，`.bat` / `.py` / 源码文件这些入口选不到
             （用户明确说过「全认，就算选了个 jpg 也认」）。
        现在改成：先扫**源目录**（`list_entry_candidates`，纯读、几百毫秒）让用户选好，
        复制时把选择带进来。复制和选择彻底解耦。

        返回
        ----
        {"ok","dir","rel","containerRel","name","entry","exes","count","message"}
          rel          : 副本目录相对程序根的路径（`library\\游戏名`）
          containerRel : 同 rel，语义化命名 —— 卡片要靠它知道「副本根目录在哪」
          entry        : 传了 entry_rel 且找到了 → {"name","path","rel"}；否则 None
          exes         : 副本里扫到的 exe（**只为兼容老调用方保留**，
                         新流程用 list_entry_candidates，不再依赖它）
        """
        empty = {"ok": False, "dir": "", "rel": "", "containerRel": "",
                 "name": "", "entry": None, "exes": [], "count": 0, "message": ""}
        try:
            raw = source.strip() if isinstance(source, str) else ""
            if not raw:
                # Path("") 会被当成当前目录（"."），is_dir() 为真 —— 不拦住的话
                # 会把整个工作目录（含 node_modules）当成"文件夹"复制进 library。
                return {**empty, "message": "路径无效"}
            src = Path(raw)
        except (TypeError, ValueError):
            return {**empty, "message": "路径无效"}
        if not src.is_dir():
            return {**empty, "message": "不是有效的文件夹"}

        # 目标在源里面时必须拒绝：用户完全可能在「复制目录」里选中程序自己的目录，
        # 那样 copytree 会一边复制一边把新生成的目录也枚举进来，磁盘被塞满前不会停。
        try:
            lib_dir = _user_library_dir()
            lib_root = lib_dir.resolve()
            src_root = src.resolve()
        except OSError as exc:
            return {**empty, "message": f"读取路径失败：{exc}"}
        # ⚠️ 必须同时按字面路径和 resolve 后的路径判断：
        #    library 做成 junction 指向别的盘时（mklink /J），
        #    resolve 后 lib_root 在 D:\gameslib，不在 C:\app 下 → 只查 resolve 会放过
        #    “复制程序根目录/上级目录”，copytree 跟随 junction 把副本递归拷进自己。
        lib_literal = Path(os.path.abspath(str(lib_dir)))
        src_literal = Path(os.path.abspath(str(src)))
        if _is_within(lib_literal, src_literal) or _is_within(lib_root, src_root):
            return {**empty, "message": "不能复制程序自己的目录（library 就在它里面），请选别的文件夹"}

        dst = None
        claimed = False
        try:
            # ⚠️ 用 _claim_dst 而不是 _unique_dest：后者是「先判断再返回名字」，
            # 判断和真正创建之间有窗口期（中间还夹着 copytree 前的体积统计，
            # 大目录几百毫秒）。并发时两个线程会拿到同一个名字，后到的 copytree
            # 抛 WinError 183 → except 里 rmtree 删掉**先到者已拷完的成品**。
            # _claim_dst 用 mkdir(exist_ok=False) 原子抢名字，抢不到自动换 (2)。
            dst = _claim_dst(_user_library_dir(), _safe_file_name(src.name) or "folder")
            if dst is None:
                return {**empty, "message": "复制目录失败：无法在程序目录里创建文件夹（可能磁盘满了或没有写权限）"}
            claimed = True
            # _claim_dst 已经建好空目录，copytree 用 dirs_exist_ok=True 往里填。
            # label 透传下去：批量复制时是 "[2/5] 游戏名"，让进度条能看到整体进度。
            _copytree_with_progress(src, dst, dirs_exist_ok=True, label=label)
        except (OSError, shutil.Error) as exc:
            # 复制到一半失败：把残骸删掉，别在 library 里留半个目录。
            # ⚠️ 只有 claimed 才允许删（claimed = 这个目录是我刚 mkdir 出来的，
            #    里面只可能有我自己的半截数据）。并发场景下误删会删掉别人的成品。
            if dst is not None and claimed:
                shutil.rmtree(dst, ignore_errors=True)
            log(f"[文件库] 复制目录失败：{exc}")
            return {**empty, "message": f"复制目录失败：{exc}"}
        finally:
            # ⚠️ 批量复制时不能在这里清进度：
            #    每拷完一项就 finish 会把 active 置 False，前端 Modal 上的
            #    进度块整个消失（哪怕是下一项马上又置 True，中间也会闪一下）。
            #    由 batch_copy_folders 在整批结束时统一 finish。
            if not keep_progress:
                _copy_progress_finish()

        # ---- 解析入口文件在副本里的位置 ----
        entry: dict | None = None
        want = entry_rel.strip().replace("/", "\\") if isinstance(entry_rel, str) else ""
        if want:
            try:
                # 只允许落在副本内部：用户传 `..\\..\\windows\\system32\\cmd.exe`
                # 这种不能让它把卡片指到副本外面去
                cand = (dst / want).resolve()
                if _is_within(cand, dst.resolve()) and cand.is_file():
                    # rel/path 用字面路径算：library 是 junction 时 resolve 会跑到
                    # 程序目录外，_rel_to_app 返回空串 → 卡片变成打不开的目录卡
                    literal = Path(os.path.abspath(str(dst / want)))
                    entry = {
                        "name": cand.stem or cand.name,
                        "path": str(literal),
                        "rel": _rel_to_app(literal),
                    }
                else:
                    log(f"[文件库] 入口不在副本里或不是文件，已忽略：{want}")
            except (OSError, ValueError) as exc:
                log(f"[文件库] 解析入口失败（{want}）：{exc}")

        # ---- 扫 exe（只为兼容旧调用方，新流程不依赖）----
        exes: list[dict] = []
        try:
            # 只扫 4 层：游戏目录深到 8 层的情况很少，扫太深会明显变慢
            for p in sorted(dst.rglob("*")):
                if len(exes) >= 300:
                    break
                try:
                    if p.is_file() and p.suffix.lower() == ".exe":
                        rel = p.relative_to(dst)
                        if len(rel.parts) > 5:
                            continue
                        exes.append(
                            {
                                "name": p.stem,
                                "path": str(p),
                                # 卡片存这个相对路径
                                "rel": _rel_to_app(p),
                            }
                        )
                except OSError:
                    continue
        except OSError as exc:
            log(f"[文件库] 扫描 exe 失败：{exc}")

        container_rel = _rel_to_app(dst)
        log(
            f"[文件库] 已复制目录 {src} -> {dst}"
            f"（入口={entry['rel'] if entry else '整个目录'}，找到 {len(exes)} 个 exe）"
        )
        return {
            "ok": True,
            "dir": str(dst),
            "rel": container_rel,
            "containerRel": container_rel,
            "name": dst.name,
            "entry": entry,
            "exes": exes,
            "count": len(exes),
            "message": "",
        }

    # ---- 删除 / 重定向的备份（可一键回滚）-------------------------------
    def _backup_write_meta(self, dir_path: Path, meta: dict) -> bool:
        """把备份说明写进 backup.json。成功返回 True；失败返回 False，调用方绝不能再删源文件。"""
        try:
            (dir_path / "backup.json").write_text(
                json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8"
            )
            return True
        except (OSError, TypeError, ValueError) as exc:
            log(f"[备份] 写 meta 失败：{exc}")
            return False

    def backup_path(self, source: str, reason: str, label: str = "", archive: str = "none", cards=None) -> dict:
        """把 library 里的一个文件 / 目录备份走（删除、重定向之前调用）。

        返回 {"ok","id","dir","name","bytes","message","archive","archiveFormat","archiveBytes"}

        archive:
          "none"（默认）→ 直接 move 到 backups/（同卷重命名，最快）
          "zip" / "7z"  → 先在备份目录里生成压缩包，**压缩成功后才删源**

        为什么默认用 move 而不是 copy：backups/ 和 library/ 都在程序根目录下，
        **同一个卷** → move 是重命名，2GB 的游戏目录也是毫秒级。
        真拷一份 2GB 会让"删个卡片"变成等半分钟，用户肯定会以为程序卡死了。
        """
        try:
            raw = source.strip() if isinstance(source, str) else ""
            if not raw:
                return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0, "message": "路径无效"}
            src = _resolve_app_path(raw)
            if src is None:
                return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0, "message": "路径无效"}
            # restoreRel 用字面路径算：library 是 junction 时 src 已 resolve 到程序目录外，
            # _rel_to_app(src) 返回空串 → 还原时嵌套路径被扔回 library 根目录。
            try:
                literal_src = Path(raw)
                if not literal_src.is_absolute():
                    literal_src = APP_DIR / literal_src
                restore_rel = _rel_to_app(literal_src)
            except (OSError, ValueError):
                restore_rel = _rel_to_app(src)
            if not src.exists():
                return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0, "message": "源不存在"}
            try:
                lib = _user_library_dir().resolve()
            except OSError as exc:
                return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0, "message": f"库目录不可用：{exc}"}
            # 只备份 library 里的东西：备份用户电脑上别处的文件既不合理也没权限保证
            if lib not in src.parents and src != lib:
                return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0, "message": "只能备份程序目录里的副本"}
            if src == lib:
                return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0, "message": "不能备份整个 library"}

            # 目录名 = 时间戳，用户可以一眼看出是什么时候的。
            #
            # ⚠️ 每份备份都是**一个目录**，内容放在里面：
            #     backups/20261118_120000_tool.exe/tool.exe
            #     backups/20261118_120000_tool.exe/backup.json
            # 不能直接把文件挪成 backups/xxx.exe —— 那样它自己就是个文件，
            # backup.json 没地方放，list_backups（只扫目录）也会把它漏掉（踩过）。
            stamp = time.strftime("%Y%m%d_%H%M%S")
            base_id = f"{stamp}_{_safe_file_name(src.name)}"
            backup_root = _user_backup_dir()

            # ⚠️ 取名字 + 占位**必须是原子的**，不能「先 exists() 预检再 mkdir()」。
            #
            # 为什么（实测过的真 Bug）：
            #   exists() 和 mkdir() 之间夹着 `_path_size(src)`（递归 walk 整个目录），
            #   拷一个几千文件的游戏目录就是几十~几百毫秒，窗口非常宽。
            #   两个同名条目的 backup_path 并发跑时（前端删除多个条目用 Promise.all、
            #   或者用户双击「删除」）：
            #     A: exists(False) → _path_size(...) → mkdir 成功 → move 数据进 A
            #     B: exists(False) → _path_size(...) → mkdir 抛 FileExistsError
            #        → except 里 rmtree(dest_dir)  ← **删的是 A 的备份目录**
            #   A 的数据此刻已经不在 library 了，于是磁盘上彻底消失，
            #   而 A 的返回值还是 ok=True，前端照样提示「已备份」并把卡片删掉。
            #   → 用户原始文件永久丢失。
            #
            # 修法：循环 mkdir(exist_ok=False)，谁 mkdir 成功谁就拥有这个名字。
            # 失败就换 _2 / _3 重试。并且用 `claimed` 标记「这个目录确实是我建的」，
            # 只有 claimed 为真才允许 rmtree —— 绝不能删别人的目录。
            dest_dir = None
            claimed = False
            for i in range(1, 1000):
                cand = backup_root / (base_id if i == 1 else f"{base_id}_{i}")
                try:
                    cand.mkdir(parents=True, exist_ok=False)
                    dest_dir = cand
                    claimed = True
                    break
                except FileExistsError:
                    continue            # 别人占了，换下一个
                except OSError as exc:
                    # 盘满 / 权限：这时候还没建出目录，不能 rmtree 任何东西
                    log(f"[备份] 无法创建备份目录 {cand}：{exc}")
                    return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0,
                            "message": f"备份失败：{exc}"}

            if dest_dir is None or not claimed:
                return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0,
                        "message": "备份失败：同名备份太多，请先清理 backups/"}

            # 体积在**占位之后**再算：既不影响抢占名字，也不会白算一份
            size = _path_size(src)
            src_kind = "dir" if src.is_dir() else "file"

            # 用户开了「备份压缩」时走压缩分支：先出包，**成功之后才删源**
            fmt = archive.strip().lower() if isinstance(archive, str) else ""
            if fmt in ("zip", "7z"):
                tool = _archive_backend_for(fmt)
                if not tool.get("ok"):
                    if claimed:
                        shutil.rmtree(dest_dir, ignore_errors=True)
                    return {
                        "ok": False, "id": "", "dir": "", "name": "", "bytes": 0,
                        "message": (tool.get("message") or "没有找到可用的压缩工具")
                        + "，可以在 设置 → 高级 → 备份压缩 里点「安装第三方库」",
                    }

                inner_name = f"{_safe_file_name(src.name)}.{fmt}"
                inner = dest_dir / inner_name
                try:
                    log(f"[备份] 开始压缩 {src} -> {inner_name}")
                    _create_archive(src, inner, fmt, tool)
                    if not inner.is_file() or inner.stat().st_size <= 0:
                        raise OSError("压缩包没有生成成功")
                except Exception as exc:  # noqa: BLE001
                    log(f"[备份] 压缩失败 {src} -> {dest_dir}：{exc}")
                    if claimed:
                        shutil.rmtree(dest_dir, ignore_errors=True)
                    return {
                        "ok": False, "id": "", "dir": "", "name": "", "bytes": 0,
                        "message": f"压缩备份失败：{exc}（原文件没有动）",
                    }

                # ⚠️ 必须先把 backup.json 写好并确认成功，才能删源文件！
                #    以前先删源再写 meta，而 meta 写失败只记日志仍返回 ok=True，
                #    之后还原时找不到 backup.json，会把 .zip 压缩包原样当内容搬进 library。
                arc_bytes = inner.stat().st_size
                meta = {
                    "id": dest_dir.name,
                    "name": label or src.name,
                    "originalName": src.name,
                    "reason": reason,
                    "createdAt": int(time.time() * 1000),
                    "bytes": size,
                    "kind": src_kind,
                    "cards": cards or [],
                    "restoreRel": restore_rel,
                    "archive": True,
                    "archiveFormat": fmt,
                    "archiveName": inner_name,
                    "archiveBytes": arc_bytes,
                    "archiveTool": tool.get("label") or fmt,
                }
                try:
                    meta_ok = bool(self._backup_write_meta(dest_dir, meta))
                except Exception as exc:  # noqa: BLE001
                    log(f"[备份] 写 meta 异常：{exc}")
                    meta_ok = False
                if not meta_ok:
                    if claimed:
                        shutil.rmtree(dest_dir, ignore_errors=True)
                    return {
                        "ok": False, "id": "", "dir": "", "name": "", "bytes": 0,
                        "message": "备份说明文件（backup.json）写入失败，已中止备份并清理压缩包，原文件未动",
                    }

                # 压缩包与元数据都落盘后才删源。删失败只记日志并提示用户手动清理，
                # 备份本身是完整的，不能因为源被占用就把整份备份判成失败。
                src_removed = True
                try:
                    if src_kind == "dir":
                        shutil.rmtree(src)
                    else:
                        src.unlink()
                except OSError as exc:
                    src_removed = False
                    log(f"[备份] 已压缩但清理源失败（备份完整，可手动删）：{exc}")
                log(
                    f"[备份] 已压缩备份 {src} -> {inner}（原 {_human_bytes(size)} → "
                    f"{_human_bytes(arc_bytes)}，{tool.get('label') or fmt}，原因：{reason}）"
                )
                return {
                    "ok": True,
                    "id": dest_dir.name,
                    "dir": str(dest_dir),
                    "name": label or src.name,
                    "bytes": size,
                    "archive": True,
                    "archiveFormat": fmt,
                    "archiveBytes": arc_bytes,
                    "message": ""
                    if src_removed
                    else "压缩完成，但原文件没删掉（可能被占用），请手动清理",
                }

            try:
                # 内容统一落在备份目录里面（保留原名，还原时要用）
                #
                # ⚠️ 如果源文件**本身就叫 backup.json**（用户完全可能把任意文件
                #    复制进库再改名叫这个），原名落点会和下面的元数据文件撞车：
                #    先 move 成 backups/<id>/backup.json，紧接着 _backup_write_meta
                #    把同一个路径覆盖成元数据 → 用户文件内容永久丢失，
                #    还原时还会报「备份里没有内容」。
                #    所以撞名时改存成 `content`（无扩展名，不会和元数据混淆），
                #    元数据里记下原始文件名，还原时按它改回去。
                inner_name = src.name
                if inner_name.lower() == "backup.json":
                    inner_name = "content"
                inner = dest_dir / inner_name
                # 极端情况：改名后仍撞（比如原来就叫 content）继续加后缀
                n = 2
                while inner.exists() and inner_name != src.name:
                    inner_name = f"content_{n}"
                    inner = dest_dir / inner_name
                    n += 1
                # ⚠️ 用 _move_with_progress 而不是 shutil.move：
                #    library 被用户做成 junction 指向别的盘时（项目自己推荐的做法），
                #    move 会退化成真实的 copytree，几十 GB 且无任何进度反馈。
                # 普通移动备份同样先写好 backup.json 再搬源文件，避免源已搬走却无元数据可还原
                meta = {
                    "id": dest_dir.name,
                    "name": label or src.name,
                    "originalName": src.name,
                    "reason": reason,
                    "createdAt": int(time.time() * 1000),
                    "bytes": size,
                    "kind": src_kind,
                    "cards": cards or [],
                    "restoreRel": restore_rel,
                }
                try:
                    meta_ok = bool(self._backup_write_meta(dest_dir, meta))
                except Exception as exc:  # noqa: BLE001
                    log(f"[备份] 写 meta 异常：{exc}")
                    meta_ok = False
                if not meta_ok:
                    if claimed:
                        shutil.rmtree(dest_dir, ignore_errors=True)
                    return {
                        "ok": False, "id": "", "dir": "", "name": "", "bytes": 0,
                        "message": "备份说明文件（backup.json）写入失败，已中止备份，原文件未动",
                    }
                _move_with_progress(src, inner, label=f"备份 {src.name}")
            except (OSError, shutil.Error) as exc:
                log(f"[备份] 备份失败 {src} -> {dest_dir}：{exc}")
                # ⚠️ 只有 claimed 才能清理。claimed 为真 = 这个目录是我刚 mkdir
                #    出来的，里面只可能有我自己的半截数据，删它安全。
                #    （并发场景下如果这里误删，删的就是别人的完整备份 → 永久丢数据）
                if claimed:
                    shutil.rmtree(dest_dir, ignore_errors=True)
                return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0, "message": f"备份失败：{exc}"}
            log(f"[备份] 已备份 {src} -> {dest_dir}（{_human_bytes(size)}，原因：{reason}）")
            return {
                "ok": True,
                "id": dest_dir.name,
                "dir": str(dest_dir),
                "name": label or src.name,
                "bytes": size,
                "message": "",
            }
        except Exception as exc:
            log(f"[备份] 备份异常：{exc}")
            return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0, "message": f"备份失败：{exc}"}

    def list_backups(self) -> dict:
        """列出所有备份（设置 → 高级 里的备份面板用），新的在前。"""
        items: list[dict] = []
        try:
            root = _user_backup_dir()
            for child in root.iterdir():
                if not child.is_dir():
                    continue
                # 程序内部的隐藏备份（如背景防丢副本）不是用户备份：
                # 列出来只会让用户误删，删了背景就没有最后的还原源了。
                if child.name in _INTERNAL_BACKUP_DIRS:
                    continue
                meta: dict = {}
                meta_file = child / "backup.json"
                if meta_file.is_file():
                    try:
                        loaded = json.loads(meta_file.read_text(encoding="utf-8"))
                        if isinstance(loaded, dict):
                            meta = loaded
                    except (OSError, ValueError, UnicodeDecodeError):
                        meta = {}
                # 没 meta 的（用户手动塞进来的）也列出来，不要让它们凭空消失
                try:
                    size = _path_size(child)
                except OSError:
                    size = 0
                items.append(
                    {
                        "id": child.name,
                        "dir": str(child),
                        "name": str(meta.get("name") or child.name),
                        "originalName": str(meta.get("originalName") or ""),
                        "reason": str(meta.get("reason") or "未知"),
                        "createdAt": int(meta.get("createdAt") or 0)
                        or int(child.stat().st_mtime * 1000),
                        "bytes": int(meta.get("bytes") or size),
                        "kind": str(meta.get("kind") or ("dir" if child.is_dir() else "file")),
                        "cards":meta.get("cards",[]),
                        "restoreRel": str(meta.get("restoreRel") or ""),
                        # 压缩备份：界面上显示「zip · 3.2 MB」，还原时后端会自动解压
                        "archive": bool(meta.get("archive")),
                        "archiveFormat": str(meta.get("archiveFormat") or ""),
                        "archiveBytes": int(meta.get("archiveBytes") or 0),
                        "archiveTool": str(meta.get("archiveTool") or ""),
                    }
                )
        except OSError as exc:
            return {"ok": False, "items": [], "message": f"读取备份目录失败：{exc}"}
        items.sort(key=lambda x: x.get("createdAt", 0), reverse=True)
        return {"ok": True, "items": items, "message": ""}

    def restore_backup(self, backup_id: str) -> dict:
        """把一份备份放回 library（重定向 / 删除的反悔按钮）。

        备份结构是 `backups/<id>/<原文件或目录>`，所以还原要把**里面那个内容**
        挪回 library，而不是把整个备份目录挪进去（那样会套一层壳）。
        目标名已存在时加 (2) 后缀，不覆盖现有文件。
        """
        try:
            raw = backup_id.strip() if isinstance(backup_id, str) else ""
            if not raw or "/" in raw or "\\" in raw or raw in (".", ".."):
                return {"ok": False, "path": "", "message": "备份 id 无效"}
            # 背景防丢副本不是「可还原到 library 的备份」，从面板里还原它
            # 会把 png 挪进 library 并删掉空目录 —— 等于毁掉背景的还原源。
            if raw.lower() in {d.lower() for d in _INTERNAL_BACKUP_DIRS}:
                return {
                    "ok": False,
                    "path": "",
                    "message": "这是程序内部的背景备份，不能在备份面板里还原",
                }
            root = _user_backup_dir().resolve()
            src_dir = (root / raw).resolve()
            # 越界检查：只允许还原 backups/ 里面的东西。
            # ⚠️ 必须显式比 `== root`：`Path.parents` 不含自身，所以 `..` / `.`
            #    解析成 root 时 `root not in root.parents` 恰好为 True 挡住；
            #    但一旦有人改成 3.9+ 的 `is_relative_to`（语义**包含**自身），
            #    这一行就会对整个 backups 根目录放行 → rmtree 全部备份。
            if src_dir == root or root not in src_dir.parents:
                return {"ok": False, "path": "", "message": "备份 id 无效"}
            if not src_dir.is_dir():
                return {"ok": False, "path": "", "message": "备份不存在（可能已被删除）"}

            # 读 meta（还原记录 + 原名）
            meta: dict = {}
            meta_file = src_dir / "backup.json"
            if meta_file.is_file():
                try:
                    loaded = json.loads(meta_file.read_text(encoding="utf-8"))
                    if isinstance(loaded, dict):
                        meta = loaded
                except (OSError, ValueError, UnicodeDecodeError):
                    meta = {}
            restore_rel = str(meta.get("restoreRel") or "")
            original_name = str(meta.get("originalName") or "")

            # 压缩备份：备份目录里只有 backup.json + 一个压缩包，
            # 内容要先解到临时目录，再按普通备份的方式放回 library。
            extract_dir: Path | None = None
            archive_file: Path | None = None
            arc_fmt = str(meta.get("archiveFormat") or "")
            arc_name = str(meta.get("archiveName") or "")
            is_archive_backup = bool(meta.get("archive"))
            if not is_archive_backup:
                # 兼容旧版在元数据写失败后留下的坏备份（目录里没有有效 archive 记录、只剩一个
                # <原名>.zip/.7z）：自动识别为压缩备份解压还原，绝不把 .zip 当原程序搬进 library。
                try:
                    others = [p for p in src_dir.iterdir()
                              if p.name != "backup.json" and p.name != "__restore_tmp"]
                except OSError:
                    others = []
                if len(others) == 1 and others[0].is_file() and others[0].suffix.lower() in (".zip", ".7z"):
                    cand = others[0]
                    is_archive_backup = True
                    arc_fmt = cand.suffix.lstrip(".").lower()
                    arc_name = cand.name
                    if not original_name:
                        original_name = cand.name[: -len(cand.suffix)]
            if is_archive_backup:
                if not arc_fmt or not arc_name:
                    return {"ok": False, "path": "", "message": "备份信息不完整（缺少压缩格式）"}
                archive_file = src_dir / arc_name
                if not archive_file.is_file():
                    return {"ok": False, "path": "", "message": "压缩包不存在（可能已损坏）"}
                extract_dir = src_dir / "__restore_tmp"
                try:
                    if extract_dir.exists():
                        shutil.rmtree(extract_dir, ignore_errors=True)
                    log(f"[备份] 开始解压 {arc_name}（{arc_fmt}）")
                    _extract_archive(archive_file, arc_fmt, extract_dir)
                except Exception as exc:  # noqa: BLE001
                    shutil.rmtree(extract_dir, ignore_errors=True)
                    log(f"[备份] 解压失败 {archive_file}：{exc}")
                    return {"ok": False, "path": "", "message": f"解压失败：{exc}"}

            # 备份目录里除了 backup.json 的那一项就是内容。
            # 压缩备份的内容在解压临时目录里，那里没有元数据文件 ——
            # 不能跳过名为 backup.json 的条目：用户备份的原文件/目录本身就可能叫这个名字。
            content: Path | None = None
            try:
                scan_dir = extract_dir if extract_dir is not None else src_dir
                for child in scan_dir.iterdir():
                    if extract_dir is None and child.name == "backup.json":
                        continue
                    content = child
                    break
            except OSError as exc:
                return {"ok": False, "path": "", "message": f"读取备份失败：{exc}"}
            if content is None:
                return {"ok": False, "path": "", "message": "备份里没有内容（可能已损坏）"}

            lib = _user_library_dir()
            name = original_name or content.name

            # ⚠️ 优先按 meta 里记下的 `restoreRel` 还原到**原位**。
            #    「复制目录」进来的卡片存的是 `library\游戏\bin\game.exe` 这种
            #    嵌套相对路径；如果只按文件名扔回库根（library\game.exe），
            #    卡片原路径仍然不存在 → 界面继续描红失效，用户以为没还原成功
            #    （接口还返回 ok，更容易被误解）。
            #
            #    安全约束：restoreRel 必须是 library 内的相对路径，
            #    且不能有 `..` 之类的穿越，否则退回"放库根"。
            dest: Path | None = None
            if restore_rel:
                try:
                    rel_norm = restore_rel.replace("/", "\\").strip().lstrip("\\")
                    lib_name = lib.name + "\\"
                    if rel_norm.lower().startswith(lib_name.lower()):
                        rel_norm = rel_norm[len(lib_name):]
                    parts = [p for p in rel_norm.split("\\") if p and p != "."]
                    if parts and ".." not in parts:
                        target = lib.joinpath(*parts)
                        target.parent.mkdir(parents=True, exist_ok=True)
                        if not target.exists():
                            dest = target
                        else:
                            # 原位已有同名文件：加 (2) 后缀，不覆盖现有数据
                            dest = _unique_dest(target.parent, _safe_file_name(target.name))
                except (OSError, ValueError) as exc:
                    log(f"[备份] 还原路径解析失败，退回库根：{exc}")

            if dest is None:
                dest = _unique_dest(lib, _safe_file_name(name))

            try:
                _move_with_progress(content, dest, label=f"还原 {name}")
            except (OSError, shutil.Error) as exc:
                log(f"[备份] 还原失败 {content} -> {dest}：{exc}")
                return {"ok": False, "path": "", "message": f"还原失败：{exc}"}

            # 内容已经拿出来了，把空壳备份目录清掉（留着只会变成"空文件"的坏备份）
            #
            # ⚠️ 只有在目录**真的空了**（只剩已删掉的 backup.json）时才 rmdir。
            #    以前 rmdir 失败就 shutil.rmtree(ignore_errors=True) ——
            #    用户手动往备份目录里多放了一份文件时，那份会被静默删掉。
            try:
                meta_file.unlink(missing_ok=True)
                # 压缩备份：解压临时目录 + 压缩包本体一起清掉
                # （内容已经挪进 library 了，留着压缩包只会让备份面板里多一份"幽灵"）
                if extract_dir is not None:
                    shutil.rmtree(extract_dir, ignore_errors=True)
                if archive_file is not None:
                    archive_file.unlink(missing_ok=True)
                src_dir.rmdir()
            except OSError:
                # 还有别的条目留在里面：保留目录，并明确告诉用户
                try:
                    leftover = [p.name for p in src_dir.iterdir()]
                except OSError:
                    leftover = []
                if leftover:
                    log(f"[备份] {raw} 里还有未还原的条目，已保留：{leftover[:5]}")
                    return {
                        "ok": True,
                        "path": str(dest),
                        "rel": _rel_to_app(dest),
                        "restoreRel": restore_rel,
                        "message": f"已还原主体，备份目录里还有 {len(leftover)} 个条目未还原，已保留在 {src_dir}",
                    }

            log(f"[备份] 已还原 {raw} -> {dest}")
            return {
                "ok": True,
                "path": str(dest),
                "rel": _rel_to_app(dest),
                "restoreRel": restore_rel,
                "message": "",
            }
        except Exception as exc:
            log(f"[备份] 还原异常：{exc}")
            return {"ok": False, "path": "", "message": f"还原失败：{exc}"}

    def delete_backups(self, backup_ids=None) -> dict:
        """删掉一份或多份备份（**不可恢复**，所以前端必须有二次确认）。"""
        if isinstance(backup_ids, str):
            backup_ids = [backup_ids]
        if not isinstance(backup_ids, list):
            return {"ok": False, "removed": [], "failed": [], "message": "参数必须是 id 数组"}

        try:
            root = _user_backup_dir().resolve()
        except OSError as exc:
            return {"ok": False, "removed": [], "failed": [], "message": f"备份目录不可用：{exc}"}

        removed: list[str] = []
        failed: list[dict] = []
        for raw in backup_ids:
            if not isinstance(raw, str) or not raw.strip():
                continue
            # 程序内部的隐藏备份（背景防丢副本）绝不允许从这里删：
            # 它不出现在面板里，但旧版本 / 手改数据仍可能把 id 传进来。
            if raw.strip().lower() in {d.lower() for d in _INTERNAL_BACKUP_DIRS}:
                failed.append(
                    {"id": raw, "message": "这是程序内部的背景备份，不能在备份面板里删除"}
                )
                continue
            try:
                target = (root / raw.strip()).resolve()
            except OSError:
                failed.append({"id": raw, "message": "路径无效"})
                continue
            # 越界检查同上：显式排除 root 自身
            if target == root or root not in target.parents:
                failed.append({"id": raw, "message": "越界"})
                continue
            try:
                if target.is_dir():
                    shutil.rmtree(target)
                elif target.exists():
                    target.unlink()
                removed.append(raw)
            except OSError as exc:
                failed.append({"id": raw, "message": str(exc)})
        if removed:
            log(f"[备份] 已删除 {len(removed)} 份备份")
        return {
            "ok": not failed,
            "removed": removed,
            "failed": failed,
            "message": f"{len(failed)} 份没删掉" if failed else "",
        }

    # ---- 备份压缩工具（设置 → 高级 → 备份压缩 用）------------------------
    def archive_tools_status(self) -> dict:
        """当前能用哪些压缩格式、后端是什么。

        返回 {"ok","formats":[{"format","available","kind","tool","label","message"}],"message"}

        前端据此显示「已找到 7-Zip」「没有找到压缩工具 + 安装按钮」。
        注意：zip 永远可用（Python 标准库），只有 7z 需要系统工具或 py7zr。
        """
        seven = _find_7z_tool()
        formats = [
            {
                "format": "zip",
                "available": True,
                "kind": "builtin",
                "tool": "",
                "label": "Python 内置 zip",
                "message": "",
            },
            {
                "format": "7z",
                "available": bool(seven.get("ok")),
                "kind": str(seven.get("kind") or ""),
                "tool": str(seven.get("tool") or ""),
                "label": str(seven.get("label") or ""),
                "message": str(seven.get("message") or ""),
            },
        ]
        return {
            "ok": True,
            "formats": formats,
            "message": ""
            if seven.get("ok")
            else "系统里没有找到 7z 压缩工具（7-Zip / Bandizip），可以点下面的按钮安装第三方库。",
        }

    def install_archive_backend(self) -> dict:
        """安装 py7zr —— 没有系统压缩工具时的 7z 后端（pip install py7zr）。

        为什么不在启动时自动装：装包要联网、要几十秒，用户没开压缩功能时
        完全不需要它。做成显式按钮，装失败也能把 pip 的报错原文带回界面。
        """
        try:
            importlib.invalidate_caches()
            if importlib.util.find_spec("py7zr") is not None:
                return {"ok": True, "message": "py7zr 已经装好了，不用重复安装。"}
        except (ImportError, ValueError):
            pass

        exe = sys.executable or ""
        if not exe:
            return {"ok": False, "message": "拿不到当前 Python 解释器路径，无法自动安装。"}
        # 打包成 exe 时 sys.executable 是程序自己：拿它跑 `-m pip` 只会再启动一个
        # 本程序（还会卡住等待），绝不能这么干。
        if getattr(sys, "frozen", False):
            return {
                "ok": False,
                "message": "当前是打包版，无法自动安装 Python 库。请手动安装 7-Zip 或 Bandizip，程序会自动识别它们。",
            }
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
        try:
            log("[备份] 开始安装 py7zr（7z 压缩后端）")
            proc = subprocess.run(
                [exe, "-m", "pip", "install", "--upgrade", "py7zr"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=420,
                creationflags=flags,
            )
        except (OSError, subprocess.SubprocessError) as exc:
            return {"ok": False, "message": f"安装失败：{exc}"}

        output = (proc.stdout or "") + "\n" + (proc.stderr or "")
        tail = "\n".join([ln for ln in output.strip().splitlines() if ln.strip()][-6:])
        if proc.returncode != 0:
            log(f"[备份] py7zr 安装失败：{tail}")
            return {"ok": False, "message": tail or f"pip 返回 {proc.returncode}"}

        try:
            importlib.invalidate_caches()
            installed = importlib.util.find_spec("py7zr") is not None
        except (ImportError, ValueError):
            installed = False
        if not installed:
            return {"ok": False, "message": tail or "安装命令执行完了，但没能导入 py7zr。"}
        log("[备份] py7zr 安装完成")
        return {"ok": True, "message": "安装完成，7z 格式现在可以用了。"}

    def check_disk_space(self, target_dir: str, need_bytes: int) -> dict:
        """复制前检查磁盘够不够（用户明确要求：拷 2GB 游戏前先看空间）。

        返回 {"ok","enough","free","need","message"}
        ok=False 表示检查本身失败（比如路径读不到），此时**不阻止**复制 ——
        宁可让复制自己报错，也不要因为检查不了就拦住用户。
        """
        try:
            raw = target_dir.strip() if isinstance(target_dir, str) else ""
            target = Path(raw) if raw else _user_library_dir()
            if not target.is_absolute():
                target = APP_DIR / target
            # 取最近的、真实存在的父目录（目标可能还没建）
            probe = target
            for _ in range(40):
                if probe.exists():
                    break
                parent = probe.parent
                if parent == probe:
                    break
                probe = parent
            free = _free_bytes(probe)
            need = int(need_bytes) if isinstance(need_bytes, (int, float)) else 0
            if free < 0:
                return {
                    "ok": False,
                    "enough": True,
                    "free": -1,
                    "need": need,
                    "message": "无法读取磁盘剩余空间（不影响复制，继续即可）",
                }
            enough = free >= need
            return {
                "ok": True,
                "enough": enough,
                "free": free,
                "need": need,
                "message": ""
                if enough
                else f"磁盘空间不足：需要 {_human_bytes(need)}，{probe.anchor or '目标盘'} 只剩 {_human_bytes(free)}",
            }
        except Exception as exc:
            return {
                "ok": False,
                "enough": True,
                "free": -1,
                "need": 0,
                "message": f"检查磁盘失败：{exc}",
            }

    def path_info(self, path: str) -> dict:
        """探测一个路径的信息（重定向弹窗里要显示「新路径是什么、多大」）。

        ⚠️ 目录体积**必须有时间上限**，否则选个大目录会把这次 IPC 拖死
        （详见 _path_size / _path_size_partial 的说明）。
        超出上限时返回已经数到的下限值，并用 partial=True 告诉前端
        「这个数字只是下限」，由界面显示成「≥ X GB」而不是当成精确值。

        ⭐ 快捷方式（本次改动）：入参是 .lnk 时，返回的是**它指向的目标**的信息
        （大小、是否目录、是否在库里），并额外带 shortcut / target / linkMessage。
        为什么要这样：重定向弹窗拿 lnk 自身的信息毫无意义 —— lnk 永远只有 1KB、
        永远"存在"，用户看到的是「1 KB」而真正那个 8 GB 的程序一个字都没提。
        """
        try:
            p = _resolve_app_path(path)
            if p is None:
                return {"ok": False, "exists": False, "isDir": False, "bytes": 0, "partial": False, "name": "", "inLibrary": False, "message": "路径无效"}

            shortcut_info = None
            link_message = ""
            if p.suffix.lower() == ".lnk":
                shortcut_info = _shortcut_expand(p)
                link_message = str(shortcut_info.get("message") or "")
                if shortcut_info.get("ok"):
                    try:
                        p = Path(shortcut_info["target"])
                    except (KeyError, TypeError, ValueError):
                        pass
                else:
                    # ⚠️ 快捷方式展开失败（目标被删/移动，或 lnk 本身不是有效快捷方式）：
                    #    必须按「目标不存在」报告。不能退回对 lnk 自身做 stat —— 那会得到
                    #    exists=True + 约 1KB，与 paths_exist 判失效的口径相反，重定向弹窗
                    #    还会把一个打不开的死链当成合法目标放行。
                    tgt = str(shortcut_info.get("target") or "")
                    try:
                        tgt_path = Path(tgt) if tgt else p
                    except (TypeError, ValueError):
                        tgt_path = p
                    return {
                        "ok": True,
                        "exists": False,
                        "isDir": False,
                        "bytes": 0,
                        "partial": False,
                        "name": tgt_path.name or p.name,
                        "inLibrary": False,
                        "path": str(tgt_path),
                        "shortcut": bool(shortcut_info.get("is_shortcut")),
                        "target": str(tgt_path),
                        "linkMessage": link_message,
                        "message": link_message or "快捷方式指向的目标不存在",
                    }

            exists = p.exists()
            is_dir = p.is_dir() if exists else False
            if not exists:
                size, partial = 0, False
            elif is_dir:
                # 目录：最多数 2 秒。大目录本身就在几十万文件量级，
                # 用户要的是「大概多大」，不是精确到字节。
                size, partial = _path_size_partial(p, timeout=2.0)
            else:
                try:
                    size, partial = p.stat().st_size, False
                except OSError:
                    size, partial = 0, False
            in_lib = False
            try:
                lib = _user_library_dir().resolve()
                in_lib = p == lib or lib in p.parents
            except OSError:
                in_lib = False
            return {
                "ok": True,
                "exists": exists,
                "isDir": is_dir,
                "bytes": size,
                "partial": partial,
                "name": p.name,
                "inLibrary": in_lib,
                "path": str(p),
                # 是快捷方式时：让界面能显示「这个 lnk 指向 xxx」
                "shortcut": bool(shortcut_info and shortcut_info.get("is_shortcut")),
                "target": str(p) if shortcut_info else "",
                "linkMessage": link_message,
                "message": "" if exists else "路径不存在",
            }
        except Exception as exc:
            return {"ok": False, "exists": False, "isDir": False, "bytes": 0, "partial": False, "name": "", "inLibrary": False, "message": str(exc)}

    def paths_exist(self, paths=None) -> dict:
        """批量检查卡片路径还在不在（首页「失效卡片描红」+「全量体检」用）。

        相对路径按程序目录解析（library 副本换机器也能正确判断）。
        返回 {"ok","missing":[原始路径...],"checked":N,"message"}

        ⭐ 快捷方式（本次改动）：判的是**它指向的目标**还在不在。
        不展开的话 lnk 卡片永远不会失效 —— lnk 文件自己总是在的，
        用户看到一张完好的卡，点下去才报「目标不存在」，而且描红逻辑永远不触发。
        """
        if not isinstance(paths, list):
            return {"ok": False, "missing": [], "checked": 0, "message": "参数必须是路径数组"}
        missing: list[str] = []
        offline = []
        checked = 0
        for raw in paths:
            if not isinstance(raw, str) or not raw.strip():
                continue
            checked += 1
            if raw.startswith("carddock://"):
                continue
            if studio.offline(raw):
                offline.append(raw)
                continue
            p = _resolve_app_path(raw)
            if p is None:
                missing.append(raw)
                continue
            if p.suffix.lower() == ".lnk":
                info = _shortcut_expand(p)
                # 展开成功 → 判目标；展开失败（目标没了/不是普通路径）→ 也算失效，
                # 这样用户至少能看到「这张卡红了」，而不是点下去才发现。
                if not info.get("ok"):
                    missing.append(raw)
                    continue
                try:
                    if studio.offline(info["target"]):
                        offline.append(raw)
                        continue
                    if not Path(info["target"]).exists():
                        missing.append(raw)
                        continue
                except (KeyError, TypeError, ValueError, OSError):
                    missing.append(raw)
                    continue
                continue
            if not p.exists():
                missing.append(raw)
        return {"ok": True, "missing": missing, "offline": offline, "checked": checked, "message": ""}

    def library_url(self, path: str) -> dict:
        """把 library 内的绝对路径换成能直接给 <img src> 用的 URL。

        只有 library 里的文件能转 —— 这是有意的限制：允许任意路径就等于
        给页面开了个「读全盘文件」的洞。不在库里的文件由前端提示改用系统打开。
        """
        from urllib.parse import quote

        p = _resolve_app_path(path)
        if p is None:
            return {"ok": False, "url": "", "message": "路径无效"}
        try:
            base = _user_library_dir().resolve()
        except OSError:
            return {"ok": False, "url": "", "message": "路径无效"}

        if p != base and base not in p.parents:
            return {
                "ok": False,
                "url": "",
                "message": "这个文件不在程序目录里，内置查看器打不开",
            }
        if not p.is_file():
            # 文件被删/被移走时必须说清楚。以前这里照样返回一个 URL，
            # 查看器就挂一张永远加载不出来的图，界面上既没图也没提示。
            return {
                "ok": False,
                "url": "",
                "message": "文件不存在，可能已被移动或删除（copy 进 library 的副本也可能被清掉）",
            }
        try:
            rel = p.relative_to(base).as_posix()
        except ValueError:
            return {"ok": False, "url": "", "message": "路径无效"}
        return {"ok": True, "url": f"/user-library/{quote(rel)}", "message": ""}

    def delete_library_paths(self, paths=None) -> dict:
        """删除 library 里的副本（删除分页时连带清理）。

        安全约束：只允许删 library 目录**里面**的东西；越界路径一律跳过，
        绝不因为前端传了个奇怪字符串就把用户别处的文件删了。
        单个路径失败不影响其它路径，结果里分开报告。
        """
        if isinstance(paths, str):
            paths = [paths]
        if not isinstance(paths, list):
            return {"ok": False, "removed": [], "failed": [], "skipped": [], "message": "参数必须是路径数组"}

        try:
            base = _user_library_dir().resolve()
        except OSError as exc:
            return {"ok": False, "removed": [], "failed": [], "skipped": [], "message": f"库目录不可用：{exc}"}

        removed: list[str] = []
        failed: list[dict] = []
        skipped: list[str] = []

        for raw in paths:
            if not isinstance(raw, str) or not raw.strip():
                skipped.append(str(raw))
                continue
            p = _resolve_app_path(raw)
            if p is None:
                skipped.append(raw)
                continue
            try:
                target = p.resolve()
            except OSError:
                skipped.append(raw)
                continue
            # 越界（library 之外）或就是 library 本身：不删
            if target == base or base not in target.parents:
                log(f"[文件库] 拒绝删除库外路径：{target}")
                skipped.append(raw)
                continue
            try:
                if target.is_dir():
                    shutil.rmtree(target)
                elif target.exists():
                    target.unlink()
                else:
                    skipped.append(raw)
                    continue
                removed.append(raw)
            except OSError as exc:
                log(f"[文件库] 删除副本失败 {target}：{exc}")
                failed.append({"path": raw, "message": str(exc)})

        if removed:
            log(f"[文件库] 已删除 {len(removed)} 个副本")
        return {
            "ok": not failed,
            "removed": removed,
            "failed": failed,
            "skipped": skipped,
            "message": f"{len(failed)} 个没删掉" if failed else "",
        }

    def delete_icon_assets(self, urls=None) -> dict:
        """删除 icons/ 下的图标文件（删卡片后清理不再被引用的图标）。

        为什么需要：从 exe 抽出来的图标会缓存成 `icons/exe_<hash>.png`，
        卡片删掉后这个文件就没人引用了 —— 但它会永远留在 icons/ 里，
        一张卡一个文件，用久了目录里全是"孤儿图标"。

        安全约束：只允许删 `/user-icons/<纯文件名>`，不许带目录、不许穿越；
        越界或非法条目记进 failed，不影响其它条目。
        """
        if isinstance(urls, str):
            urls = [urls]
        if not isinstance(urls, list):
            return {"ok": False, "removed": [], "failed": [], "message": "参数必须是 URL 数组"}

        try:
            base = _user_icons_dir().resolve()
        except OSError as exc:
            return {"ok": False, "removed": [], "failed": [], "message": f"图标目录不可用：{exc}"}

        removed: list[str] = []
        failed: list[dict] = []
        for raw in urls:
            if not isinstance(raw, str) or not raw.strip():
                continue
            url = raw.strip()
            name = url[len("/user-icons/"):] if url.startswith("/user-icons/") else url
            # 只接受纯文件名：图标缓存命名是 ASCII（exe_<hash>.png / <stem>_<hash>.png）
            if (
                not name
                or "/" in name
                or "\\" in name
                or ".." in name
                or ":" in name
            ):
                failed.append({"url": url, "message": "路径无效"})
                continue
            try:
                target = (base / name).resolve()
            except OSError:
                failed.append({"url": url, "message": "路径无效"})
                continue
            if base not in target.parents:
                failed.append({"url": url, "message": "越界"})
                continue
            try:
                if target.is_file():
                    target.unlink()
                    removed.append(url)
            except OSError as exc:
                failed.append({"url": url, "message": str(exc)})

        if removed:
            log(f"[启动器] 已清理 {len(removed)} 个不再使用的图标")
        return {
            "ok": not failed,
            "removed": removed,
            "failed": failed,
            "message": f"{len(failed)} 个没删掉" if failed else "",
        }

    # ---- 缩略图（卡片图标：图片预览 / 视频首帧 / 系统文件图标）--------
    # 实现在 thumbnails.py，这里只做薄封装。
    # 为什么拆出去：Win32 COM + Pillow 的细节和「窗口/文件库」这些业务逻辑
    # 没有关系，混在一起会让 main.py 更难读（已经 2300 行了）。
    def make_thumbnail(self, path: str, size: int = 96, force_icon: bool = False) -> dict:
        """给一张卡片生成缩略图。

        返回 {"ok","url","path","width","height","message"}，
        url 形如 /user-thumbs/xxx.png（由静态服务路由发出去）。
        失败不是故障：前端会退化成首字母色块或内置图标。

        ⚠️ path 可能是 `library/xx.exe` 这种相对路径（卡片存副本时就是相对路径）。
        必须先 `_resolve_app_path` 解析，否则会按**进程当前目录**找，
        从别的目录启动程序时永远找不到文件（而 paths_exist / path_info
        等接口都做了这个解析，不做就不一致）。

        ⭐ 快捷方式（本次改动）：先展开再取图。lnk 自己走 Shell 缩略图拿到的
        是「lnk 文件类型图标」（一张白纸带箭头），所有 lnk 长得一模一样。
        """
        try:
            import thumbnails

            p = _resolve_app_path(path) if isinstance(path, str) else None
            if p is None:
                return {
                    "ok": False, "url": "", "path": "", "width": 0, "height": 0,
                    "message": "路径无效",
                }
            if p.suffix.lower() == ".lnk":
                real = _unwrap_shortcut(p, want="file")
                if real is not None and Path(real) != p:
                    p = Path(real)
            return thumbnails.make_thumbnail(str(p), size=size, force_icon=force_icon)
        except Exception as exc:
            log(f"[缩略图] 生成失败：{exc}")
            return {
                "ok": False, "url": "", "path": "", "width": 0, "height": 0,
                "message": f"缩略图生成失败：{exc}",
            }

    def make_thumbnails_batch(
        self, paths=None, size: int = 96, force_icon_exts=None
    ) -> dict:
        """批量生成缩略图：一次 IPC 处理一批，避免前端几百次往返调用。

        ⚠️ 返回值 items 的 **key 必须是调用方传进来的原路径**
        （可能是相对路径），调用方是拿自己的路径去查表的。
        所以内部解析成绝对路径去生成，回填时再用原名。

        ⭐ 快捷方式（本次改动）：同 make_thumbnail，先展开成真身再取图。
        批量接口尤其重要 —— 一屏几十个 lnk 卡片如果都取「lnk 文件类型图标」，
        卡片就全是一模一样的白纸，用户根本认不出哪个是哪个。
        """
        try:
            import thumbnails

            raw_list = [p for p in (paths or []) if isinstance(p, str) and p.strip()]
            resolved: list[str] = []
            # 绝对路径 -> 原始路径列表（多个原路径可能解析到同一目标，如
            # app.exe 与指向它的 app.lnk，或相对/绝对写法各出现一次；
            # 用 list 回填，不能用一个 raw 覆盖另一个，否则其中一张卡永远查不到结果）。
            raw_by_abs: dict[str, list[str]] = {}
            for raw in raw_list:
                p = _resolve_app_path(raw)
                if p is None:
                    continue
                if p.suffix.lower() == ".lnk":
                    real = _unwrap_shortcut(p, want="file")
                    if real is not None:
                        p = Path(real)
                abs_s = str(p)
                resolved.append(abs_s)
                raw_by_abs.setdefault(abs_s, []).append(raw)

            r = thumbnails.make_thumbnails_batch(
                resolved, size=size, force_icon_for=list(force_icon_exts or [])
            )
            # 把结果 key 换回调用方传进来的每一个原路径
            raw_items = r.get("items") or {}
            items = {}
            for abs_s, raws in raw_by_abs.items():
                info = raw_items.get(abs_s)
                if info is None:
                    continue
                for raw in raws:
                    items[raw] = info
            # 未解析到的原路径（解析失败等）保持原样返回（若有）
            for abs_s, info in raw_items.items():
                if abs_s not in raw_by_abs:
                    items[abs_s] = info
            return {**r, "items": items}
        except Exception as exc:
            log(f"[缩略图] 批量生成失败：{exc}")
            return {"ok": False, "items": {}, "count": 0, "message": str(exc)}

    def thumbnail_cache_info(self) -> dict:
        """缩略图缓存占用（设置页展示 / 一键清理用）。"""
        try:
            import thumbnails

            return thumbnails.cache_info()
        except Exception:
            return {"dir": "", "count": 0, "bytes": 0}

    def clear_thumbnail_cache(self, older_than_days=None) -> dict:
        """清理缩略图缓存。传天数就只清那么久以前的，不传就全清。"""
        try:
            import thumbnails

            days = None
            if older_than_days is not None:
                try:
                    days = int(older_than_days)
                except (TypeError, ValueError):
                    days = None
            return thumbnails.clear_cache(older_than_days=days)
        except Exception as exc:
            log(f"[缩略图] 清理缓存失败：{exc}")
            return {"ok": False, "removed": 0, "freed": 0, "message": str(exc)}

    # ---- 目录扫描 / 刷新对比（导入向导 + 分页刷新用）--------------------
    # 实现在 reflect.py。这里同样只做薄封装，把 Python 的 dict 直接返回给前端。
    def scan_dir(self, path: str, include_descendants: bool = True) -> dict:
        """扫一个目录，返回直接子项 + 递归统计（算「全展开要几张卡」）。"""
        try:
            import reflect

            return reflect.scan_dir(path, include_descendants=include_descendants)
        except Exception as exc:
            log(f"[目录] 扫描失败：{exc}")
            return {
                "ok": False, "path": "", "name": "", "entries": [],
                "fileCount": 0, "dirCount": 0, "totalFiles": 0, "totalDirs": 0,
                "totalCards": 0, "truncated": False, "message": f"扫描失败：{exc}",
            }

    def diff_dir(self, path: str, existing=None, depth: int = 1) -> dict:
        """对比目录现状与卡片列表，返回要新增 / 要移除的条目（刷新用）。

        depth: 1=只看直接子项，2=看一层子目录，**0=无限递归**。
        """
        try:
            import reflect

            # ⚠️ 不能用 `depth or 1`：depth=0 是合法值（表示无限递归），
            # 而 `0 or 1` 会得到 1 —— 结果就是「递归全展开」实际只展开了一层，
            # 用户选「全部都铺成卡片」却只加到第一层的文件（实测踩过）。
            d = 0 if depth == 0 else int(depth or 1)

            # ⚠️ 必须和 paths_exist / path_stats / make_thumbnails_batch 一样解析
            # library 相对路径，否则「复制进库」的分页一刷新就会全删全加：
            #   现有自动卡存的是 `library\xxx`（相对），而源目录里的文件是绝对路径，
            #   两边对不上 → 所有卡判成「目录里没了」→ 删掉；同时绝对路径的文件
            #   判成「目录里多了」→ 加回来。用户看到的是卡片全被重建
            #   （收藏、改名、图标全丢）。
            # 实测：绝对路径 added=0 removed=0；相对路径 added=2 removed=2。
            resolved_path = str(_resolve_app_path(path) or path)
            # existing 里的相对路径也要一起解析成绝对，否则和扫描出来的绝对路径
            # 永远对不上（reflect.diff_dir 内部只做字形归一化，不认识 library 前缀）。
            resolved_existing: list[str] = []
            for e in (existing or []):
                if not isinstance(e, str) or not e.strip():
                    continue
                rp = _resolve_app_path(e)
                resolved_existing.append(str(rp) if rp is not None else e)
            return reflect.diff_dir(resolved_path, resolved_existing, depth=d)
        except Exception as exc:
            log(f"[目录] 对比失败：{exc}")
            return {"ok": False, "added": [], "removed": [], "unchanged": 0,
                    "truncated": False, "message": f"对比失败：{exc}"}

    def path_stats(self, paths=None) -> dict:
        """批量查路径是否存在 / 体积多大（补 size 字段、发现失效卡片）。

        ⚠️ 和 paths_exist / path_info 一样必须解析 library 相对路径，
        否则卡片的体积永远刷不出来（显示为 0，按大小排序也错）。
        返回的 items key 保持调用方传进来的原路径。

        ⭐ 快捷方式（本次改动）：查的是**目标**的存在性与体积。
        不展开的话 lnk 卡永远「存在、1 KB」，按大小排序永远排在最后，
        目标被删了界面也不会变红。

        ⚠️ 映射必须**逐条**做（raw → abs 的一对一列表），不能只建
        `abs → raw` 的字典：两个 lnk 指向同一个程序时（桌面常见：同一个 exe
        拖两次快捷方式），abs 相同 → 字典互相覆盖 → 有一张卡查不到体积，
        表现是「其中一张永久显示 0 字节」。
        """
        try:
            import reflect

            raw_list = [p for p in (paths or []) if isinstance(p, str) and p.strip()]
            pairs: list[tuple[str, str]] = []  # (原始路径, 解析后绝对路径)
            for raw in raw_list:
                p = _resolve_app_path(raw)
                if p is None:
                    continue
                if p.suffix.lower() == ".lnk":
                    # ⚠️ 不能用 `_unwrap_shortcut`：它在快捷方式展开失败（目标被删/
                    #    移动，即死链）时会把**原 .lnk 自己**返回，于是下面 reflect
                    #    会去 stat 那个 1KB 的 lnk 文件，报 exists=True + lnk 自身
                    #    体积。而 paths_exist / path_info 对同一张死链卡判的是
                    #    「目标不存在」→ 两套口径互相矛盾：刷新会把死链卡的体积
                    #    刷成 lnk 大小（按大小排序跟着错），界面上一边标红一边有体积。
                    #    这里显式只认展开成功的目标；展开不出来就让它走「不存在」。
                    info = _shortcut_expand(p)
                    if not info.get("ok"):
                        continue
                    try:
                        p = Path(info["target"])
                    except (KeyError, TypeError, ValueError):
                        continue
                pairs.append((raw, str(p)))

            resolved = [abs_s for _, abs_s in pairs]
            r = reflect.path_stats(resolved)
            by_abs = r.get("items") or {}
            items = {}
            for raw, abs_s in pairs:
                info = by_abs.get(abs_s)
                items[raw] = info if info is not None else {
                    "exists": False, "isDir": False, "size": 0, "mtime": 0
                }
            # 解析不了的路径也要回一条"不存在"，否则前端 map 里查不到会误判
            for raw in raw_list:
                if raw not in items:
                    items[raw] = {"exists": False, "isDir": False, "size": 0, "mtime": 0}
            return {**r, "items": items, "count": len(items)}
        except Exception as exc:
            log(f"[目录] 查询路径状态失败：{exc}")
            return {"ok": False, "items": {}, "count": 0, "message": str(exc)}

    # ---- 权限 / 提权 --------------------------------------------------
    def is_admin(self) -> bool:
        """当前进程是否以管理员身份运行。"""
        try:
            return bool(ctypes.windll.shell32.IsUserAnAdmin())
        except Exception:
            return False

    def restart_as_admin(self) -> dict:
        """以管理员身份重新启动本程序（会弹出 UAC 确认框）。

        做法：用 ShellExecuteW 的 "runas" 谓词启动一个新的提权实例，
        成功后关闭当前窗口，避免出现两个进程。
        """
        if os.name != "nt":
            return {"ok": False, "message": "仅支持 Windows"}

        try:
            if self.is_admin():
                return {"ok": True, "already": True, "message": "当前已经是管理员权限"}
        except Exception:
            pass

        try:
            # 打包版：sys.executable 就是程序本身，直接 runas 起新的自己；
            # 源码运行时 sys.executable 是 Python 解释器，需要带上 main.py。
            python_exe = sys.executable
            if getattr(sys, "frozen", False):
                params = ""
            else:
                script = APP_DIR / "main.py"
                if not script.exists():
                    return {"ok": False, "message": f"找不到入口脚本：{script}"}
                params = f'"{script}"'
            # 透传开发/调试参数，保持重启后行为一致
            for flag in ("--dev", "--debug"):
                if flag in sys.argv:
                    params = f"{params} {flag}".strip()

            # ShellExecuteW 返回 > 32 表示成功；5 表示用户拒绝了 UAC
            ret = ctypes.windll.shell32.ShellExecuteW(
                None,
                "runas",          # 触发 UAC 提权
                python_exe,
                params or None,
                str(APP_DIR),     # 工作目录
                1,                # SW_SHOWNORMAL
            )

            if ret <= 32:
                if ret == 5:
                    msg = "已取消提权（UAC 被拒绝）"
                else:
                    msg = f"提权失败（ShellExecute 返回 {ret}）"
                log(f"[提权] {msg}")
                return {"ok": False, "message": msg}

            log("[提权] 已启动管理员实例，准备关闭当前窗口")
            # ⚠️ 必须先放行关闭事件：destroy() → window.destroy() 在本机 pywebview
            #    WinForms 里走的是 Form.Close() → FormClosing → on_window_closing()。
            #    ask 行为下 _exit_confirmed 为 False 会弹退出确认框、窗口根本不关；
            #    minimize 行为下会被收进托盘——而 destroy() 已先销毁托盘 → 留下
            #    看不见的旧进程占着 5200 端口，新实例只能换随机端口（设置读不到）。
            self._exit_confirmed = True
            self._exit_dialog_open = False
            # 稍等让新窗口起来，再关掉自己，避免"闪一下没了"
            threading.Timer(1.2, self.destroy).start()
            return {"ok": True, "message": "已以管理员身份重新启动"}

        except Exception as exc:
            log(f"[提权] 异常：{exc}")
            return {"ok": False, "message": f"提权失败：{exc}"}

    # ---- 启动次数 & 求 Star 弹窗 -------------------------------------------
    # 用户要求：每次启动检查启动次数，达到 3 / 20 / 100 次时弹窗求 Star。
    # 计数单独存 启动统计.json（与 设置.json 分开）：
    #   · 设置.json 是用户可手改、会被前端整份覆盖的配置；计数是「更新时要清零」的
    #     维护字段，放一起容易被下一次设置保存冲掉，也容易被用户误改。
    #   · 以后每次发新版本，维护者要把这个文件里的 count 清零（见 维护文档.md），
    #     这样新版本用户会重新从第 1 次开始计数、重新在 3/20/100 次被提醒。
    # 字段含义：
    #   count       已启动次数（整数，从 1 开始累加）
    #   done        是否已点过「点过啦」（true = 以后永远不再弹）
    #   opened      是否点过蓝色项目链接（true = 以后永远不再弹）
    #   lastMilestone 上次已经弹过的里程碑（0/3/20/100），避免同一次启动重复弹
    _STARTUP_STATS_FILE = APP_DIR / "启动统计.json"
    _STARTUP_MILESTONES = (3, 20, 100)

    def _read_startup_stats(self) -> dict:
        """读取启动统计（容错：文件不存在/坏掉/字段非法都回落到默认值）。"""
        default = {"count": 0, "done": False, "opened": False, "lastMilestone": 0}
        try:
            path = self._STARTUP_STATS_FILE
            if not path.exists():
                return default
            raw = path.read_bytes()
            if not raw:
                return default
            text = None
            for enc in ("utf-8-sig", "utf-8", "gbk", "utf-16"):
                try:
                    t = raw.decode(enc)
                except (UnicodeDecodeError, LookupError):
                    continue
                if "\x00" in t:
                    continue
                try:
                    obj = json.loads(t)
                except ValueError:
                    continue
                if isinstance(obj, dict):
                    text = obj
                    break
            if not isinstance(text, dict):
                return default
            count = text.get("count", 0)
            try:
                count = int(count)
            except (TypeError, ValueError):
                count = 0
            if count < 0:
                count = 0
            last = text.get("lastMilestone", 0)
            try:
                last = int(last)
            except (TypeError, ValueError):
                last = 0
            return {
                "count": count,
                "done": bool(text.get("done", False)),
                "opened": bool(text.get("opened", False)),
                "lastMilestone": last,
            }
        except Exception as exc:  # noqa: BLE001 - 统计失败绝不能影响启动
            log(f"[统计] 读取启动统计失败：{exc}")
            return default

    def _write_startup_stats(self, stats: dict) -> bool:
        """写回启动统计（先写临时文件再替换，避免半截文件）。"""
        try:
            path = self._STARTUP_STATS_FILE
            tmp = path.with_name(path.name + ".tmp")
            tmp.write_text(json.dumps(stats, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            os.replace(tmp, path)
            return True
        except Exception as exc:  # noqa: BLE001
            log(f"[统计] 写入启动统计失败：{exc}")
            return False

    def launch_stats(self, action: str = "check") -> dict:
        """启动次数与求 Star 弹窗状态。

        action:
          "check"        → 只读，返回当前状态（不累加）
          "on_launch"    → 本次启动记一次：count+1；若 count 命中 3/20/100 且
                           未 done/opened，则返回 shouldShow=true 及本次 milestone
          "later"        → 用户点了最左边的「下次再说」：仅记录 lastMilestone，后续仍会提醒
          "done"         → 用户点了「点过啦」：done=true，以后永远不再弹
          "opened"       → 用户点了蓝色项目链接：opened=true，以后永远不再弹
        返回 {ok, count, done, opened, lastMilestone, shouldShow, milestone, message}
        """
        stats = self._read_startup_stats()
        act = (action or "check").strip().lower()
        if act not in ("check", "on_launch", "later", "done", "opened"):
            act = "check"
        should_show = False
        milestone = 0
        if act == "on_launch":
            stats["count"] = int(stats.get("count", 0)) + 1
            count = stats["count"]
            if not stats.get("done") and not stats.get("opened"):
                if count in self._STARTUP_MILESTONES and int(stats.get("lastMilestone", 0)) != count:
                    should_show = True
                    milestone = count
                    stats["lastMilestone"] = count
            self._write_startup_stats(stats)
        elif act == "later":
            # 最左「下次再说」：以后还会在 20/100 次继续提醒；只记 lastMilestone 防重复
            pass
        elif act == "done":
            stats["done"] = True
            self._write_startup_stats(stats)
        elif act == "opened":
            stats["opened"] = True
            self._write_startup_stats(stats)
        log(
            f"[统计] 启动统计 {act}：count={stats.get('count', 0)} "
            f"done={bool(stats.get('done'))} opened={bool(stats.get('opened'))} "
            f"shouldShow={should_show} milestone={milestone}"
        )
        return {
            "ok": True,
            "count": int(stats.get("count", 0)),
            "done": bool(stats.get("done")),
            "opened": bool(stats.get("opened")),
            "lastMilestone": int(stats.get("lastMilestone", 0)),
            "shouldShow": should_show,
            "milestone": milestone,
            "message": "",
        }

    def open_url(self, url: str = "") -> dict:
        """用系统默认浏览器打开外部链接（仅 http/https，防注入）。

        为什么不在前端直接 window.open / a[href]：
          pywebview 的 WebView2 里 a 标签点外部链接可能被拦或开在应用内窗口，
          统一交给后端 os.startfile 最稳（和 launch_program 同一套 ShellExecute）。
        """
        try:
            raw = str(url or "").strip()
            if not raw:
                return {"ok": False, "message": "链接为空"}
            from urllib.parse import urlparse

            parsed = urlparse(raw)
            if parsed.scheme not in ("http", "https") or not parsed.netloc:
                return {"ok": False, "message": "只支持 http/https 链接"}
            if os.name == "nt":
                os.startfile(raw)  # type: ignore[attr-defined]
            else:
                subprocess.Popen(["xdg-open", raw])
            log(f"[链接] 已用浏览器打开：{raw}")
            return {"ok": True, "message": ""}
        except Exception as exc:  # noqa: BLE001
            log(f"[链接] 打开失败：{exc}")
            return {"ok": False, "message": f"打开链接失败：{exc}"}

    # ---- 前端日志通道 ---------------------------------------------------
    def read_main_log(self, lines: int = 300) -> dict:
        """读取 main.log 末尾 N 行，供「设置 → 高级 → 运行日志」弹窗直接查看。"""
        try:
            n = int(lines)
        except (TypeError, ValueError):
            n = 300
        n = max(20, min(n, 2000))
        try:
            if not LOG_FILE.is_file():
                return {"ok": True, "text": "（还没有日志内容）", "path": str(LOG_FILE), "size": 0}
            size = LOG_FILE.stat().st_size
            with open(LOG_FILE, "rb") as f:
                if size > 512 * 1024:
                    f.seek(-512 * 1024, os.SEEK_END)
                raw = f.read()
            text = raw.decode("utf-8", errors="replace")
            tail = "\n".join(text.splitlines()[-n:])
            return {"ok": True, "text": tail or "（暂无日志）", "path": str(LOG_FILE), "size": size}
        except OSError as exc:
            return {"ok": False, "text": "", "path": str(LOG_FILE), "size": 0, "message": f"读取日志失败：{exc}"}

    def clear_main_log(self) -> dict:
        """清空 main.log 并写入一条清空标记（在写锁内执行，不会与并发写日志冲突）。"""
        try:
            with _LOG_LOCK:
                if LOG_FILE.exists():
                    try:
                        os.chmod(LOG_FILE, 0o666)
                    except OSError:
                        pass
                LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
                with open(LOG_FILE, "w", encoding="utf-8", newline="\n") as f:
                    f.write(time.strftime("[%Y-%m-%d %H:%M:%S] ") + "[日志] 日志已手动清空\n")
            return {"ok": True, "message": ""}
        except OSError as exc:
            return {"ok": False, "message": f"清空日志失败：{exc}"}

    def open_main_log_folder(self) -> dict:
        """打开 main.log 所在目录（程序根目录）。"""
        try:
            if not LOG_FILE.exists():
                log("[日志] 用户打开日志目录（当前尚无日志内容）")
            os.startfile(str(LOG_FILE.parent))  # type: ignore[attr-defined]
            return {"ok": True, "message": ""}
        except OSError as exc:
            return {"ok": False, "message": f"打开日志所在位置失败：{exc}"}

    def open_main_log_file(self) -> dict:
        """用系统默认关联程序（记事本）直接打开 main.log。"""
        try:
            if not LOG_FILE.exists():
                log("[日志] 初始化 main.log")
            os.startfile(str(LOG_FILE))  # type: ignore[attr-defined]
            return {"ok": True, "message": ""}
        except OSError as exc:
            return {"ok": False, "message": f"打开日志文件失败：{exc}"}

    def log_client(self, event: str, detail: str = "") -> dict:
        """把前端的关键操作记进 main.log（前缀 `[前端]`），方便复盘。

        为什么需要它
        ------------
        前端跑在 WebView 里，`console.log` 用户看不到、也没法发出来。
        用户点了「+ 添加」→ 选目录 → 选入口 → 建卡片 这一整条链路，
        出问题时**唯一能定位的依据**就是每一步实际传了什么参数。

        所以前端在关键节点调这个方法，后端统一落到项目根 `main.log`，
        和已有的 `[文件库]` / `[启动器]` 日志混在一起按时间排序 ——
        一个文件就能看到「前端说要干什么 → 后端收到什么 → 后端返回什么」。

        参数
        ----
        event  : 事件名（`add:pick`、`entry:pick`、`batch:start` 这类）
        detail : 附带的 JSON 字符串（前端 `JSON.stringify` 好再传，别传对象）

        永不抛异常：日志写失败绝不能影响用户操作。
        """
        try:
            ev = str(event or "").strip()[:80] or "(空事件)"
            body = str(detail or "")
            # 单条日志别太长，否则 main.log 会被一个巨大的 JSON 撑爆
            if len(body) > 4000:
                body = body[:4000] + f"…（截断，原长 {len(body)}）"
            log(f"[前端] {ev} {body}".rstrip())
            return {"ok": True, "message": ""}
        except Exception as exc:  # noqa: BLE001 - 日志通道本身绝不能炸
            return {"ok": False, "message": str(exc)}


def main() -> int:
    parser = argparse.ArgumentParser(description="Zeray-CardDock 桌面壳")
    parser.add_argument("--dev", action="store_true", help="加载 Vite 开发服务器")
    parser.add_argument("--debug", action="store_true", help="开启 WebView 调试")
    parser.add_argument("--width", type=int, default=1280, help="窗口宽度")
    parser.add_argument("--height", type=int, default=820, help="窗口高度")
    parser.add_argument(
        "--autostart", action="store_true", help="开机自启模式（启动后收进托盘）"
    )
    args = parser.parse_args()

    try:
        import webview  # type: ignore
    except ImportError:
        log("[错误] 未安装 pywebview。请先执行：pip install pywebview")
        return 1

    httpd = None
    if args.dev:
        url = DEV_URL
        log(f"[信息] 开发模式，加载 {url}")
        log("[提示] 请确认已在另一个窗口运行：pnpm dev")
    else:
        index = DIST_DIR / "index.html"
        if not index.exists():
            log("[错误] 找不到 dist/index.html")
            log("       请先构建前端：pnpm install && pnpm build")
            return 1
        # 已有实例占用固定端口时先尝试唤醒它并退出新进程，避免双开两份全量内存快照互写丢卡
        if _port_has_listener(FIXED_PORT) and _try_activate_running_instance(FIXED_PORT):
            log(f"[实例] 已有 Zeray-CardDock 正在运行（端口 {FIXED_PORT}），已唤出其主窗口，本次启动退出")
            return 0
        port = pick_free_port(FIXED_PORT)
        try:
            httpd = start_static_server(DIST_DIR, port)
        except OSError as exc:
            # 探测与真正监听之间有极短竞争窗口（或端口类型不被允许）：
            # 固定端口起不来时退回随机端口，绝不能让本地服务绑不上导致整个程序打不开。
            if port != FIXED_PORT:
                raise
            log(f"[警告] 固定端口 {FIXED_PORT} 启动本地服务失败：{exc}，改用随机端口")
            port = pick_free_port(None)
            httpd = start_static_server(DIST_DIR, port)
        # 必须用根路径 "/" 而不是 "/index.html"：
        # 前端用 location.pathname === "/" 判断首页，写成 /index.html 会让首页被隐藏（整页空白）。
        # SimpleHTTPRequestHandler 对目录请求会自动返回 index.html。
        url = f"http://127.0.0.1:{port}/"
        log(f"[信息] 本地服务已启动：{url}")
        if port != FIXED_PORT:
            # 端口被占用（例如同时开了两个实例）时会退回随机端口。
            # 设置已经以项目根的 设置.json 为权威（localStorage 只是首帧缓存），
            # 换端口后前端仍会从 设置.json 读回主题/壁纸/问候语，不会丢设置。
            log(
                f"[警告] 固定端口 {FIXED_PORT} 不可用（被占用或无法绑定），已改用 {port}；"
                "设置仍从 设置.json 读取，不会丢失。"
            )
            log(
                f"[提示] 关掉占用 {FIXED_PORT} 的程序（或另一个 Zeray-CardDock 实例）后重启，"
                "即可回到固定端口。"
            )

    # WebView2 启动参数：默认关闭 GPU 硬件加速，规避 NVIDIA 驱动在 ANGLE/D3D11
    # 编译像素着色器时崩溃（表现为黑屏 + 背景视频报「播放不了」）。
    # 触发场景：动态视频背景 + 液态玻璃 backdrop-filter + 外观页滚动，GPU 进程崩溃后
    # 合成器黑屏、<video> 解码链路断开；软件合成下视频与界面均可正常渲染。
    # 设置 → 高级 新增「GPU 硬件加速（实验）」（设置.json: gpu-acceleration-enabled）：
    # 开启后不再注入 --disable-gpu；若因此黑屏/打不开程序，用户把该键改回 false 即可。
    _wv_tokens = [a for a in os.environ.get("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "").split() if a]
    if _gpu_acceleration_enabled_from_settings():
        _wv_tokens = [a for a in _wv_tokens if a != "--disable-gpu"]
        log("[GPU] 已开启 GPU 硬件加速（实验）：本次不注入 --disable-gpu；若界面黑屏/打不开，请把 设置.json 的 gpu-acceleration-enabled 改为 false")
    else:
        if "--disable-gpu" not in _wv_tokens:
            _wv_tokens.append("--disable-gpu")
        log("[GPU] 使用稳定模式（软件渲染）：已禁用 GPU 硬件加速")
    if _wv_tokens:
        os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = " ".join(_wv_tokens)
    else:
        os.environ.pop("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", None)

    # 启动时清理上次下载 / 视频压缩中断残留的半成品
    _cleanup_wallpaper_partials()
    try:
        _cleanup_video_compress_temps()
    except Exception as exc:
        log(f"[视频压缩] 清理残留临时文件失败：{exc}")

    api = Api()
    api._start_minimized = bool(args.autostart)
    window = webview.create_window(
        APP_TITLE,
        url,
        width=args.width,
        height=args.height,
        min_size=(1024, 680),
        background_color="#0b0d12",
        text_select=False,
        confirm_close=False,
        js_api=api,
    )
    # 回填窗口引用，供 Api 使用
    api._window = window
    def close_quick():
        studio.pause_compression(api,False)
        if getattr(api,"_quick",None):
            api._quick.destroy()
    window.events.closed += close_quick

    def _activate_existing_instance() -> None:
        # 复用托盘「打开主界面」的窗口恢复与前台激活逻辑
        try:
            api._on_tray_open()
        except Exception as exc:
            log(f"[实例] 唤醒已有窗口异常：{exc}")

    global _ON_ACTIVATE_REQUEST
    _ON_ACTIVATE_REQUEST = _activate_existing_instance
    # 系统关闭（Alt+F4 / 任务栏关闭）统一走这里：
    # 询问模式交给前端自绘弹窗，最小化模式收进托盘，直接退出模式放行。
    window.events.closing += api.on_window_closing
    organizer.bind_drop(window, log)

    try:
        webview.start(
            func=api.gui_ready,
            debug=args.debug,
            # private_mode 默认 True 会把 UserDataFolder 放临时目录，
            # 退出即丢，localStorage（设置/会话）无法持久化。
            private_mode=False,
            storage_path=webview_storage_path(),
        )
    finally:
        if httpd is not None:
            httpd.shutdown()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

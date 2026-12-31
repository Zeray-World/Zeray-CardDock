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

import sys as _sys
if __name__ == "__main__":
    _sys.modules.setdefault("main", _sys.modules[__name__])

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


def _archive_walk_error(exc: OSError) -> None:
    # os.walk 默认跳过无法读取的目录；不完整的备份绝不能触发删源。
    raise exc


def _walk_archive_entries(src: Path):
    """遍历要归档的条目，产出 (绝对路径, 归档内相对路径)。

    归档根就是源文件/目录**本身的名字** —— 和原来的备份目录结构一致
    （backups/<id>/<原名>），还原时才能原样放回 library。
    不跟随 junction / 符号链接目录，避免死循环。
    """
    base = src.parent
    if src.is_dir():
        for root, _dirs, files in os.walk(src, onerror=_archive_walk_error):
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
    for root, _dirs, files in os.walk(src, onerror=_archive_walk_error):
        rootp = Path(root)
        if not files and not _dirs:
            yield _archive_rel(rootp, base).rstrip("/") + "/"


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
            for root, dirs, files in os.walk(src, onerror=_archive_walk_error):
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
                    written += 1
                except OSError as exc:
                    skipped.append((str(src.parent / rel), str(exc)))
                    log(f"[备份] 7z 写入空目录失败：{rel}：{exc}")
    if skipped:
        preview = "；".join(f"{p}（{e}）" for p, e in skipped[:3])
        raise OSError(
            f"有 {len(skipped)} 个文件没能写进 7z 压缩包，已中止备份（源文件未动）：{preview}"
        )
    if src.is_dir() and written == 0:
        raise OSError("未写入任何条目，无法生成可还原的 7z 备份")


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




from api_window import ApiWindowMixin
from api_backup import ApiBackupMixin
from api_media import ApiMediaMixin
from api_files import ApiFilesMixin
from api_cards import ApiCardsMixin


class Api(ApiWindowMixin, ApiBackupMixin, ApiMediaMixin, ApiFilesMixin, ApiCardsMixin):
    """暴露给前端 JS 的窗口控制接口。

    前端调用方式：window.pywebview.api.minimize() / toggle_maximize() / close()

    注意：pywebview 的 Window 没有 is_maximized()，
    因此最大化状态由 Python 侧自行记录（_maximized 标志），
    并同时参考窗口尺寸是否等于屏幕尺寸做兜底。
    """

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

    _DATA_ENCODINGS = ("utf-8-sig", "utf-8", "gbk", "utf-16", "utf-16-le", "utf-16-be")

    _QUARANTINED: dict = {}

    _PREV_DATA_KEEP = 30

    _CLOSE_BEHAVIORS = ("ask", "close", "minimize", "exit")

    _STARTUP_STATS_FILE = APP_DIR / "启动统计.json"

    _STARTUP_MILESTONES = (3, 20, 100)



_WEBVIEW2_PAGE = "https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/#download"
_WEBVIEW2_SETUP = "https://go.microsoft.com/fwlink/p/?LinkId=2124703"


def _webview2_installed() -> bool:
    """微软 Evergreen Runtime 的用户级和机器级注册项，显示名称可能为空。"""
    import winreg

    key = r"Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
    for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        for view in (winreg.KEY_WOW64_32KEY, winreg.KEY_WOW64_64KEY):
            try:
                with winreg.OpenKey(hive, key, 0, winreg.KEY_READ | view) as app:
                    version = str(winreg.QueryValueEx(app, "pv")[0]).split(".")
                    if len(version) == 4 and all(v.isdecimal() for v in version) and version[0].strip("0"):
                        return True
            except OSError:
                continue
    return False


def _download_webview2_setup(target: Path) -> None:
    """仅下载微软在线引导程序。系统无法确认发布者时禁止执行。"""
    import urllib.request
    from urllib.parse import urlsplit

    limit = 32 * 1024 * 1024
    try:
        with urllib.request.urlopen(_WEBVIEW2_SETUP, timeout=25) as response:
            url = urlsplit(response.geturl())
            if url.scheme != "https" or not (url.hostname or "").endswith(".microsoft.com"):
                raise ValueError("unexpected download host")
            size = int(response.headers.get("Content-Length", 0))
            if size > limit:
                raise ValueError("unexpected file size")
            data = response.read(limit + 1)
            if len(data) > limit or (size and size != len(data)) or not data.startswith(b"MZ"):
                raise ValueError("invalid or incomplete download")
        target.write_bytes(data)
    except Exception as exc:
        raise RuntimeError("下载失败，请检查网络后重试。") from exc

    # 路径通过环境变量传递，避免把用户目录拼入 PowerShell 命令。
    verify = """
$ErrorActionPreference = 'Stop'
$sig = Get-AuthenticodeSignature -LiteralPath $env:CARDDOCK_WEBVIEW_SETUP
if ($sig.Status -ne 'Valid') { exit 1 }
$name = $sig.SignerCertificate.GetNameInfo([System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false)
if ($name -ne 'Microsoft Corporation') { exit 1 }
exit 0
"""
    try:
        shell = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
        subprocess.run([str(shell), "-NoProfile", "-NonInteractive", "-Command", verify],
                       env=dict(os.environ, CARDDOCK_WEBVIEW_SETUP=str(target)), check=True,
                       creationflags=subprocess.CREATE_NO_WINDOW, timeout=45,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception as exc:
        raise RuntimeError("未能验证微软签名，请用上方链接。") from exc


def _environment_dialog() -> str:
    """每次正常启动都由用户决定是否跳过以后的检测。"""
    found = _webview2_installed()
    title = "Zeray-CardDock · 运行环境检测"
    lines = [f"Python {sys.version.split()[0]}    已就绪"]
    for module, name in (("webview", "pywebview"), ("clr", ".NET 桥接"),
                         ("PIL.Image", "Pillow"), ("psutil", "psutil")):
        try:
            __import__(module)
            lines.append(f"{name}    已就绪")
        except Exception:
            lines.append(f"{name}    未能加载")
    lines.append("WebView2    " + ("已安装" if found else "未检测到，请先安装运行时"))
    lines.append("可在「设置 → 通用」中重新开启启动检测。")
    # pywebview 需要在创建首个 WinForms 控件之前设置文本渲染方式。
    # 原生对话框不会提前创建 WinForms 控件。
    result = _startup_native_dialog(title, "\r\n".join(lines), missing_webview2=not found)
    if result != -1:
        return {1: "start", 3: "dismiss"}.get(result, "cancel")
    # 窗口模板创建失败时仍然可以选择启动或关闭提醒。
    text = "\n".join(lines) + "\n\n是：启动程序\n否：以后不再提醒并启动\n取消：退出"
    choice = ctypes.windll.user32.MessageBoxW(None, text, title, 0x43)
    return {6: "start", 7: "dismiss"}.get(choice, "cancel")


def _startup_native_dialog(title: str, message: str, *, missing_webview2: bool = False) -> int:
    """原生 Win32 模态框。返回 1 启动、2 取消、3 关闭提醒，-1 表示创建失败。"""
    import queue
    import struct
    import tempfile
    from ctypes import wintypes as wt

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    dialog_proc = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)
    user32.EndDialog.argtypes = [wt.HWND, ctypes.c_ssize_t]
    user32.DialogBoxIndirectParamW.argtypes = [
        wt.HINSTANCE, ctypes.c_void_p, wt.HWND, dialog_proc, wt.LPARAM,
    ]
    user32.DialogBoxIndirectParamW.restype = ctypes.c_ssize_t

    user32.GetDlgItem.argtypes = [wt.HWND, ctypes.c_int]
    user32.GetDlgItem.restype = wt.HWND
    user32.SetDlgItemTextW.argtypes = [wt.HWND, ctypes.c_int, wt.LPCWSTR]
    user32.GetSysColorBrush.restype = wt.HBRUSH
    user32.LoadCursorW.restype = wt.HANDLE
    user32.SetCursor.argtypes = [wt.HANDLE]
    user32.SetFocus.argtypes = [wt.HWND]
    gdi = ctypes.WinDLL("gdi32")
    link, download, status = 4, 5, 6
    results = queue.SimpleQueue()
    busy = False
    installed = not missing_webview2
    next_check = 0.0

    def prepare_setup():
        try:
            folder = tempfile.TemporaryDirectory(prefix="CardDock-WebView2-")
            target = Path(folder.name) / "MicrosoftEdgeWebview2Setup.exe"
            _download_webview2_setup(target)
            results.put((folder, target))
        except Exception as exc:
            log(f"[WebView2] {exc!r} {exc.__cause__!r}")
            results.put((None, str(exc) if isinstance(exc, RuntimeError) else "无法保存安装器，请检查临时目录。"))

    def wait_setup(process, folder):
        try:
            process.wait()
        finally:
            shutil.rmtree(folder.name, ignore_errors=True)
            results.put((None, "如未完成安装，可再次点击。"))

    def enable_actions(hwnd, enabled):
        for item_id in (1, 3, link, download):
            user32.EnableWindow(wt.HWND(user32.GetDlgItem(hwnd, item_id)), enabled)

    def refresh(hwnd):
        nonlocal busy, installed, next_check
        if time.monotonic() >= next_check:
            next_check = time.monotonic() + 1
            if _webview2_installed():
                installed = True
                enable_actions(hwnd, True)
                user32.SetDlgItemTextW(hwnd, 7, message.replace("未检测到，请先安装运行时", "已安装"))
                for item_id in (link, download, status):
                    user32.ShowWindow(wt.HWND(user32.GetDlgItem(hwnd, item_id)), 0)
                user32.KillTimer(wt.HWND(hwnd), 1)
                user32.SetFocus(user32.GetDlgItem(hwnd, 1))
                return
        try:
            folder, value = results.get_nowait()
        except queue.Empty:
            return
        # 仅由仍在运行的对话框打开向导，关闭检测窗口后不会延迟弹出安装程序。
        if folder is not None:
            try:
                proc = subprocess.Popen([str(value)], cwd=folder.name)
            except OSError as exc:
                log(f"[WebView2] 启动安装器失败：{exc}")
                value = "未能打开向导，请重试或用上方链接。"
            else:
                threading.Thread(target=wait_setup, args=(proc, folder), daemon=True).start()
                user32.SetDlgItemTextW(hwnd, status, "请在微软向导中完成安装。")
                return
        busy = False
        enable_actions(hwnd, True)
        user32.SetDlgItemTextW(hwnd, status, value)

    @dialog_proc
    def on_message(hwnd, event, wparam, lparam):
        nonlocal busy
        if event == 0x0110:  # WM_INITDIALOG
            if missing_webview2:
                # 默认焦点仍为启动，避免用户按回车误触下载。
                user32.SetFocus(user32.GetDlgItem(hwnd, 1))
                if not user32.SetTimer(wt.HWND(hwnd), 1, 250, None):
                    user32.EnableWindow(wt.HWND(user32.GetDlgItem(hwnd, download)), False)
                    user32.SetDlgItemTextW(hwnd, status, "请使用上方微软官方下载链接。")
                return 0
            return 1
        if event == 0x0010:  # WM_CLOSE
            user32.EndDialog(hwnd, 2)
            return 1
        if event == 0x0111:  # WM_COMMAND
            ident = wparam & 0xffff
            if ident in (1, 2, 3):
                if ident == 2 or not busy or installed:
                    user32.EndDialog(hwnd, ident)
                return 1
            if not installed and not busy and wparam == link:
                try:
                    os.startfile(_WEBVIEW2_PAGE)
                except OSError:
                    user32.SetDlgItemTextW(hwnd, status, "无法打开浏览器，请点左侧按钮。")
                return 1
            if not installed and not busy and wparam == download:
                busy = True
                enable_actions(hwnd, False)
                user32.SetDlgItemTextW(hwnd, status, "正在下载并验证微软签名…")
                threading.Thread(target=prepare_setup, daemon=True).start()
                return 1
        if not installed:
            if event == 0x0113 and wparam == 1:  # WM_TIMER
                refresh(hwnd)
                return 1
            if event == 0x0138 and lparam == user32.GetDlgItem(hwnd, link):  # WM_CTLCOLORSTATIC
                gdi.SetTextColor(wt.HDC(wparam), 0xCC6600)  # COLORREF，蓝色 #0066CC
                gdi.SetBkMode(wt.HDC(wparam), 1)
                return user32.GetSysColorBrush(15)
            if event == 0x0020 and wparam == user32.GetDlgItem(hwnd, link):  # WM_SETCURSOR
                user32.SetCursor(user32.LoadCursorW(None, 32649))
                return 1
        return 0

    def wide(value):
        return (value + "\0").encode("utf-16-le")

    # DLGTEMPLATE 和 DLGITEMTEMPLATE 使用对话框单位，控件起始地址按 DWORD 对齐。
    style = 0x80C80000 | 0x0800 | 0x0080 | 0x0040  # popup, caption, sysmenu, center, modal, font
    extra = 46 if missing_webview2 else 0
    count = 7 if missing_webview2 else 4
    buf = bytearray(struct.pack("<IIHhhhhHH", style, 0, count, 0, 0, 278, 160 + extra, 0, 0))
    buf += wide(title) + struct.pack("<H", 10) + wide("Microsoft YaHei UI")

    def item(ident, kind, text, x, y, width, height, flags):
        buf.extend(bytes(-len(buf) % 4))
        buf.extend(struct.pack("<IIhhhhHHH", 0x50000000 | flags, 0, x, y, width, height,
                               ident, 0xffff, kind))
        buf.extend(wide(text) + bytes(2))

    item(7, 0x82, message, 12, 10, 254, 112, 0)  # STATIC
    if missing_webview2:
        item(link, 0x82, "前往微软官网下载 WebView2 运行时", 12, 123, 191, 15, 0x100)  # SS_NOTIFY
        item(download, 0x80, "进不去链接点我", 12, 142, 86, 19, 0x10000)
        item(status, 0x82, "", 104, 142, 162, 30, 0)
    item(1, 0x80, "启动程序", 12, 128 + extra, 76, 21, 0x10001)  # 默认按钮
    item(3, 0x80, "以后不再提醒", 94, 128 + extra, 98, 21, 0x10000)
    item(2, 0x80, "取消", 198, 128 + extra, 68, 21, 0x10000)
    template = ctypes.create_string_buffer(bytes(buf))
    return user32.DialogBoxIndirectParamW(None, template, None, on_message, 0)


def _check_startup_environment(api: Api) -> bool:
    path = api._data_file("settings")

    def read():
        try:
            raw, _ = api._read_text_tolerant(path)
        except FileNotFoundError:
            return {}
        data = json.loads(raw) if raw.strip() else {}
        if not isinstance(data, dict):
            raise ValueError("设置格式异常")
        return data

    try:
        settings = read()
    except (OSError, ValueError):
        settings = None
    if settings is not None and settings.get("env-check-dismissed") is True:
        return True
    choice = _environment_dialog()
    if choice == "dismiss":
        try:
            current = read()
            current["env-check-dismissed"] = True
            saved = api.save_app_data("settings", json.dumps(current, ensure_ascii=False))
            if not saved.get("ok"):
                raise OSError(saved.get("message"))
        except (OSError, ValueError) as exc:
            log(f"[环境检测] 未保存跳过提醒：{exc}")
            ctypes.windll.user32.MessageBoxW(None, "未能保存设置，下次启动仍会提醒。", APP_TITLE, 48)
    return choice != "cancel"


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

    if not args.dev:
        # 已有实例占用固定端口时先尝试唤醒它并退出新进程，避免双开两份全量内存快照互写丢卡
        if _port_has_listener(FIXED_PORT) and _try_activate_running_instance(FIXED_PORT):
            log(f"[实例] 已有 Zeray-CardDock 正在运行（端口 {FIXED_PORT}），已唤出其主窗口，本次启动退出")
            return 0
    api = Api()
    if os.name == "nt" and not _check_startup_environment(api):
        return 0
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

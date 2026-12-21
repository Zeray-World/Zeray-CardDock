# -*- coding: utf-8 -*-
"""
Zeray-CardDock 环境检测与安装入口
================================

作为安装向导的「主程序」（打包成 Zeray-CardDock.exe），也用于日常启动：
  · 启动时静默检测运行环境：Python 3.9+、WebView2 运行时、pywebview、Pillow（必需），
    local-wallpapers、ffmpeg（可选），以及程序前端文件 dist/index.html。
  · 必需项全部就绪：直接启动程序，不弹任何窗口。
  · 有缺失（或带 --gui 参数）：弹出极简 GUI，先显示「正在检测环境…」，
    列出「检测到缺失环境：XX」，点「一键安装缺失环境」后显示「正在安装 (X/X)…」、
    进度条与日志，完成后可直接点「启动程序」。

命令行（给自测 / 脚本 / 打包验证用）：
    python 环境检测入口.py --check-only     必需项齐全返回 0，否则 1（不启动程序）
    python 环境检测入口.py --check-json     打印检测结果 JSON，退出码同上
    python 环境检测入口.py --gui            强制显示 GUI（即使环境已就绪）

说明：安装包从不包含用户数据（设置.json / 程序列表.json / audio / wallpapers 等），
本入口只负责把“运行环境”装齐，不会碰用户数据。
"""
from __future__ import annotations

import glob
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

APP_DIR = (
    Path(sys.executable).resolve().parent
    if getattr(sys, "frozen", False)
    else Path(__file__).resolve().parent
)
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0

# pip 镜像：顺序与 安装依赖.py 一致（国内优先，官方兜底），不写死单一源
MIRRORS = [
    {"name": "清华 TUNA", "url": "https://pypi.tuna.tsinghua.edu.cn/simple", "trusted": "pypi.tuna.tsinghua.edu.cn"},
    {"name": "中科大 USTC", "url": "https://mirrors.ustc.edu.cn/pypi/simple", "trusted": "mirrors.ustc.edu.cn"},
    {"name": "阿里云", "url": "https://mirrors.aliyun.com/pypi/simple", "trusted": "mirrors.aliyun.com"},
    {"name": "官方 PyPI", "url": "https://pypi.org/simple", "trusted": ""},
]

PYTHON_INSTALLER_URL = "https://www.python.org/ftp/python/3.12.8/python-3.12.8-amd64.exe"
WEBVIEW2_URL = "https://go.microsoft.com/fwlink/p/?LinkId=2124703"
WEBVIEW2_MANUAL_URL = "https://developer.microsoft.com/microsoft-edge/webview2/"
PYTHON_MANUAL_URL = "https://www.python.org/downloads/"
PYTHON_MIN = (3, 9)

_PROBE_CODE = r"""
import sys, json, importlib.util as u
print("ZCD_PROBE:" + json.dumps({
    "exe": sys.executable,
    "version": "%d.%d.%d" % sys.version_info[:3],
    "webview": bool(u.find_spec("webview")),
    "PIL": bool(u.find_spec("PIL")),
    "local_wallpapers": bool(u.find_spec("local_wallpapers")),
    "pip": bool(u.find_spec("pip")),
}, ensure_ascii=True))
"""


# ---------------------------------------------------------------- 基础工具
def _py_env() -> dict:
    env = os.environ.copy()
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUTF8"] = "1"
    return env


def _run(cmd, timeout=60, cwd=None, env=None):
    """静默运行子进程，返回 (returncode, 合并输出文本)。"""
    try:
        r = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            timeout=timeout,
            cwd=cwd,
            env=env,
            creationflags=NO_WINDOW,
        )
        out = (r.stdout or b"").decode("utf-8", "replace")
        return r.returncode, out
    except subprocess.TimeoutExpired:
        return -9, f"执行超时（{timeout} 秒）"
    except FileNotFoundError:
        return -2, "找不到可执行文件"
    except Exception as exc:
        return -1, str(exc)


def _version_tuple(v: str) -> tuple:
    try:
        parts = [int(x) for x in str(v).split(".")[:3]]
        while len(parts) < 3:
            parts.append(0)
        return tuple(parts)
    except Exception:
        return (0, 0, 0)


# ---------------------------------------------------------------- 环境检测
def _probe_python(exe: str) -> dict | None:
    """运行候选 python，确认版本 >= 3.9 并带回已安装模块状态。"""
    if not exe or not os.path.isfile(exe):
        return None
    rc, out = _run([exe, "-c", _PROBE_CODE], timeout=10, env=_py_env())
    if rc != 0:
        return None
    for line in out.splitlines():
        if line.startswith("ZCD_PROBE:"):
            try:
                info = json.loads(line[len("ZCD_PROBE:"):])
            except Exception:
                continue
            ver = str(info.get("version") or "0.0.0")
            if _version_tuple(ver) < PYTHON_MIN:
                return None
            exe_path = str(info.get("exe") or exe)
            info["exe"] = exe_path
            info["version"] = ver
            info["pythonw"] = _find_pythonw(exe_path)
            return info
    return None


def _find_pythonw(python_exe: str) -> str:
    p = Path(python_exe)
    cand = p.with_name("pythonw.exe")
    if cand.is_file():
        return str(cand)
    return python_exe


def _python_candidates() -> list[str]:
    seen: set[str] = set()
    out: list[str] = []

    def add(p) -> None:
        if not p:
            return
        try:
            ap = os.path.abspath(str(p))
        except Exception:
            return
        if not os.path.isfile(ap):
            return
        key = os.path.normcase(ap)
        if key in seen:
            return
        seen.add(key)
        out.append(ap)

    # 1) 程序目录自带虚拟环境
    for venv in (".venv", "venv"):
        add(APP_DIR / venv / "Scripts" / "python.exe")

    # 2) py 启动器默认的 python3
    py_launcher = shutil.which("py.exe") or shutil.which("py")
    if py_launcher:
        rc, outtxt = _run(
            [py_launcher, "-3", "-c", "import sys;print(sys.executable)"],
            timeout=10,
            env=_py_env(),
        )
        if rc == 0:
            for line in outtxt.splitlines():
                line = line.strip()
                if line.lower().endswith("python.exe"):
                    add(line)
                    break

    # 3) 常见安装目录（新版本优先）
    patterns = [
        os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs", "Python", "Python3*", "python.exe"),
        os.path.join(os.environ.get("ProgramFiles", ""), "Python3*", "python.exe"),
        os.path.join(os.environ.get("ProgramFiles(x86)", ""), "Python3*", "python.exe"),
    ]
    found: list[str] = []
    for pat in patterns:
        found.extend(glob.glob(pat))
    for p in sorted(found, reverse=True):
        add(p)

    # 4) PATH 里的 python / pythonw
    for name in ("python.exe", "python", "pythonw.exe", "pythonw"):
        add(shutil.which(name))

    return out


def find_python() -> dict | None:
    """在所有候选 Python 中选最合适的一个：优先已经装齐依赖的，其次版本新、有 pip 的。"""
    probes: list[dict] = []
    for exe in _python_candidates():
        info = _probe_python(exe)
        if info:
            probes.append(info)
    if not probes:
        return None

    def rank(info: dict):
        core_ready = bool(info.get("webview") and info.get("PIL"))
        optional_ready = bool(info.get("local_wallpapers"))
        return (
            1 if core_ready else 0,
            1 if optional_ready else 0,
            1 if info.get("pip") else 0,
            _version_tuple(info.get("version", "0.0.0")),
        )

    probes.sort(key=rank, reverse=True)
    return probes[0]


def detect_webview2() -> str:
    """读注册表判断 WebView2 运行时是否已安装，返回版本号（未安装返回空串）。"""
    if os.name != "nt":
        return ""
    try:
        import winreg  # type: ignore

        guid = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
        subs = (
            rf"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{guid}",
            rf"SOFTWARE\Microsoft\EdgeUpdate\Clients\{guid}",
        )
        for root in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
            for sub in subs:
                try:
                    with winreg.OpenKey(root, sub) as key:
                        pv, _ = winreg.QueryValueEx(key, "pv")
                        if isinstance(pv, str) and pv.strip() and pv.strip() != "0.0.0.0":
                            return pv.strip()
                except OSError:
                    continue
    except Exception:
        pass
    return ""


def detect_ffmpeg() -> str:
    p = shutil.which("ffmpeg")
    if p:
        return p
    cands = [
        os.path.join(os.environ.get("LOCALAPPDATA", ""), "Microsoft", "WinGet", "Links", "ffmpeg.exe"),
    ]
    for c in cands:
        if c and os.path.isfile(c):
            return c
    return ""


def detect() -> dict:
    py = find_python()
    return {
        "python": py,
        "webview2": detect_webview2(),
        "pywebview": bool(py and py.get("webview")),
        "pillow": bool(py and py.get("PIL")),
        "local_wallpapers": bool(py and py.get("local_wallpapers")),
        "ffmpeg": detect_ffmpeg(),
        "dist": (APP_DIR / "dist" / "index.html").is_file(),
    }


def required_ok(status: dict) -> bool:
    return bool(
        status.get("python")
        and status.get("webview2")
        and status.get("pywebview")
        and status.get("pillow")
        and status.get("dist")
    )


def missing_required(status: dict) -> list[tuple[str, str]]:
    """返回缺失的必需项 [(id, 显示名), ...]。"""
    out: list[tuple[str, str]] = []
    if not status.get("python"):
        out.append(("python", "Python 3.9+"))
    if not status.get("webview2"):
        out.append(("webview2", "WebView2 运行时"))
    if not status.get("pywebview"):
        out.append(("pywebview", "pywebview"))
    if not status.get("pillow"):
        out.append(("pillow", "Pillow"))
    if not status.get("dist"):
        out.append(("dist", "程序文件 dist"))
    return out


def missing_optional(status: dict) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    if not status.get("local_wallpapers"):
        out.append(("local_wallpapers", "local-wallpapers"))
    if not status.get("ffmpeg"):
        out.append(("ffmpeg", "ffmpeg"))
    return out


def build_plan(status: dict) -> list[dict]:
    """按当前缺失项生成安装步骤（不包含无法自动安装的 dist）。"""
    plan: list[dict] = []
    if not status.get("python"):
        plan.append({"id": "python", "label": "安装 Python 运行环境", "optional": False})
    if not status.get("webview2"):
        plan.append({"id": "webview2", "label": "安装 WebView2 运行时", "optional": False})
    if not status.get("pywebview"):
        plan.append({"id": "pywebview", "label": "安装 pywebview", "optional": False, "pip": "pywebview"})
    if not status.get("pillow"):
        plan.append({"id": "pillow", "label": "安装 Pillow", "optional": False, "pip": "Pillow"})
    if not status.get("local_wallpapers"):
        plan.append({"id": "local_wallpapers", "label": "安装 local-wallpapers", "optional": True, "pip": "local-wallpapers"})
    if not status.get("ffmpeg"):
        plan.append({"id": "ffmpeg", "label": "安装 ffmpeg", "optional": True})
    return plan


# ---------------------------------------------------------------- 安装动作
def _download(url: str, dest: Path, log=print) -> None:
    log(f"  正在下载：{url}")
    req = urllib.request.Request(url, headers={"User-Agent": "Zeray-CardDock-Setup/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=60) as resp, open(dest, "wb") as f:
            total = int(resp.headers.get("Content-Length") or 0)
            got = 0
            last_mb = -1
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                f.write(chunk)
                got += len(chunk)
                if total > 0:
                    mb = got * 100 // total
                    if mb // 10 != last_mb // 10:
                        last_mb = mb
                        log(f"    已下载 {mb}%（{got // 1048576}/{max(1, total // 1048576)} MB）")
    except Exception as exc:
        try:
            dest.unlink()
        except OSError:
            pass
        raise RuntimeError(f"下载失败：{exc}") from exc


def install_python(log=print) -> dict:
    """安装 Python 3.12（先试 winget，失败则下载官方安装器静默安装）。"""
    winget = shutil.which("winget") or shutil.which("winget.exe")
    if winget:
        log("  使用 winget 安装 Python 3.12…")
        rc, out = _run(
            [
                winget, "install", "-e", "--id", "Python.Python.3.12",
                "--scope", "user", "--silent",
                "--accept-package-agreements", "--accept-source-agreements",
                "--disable-interactivity",
            ],
            timeout=420,
        )
        py = find_python()
        if py:
            return py
        log(f"  winget 方式未成功（返回码 {rc}），尝试下载官方安装包…")

    tmp = Path(tempfile.mkdtemp(prefix="zcd_py_"))
    installer = tmp / "python-3.12.8-amd64.exe"
    try:
        _download(PYTHON_INSTALLER_URL, installer, log)
        log("  正在安装 Python（约 1 分钟，请稍候）…")
        rc, out = _run(
            [
                str(installer), "/quiet", "InstallAllUsers=0", "PrependPath=1",
                "Include_pip=1", "Include_launcher=1", "Shortcuts=0", "Include_test=0",
            ],
            timeout=420,
        )
        # 安装器可能很快返回而安装仍在校验文件；轮询等待
        deadline = time.time() + 40
        while time.time() < deadline:
            py = find_python()
            if py:
                return py
            time.sleep(2)
        raise RuntimeError(
            "自动安装 Python 失败。请手动安装 Python 3.9 或更高版本："
            + PYTHON_MANUAL_URL
            + "（安装时勾选 Add python.exe to PATH），装完后点「重新检测」。"
        )
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def install_webview2(log=print) -> str:
    """下载 WebView2 Evergreen Bootstrapper 并静默安装。"""
    tmp = Path(tempfile.mkdtemp(prefix="zcd_wv2_"))
    boot = tmp / "MicrosoftEdgeWebview2Setup.exe"
    try:
        _download(WEBVIEW2_URL, boot, log)
        log("  正在安装 WebView2 运行时…")
        rc, out = _run([str(boot), "/silent", "/install"], timeout=300)
        deadline = time.time() + 60
        while time.time() < deadline:
            ver = detect_webview2()
            if ver:
                return ver
            time.sleep(2)
        raise RuntimeError(
            "安装 WebView2 运行时失败，请手动下载安装：" + WEBVIEW2_MANUAL_URL
        )
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def _ensure_pip(py: dict, log=print) -> None:
    rc, out = _run([py["exe"], "-m", "pip", "--version"], timeout=30, env=_py_env())
    if rc == 0:
        return
    log("  未找到 pip，正在初始化…")
    rc, out = _run([py["exe"], "-m", "ensurepip", "--upgrade"], timeout=120, env=_py_env())
    if rc != 0:
        raise RuntimeError(f"pip 不可用：{out[-200:].strip() or '未知错误'}")


def install_pip_package(py: dict, package: str, log=print) -> dict:
    """用国内镜像顺序安装一个 pip 包；成功后重新探测该 Python 的模块状态。"""
    _ensure_pip(py, log)
    errors: list[str] = []
    for m in MIRRORS:
        cmd = [
            py["exe"], "-m", "pip", "install",
            "--disable-pip-version-check", "--no-input", "--no-warn-script-location",
            "--timeout", "20", "--retries", "1",
            "-i", m["url"],
        ]
        if m["trusted"]:
            cmd += ["--trusted-host", m["trusted"]]
        cmd.append(package)
        log(f"  通过 {m['name']} 安装 {package}…")
        rc, out = _run(cmd, timeout=240, env=_py_env())
        if rc == 0:
            fresh = _probe_python(py["exe"])
            return fresh or py
        tail = [l for l in out.strip().splitlines() if l.strip()][-2:]
        errors.append(f"{m['name']}: {' / '.join(tail)[:160]}")
        log(f"  {m['name']} 失败，尝试下一个镜像…")
    raise RuntimeError(f"安装 {package} 失败（已尝试全部镜像）：" + "；".join(errors)[:300])


def install_ffmpeg(log=print) -> str:
    """可选组件：优先 winget 安装 ffmpeg；失败不阻塞主流程（由调用方按可选处理）。"""
    winget = shutil.which("winget") or shutil.which("winget.exe")
    if not winget:
        raise RuntimeError("未找到 winget，跳过 ffmpeg（可选组件）")
    log("  使用 winget 安装 ffmpeg（可选，约 1 分钟）…")
    rc, out = _run(
        [
            winget, "install", "-e", "--id", "Gyan.FFmpeg",
            "--scope", "user", "--silent",
            "--accept-package-agreements", "--accept-source-agreements",
            "--disable-interactivity",
        ],
        timeout=420,
    )
    p = detect_ffmpeg()
    if p:
        return p
    raise RuntimeError("winget 安装 ffmpeg 未成功（可选组件，不影响使用）")


# ---------------------------------------------------------------- 设置读取 / 「以后不再提醒」
SETTINGS_DISMISSED_KEY = "env-check-dismissed"


def _settings_path() -> Path:
    return APP_DIR / "设置.json"


def _read_json_tolerant(path: Path) -> dict:
    """容错读取 设置.json（UTF-8 / UTF-8 BOM / GBK 都可能，用户可能用记事本改过）。"""
    if not path.is_file():
        return {}
    for enc in ("utf-8-sig", "utf-8", "gbk"):
        try:
            text = path.read_text(encoding=enc)
            data = json.loads(text) if text.strip() else {}
            return data if isinstance(data, dict) else {}
        except (UnicodeDecodeError, json.JSONDecodeError):
            continue
        except OSError:
            break
    return {}


def env_check_dismissed() -> bool:
    """用户是否点过「以后不再提醒」（设置 → 通用 可恢复）。"""
    try:
        return _read_json_tolerant(_settings_path()).get(SETTINGS_DISMISSED_KEY) is True
    except Exception:
        return False


def write_env_check_dismissed(dismissed: bool) -> None:
    """把标记写回 设置.json（原子替换，保留其余全部设置项）。"""
    path = _settings_path()
    data = _read_json_tolerant(path)
    data[SETTINGS_DISMISSED_KEY] = bool(dismissed)
    tmp = path.with_name(path.name + ".zcdtmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, path)


# ---------------------------------------------------------------- 启动程序
def launch_app(status: dict) -> None:
    py = status.get("python") or {}
    exe = py.get("pythonw") or py.get("exe")
    launcher = APP_DIR / "启动.py"
    if exe and launcher.is_file():
        creationflags = 0
        if os.name == "nt":
            creationflags = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
        subprocess.Popen(
            [str(exe), str(launcher)],
            cwd=str(APP_DIR),
            creationflags=creationflags,
            close_fds=True,
        )
        return
    fallback = APP_DIR / "启动（无黑窗口）.exe"
    if fallback.is_file():
        subprocess.Popen([str(fallback)], cwd=str(APP_DIR))
        return
    raise RuntimeError("找不到 启动.py 或 启动（无黑窗口）.exe，安装目录可能不完整。")


# ---------------------------------------------------------------- 极简 GUI
def run_gui(initial_status: dict | None = None) -> None:
    import tkinter as tk
    from tkinter import ttk, messagebox

    BG = "#f4f6fb"
    CARD = "#ffffff"
    TEXT = "#1f2937"
    MUTED = "#6b7280"
    ACCENT = "#2563eb"
    OK = "#15803d"
    WARN = "#b45309"
    ERR = "#b91c1c"

    class EntryApp:
        def __init__(self, root: tk.Tk):
            self.root = root
            self.status: dict = initial_status or {}
            self.plan: list[dict] = []
            self.installing = False

            root.title("Zeray-CardDock 环境检测与安装")
            root.geometry("640x560")
            root.minsize(600, 520)
            root.configure(bg=BG)

            wrap = tk.Frame(root, bg=BG)
            wrap.pack(fill="both", expand=True, padx=18, pady=14)

            tk.Label(wrap, text="Zeray-CardDock", font=("Microsoft YaHei UI", 17, "bold"), bg=BG, fg=TEXT, anchor="w").pack(fill="x")
            self.subtitle = tk.Label(wrap, text="正在检测环境…", font=("Microsoft YaHei UI", 10), bg=BG, fg=MUTED, anchor="w")
            self.subtitle.pack(fill="x", pady=(2, 8))

            card = tk.Frame(wrap, bg=CARD, highlightbackground="#e5e7eb", highlightthickness=1)
            card.pack(fill="x")
            self.check_label = tk.Label(card, text="正在检测环境…", font=("Microsoft YaHei UI", 10), bg=CARD, fg=TEXT, justify="left", anchor="w", padx=14, pady=10)
            self.check_label.pack(fill="x")

            self.missing_label = tk.Label(wrap, text="", font=("Microsoft YaHei UI", 10, "bold"), bg=BG, fg=WARN, anchor="w", justify="left", wraplength=600)
            self.missing_label.pack(fill="x", pady=(10, 4))

            prog_row = tk.Frame(wrap, bg=BG)
            prog_row.pack(fill="x", pady=(4, 2))
            self.progress = ttk.Progressbar(prog_row, mode="determinate", maximum=100)
            self.progress.pack(side="left", fill="x", expand=True)
            self.progress_text = tk.Label(prog_row, text="", font=("Microsoft YaHei UI", 9), bg=BG, fg=MUTED, width=26, anchor="e")
            self.progress_text.pack(side="right", padx=(8, 0))

            self.progress_label = tk.Label(wrap, text="", font=("Microsoft YaHei UI", 9), bg=BG, fg=TEXT, anchor="w")
            self.progress_label.pack(fill="x")

            # 按钮栏先贴底 pack，保证任何高度下都不会被日志框挤出窗口
            btns = tk.Frame(wrap, bg=BG)
            btns.pack(side="bottom", fill="x", pady=(8, 0))
            self.btn_install = tk.Button(btns, text="一键安装缺失环境", command=self.on_install, bg=ACCENT, fg="white", activebackground="#1d4ed8", activeforeground="white", relief="flat", padx=14, pady=6, font=("Microsoft YaHei UI", 10, "bold"), cursor="hand2")
            self.btn_install.pack(side="left")
            self.btn_never = tk.Button(btns, text="以后不再提醒", command=self.on_never, bg="#e5e7eb", fg=MUTED, relief="flat", padx=10, pady=6, font=("Microsoft YaHei UI", 9), cursor="hand2")
            self.btn_never.pack(side="left", padx=(8, 0))
            self.btn_redetect = tk.Button(btns, text="重新检测", command=self.on_redetect, bg="#e5e7eb", fg=TEXT, relief="flat", padx=12, pady=6, font=("Microsoft YaHei UI", 10), cursor="hand2")
            self.btn_redetect.pack(side="left", padx=(8, 0))
            self.btn_exit = tk.Button(btns, text="退出", command=self.root.destroy, bg="#e5e7eb", fg=TEXT, relief="flat", padx=12, pady=6, font=("Microsoft YaHei UI", 10), cursor="hand2")
            self.btn_exit.pack(side="right")
            self.btn_start = tk.Button(btns, text="启动程序", command=self.on_start, bg="#16a34a", fg="white", relief="flat", padx=14, pady=6, font=("Microsoft YaHei UI", 10, "bold"), cursor="hand2", state="disabled", disabledforeground="#cbd5e1")
            self.btn_start.pack(side="right", padx=(0, 8))

            log_frame = tk.Frame(wrap, bg=CARD, highlightbackground="#e5e7eb", highlightthickness=1)
            log_frame.pack(fill="both", expand=True, pady=(8, 0))
            self.log_text = tk.Text(log_frame, height=6, font=("Microsoft YaHei UI", 9), bg=CARD, fg=TEXT, relief="flat", wrap="word", padx=8, pady=6)
            self.log_text.pack(side="left", fill="both", expand=True)
            sb = ttk.Scrollbar(log_frame, command=self.log_text.yview)
            sb.pack(side="right", fill="y")
            self.log_text.configure(yscrollcommand=sb.set, state="disabled")
            self.log_text.tag_configure("warn", foreground=WARN)
            self.log_text.tag_configure("err", foreground=ERR)
            self.log_text.tag_configure("ok", foreground=OK)

            self.log("欢迎使用 Zeray-CardDock。")
            if initial_status:
                self.apply_status(initial_status)
            else:
                self.start_detect()

        # ---- 线程安全 UI ----
        def ui(self, fn):
            try:
                self.root.after(0, fn)
            except Exception:
                pass

        def log(self, text: str, tag: str = "") -> None:
            def _do():
                self.log_text.configure(state="normal")
                self.log_text.insert("end", (text.rstrip() + "\n"), tag if tag else ())
                self.log_text.see("end")
                self.log_text.configure(state="disabled")
            self.ui(_do)

        # ---- 检测 ----
        def start_detect(self):
            self.subtitle.configure(text="正在检测环境…", fg=MUTED)
            self.check_label.configure(text="正在检测环境…", fg=TEXT)
            self.missing_label.configure(text="", fg=WARN)
            self.progress.configure(mode="indeterminate", value=0)
            self.progress.start(14)
            self.progress_label.configure(text="")
            self.btn_install.configure(state="disabled")
            self.btn_redetect.configure(state="disabled")
            self.btn_start.configure(state="disabled")

            def worker():
                try:
                    st = detect()
                except Exception as exc:
                    self.ui(lambda: self._detect_failed(str(exc)))
                    return
                self.ui(lambda: self.apply_status(st))

            threading.Thread(target=worker, daemon=True).start()

        def _detect_failed(self, msg: str):
            self.progress.stop()
            self.progress.configure(mode="determinate", value=0)
            self.subtitle.configure(text="环境检测出错", fg=ERR)
            self.check_label.configure(text="检测环境时出错：" + msg, fg=ERR)
            self.btn_redetect.configure(state="normal")

        def on_redetect(self):
            if self.installing:
                return
            self.log("重新检测环境…")
            self.start_detect()

        # ---- 展示状态 ----
        def apply_status(self, st: dict):
            self.status = st
            self.progress.stop()
            self.progress.configure(mode="determinate", value=100 if required_ok(st) else 0)
            self.progress_text.configure(text="")
            self.btn_redetect.configure(state="normal")

            py = st.get("python") or {}
            lines = [
                ("Python", (f"{py.get('version')}" if py else "未检测到（需要 3.9+）"), bool(py)),
                ("WebView2 运行时", (st.get("webview2") or "未安装"), bool(st.get("webview2"))),
                ("pywebview", "已安装" if st.get("pywebview") else "未安装", bool(st.get("pywebview"))),
                ("Pillow", "已安装" if st.get("pillow") else "未安装", bool(st.get("pillow"))),
                ("local-wallpapers", "已安装" if st.get("local_wallpapers") else "未安装（可选）", bool(st.get("local_wallpapers"))),
                ("ffmpeg", "已安装" if st.get("ffmpeg") else "未安装（可选）", bool(st.get("ffmpeg"))),
                ("程序文件 dist", "已找到" if st.get("dist") else "缺失", bool(st.get("dist"))),
            ]
            optional_ids = {"local-wallpapers", "ffmpeg"}
            txt_lines = []
            for name, val, ok in lines:
                if ok:
                    mark = "✓"
                elif name in optional_ids:
                    mark = "○"
                else:
                    mark = "✗"
                txt_lines.append(f"{mark}  {name}：{val}")
            self.check_label.configure(text="\n".join(txt_lines), fg=TEXT)

            req_missing = missing_required(st)
            opt_missing = missing_optional(st)
            self.plan = build_plan(st)

            if not req_missing:
                self.subtitle.configure(text="环境已就绪", fg=OK)
                msg = "检测完成：运行环境正常。"
                if opt_missing:
                    msg += "可选组件未安装：" + "、".join(n for _, n in opt_missing) + "（不影响启动）"
                self.missing_label.configure(text=msg, fg=(WARN if opt_missing else OK))
                self.progress_label.configure(text="")
                self.btn_install.configure(state="disabled", text="一键安装缺失环境")
                self.btn_never.configure(state="disabled")
                self.btn_start.configure(state="normal")
                self.log("✓ 必需环境检测完成，可以启动程序。", "ok")
            else:
                self.subtitle.configure(text="检测到缺失环境", fg=WARN)
                names = "、".join(n for _, n in req_missing)
                text = f"检测到缺失环境：{names}"
                if opt_missing:
                    text += "\n可选组件未安装：" + "、".join(n for _, n in opt_missing)
                self.missing_label.configure(text=text, fg=ERR if ("dist" in [i for i, _ in req_missing]) else WARN)
                if any(i == "dist" for i, _ in req_missing):
                    self.btn_install.configure(state="disabled", text="一键安装缺失环境")
                    self.progress_label.configure(text="程序文件不完整（缺少 dist/index.html），请重新安装或重新下载安装包。")
                else:
                    self.btn_install.configure(state="normal" if self.plan else "disabled", text="一键安装缺失环境")
                    self.progress_label.configure(text=f"共 {len(self.plan)} 项需要安装，点击「一键安装缺失环境」开始。")
                self.btn_start.configure(state="disabled")
                if not self.installing:
                    self.btn_never.configure(state="normal")
                self.log("检测到缺失环境：" + names)

        def on_never(self):
            """点「以后不再提醒」：写 设置.json 标记，提示去设置→通用恢复，然后关闭窗口。"""
            try:
                write_env_check_dismissed(True)
            except Exception as exc:
                messagebox.showerror("设置失败", f"无法保存设置：{exc}", parent=self.root)
                return
            messagebox.showinfo(
                "以后不再提醒",
                "已设置：以后启动不再弹出环境检测与安装。\n\n"
                "如需恢复：打开程序 → 设置 → 通用 → 「环境检测提醒」，重新开启后重启程序即可。",
                parent=self.root,
            )
            self.root.destroy()

        # ---- 安装 ----
        def on_install(self):
            if self.installing:
                return
            plan = build_plan(self.status)
            if not plan:
                self.log("没有需要安装的项目。")
                return
            self.installing = True
            self.plan = plan
            total = len(plan)
            self.btn_install.configure(state="disabled", text="正在安装…")
            self.btn_redetect.configure(state="disabled")
            self.btn_never.configure(state="disabled")
            self.btn_exit.configure(state="disabled")
            self.btn_start.configure(state="disabled")
            self.subtitle.configure(text="正在安装缺失环境…", fg=MUTED)
            self.progress.configure(mode="determinate", value=0)
            self.progress_text.configure(text=f"0/{total}")

            def worker():
                py = self.status.get("python")
                failed_required = None
                optional_failed: list[str] = []
                for idx, step in enumerate(plan, start=1):
                    sid = step["id"]
                    label = step["label"]
                    self.ui(lambda i=idx, t=total, l=label: self._step_started(i, t, l))
                    try:
                        if sid == "python":
                            py = install_python(log=self.log)
                            self.status["python"] = py
                        elif sid == "webview2":
                            ver = install_webview2(log=self.log)
                            self.status["webview2"] = ver
                        elif sid in ("pywebview", "pillow", "local_wallpapers"):
                            if not py:
                                raise RuntimeError("尚未找到可用的 Python，无法安装 " + step.get("pip", sid))
                            py = install_pip_package(py, step["pip"], log=self.log)
                            self.status["python"] = py
                            if sid == "pywebview":
                                self.status["pywebview"] = bool(py.get("webview"))
                            elif sid == "pillow":
                                self.status["pillow"] = bool(py.get("PIL"))
                            else:
                                self.status["local_wallpapers"] = bool(py.get("local_wallpapers"))
                        elif sid == "ffmpeg":
                            path = install_ffmpeg(log=self.log)
                            self.status["ffmpeg"] = path
                        self.ui(lambda i=idx, t=total, l=label: self._step_done(i, t, l))
                    except Exception as exc:
                        msg = str(exc) or "未知错误"
                        if step.get("optional"):
                            optional_failed.append(f"{label}（{msg}）")
                            self.log(f"⚠ 可选组件安装失败：{label}：{msg}", "warn")
                            self.ui(lambda i=idx, t=total: self._step_skipped(i, t))
                        else:
                            failed_required = (label, msg)
                            self.log(f"✗ {label} 失败：{msg}", "err")
                            break

                # 安装结束后重新检测（以真实环境为准）
                try:
                    fresh = detect()
                except Exception:
                    fresh = self.status
                def finish():
                    self.installing = False
                    self.btn_exit.configure(state="normal")
                    self.apply_status(fresh)
                    if failed_required:
                        label, msg = failed_required
                        self.subtitle.configure(text="安装未完成", fg=ERR)
                        self.progress_label.configure(text=f"{label} 失败：{msg}")
                        self.btn_install.configure(state="normal", text="重试安装缺失环境")
                        self.log("安装失败，请检查网络或按提示手动安装后点「重新检测」。", "err")
                    elif required_ok(fresh):
                        self.subtitle.configure(text="环境已就绪", fg=OK)
                        self.progress.configure(value=100)
                        self.progress_text.configure(text=f"{total}/{total}")
                        self.progress_label.configure(text="安装完成，点击「启动程序」即可运行 Zeray-CardDock。")
                        self.log("✓ 全部必需环境安装完成！", "ok")
                        if optional_failed:
                            self.log("以下可选组件未装成功（不影响使用）：" + "；".join(optional_failed), "warn")
                    else:
                        self.btn_install.configure(state="normal", text="一键安装缺失环境")
                self.ui(finish)

            threading.Thread(target=worker, daemon=True).start()

        def _step_started(self, idx: int, total: int, label: str):
            self.progress_label.configure(text=f"正在安装（{idx}/{total}）：{label}…")
            self.progress_text.configure(text=f"{idx}/{total}")
            self.progress.configure(value=int((idx - 1) * 100 / total))

        def _step_done(self, idx: int, total: int, label: str):
            self.progress.configure(value=int(idx * 100 / total))
            self.progress_text.configure(text=f"{idx}/{total}")
            self.progress_label.configure(text=f"已完成（{idx}/{total}）：{label}")
            self.log(f"✓ {label} 完成", "ok")

        def _step_skipped(self, idx: int, total: int):
            self.progress.configure(value=int(idx * 100 / total))
            self.progress_text.configure(text=f"{idx}/{total}")

        def on_start(self):
            if self.installing or not required_ok(self.status):
                return
            try:
                launch_app(self.status)
            except Exception as exc:
                messagebox.showerror("启动失败", str(exc), parent=self.root)
                return
            self.root.after(150, self.root.destroy)

    root = tk.Tk()
    EntryApp(root)
    root.mainloop()


# ---------------------------------------------------------------- 入口判断
def _status_json(status: dict) -> dict:
    py = status.get("python") or None
    return {
        "python": ({"exe": py.get("exe"), "pythonw": py.get("pythonw"), "version": py.get("version")} if py else None),
        "webview2": status.get("webview2") or "",
        "pywebview": bool(status.get("pywebview")),
        "pillow": bool(status.get("pillow")),
        "local_wallpapers": bool(status.get("local_wallpapers")),
        "ffmpeg": status.get("ffmpeg") or "",
        "dist": bool(status.get("dist")),
        "required_ok": required_ok(status),
    }


def main() -> int:
    args = set(sys.argv[1:])
    if "--check-json" in args:
        st = detect()
        try:
            print(json.dumps(_status_json(st), ensure_ascii=False, indent=2))
        except Exception:
            pass
        return 0 if required_ok(st) else 1
    if "--check-only" in args:
        return 0 if required_ok(detect()) else 1

    st = detect()
    if "--gui" in args or "--setup" in args:
        # --gui 强制显示（调试用）；--setup 忽略「以后不再提醒」强制走检测界面（不会写标记）
        run_gui(st)
        return 0

    # 默认行为：
    #   · 必需环境齐 → 直接启动程序，不弹任何窗口
    #   · 缺环境但用户点过「以后不再提醒」→ 不弹 GUI，仍尝试直接启动（缺依赖时由启动器自行提示）
    #   · 缺环境且未关闭提醒 → 弹出环境检测与安装 GUI
    if required_ok(st):
        try:
            launch_app(st)
            return 0
        except Exception:
            run_gui(st)
            return 0
    if env_check_dismissed():
        try:
            launch_app(st)
            return 0
        except Exception:
            pass
        fallback = APP_DIR / "启动（无黑窗口）.exe"
        if fallback.is_file():
            try:
                subprocess.Popen([str(fallback)], cwd=str(APP_DIR))
                return 0
            except Exception:
                pass
        return 0
    run_gui(st)
    return 0


if __name__ == "__main__":
    sys.exit(main())

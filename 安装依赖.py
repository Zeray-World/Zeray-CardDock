"""
Zeray-CardDock 依赖一键安装
====================

双击运行（或在命令行执行 `python 安装依赖.py`）即可装齐本项目需要的 Python 依赖。

为什么需要这个脚本
------------------
Zeray-CardDock 是「Python 后端 + React 前端」的桌面应用：
  - Python 侧需要 pywebview（开原生窗口）和 Pillow（生成缩略图）
  - local-wallpapers（作者自发布库，可选增强：扫描本机 Wallpaper Engine 工坊视频壁纸）
  - 前端侧需要 Node.js + pnpm（构建 dist/）

换一台电脑、重装系统、或者依赖被误删之后，用户不用再翻文档找命令，
双击这里它自己会检测、自己会装、装完告诉你下一步该干什么。

镜像源策略（重要）
------------------
国内直连 pypi.org 经常几十 KB/s 甚至超时。脚本按顺序尝试：
    清华 TUNA → 中科大 USTC → 阿里云 → 官方 PyPI
哪一个先能用就用哪一个，**不写死某一个镜像**（镜像也有挂的时候）。
可以用 `--mirror 官方` 之类的参数强制指定。

用法
----
    python 安装依赖.py                 # 智能安装（默认）
    python 安装依赖.py --check         # 只检查，不安装
    python 安装依赖.py --mirror tsinghua
    python 安装依赖.py --mirror official
    python 安装依赖.py --skip-frontend # 只装 Python 依赖，跳过前端
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent

# Windows 控制台默认 GBK，中文会乱码。强制切 UTF-8。
try:
    if os.name == "nt":
        os.system("chcp 65001 >nul 2>&1")
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass


# ── 镜像源表 ──────────────────────────────────────────────────────
# 顺序 = 优先级。每个源都要能直接用于 `pip install -i <url>`。
MIRRORS: list[dict[str, str]] = [
    {
        "id": "tsinghua",
        "name": "清华 TUNA",
        "url": "https://pypi.tuna.tsinghua.edu.cn/simple",
        "trusted": "pypi.tuna.tsinghua.edu.cn",
    },
    {
        "id": "ustc",
        "name": "中科大 USTC",
        "url": "https://mirrors.ustc.edu.cn/pypi/simple",
        "trusted": "mirrors.ustc.edu.cn",
    },
    {
        "id": "aliyun",
        "name": "阿里云",
        "url": "https://mirrors.aliyun.com/pypi/simple",
        "trusted": "mirrors.aliyun.com",
    },
    {
        "id": "official",
        "name": "官方 PyPI",
        "url": "https://pypi.org/simple",
        "trusted": "",
    },
]

# ── Python 依赖表 ─────────────────────────────────────────────────
# (import 名, pip 包名, 用途说明)
PYTHON_DEPS: list[tuple[str, str, str]] = [
    ("webview", "pywebview", "打开原生窗口（必需）"),
    ("PIL", "Pillow", "生成图片/视频/系统文件缩略图（必需）"),
    ("psutil", "psutil", "工作台进程状态与资源占用检测（必需）"),
    ("clr", "pythonnet", "pywebview WinForms 窗口后端 / 无边框窗口（Windows 必需）"),
    (
        "local_wallpapers",
        "local-wallpapers",
        "扫描本机 Wallpaper Engine 工坊视频壁纸（作者自发布库）",
    ),
]

# 前端必需项（不是用 pip 装的，单独检测）
NODE_MAJOR_MIN = 18


def say(msg: str = "") -> None:
    print(msg, flush=True)


def title(msg: str) -> None:
    say()
    say("=" * 56)
    say(f"  {msg}")
    say("=" * 56)


def run(cmd: list[str], timeout: int = 180) -> tuple[int, str]:
    """跑一个子进程，返回 (退出码, 合并后的输出)。超时/异常都收敛成退出码。"""
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        out = (proc.stdout or "") + (proc.stderr or "")
        return proc.returncode, out
    except subprocess.TimeoutExpired:
        return -1, f"命令超时（{timeout} 秒）：{' '.join(cmd)}"
    except FileNotFoundError:
        return -2, f"找不到命令：{cmd[0]}"
    except Exception as exc:  # noqa: BLE001 - 这里就是要兜住一切，别让安装脚本自己崩
        return -3, f"执行失败：{exc}"


# ── 1. Python 环境检查 ────────────────────────────────────────────


def check_python() -> bool:
    """Python 版本够不够（本项目用了 3.9+ 的写法，3.10+ 更稳）。"""
    ver = sys.version_info
    say(f"[环境] Python {ver.major}.{ver.minor}.{ver.micro}")
    say(f"       解释器：{sys.executable}")

    if ver < (3, 9):
        say("")
        say("[错误] Python 版本太低，需要 3.9 或更高（推荐 3.11+）。")
        say("       请到 https://www.python.org/downloads/ 下载新版，")
        say("       安装时务必勾选「Add Python to PATH」。")
        return False

    # 提醒常见坑：机器上装了多个 Python，pip 装进 A 却用 B 运行
    if ver < (3, 11):
        say(f"[提示] 当前 {ver.major}.{ver.minor} 可用，但推荐 3.11+（性能与兼容性更好）。")
    return True


def check_pip() -> bool:
    """pip 是否可用。"""
    code, out = run([sys.executable, "-m", "pip", "--version"], timeout=60)
    if code != 0:
        say("[错误] 找不到 pip。请重装 Python 并勾选「pip」组件。")
        say(f"       {out.strip()[:300]}")
        return False
    say(f"[环境] pip 可用（{out.strip().splitlines()[0] if out.strip() else 'ok'}）")
    return True


_IMPORT_CHECK_TARGETS = {"PIL": "PIL.Image"}
_BROKEN_IMPORTS: set[str] = set()


def installed_version(import_name: str) -> str | None:
    """某个包是否可用；可用返回版本号，未装或已损坏返回 None。"""
    import importlib.util

    target = _IMPORT_CHECK_TARGETS.get(import_name, import_name)
    try:
        mod = __import__(target)
        return getattr(mod, "__version__", "已安装")
    except ImportError:
        # 包目录存在但子模块缺失（如缺 PIL.Image 的半成品安装）：记入强制重装名单
        try:
            if importlib.util.find_spec(import_name) is not None:
                _BROKEN_IMPORTS.add(import_name)
        except Exception:
            pass
        return None
    except Exception:
        # 导入抛 OSError 等异常说明原生组件/DLL 已损坏：按未装处理并强制重装
        _BROKEN_IMPORTS.add(import_name)
        return None


def show_status() -> tuple[list[tuple[str, str, str]], list[tuple[str, str, str]]]:
    """打印当前依赖状态，返回 (已装, 缺失)。"""
    say("[依赖] 检查 Python 包：")
    ok: list[tuple[str, str, str]] = []
    missing: list[tuple[str, str, str]] = []
    for imp, pkg, desc in PYTHON_DEPS:
        ver = installed_version(imp)
        if ver:
            say(f"   [OK]  {pkg:<12} {ver:<12} {desc}")
            ok.append((imp, pkg, desc))
        else:
            say(f"   [--]  {pkg:<12} {'未安装':<12} {desc}")
            missing.append((imp, pkg, desc))
    return ok, missing


# ── 2. 镜像源测速 ────────────────────────────────────────────────


def probe_mirror(url: str, timeout: int = 6) -> float | None:
    """
    测一个 pip 源能不能用，返回耗时（秒）；不可用返回 None。

    用标准库 urllib 直接请求 simple 索引页 —— 比 `pip download` 快得多，
    而且不需要真的下包，测完就能立刻决定用哪个源。
    """
    import urllib.request

    try:
        req = urllib.request.Request(
            url if url.endswith("/") else url + "/",
            headers={"User-Agent": "Zeray-CardDock-installer/1.0"},
        )
        t0 = time.time()
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            # 读一点点就够判断通不通了，别真的把索引下完
            resp.read(2048)
        return time.time() - t0
    except Exception:
        return None


def pick_mirror(forced: str | None) -> dict[str, str]:
    """
    选一个可用的镜像源。

    forced 为空 → 自动按优先级测速，第一个通的就用。
    forced 指定 → 直接用（即使测不通也试，用户可能在特殊网络环境）。
    """
    if forced:
        for m in MIRRORS:
            if m["id"] == forced or m["name"] == forced:
                say(f"[镜像] 按指定使用：{m['name']}")
                return m
        say(f"[镜像] 未知的镜像名「{forced}」，回退到自动选择")
        say(f"       可选值：{', '.join(m['id'] for m in MIRRORS)}")

    say("[镜像] 正在测速（挑最快的可用源）…")
    best: tuple[float, dict[str, str]] | None = None
    for m in MIRRORS:
        cost = probe_mirror(m["url"])
        if cost is None:
            say(f"   [x] {m['name']:<12} 不可用")
            continue
        say(f"   [v] {m['name']:<12} {cost * 1000:>6.0f} ms")
        if best is None or cost < best[0]:
            best = (cost, m)

    if best:
        say(f"[镜像] 选用：{best[1]['name']}")
        return best[1]

    say("[镜像] 所有源都测不通，仍尝试官方源（可能需要代理/VPN）")
    return MIRRORS[-1]


# ── 3. 安装 ──────────────────────────────────────────────────────


def pip_install(pkgs: list[str], mirror: dict[str, str], force: bool = False) -> bool:
    """用指定镜像装一组包。返回是否全部成功。force=True 时强制重装当前包本体。"""
    if not pkgs:
        return True

    cmd = [
        sys.executable,
        "-m",
        "pip",
        "install",
        "--upgrade",
        "--disable-pip-version-check",
        "-i",
        mirror["url"],
        # 超时给足：国内网络抖动很常见，默认 15 秒太容易失败
        "--timeout",
        "60",
        "--retries",
        "3",
    ]
    if force:
        cmd += ["--force-reinstall", "--no-deps"]
    if mirror["trusted"]:
        cmd += ["--trusted-host", mirror["trusted"]]
    cmd += pkgs

    say(f"[安装] pip install {' '.join(pkgs)}")
    say(f"       源：{mirror['name']}")
    code, out = run(cmd, timeout=600)

    if code == 0:
        # pip 成功时输出也很长，只回显最后几行关键信息
        tail = [ln for ln in out.strip().splitlines() if ln.strip()][-4:]
        for ln in tail:
            say(f"       {ln}")
        return True

    say(f"[失败] 退出码 {code}")
    for ln in out.strip().splitlines()[-15:]:
        say(f"       {ln}")
    return False


def install_python_deps(missing: list[tuple[str, str, str]], mirror: dict[str, str]) -> bool:
    """安装缺失的 Python 包；某个源失败会自动换下一个源重试。"""
    if not missing:
        say("[安装] Python 依赖已全部就绪，无需安装。")
        return True

    pkgs = [pkg for _imp, pkg, _desc in missing]
    order = [mirror] + [m for m in MIRRORS if m["id"] != mirror["id"]]

    for i, m in enumerate(order, 1):
        say("")
        say(f"[安装] 第 {i}/{len(order)} 次尝试，使用 {m['name']}")
        if pip_install(pkgs, m):
            # 对「包目录在但原生模块损坏/子模块缺失」的包强制重装本体（--upgrade 不会重装坏包）
            broken_now = [pkg for imp, pkg, _ in missing if imp in _BROKEN_IMPORTS]
            ok_all = True
            for bp in broken_now:
                say(f"[修复] 包已损坏，强制重新安装：{bp}")
                if not pip_install([bp], m, force=True):
                    ok_all = False
                    break
            if ok_all:
                _BROKEN_IMPORTS.clear()
                return True
        if i < len(order):
            say("[重试] 换下一个源继续…")

    say("")
    say("[错误] 所有镜像源都没装成功。请尝试：")
    say("       1) 检查网络 / 是否需要代理")
    say("       2) 手动执行：")
    say(f"          {sys.executable} -m pip install pywebview Pillow local-wallpapers -i {MIRRORS[0]['url']}")
    say("")
    say("       说明：local-wallpapers 是作者自发布库（https://github.com/Zeray-World/local-wallpapers-lib），")
    say("       只用于设置 → 外观里的本机 Wallpaper Engine 壁纸扫描；装不上不影响主程序其它功能。")
    return False


# ── 4. 前端环境检查（Node.js / pnpm）────────────────────────────


def find_node() -> str | None:
    """找 node 可执行文件。"""
    for name in ("node", "node.exe"):
        exe = shutil.which(name)
        if exe:
            return exe
    return None


def check_frontend(skip: bool, check_only: bool = False) -> bool:
    """检查 Node.js 与 pnpm；必要的话装依赖并构建 dist/。

    check_only=True（--check）时只报告缺什么、不执行安装或构建。
    """
    title("前端环境")

    if skip:
        say("[跳过] 按参数要求跳过前端检查。")
        return True

    node = find_node()
    if not node:
        say("[错误] 没找到 Node.js。前端需要它来构建页面。")
        say("       请到 https://nodejs.org/ 下载 LTS 版本安装（推荐 20.x 或 22.x），")
        say("       安装时勾选「Add to PATH」，装完**重开一个终端**再运行本脚本。")
        return False

    code, out = run([node, "--version"], timeout=30)
    ver_str = out.strip().lstrip("v")
    say(f"[环境] Node.js v{ver_str}" if code == 0 else "[环境] Node.js 版本读取失败")

    try:
        major = int(ver_str.split(".")[0])
    except (ValueError, IndexError):
        major = 0
    if major and major < NODE_MAJOR_MIN:
        say(f"[错误] Node.js 版本太低（{ver_str}），Vite 6 需要 {NODE_MAJOR_MIN}+。")
        return False

    # pnpm 优先，没有就退回 npm
    runner: list[str] = []
    for name in ("pnpm", "npm"):
        exe = shutil.which(name)
        if exe:
            runner = [exe]
            say(f"[环境] 包管理器：{name}（{exe}）")
            break

    if not runner:
        say("[错误] 找不到 pnpm 也找不到 npm。请先安装 Node.js。")
        return False

    node_modules = APP_DIR / "node_modules"
    dist_index = APP_DIR / "dist" / "index.html"

    # 1) 装 node 依赖（node_modules 不存在或为空才装）
    need_install = not node_modules.exists() or not any(node_modules.iterdir())
    if need_install:
        if check_only:
            say("[缺失] 尚未安装前端依赖（node_modules 不存在或为空）。")
            say("       去掉 --check 运行 `python 安装依赖.py` 即可自动安装。")
            return False
        say("[安装] 正在安装前端依赖（首次约 1~3 分钟，请耐心等待）…")
        cmd = runner + ["install"]
        code, out = run(cmd, timeout=1200)
        if code != 0:
            say("[失败] 前端依赖安装失败，输出如下：")
            for ln in out.strip().splitlines()[-20:]:
                say(f"       {ln}")
            say("")
            say("[提示] 国内网络慢的话，可以先给 npm/pnpm 配镜像源：")
            say(f"       {Path(runner[0]).stem} config set registry https://registry.npmmirror.com")
            return False
        say("[安装] 前端依赖安装完成。")
    else:
        say("[依赖] node_modules 已存在，跳过安装。")

    # 2) 构建产物（没有 dist/index.html 才构建）
    if not dist_index.exists():
        if check_only:
            say("[缺失] 前端尚未构建（dist/index.html 不存在）。")
            say("       去掉 --check 运行 `python 安装依赖.py` 即可自动构建。")
            return False
        say("[构建] 正在构建前端页面（约 30 秒）…")
        cmd = runner + ["run", "build"]
        code, out = run(cmd, timeout=900)
        if code != 0:
            say("[失败] 前端构建失败，输出如下：")
            for ln in out.strip().splitlines()[-20:]:
                say(f"       {ln}")
            return False
        say("[构建] 完成。")
    else:
        say("[构建] dist/index.html 已存在，跳过构建。")

    return True


# ── 5. 最终自检 ──────────────────────────────────────────────────


def final_check() -> bool:
    """装完之后真跑一遍 import，确认不是「装了个坏的」。"""
    title("安装结果自检")

    all_ok = True
    for imp, pkg, desc in PYTHON_DEPS:
        # 用子进程 import：本进程可能已经缓存了旧的 import 失败状态
        check_target = _IMPORT_CHECK_TARGETS.get(imp, imp)
        code, _out = run([sys.executable, "-c", f"import {check_target}"], timeout=60)
        if code == 0:
            say(f"   [OK]  {pkg:<12} 可以正常导入")
        else:
            say(f"   [x]   {pkg:<12} 导入失败 —— {desc} 可能用不了")
            all_ok = False

    if not all_ok:
        return False

    # pywebview 在这台机器上能不能真的起窗口，只有真跑才知道；
    # 这里只检查它的后端可用性，不弹窗口（避免安装脚本把窗口弹出来吓人）
    say("")
    say("[提示] 建议双击 `Start.cmd` 做最终验证（它会自动检查并按需构建）。")
    return True


# ── 主流程 ──────────────────────────────────────────────────────


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Zeray-CardDock 依赖一键安装",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="示例：\n"
        "  python 安装依赖.py\n"
        "  python 安装依赖.py --check\n"
        "  python 安装依赖.py --mirror tsinghua\n",
    )
    parser.add_argument("--check", action="store_true", help="只检查依赖，不安装")
    parser.add_argument(
        "--mirror",
        default=None,
        help=f"强制指定镜像源：{', '.join(m['id'] for m in MIRRORS)}（默认自动选最快）",
    )
    parser.add_argument("--skip-frontend", action="store_true", help="跳过前端（Node/pnpm）检查")
    args = parser.parse_args()

    title("Zeray-CardDock 依赖一键安装")

    # 1) Python 环境
    if not check_python():
        return 1
    if not check_pip():
        return 1

    # 2) 现状
    say("")
    _ok, missing = show_status()

    if args.check:
        say("")
        if missing:
            say(f"[结论] 缺少 {len(missing)} 个 Python 包：" + "、".join(p for _i, p, _d in missing))
            say("       运行 `python 安装依赖.py` 即可自动安装。")
            return 1
        say("[结论] Python 依赖齐全。")
        if not check_frontend(args.skip_frontend, check_only=True):
            return 1
        say("[结论] 全部就绪，可以直接双击 `Start.cmd`。")
        return 0

    # 3) 选镜像 + 安装
    title("安装 Python 依赖")
    mirror = pick_mirror(args.mirror)

    if not missing:
        say("[安装] 无需操作。")
    else:
        if not install_python_deps(missing, mirror):
            return 1

    # 4) 前端
    if not check_frontend(args.skip_frontend):
        return 1

    # 5) 自检
    if not final_check():
        say("")
        say("[警告] 自检没全过，但安装过程本身没报错。")
        say("       可以再跑一次本脚本，或手动安装缺失的包。")
        return 1

    title("全部完成")
    say("  下一步：双击 `Start.cmd` 打开 Zeray-CardDock。")
    say("")
    say("  如果启动时报错，日志在（便携版：就在程序根目录）：")
    say(f"      {Path(__file__).resolve().parent / 'main.log'}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        say("")
        say("[信息] 已手动中止。")
        raise SystemExit(130)

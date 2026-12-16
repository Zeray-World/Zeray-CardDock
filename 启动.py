"""
Zeray-CardDock 启动器
==============
双击本文件即可启动 Zeray-CardDock（原生桌面窗口）。

它做三件事：
  1. 检查 Node 依赖与前端构建产物是否齐全
  2. 若是首次运行、或源码比构建产物新，则自动重新构建
  3. 用 pywebview 打开原生窗口

用法
----
    python 启动.py              # 智能启动（必要时自动构建）
    python 启动.py --rebuild    # 强制重新构建后再启动
    python 启动.py --dev        # 开发模式，连 Vite 热更新服务器
    python 启动.py --debug      # 打开 WebView 调试工具

首次使用前请确认已安装依赖（只需一次）：
    pnpm install
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

# Windows 控制台默认是 GBK，中文会变乱码。这里强制切到 UTF-8 输出。
# 失败也不影响功能，只是回显可能仍是乱码。
try:
    if os.name == "nt":
        os.system("chcp 65001 >nul 2>&1")
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

APP_DIR = Path(__file__).resolve().parent
DIST_INDEX = APP_DIR / "dist" / "index.html"
NODE_MODULES = APP_DIR / "node_modules"
SRC_DIR = APP_DIR / "src"
# 静态资源目录：改动也要能触发重建（Vite 构建时才拷进 dist）
PUBLIC_DIR = APP_DIR / "public"
CONFIG_FILES = [
    APP_DIR / "package.json",
    APP_DIR / "vite.config.ts",
    APP_DIR / "index.html",
    APP_DIR / "tsconfig.json",
]

# 构建耗时参考：本机约 30 秒
BUILD_HINT_SECONDS = 30


def log(msg: str) -> None:
    print(msg, flush=True)


def find_npm_runner() -> list[str] | None:
    """按优先级寻找可用的包管理器命令。"""
    for name in ("pnpm", "npm", "npx"):
        exe = shutil.which(name)
        if exe:
            return [exe]
    # Windows 上 pnpm 常以 .cmd 形式存在，shutil.which 已能处理；
    # 若仍未找到，尝试直接调用 npx（npm 自带）
    return None


def run_build() -> bool:
    """执行一次前端生产构建，返回是否成功。"""
    runner = find_npm_runner()
    if runner is None:
        log("[错误] 未找到 pnpm / npm，请先安装 Node.js 18+")
        return False

    cmd_name = Path(runner[0]).stem.lower()
    if cmd_name.startswith("pnpm"):
        cmd = runner + ["run", "build"]
    elif cmd_name.startswith("npm"):
        cmd = runner + ["run", "build"]
    else:
        # 退化为直接调用 vite
        cmd = runner + ["vite", "build"]

    log(f"[构建] 正在构建前端（约 {BUILD_HINT_SECONDS} 秒，请稍候）…")
    started = time.time()
    try:
        result = subprocess.run(cmd, cwd=str(APP_DIR), check=False)
    except OSError as exc:
        log(f"[错误] 启动构建失败：{exc}")
        return False

    elapsed = time.time() - started
    if result.returncode != 0:
        log(f"[错误] 构建失败（退出码 {result.returncode}，耗时 {elapsed:.1f} 秒）")
        return False

    log(f"[构建] 完成，耗时 {elapsed:.1f} 秒")
    return True


def newest_source_mtime() -> float:
    """取源码、静态资源与关键配置文件中最新的修改时间。

    必须包含 public/：Vite 只在构建时把 public/ 拷进 dist/，
    只改壁纸/字体/公告.txt 不重建的话，dist 里还是旧副本，
    表现为「改了但界面没变」。
    """
    newest = 0.0
    for base in (SRC_DIR, PUBLIC_DIR):
        if not base.exists():
            continue
        for p in base.rglob("*"):
            if p.is_file():
                try:
                    newest = max(newest, p.stat().st_mtime)
                except OSError:
                    pass
    for f in CONFIG_FILES:
        if f.exists():
            try:
                newest = max(newest, f.stat().st_mtime)
            except OSError:
                pass
    return newest


def can_build() -> bool:
    """能不能真的跑一次构建（需要 node_modules + 可用的包管理器）。

    为什么单独抽出来：**"该不该构建"和"能不能构建"是两件事**。
    以前只判断前者，于是「源码比产物新 + 没有 node_modules」这个组合
    会一路走到 run_build → 报错 → return 1 → 程序打不开。
    而这个组合恰恰是**换电脑的默认状态**：
      · 打包/压缩再解压，时间戳会保留 → src 永远比 dist 新；
      · node_modules 通常不进压缩包（几十万个小文件，几百 MB）；
      · dist/ 倒是跟着文件夹走。
    结果：本机能跑，拷给别人就完全打不开，还只报一句"构建失败"。
    """
    if not NODE_MODULES.exists():
        return False
    return find_npm_runner() is not None


def need_build() -> tuple[bool, str]:
    """判断是否需要构建。"""
    if not DIST_INDEX.exists():
        return True, "尚未构建过（缺少 dist/index.html）"

    dist_mtime = DIST_INDEX.stat().st_mtime
    src_mtime = newest_source_mtime()

    if src_mtime > dist_mtime:
        # 源码比产物新，说明改过代码
        return True, "检测到源码比构建产物新（改动过代码）"
    return False, "构建产物是最新的"


def main() -> int:
    parser = argparse.ArgumentParser(description="Zeray-CardDock 启动器", add_help=True)
    parser.add_argument("--rebuild", action="store_true", help="强制重新构建后再启动")
    parser.add_argument("--dev", action="store_true", help="开发模式（连 Vite 开发服务器）")
    parser.add_argument("--debug", action="store_true", help="开启 WebView 调试")
    parser.add_argument(
        "--autostart", action="store_true", help="开机自启模式（启动后收进托盘）"
    )
    args = parser.parse_args()

    log("=" * 52)
    log("  Zeray-CardDock  ·  分类管理启动器")
    log("=" * 52)

    # 1) 依赖检查
    #
    # ⚠️ node_modules 只在**构建**时需要；运行 dist/ 里的产物**完全不需要**它。
    #    以前这里无条件拦截，后果是：
    #      整个文件夹拷到另一台电脑（或用户自己清了一下 node_modules 省空间）
    #      → dist/index.html 明明还在、明明能正常跑
    #      → 启动.py 直接报「找不到 node_modules」并以退出码 1 结束，程序根本打不开。
    #    用户看到的是一句他完全无法理解的话，而且"我已经有构建产物了凭什么是错的"。
    #
    #    现在：有 dist 就照常启动（只提示一句"改代码需要先 pnpm install"），
    #          真的什么都没有才报错。
    node_missing = not NODE_MODULES.exists()
    if node_missing and not args.dev:
        if DIST_INDEX.exists():
            log("[提示] 没找到 node_modules（只影响「改代码后重新构建」）。")
            log("       已检测到构建产物 dist/index.html，直接用现有界面启动。")
            log("       以后要改代码请先在当前目录执行：pnpm install")
        else:
            log("[错误] 既没有 node_modules，也没有构建产物 dist/index.html。")
            log("       请在当前目录执行一次：")
            log("           pnpm install")
            log("       或（没有 pnpm 时）：")
            log("           npm install")
            log("       装完依赖再运行本程序，它会自动构建界面。")
            return 1

    # 2) pywebview 检查
    try:
        import webview  # noqa: F401
    except ImportError:
        log("[错误] 未安装 pywebview，无法打开原生窗口。")
        log("       请执行：pip install pywebview")
        return 1

    # 3) 构建（按需）
    if not args.dev:
        if args.rebuild:
            if not can_build():
                log("[错误] --rebuild 需要 node_modules 和 pnpm/npm，当前不满足。")
                log("       请先执行：pnpm install")
                return 1
            log("[构建] 已指定 --rebuild，强制执行构建")
            if not run_build():
                return 1
        else:
            should, reason = need_build()
            if should:
                if can_build():
                    log(f"[构建] {reason}")
                    if not run_build():
                        # 构建失败但手上还有旧产物：**不要直接退出**。
                        # 旧界面可能只是少了最近几个改动，比"程序完全打不开"好得多。
                        if DIST_INDEX.exists():
                            log("[警告] 构建失败，已退回使用现有的 dist/（界面可能不是最新的）")
                        else:
                            return 1
                else:
                    # 该重建但重建不了 —— 换电脑后的默认状态。
                    # 只要 dist/ 在，就用它启动；这是能用的那条路。
                    log(f"[提示] {reason}，但没有 node_modules / pnpm，跳过构建。")
                    log("       直接用现有的 dist/ 启动（界面是上次构建时的那份）。")
                    log("       要重新构建请先执行：pnpm install")
            else:
                log(f"[构建] {reason}，跳过构建")

        if not DIST_INDEX.exists():
            log("[错误] 找不到 dist/index.html，已中止。")
            log("       请先执行 pnpm install 再运行本程序（会自动构建）。")
            return 1

    # 4) 交给 main.py 打开窗口（复用同一套静态服务逻辑）
    log("[启动] 正在打开窗口…")
    main_py = APP_DIR / "main.py"
    if not main_py.exists():
        log("[错误] 找不到 main.py，无法启动窗口。")
        return 1

    cmd = [sys.executable, str(main_py)]
    if args.dev:
        cmd.append("--dev")
    if args.debug:
        cmd.append("--debug")
    if args.autostart:
        cmd.append("--autostart")

    try:
        return subprocess.call(cmd, cwd=str(APP_DIR))
    except KeyboardInterrupt:
        log("\n[信息] 已手动退出。")
        return 0


if __name__ == "__main__":
    raise SystemExit(main())

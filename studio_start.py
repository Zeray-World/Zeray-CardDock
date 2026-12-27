"""Portable build entry point. Use the bundled interpreter on Windows."""

from pathlib import Path
import ctypes
import os
import sys
import traceback


def run():
    root = Path(__file__).resolve().parent
    os.chdir(root)
    try:
        import main
        import webview
        import clr
        import psutil
        from PIL import Image

        if not (root / "dist" / "index.html").is_file():
            raise FileNotFoundError("缺少 dist/index.html，请完整解压 ZIP。")
        if "--check-studio" in sys.argv:
            print("CardDock Studio · Python, pywebview, .NET, Pillow, psutil OK")
            return 0
        code = main.main()
        if code:
            raise RuntimeError("启动未完成，详情见 main.log。")
        return 0
    except Exception:
        details = traceback.format_exc()
        try:
            (root / "studio-start.log").write_text(details, encoding="utf8")
        except OSError:
            pass
        if sys.stderr:
            print(details, file=sys.stderr)
        if os.name == "nt":
            ctypes.windll.user32.MessageBoxW(
                None,
                "请确认已完整解压并安装 WebView2 运行时。\n\n" + details[-1000:],
                "CardDock Studio",
                16,
            )
        return 1


if __name__ == "__main__":
    raise SystemExit(run())

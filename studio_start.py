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
        if "--check-studio" in sys.argv:
            import webview
            import clr
            import psutil
            from PIL import Image
            if not (root / "dist" / "index.html").is_file():
                raise FileNotFoundError("缺少 dist/index.html，请完整解压 ZIP。")
            print("CardDock Studio · Python, pywebview, .NET, Pillow, psutil OK")
            return 0
        code = main.main()
        if code:
            raise RuntimeError("启动未完成，详情见 main.log。")
        return 0
    except Exception as exc:
        details = traceback.format_exc()
        try:
            (root / "studio-start.log").write_text(details, encoding="utf8")
            log_hint = "完整错误已写入程序目录下的 studio-start.log。"
        except OSError:
            log_hint = "无法写入启动日志。"
        if sys.stderr:
            print(details, file=sys.stderr)
        if os.name == "nt":
            ctypes.windll.user32.MessageBoxW(
                None,
                f"启动失败\n\n{type(exc).__name__}\n{str(exc)[:800]}\n\n{log_hint}",
                "CardDock Studio",
                16,
            )
        return 1


if __name__ == "__main__":
    raise SystemExit(run())

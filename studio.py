"""Native utilities for CardDock Studio. No filesystem mutations during scans."""

from __future__ import annotations

import ctypes
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import threading
import time
import zipfile

ROOT = Path(__file__).resolve().parent
MEDIA = ("library", "icons", "backgrounds", "audio", "wallpapers", "backups")
CONFIG = ("程序列表.json", "设置.json", "窗口设置.json", "程序图标.ico")
_lock = threading.RLock()


def offline(path):
    if os.name != "nt":
        return False
    drive = os.path.splitdrive(str(path))[0]
    if not drive:
        return False
    if drive.startswith("\\\\"):
        return not os.path.isdir(drive + "\\")
    return (
        not ctypes.windll.kernel32.GetLogicalDrives()
        & (1 << (ord(drive[0].upper()) - 65))
        if drive[0].isascii() and drive[0].isalpha()
        else False
    )


def files_under(root, include_empty=False):
    if (
        not root.is_dir()
        or root.is_symlink()
        or getattr(root, "is_junction", lambda: False)()
    ):
        return
    for d, dirs, files in os.walk(root, onerror=lambda e: (_ for _ in ()).throw(e)):

        def safe(p):
            return not (p.is_symlink() or getattr(p, "is_junction", lambda: False)())

        dirs[:] = [n for n in dirs if safe(Path(d) / n)]
        if include_empty and not dirs and not any(n != ".gitkeep" for n in files):
            yield Path(d)
        for n in files:
            p = Path(d) / n
            if safe(p) and p.is_file() and n != ".gitkeep":
                yield p


def collect(root, folders):
    for name in CONFIG:
        p = root / name
        if p.is_file() and not p.is_symlink():
            yield p
    for name in MEDIA:
        if name in folders:
            yield from files_under(root / name, include_empty=True)


def export_data(root, target, folders, page=None):
    files = list(collect(root, folders))
    if not page and root / CONFIG[0] not in files:
        raise ValueError("未找到程序列表.json，请先保存卡片或分页后再导出")
    if target.exists() or any(
        (root / f).resolve() in target.resolve().parents for f in MEDIA
    ):
        raise ValueError("请在数据目录外选择一个新文件名")
    with target.open("xb") as out:
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=3) as z:
            for p in files:
                if page and p.parent == root:
                    continue
                z.write(p, p.relative_to(root).as_posix())
            if page:
                z.writestr(CONFIG[0], json.dumps(page, ensure_ascii=False))
    return target.stat().st_size


def inspect_pack(path, destination=None):
    with zipfile.ZipFile(path) as z:
        names = set()
        total = 0
        for i in z.infolist():
            name = i.filename
            p = PurePosixPath(name)
            if (
                not p.parts
                or str(p) != name.rstrip("/")
                or p.is_absolute()
                or ".." in p.parts
                or any(c in name for c in ("\\", ":", "\0"))
                or name.casefold() in names
                or any(
                    part.endswith((" ", "."))
                    or re.match(
                        r"^(aux|nul|prn|con|com[0-9]|lpt[0-9])(\.|$)", part, re.I
                    )
                    for part in p.parts
                )
                or (name not in CONFIG and p.parts[0] not in MEDIA)
            ):
                raise ValueError("压缩包包含未知或冲突的路径")
            names.add(name.casefold())
            total += i.file_size
        if (
            CONFIG[0] not in z.namelist()
            or z.getinfo(CONFIG[0]).file_size > 64 * 1024**2
        ):
            raise ValueError("缺少有效程序列表")
        from main import _read_text_tolerant_impl

        data = json.loads(_read_text_tolerant_impl(zipfile.Path(z, CONFIG[0]))[0])
        if not isinstance(data, dict) or not isinstance(data.get("pages"), list):
            raise ValueError("无法识别分页数据")
        if destination:
            if shutil.disk_usage(destination.parent).free <= total:
                raise ValueError("磁盘空间不足")
            destination.mkdir(exist_ok=False)
            try:
                for i in z.infolist():
                    out = destination / i.filename
                    if i.is_dir():
                        out.mkdir(exist_ok=True, parents=True)
                        continue
                    out.parent.mkdir(exist_ok=True, parents=True)
                    with z.open(i) as source, out.open("xb") as dest:
                        shutil.copyfileobj(source, dest)
            except Exception:
                shutil.rmtree(destination, ignore_errors=True)
                raise
        return dict(bytes=total, count=len(names), data=data)


def process_state(paths):
    import psutil

    wanted = {
        os.path.normcase(os.path.abspath(ROOT / p)): p
        for p in paths
        if p.lower().endswith(".exe")
    }
    items = {}
    for proc in psutil.process_iter(
        ["pid", "exe", "create_time", "memory_info", "cpu_times"]
    ):
        a = proc.info
        key = wanted.get(os.path.normcase(a["exe"] or ""))
        if key:
            cpu = a["cpu_times"]
            items[key] = dict(
                pid=proc.pid,
                since=a["create_time"],
                memory=getattr(a["memory_info"], "rss", 0),
                cpu=round(cpu.user + cpu.system, 2) if cpu else 0,
            )
    return items


def window_action(path, action):
    state = process_state([path]).get(path)
    if not state:
        raise ValueError("未找到正在运行的窗口")
    user = ctypes.windll.user32
    from ctypes import wintypes

    found = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def visit(hwnd, _):
        pid = wintypes.DWORD()
        user.GetWindowThreadProcessId(wintypes.HWND(hwnd), ctypes.byref(pid))
        if pid.value == state["pid"] and user.IsWindowVisible(wintypes.HWND(hwnd)):
            found.append(wintypes.HWND(hwnd))
            return False
        return True

    user.EnumWindows(visit, 0)
    if not found:
        raise ValueError("未找到可见窗口")
    if action == "close":
        user.PostMessageW(found[0], 0x10, 0, 0)
    else:
        user.ShowWindow(found[0], 9)
        user.SetForegroundWindow(found[0])


def screen_state():
    if os.name != "nt":
        return {}
    from ctypes import wintypes

    u = ctypes.windll.user32
    u.GetForegroundWindow.restype = wintypes.HWND
    h = wintypes.HWND(u.GetForegroundWindow())
    rect = wintypes.RECT()
    pid = wintypes.DWORD()
    u.GetWindowThreadProcessId(h, ctypes.byref(pid))
    pt = wintypes.POINT()
    u.GetCursorPos(ctypes.byref(pt))
    cls = ctypes.create_unicode_buffer(128)
    u.GetClassNameW(h, cls, 128)
    full = bool(
        pid.value != os.getpid()
        and cls.value not in ("Progman", "WorkerW", "Shell_TrayWnd")
        and u.GetWindowRect(h, ctypes.byref(rect))
        and rect.left == 0
        and rect.top == 0
        and rect.right == u.GetSystemMetrics(0)
        and rect.bottom == u.GetSystemMetrics(1)
    )
    return dict(full=full, edge=pt.x == 0)


def shortcut(item):
    import organizer

    path = (ROOT / item["path"]).resolve()
    if not path.exists():
        raise ValueError("目标不存在")
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", item["name"]).strip(" .")[:90]
    out = Path(organizer.desktop_roots()[0]) / (name + ".lnk")
    if not name or out.exists():
        raise ValueError("名称无效或桌面已有同名快捷方式")
    code = """$ErrorActionPreference='Stop'
$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:CD_OUT)
$s.TargetPath=$env:CD_PATH
$s.Arguments=$env:CD_ARGS
$s.WorkingDirectory=$env:CD_CWD
$s.Save()"""
    subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", code],
        env=dict(
            os.environ,
            CD_OUT=str(out),
            CD_PATH=str(path),
            CD_ARGS=item.get("args") or "",
            CD_CWD=str(ROOT / item["workDir"])
            if item.get("workDir")
            else str(path.parent),
        ),
        creationflags=subprocess.CREATE_NO_WINDOW,
        check=True,
        timeout=12,
    )


def resolve_candidates(folder, requests):
    root = Path(folder)
    if not root.is_absolute() or not root.is_dir():
        raise ValueError("请选择存在的绝对目录")
    by_name = {Path(r["path"]).name.casefold(): [] for r in requests}
    for i, p in enumerate(files_under(root)):
        if i >= 100000:
            raise ValueError("文件超过十万，请缩小扫描目录")
        hits = by_name.get(p.name.casefold())
        if hits is not None and len(hits) < 50:
            hits.append((str(p), p.stat().st_size))
    return {
        r["id"]: [
            p
            for p, n in sorted(
                by_name[Path(r["path"]).name.casefold()],
                key=lambda pair: pair[1] != r.get("size"),
            )
        ]
        for r in requests
    }


def pause_compression(api, paused):
    """Only change the active converter started by this instance."""
    job = api._compress_jobs.get(api._compress_active_job)
    if not job or not job.get("proc") or job["proc"].poll() is not None:
        return
    if paused and not job.get("studio_paused"):
        import psutil

        owned = psutil.Process(job["proc"].pid)
        if owned.ppid() == os.getpid():
            owned.suspend()
            job["studio_paused"] = owned
    elif not paused and job.get("studio_paused"):
        try:
            job["studio_paused"].resume()
        finally:
            job.pop("studio_paused", None)


def dispatch(api, action, arg):
    root = ROOT
    if action == "theme":
        quick = getattr(api, "_quick", None)
        if quick and isinstance(arg, dict):
            quick.evaluate_js("window.setDockTheme?.(" + json.dumps(arg) + ")")
    elif action == "link":
        from urllib.parse import urlsplit

        u = urlsplit(arg)
        if not (
            (
                u.scheme in ("https", "http")
                and u.hostname
                and not u.username
                and not u.password
            )
            or re.fullmatch(r"steam://(run|rungameid|store)/[0-9]+/?", arg, re.I)
        ):
            raise ValueError("仅支持网页和 Steam 游戏链接")
        if any(ord(c) < 32 for c in arg) or "\\" in arg:
            raise ValueError("地址无效")
        os.startfile(arg)
    elif action == "associate":
        import webview

        base = (root / "library").resolve()
        result = api._window.create_file_dialog(
            webview.FileDialog.OPEN, directory=str(base), allow_multiple=False
        )
        if not result:
            return dict(cancel=True)
        p = Path(result[0]).resolve()
        if base not in p.parents or not p.is_file():
            raise ValueError("请选择 library 内的入口文件")
        rel = Path("library") / p.relative_to(base)
        return dict(
            card=dict(
                path=str(rel),
                name=p.stem,
                kind="program"
                if p.suffix.lower() in (".exe", ".lnk", ".bat", ".cmd")
                else "file",
                containerPath=str(Path(*rel.parts[:2])) if len(rel.parts) > 2 else None,
            )
        )
    elif action == "orphans":
        used = set()
        for raw in arg:
            try:
                rel = Path(os.path.abspath(root / raw)).relative_to(root / "library")
                if not rel.parts:
                    continue
                used.add(rel.parts[0].casefold())
            except ValueError:
                continue
        return dict(
            items=[
                p.name
                for p in (root / "library").glob("*")
                if p.name != ".gitkeep" and p.name.casefold() not in used
            ]
        )
    elif action == "drives":
        mask = ctypes.windll.kernel32.GetLogicalDrives()
        matches = []
        for n in range(26):
            if not mask & (1 << n):
                continue
            drive = chr(65 + n) + ":\\"
            if ctypes.windll.kernel32.GetDriveTypeW(drive) not in (2, 3):
                continue
            label = ctypes.create_unicode_buffer(256)
            ctypes.windll.kernel32.GetVolumeInformationW(
                drive, label, 256, None, None, None, None, 0
            )
            counts = {}
            for raw in arg:
                p = Path(raw)
                if (
                    p.drive
                    and len(p.drive) == 2
                    and p.anchor.lower() != drive.lower()
                    and not p.exists()
                    and (Path(drive) / p.relative_to(p.anchor)).exists()
                ):
                    counts[p.anchor] = counts.get(p.anchor, 0) + 1
            matches.extend(
                dict(old=k, root=drive, count=v, label=label.value)
                for k, v in counts.items()
            )
        return dict(items=sorted(matches, key=lambda x: -x["count"]))
    elif action == "drop":
        i = arg["item"]
        if not i["path"].lower().endswith(".exe") or not all(
            Path(p).is_absolute() and Path(p).exists() for p in arg["paths"]
        ):
            raise ValueError("文件或程序路径无效")
        return api.launch_program(
            i["path"],
            (
                (i.get("args") or "") + " " + subprocess.list2cmdline(arg["paths"])
            ).strip(),
            i.get("workDir") or "",
            bool(i.get("admin")),
        )
    elif action == "status":
        return dict(items=process_state(arg), **screen_state())
    elif action == "compression":
        pause_compression(api, arg is True)
    elif action == "modified":
        timestamps = {}
        for path in arg:
            try:
                timestamps[path] = str(Path(path).stat().st_mtime_ns)
            except OSError:
                pass
        return dict(items=timestamps)
    elif action == "screen":
        return screen_state()
    elif action == "candidates":
        return dict(items=resolve_candidates(arg["root"], arg["requests"]))
    elif action in ("focus", "close"):
        window_action(arg, action)
    elif action == "shortcut":
        shortcut(arg)
    elif action == "show":
        api._on_tray_open()
    elif action == "scan":
        import organizer

        folders = (
            organizer.desktop_roots()
            if arg == "desktop"
            else [
                Path(os.environ[k]) / "Microsoft/Windows/Start Menu/Programs"
                for k in ("APPDATA", "PROGRAMDATA")
            ]
        )
        paths = (
            p
            for d in folders
            if Path(d).is_dir()
            for p in (Path(d).iterdir() if arg == "desktop" else Path(d).rglob("*.lnk"))
        )
        return dict(
            items=[
                dict(
                    path=str(p),
                    name=p.stem if p.is_file() else p.name,
                    isDir=p.is_dir(),
                )
                for p in paths
                if p.name.lower() != "desktop.ini"
            ]
        )
    elif action == "space":
        return dict(
            items={
                k: sum(p.stat().st_size for p in files_under(root / k))
                for k in (*MEDIA, "thumbnails")
            },
            library=sorted(
                [
                    (
                        p.name,
                        sum(x.stat().st_size for x in files_under(p))
                        if p.is_dir()
                        else p.stat().st_size,
                    )
                    for p in (root / "library").glob("*")
                    if p.name != ".gitkeep"
                ],
                key=lambda x: -x[1],
            )[:30],
        )
    elif action == "export":
        import webview

        result = api._window.create_file_dialog(
            webview.FileDialog.SAVE,
            save_filename="CardDock-" + time.strftime("%Y%m%d-%H%M%S") + ".zip",
        )
        if not result:
            return dict(cancel=True)
        out = Path(result if isinstance(result, str) else result[0]).with_suffix(".zip")
        return dict(
            bytes=export_data(root, out, arg["folders"], arg.get("page")), path=str(out)
        )
    elif action == "inspect":
        import webview

        result = api._window.create_file_dialog(
            webview.FileDialog.OPEN,
            allow_multiple=False,
            file_types=("CardDock (*.zip)",),
        )
        if not result:
            return dict(cancel=True)
        pack = Path(result[0])
        info = inspect_pack(pack)
        api._pack = pack
        return info
    elif action == "unpack":
        pack = getattr(api, "_pack", None)
        if pack is None:
            raise ValueError("请先选择 ZIP 并预览")
        dest = root / ("迁移数据-" + str(time.time_ns()))
        inspect_pack(pack, dest)
        return dict(path=str(dest))
    elif action == "history":
        deleted = []
        for f in sorted((root / "backups").glob("card-records-*.json"), reverse=True):
            if (
                re.fullmatch(r"card-records-\d+\.json", f.name)
                and arg in (7, 30)
                and f.stat().st_mtime < time.time() - arg * 86400
            ):
                f.unlink(missing_ok=True)
                continue
            try:
                deleted.extend(json.loads(f.read_text("utf8")))
            except (ValueError, OSError):
                continue
        return dict(
            deleted=deleted,
            items=[
                dict(name=p.name, size=p.stat().st_size)
                for p in sorted((root / "backups").glob("*.prev_*.json"), reverse=True)
            ],
        )
    elif action == "read_history":
        if not re.fullmatch(r"(程序列表|设置)\.prev_[0-9_]+\.json", arg):
            raise ValueError("无效快照")
        return dict(data=json.loads(api._read_text_tolerant(root / "backups" / arg)[0]))
    elif action == "update":
        import urllib.request

        with urllib.request.urlopen(
            "https://api.github.com/repos/Zeray-World/Zeray-CardDock/releases/latest",
            timeout=10,
        ) as r:
            data = json.load(r)
        return dict(version=data.get("tag_name"), notes=data.get("body", "")[:1800])
    elif action == "monitor":
        import webview

        if arg is None:
            return dict(items=[f"{s.width} × {s.height}" for s in webview.screens])
        s = webview.screens[int(arg)]
        api._window.move(
            s.x + max(0, (s.width - api._window.width) // 2),
            s.y + max(0, (s.height - api._window.height) // 2),
        )
    elif action == "bind":
        api._studio_bindings = arg[:100]
        return api._apply_global_hotkeys(api._hotkey_combos)
    else:
        raise ValueError("未知操作")
    return {}


def trigger(api, key):
    def send():
        if key == "@quick":
            import webview

            with _lock:
                if getattr(api, "_quick", None):
                    api._quick.show()
                    return

                class QuickApi:
                    def theme(self):
                        return api._window.evaluate_js("window.cardDockTheme?.() || {}")

                    def choices(self):
                        return api._window.evaluate_js(
                            "window.cardDockChoices?.() || []"
                        )

                    def choose(self, item, mode):
                        if item:
                            if mode == "goto":
                                api._on_tray_open()
                            api._window.evaluate_js(
                                "window.dispatchEvent(new CustomEvent('studio-launch',{detail:"
                                + json.dumps([item, mode])
                                + "}))"
                            )
                        win = api._quick
                        if win:
                            win.destroy()

                bridge = QuickApi()
                base = (bridge.theme() or {}).get("--ds-solid", "")
                background = (
                    {"background_color": base}
                    if re.fullmatch(r"#[a-fA-F0-9]{6}", base)
                    else {}
                )
                api._quick = webview.create_window(
                    "CardDock · 搜索",
                    html=(ROOT / "quick.html").read_text("utf8"),
                    js_api=bridge,
                    width=640,
                    height=432,
                    frameless=True,
                    easy_drag=False,
                    on_top=True,
                    resizable=False,
                    **background,
                )

                def closed():
                    api._quick = None

                api._quick.events.closed += closed
        else:
            api._window.evaluate_js(
                "window.dispatchEvent(new CustomEvent('studio-launch',{detail:"
                + json.dumps([key, "run"])
                + "}))"
            )

    threading.Thread(target=send, daemon=True).start()


def removed_cards(before, after):
    """Keep original tab and order only for IDs absent after a successful save."""
    if before.get("version") != 2 or after.get("version") != 2:
        return []
    present = {
        i.get("id")
        for page in after.get("pages", [])
        for tab in page["tabs"]
        for i in tab["items"]
    }
    return [
        dict(
            pageId=p.get("id", "home"),
            pageName=p.get("name", "主页"),
            tabId=t.get("id", "tab_default"),
            tabName=t.get("name", "默认分页"),
            item=card,
            index=index,
        )
        for p in before["pages"]
        for t in p["tabs"]
        for index, card in enumerate(t["items"])
        if card.get("id") and card["id"] not in present
    ]

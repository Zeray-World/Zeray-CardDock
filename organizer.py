"""Desktop and Explorer import. Reading a manifest never modifies the source."""
from __future__ import annotations

import ctypes
import json
import os
from pathlib import Path
import shutil
import stat
import threading


def desktop_roots():
    """Ask Windows for redirected (including OneDrive) and shared desktops."""
    if os.name != "nt":
        return [Path.home() / "Desktop"]
    roots = []
    for csidl, fallback in [(0x10, Path.home()), (0x19, Path(os.getenv("PUBLIC", r"C:\Users\Public")))]:
        buf = ctypes.create_unicode_buffer(32768)
        result = ctypes.windll.shell32.SHGetFolderPathW(None, csidl, None, 0, buf)
        roots.append(Path(buf.value) if result == 0 and buf.value else fallback / "Desktop")
    return list(dict.fromkeys(roots))


def bind_drop(window, log):
    # pywebview supplies real paths via WebView2 AdditionalObjects. Never infer a
    # path from a file name or a browser's fakepath.
    def on_drop(event):
        files = (event.get("dataTransfer") or {}).get("files", [])
        if not files:
            return
        paths = [f.get("pywebviewFullPath") for f in files]
        payload = paths if all(paths) else []
        window.run_js("window.dispatchEvent(new CustomEvent('carddock-drop',{detail:"
                      + json.dumps(payload, ensure_ascii=True) + "}))")

    def register():
        try:
            window.dom.body.on("drop", on_drop)
        except Exception as exc:
            log(f"[拖入] 未能注册原生拖入，请更新 pywebview：{exc}")
    window.events.loaded += register


def check_copy_source(path):
    info = path.lstat()
    if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_reparse_tag', 0) in (0xA0000003, 0xA000000C):
        raise OSError(f"目录联接或符号链接请按路径添加：{path.name}")
    if not (stat.S_ISREG(info.st_mode) or stat.S_ISDIR(info.st_mode)):
        raise OSError(f"无法复制此类型：{path.name}")


class Organizer:
    def __init__(self, library, claim_dir, claim_file, copy_atomic, relative):
        self.library = library
        self.claim_dir = claim_dir
        self.claim_file = claim_file
        self.copy_atomic = copy_atomic
        self.relative = relative
        self.lock = threading.Lock()
        self.progress = {}

    def scan(self, paths=None):
        if paths is not None:
            if not isinstance(paths, (list, tuple)):
                raise ValueError("paths 必须是路径列表，或留空扫描桌面")
            for item in paths:
                if not isinstance(item, (str, os.PathLike)):
                    raise ValueError("paths 里的每一项都必须是路径字符串")
        if not self.lock.acquire(False):
            return {"error": "另一个整理任务还在运行"}
        try:
            self.progress = {"done": 0}
            roots = desktop_roots() if paths is None else [Path(p) for p in paths]
            folder = paths is not None and len(roots) == 1 and roots[0].is_dir()
            rows, warnings, seen = [], [], set()

            def record(p):
                if not p.is_absolute() or p in seen:
                    return
                seen.add(p)
                try:
                    info = p.stat()
                    rows.append(dict(name=p.name or str(p), path=str(p),
                                     dir=stat.S_ISDIR(info.st_mode), size=info.st_size))
                    self.progress = {"done": len(rows), "name": p.name}
                except OSError as exc:
                    warnings.append(str(exc))

            for root in roots:
                if folder or paths is None:
                    try:
                        with os.scandir(root) as entries:
                            for entry in entries:
                                record(Path(entry.path))
                    except OSError as exc:
                        warnings.append(str(exc))
                else:
                    record(root)
            rows.sort(key=lambda row: (not row["dir"], row["name"].casefold()))
            return {"rows": rows, "folder": str(roots[0]) if folder else "",
                    "warning": (f"{len(warnings)} 项无法读取 · {warnings[0]}" if warnings else "")}
        finally:
            self.lock.release()

    def _expand_lnk_for_copy(self, src):
        """复制快捷方式时先展开成它真正指向的文件（与其它复制入口保持一致）。

        直接把 1 KB 的 .lnk 拷进 library/ 等于没复制：它存的仍是原程序的绝对路径，
        原程序删了 / 换电脑就失效。展开失败、指向目录或目标不是文件时报明确原因，
        由 collect 记为该项错误、保留在清单里。
        """
        try:
            import shortcuts

            info = shortcuts.resolve(str(src))
        except ImportError:
            raise OSError("缺少 shortcuts.py，无法展开快捷方式")
        except Exception as exc:
            raise OSError(f"快捷方式展开失败：{exc}")
        if not info.get("ok"):
            reason = info.get("message") or info.get("target") or "未知原因"
            raise OSError(f"这个快捷方式展开不出可用的目标，没法复制：{reason}")
        try:
            real = Path(info["target"])
        except (KeyError, TypeError, ValueError):
            raise OSError("快捷方式目标无效")
        if info.get("is_dir") or not real.is_file():
            raise OSError("快捷方式指向的不是一个可复制的文件")
        return real

    def _copy(self, src, directory, step):
        check_copy_source(src)
        lib = self.library()
        real = src.resolve()
        if not src.name or (directory and (real == lib.resolve() or real in lib.resolve().parents)):
            raise OSError("请按路径添加，不能把磁盘根目录或包含文件库的目录复制到库内")
        dest = (self.claim_dir if directory else self.claim_file)(lib, src.name)
        if not dest:
            raise OSError("无法创建副本，请检查磁盘空间和权限")
        try:
            if directory:
                def walk(folder, target):
                    with os.scandir(folder) as entries:
                        for entry in entries:
                            child = Path(entry.path)
                            check_copy_source(child)
                            out = target / child.name
                            if entry.is_dir(follow_symlinks=False):
                                out.mkdir()
                                walk(child, out)
                            else:
                                self.copy_atomic(child, out, step)
                walk(src, dest)
            else:
                self.copy_atomic(src, dest, step)
            return self.relative(dest)
        except Exception:
            # Only this call owns the exclusively claimed destination.
            if directory:
                shutil.rmtree(dest, ignore_errors=True)
            else:
                dest.unlink(missing_ok=True)
            raise

    def collect(self, tasks=None):
        if not isinstance(tasks, (list, tuple)):
            raise ValueError("tasks 必须是任务列表")
        if not self.lock.acquire(False):
            return {"error": "另一个整理任务还在运行"}
        results, errors = [], []
        try:
            self.progress = {"done": 0, "total": len(tasks), "bytes": 0}

            def step(count):
                self.progress["bytes"] += count

            for idx, task in enumerate(tasks):
                try:
                    src = Path(task["path"])
                    self.progress.update(done=idx, name=src.name)
                    if not src.is_absolute() or not src.exists():
                        raise OSError("文件已移动或无法访问")
                    directory = src.is_dir()
                    if directory != task["dir"]:
                        raise OSError("类型已变化，请重新扫描")
                    copy = task["copy"] is True
                    entry = task.get("entry")
                    if entry and (not directory or Path(entry).name != entry or not (src / entry).is_file()):
                        raise OSError("启动文件不可用")
                    copy_src = src
                    if copy and not directory and src.suffix.lower() == ".lnk":
                        copy_src = self._expand_lnk_for_copy(src)
                    path = self._copy(copy_src, directory, step) if copy else str(src)
                    results.append(dict(index=idx, path=str(Path(path) / entry) if entry else path,
                                        container=path if entry else None))
                except Exception as exc:
                    errors.append({"index": idx, "message": str(exc)})
            self.progress["done"] = len(tasks)
            return {"results": results, "errors": errors}
        finally:
            self.lock.release()

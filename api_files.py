"""程序启动、文件/目录打开与选择、文件库复制映射、路径检查与容量接口（从 main.py 拆出的 Mixin，方法体保持原实现）。


main.py 在定义完全部模块级常量与工具函数之后才导入本模块的 Mixin。


"""


from __future__ import annotations


from pathlib import Path
import ctypes
import os
import shutil
import studio
import subprocess
import time

from main import (
    APP_DIR,
    MAX_COPY_FILES,
    _COPY_PROGRESS,
    _COPY_PROGRESS_LOCK,
    _claim_dst,
    _claim_file,
    _copy_atomic,
    _copy_progress_add_file,
    _copy_progress_begin_file,
    _copy_progress_finish,
    _copy_progress_reset,
    _copytree_with_progress,
    _is_within,
    _path_size_partial,
    _rel_to_app,
    _resolve_app_path,
    _safe_file_name,
    _shortcut_expand,
    _user_library_dir,
    log,
)

class ApiFilesMixin:
    """程序启动、文件/目录打开与选择、文件库复制映射、路径检查与容量接口。"""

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

"""工作台桥接、桌面整理、卡片/程序图标与缩略图、目录扫描对比、启动统计接口（从 main.py 拆出的 Mixin，方法体保持原实现）。


main.py 在定义完全部模块级常量与工具函数之后才导入本模块的 Mixin。


"""


from __future__ import annotations


from pathlib import Path
import json
import os
import studio
import subprocess

from main import (
    _copy_atomic,
    _expand_env_text,
    _resolve_app_path,
    _shortcut_expand,
    _unwrap_shortcut,
    _user_icons_dir,
    log,
)

class ApiCardsMixin:
    """工作台桥接、桌面整理、卡片/程序图标与缩略图、目录扫描对比、启动统计接口。"""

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

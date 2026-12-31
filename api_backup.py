"""设置/程序列表 JSON 读写与隔离保护、备份/还原/删除、压缩后端与磁盘空间接口（从 main.py 拆出的 Mixin，方法体保持原实现）。


main.py 在定义完全部模块级常量与工具函数之后才导入本模块的 Mixin。


"""


from __future__ import annotations


from pathlib import Path
import importlib.util
import json
import os
import shutil
import studio
import subprocess
import sys
import threading
import time

from main import (
    APP_DIR,
    _INTERNAL_BACKUP_DIRS,
    _PREFS_LOCK,
    _archive_backend_for,
    _create_archive,
    _extract_archive,
    _find_7z_tool,
    _free_bytes,
    _human_bytes,
    _move_with_progress,
    _path_size,
    _rel_to_app,
    _resolve_app_path,
    _safe_file_name,
    _unique_dest,
    _user_backup_dir,
    _user_library_dir,
    log,
)

class ApiBackupMixin:
    """设置/程序列表 JSON 读写与隔离保护、备份/还原/删除、压缩后端与磁盘空间接口。"""

    def _data_file(self, name: str) -> Path:
        """项目根下的数据文件路径（只允许固定的几个名字，防路径穿越）。"""
        allowed = {
            "settings": APP_DIR / "设置.json",
            # 首页程序启动器：分页 + 每个分页里的快捷方式
            "launchers": APP_DIR / "程序列表.json",
        }
        return allowed[name]

    def _read_text_tolerant(self, path: Path) -> tuple[str, str]:
        """按多种编码尝试读文本，返回 (内容, 实际用的编码)；全失败抛 UnicodeDecodeError。

        顺序讲究：先 utf-8-sig（能吃掉 BOM），再纯 utf-8，然后 GBK（中文老记事本），
        最后 UTF-16 变体（PowerShell 的 `>` 重定向默认就写 UTF-16LE）。

        ⚠️ 单靠「能 decode 成功」不足以判断编码对：UTF-16LE 的字节里常混着
        ASCII 的 0x00，用 utf-8 也能"成功"解出一串带 \\x00 的垃圾。
        所以额外要求：解出来的文本**不能含 NUL 字符**，且**必须能当 JSON 解析**
        （调用方要的就是 JSON）。这样能可靠地把 UTF-16 交给正确的编码处理。
        """
        raw = path.read_bytes()
        if not raw:
            return "", "utf-8"

        fallback: tuple[str, str] | None = None
        for enc in self._DATA_ENCODINGS:
            try:
                text = raw.decode(enc)
            except (UnicodeDecodeError, LookupError):
                continue
            # utf-8-sig 只在有 BOM 时才有意义；纯 utf-8 遇到 BOM 会留下 \\ufeff，
            # 这里统一兜底剥掉，免得前端 JSON.parse 报「Unexpected token」
            if text.startswith("\ufeff"):
                text = text.lstrip("\ufeff")
            # 解出 NUL 说明编码选错了（典型：UTF-16LE 被当成 utf-8）
            if "\x00" in text:
                continue
            # 优先返回"能当 JSON 解析"的那个
            try:
                json.loads(text)
                return text, enc
            except (json.JSONDecodeError, ValueError):
                if fallback is None:
                    fallback = (text, enc)
                continue

        if fallback is not None:
            # 都不是合法 JSON，但至少有一种编码能把文本读出来 —— 交给调用方
            # 走「JSON 损坏 → 备份 + 返回空」的逻辑（比直接报编码错更有用）
            return fallback
        raise UnicodeDecodeError("utf-8", raw, 0, min(1, len(raw)), "无法用任何已知编码解码")

    def load_app_data(self, kind: str) -> str:
        """读取设置/程序列表 JSON，返回字符串（前端自己 JSON.parse）。

        返回空串表示「没有数据」——首次启动就是这个状态，前端会用默认值。

        ⚠️ 绝不能在「文件存在但读不出来」时默默返回空串：
        那会让前端以为没有数据、用默认值，然后下次保存把空的写回去。
        （编码不兼容的道理见上面 _read_text_tolerant 上方的说明。）
        """
        try:
            path = self._data_file(kind)
        except KeyError:
            return ""
        if not path.is_file():
            return ""

        text = ""
        try:
            text, enc = self._read_text_tolerant(path)
            if enc not in ("utf-8", "utf-8-sig"):
                # 能读出来但编码不对（记事本存成 ANSI=GBK / PowerShell 写成 UTF-16）。
                #
                # ⚠️ 这里**只记日志，不写盘**。以前是顺手转存成 UTF-8，但那是个
                #    危险的写路径 —— 实测能丢数据：
                #      load: 读到旧文本（GBK）→ 解码 → 准备写回
                #      save: 在这个窗口里把用户刚改的新内容写进 设置.json
                #      load: os.replace(tmp, path) → **用旧文本覆盖掉刚存的新内容**
                #      用户这次保存静默丢失，前端还收到 ok=True
                #    加锁只能让两次写不交错，**救不回**这个逻辑覆盖 ——
                #    因为 load 手里的文本本来就是旧的。
                #
                # 正确做法：读取路径绝不写盘。转码放到「保存」时做（save_app_data
                # 本来就是全量覆盖写，写的时候自然就是 UTF-8）。
                # 代价：每次启动都要再猜一遍编码 —— 那是纯内存操作，几毫秒，
                # 比「偶尔静默丢一次用户数据」划算得多。
                log(f"[数据] {kind} 是 {enc} 编码（读取已自动兼容，保存时会写成标准 UTF-8）")
        except UnicodeDecodeError as exc:
            log(f"[数据] {kind} 编码无法识别：{exc}")
            self._quarantine_bad_data(path, kind, "编码无法识别")
            return ""
        except OSError as exc:
            log(f"[数据] 读取 {kind} 失败：{exc}")
            return ""

        # 内容本身不是合法 JSON（手改漏了逗号/括号）也要保护：
        # 备份坏文件、返回空串，让前端用默认值而不是在下次保存时把坏的写成好的。
        # 但空文件不算坏（就是"没有数据"）。
        if text.strip():
            try:
                json.loads(text)
            except json.JSONDecodeError as exc:
                log(f"[数据] {kind} 不是合法 JSON：{exc}")
                self._quarantine_bad_data(path, kind, f"JSON 损坏：{exc}")
                return ""
        return text

    def _quarantine_bad_data(self, path: Path, kind: str, why: str) -> str:
        """把读不出来的数据文件另存一份带时间戳的副本，避免用户数据被直接覆盖。

        不删除原文件（万一我们的判断错了），只是复制一份带时间戳的备份，
        并写进日志让用户能在界面上看到"你的数据文件坏了，已备份到 xxx"。

        返回备份文件的绝对路径（失败返回空串），`data_status` 会把它带给前端，
        由界面明确告诉用户「原文件已备份到这里」，而不是静默清空。
        """
        key = str(path)
        # 同一次运行里已经隔离过 → 直接返回同一个路径，不再重复复制
        cached = self._QUARANTINED.get(key)
        if cached:
            return cached
        try:
            import time as _t

            stamp = _t.strftime("%Y%m%d_%H%M%S")
            bak = path.with_name(f"{path.name}.bad_{stamp}")
            # 同一秒内重复诊断也不要反复生成副本
            if not bak.exists():
                shutil.copy2(path, bak)
            self._QUARANTINED[key] = str(bak)
            log(f"[数据] {kind} 已备份到 {bak}（原因：{why}）")
            return str(bak)
        except OSError as exc:
            log(f"[数据] {kind} 备份失败：{exc}")
            return ""

    def save_app_data(self, kind: str, payload: str) -> dict:
        """保存会话/设置 JSON 到项目根目录（原子写 + fsync + 保留上一版）。

        返回 {"ok": bool, "path": str, "bytes": int, "message": str}

        ⚠️ 为什么必须 fsync + 留上一版（这是本项目最核心的数据文件）：
        以前只 `tmp.write_text(...)` 然后 `os.replace`。Windows 上 write_text 返回
        只代表数据进了**系统缓存**，掉电/蓝屏/任务管理器结束进程时，磁盘上完全可能
        是 0 字节或半截内容。而 `程序列表.json` 就是用户所有的分页和卡片 ——
        坏一次等于整套配置归零，且**没有任何上一版可回滚**
        （`backups/` 只覆盖删除/重定向，从不覆盖 save）。

        现在的顺序：
          1. 写同目录临时文件 → flush → fsync（真正落盘）
          2. 把**现有的**文件复制一份到 backups/（按分钟粒度去重，只留最近几份）
          3. os.replace 原子替换
        任何一步失败都不会破坏原文件。

        ⚠️ 临时文件名必须**每进程唯一**（带 pid），不能固定叫 `.tmp`：
           同时开两个 Zeray-CardDock 实例时（UAC 提权瞬间会有两个、或者用户手滑双击两次），
           两个进程会抢同一个 `程序列表.json.tmp` —— 实测直接抛
           `[WinError 32] 另一个程序正在使用此文件`，这次保存整个失败，
           而前端那边用户的操作已经在内存里生效了。
        """
        try:
            path = self._data_file(kind)
        except KeyError:
            return {"ok": False, "path": "", "bytes": 0, "message": f"未知数据类型：{kind}"}

        if not isinstance(payload, str):
            return {"ok": False, "path": "", "bytes": 0, "message": "数据必须是字符串"}

        # 先校验是不是合法 JSON：写进去一个坏 JSON 会让下次启动读不出来
        try:
            json.loads(payload)
        except json.JSONDecodeError as exc:
            return {"ok": False, "path": "", "bytes": 0, "message": f"JSON 格式错误：{exc}"}

        # 临时名带 pid + 线程 id：同进程内 pywebview 是多线程，跨进程还会多实例
        tmp = path.with_name(
            f"{path.name}.{os.getpid()}.{threading.get_ident()}.tmp"
        )
        try:
            with _PREFS_LOCK:
                with open(tmp, "w", encoding="utf-8", newline="\n") as f:
                    f.write(payload)
                    f.flush()
                    os.fsync(f.fileno())
                # 替换前留一份上一版。备份失败不阻止保存（宁可没备份也要存住新数据）
                self._snapshot_prev_data(path)
                removed = []
                if kind == "launchers" and path.is_file():
                    try:
                        removed = studio.removed_cards(json.loads(self._read_text_tolerant(path)[0]),json.loads(payload))
                    except Exception as exc:
                        log(f"[回收站] 无法计算本次删除记录：{exc}")
                # os.replace 在 Windows 上对「目标正被另一个进程读取」也可能抛
                # WinError 5/32。重试几次：另一个实例的读取窗口只有几毫秒，
                # 而这里放弃一次就等于用户这次改动没存住。
                last_exc = None
                for attempt in range(6):
                    try:
                        os.replace(tmp, path)  # 原子替换：磁盘上只有旧内容或新内容
                        last_exc = None
                        break
                    except OSError as exc:
                        last_exc = exc
                        time.sleep(0.05 * (attempt + 1))
                if last_exc is not None:
                    raise last_exc
                if removed:
                    try:
                        out = _user_backup_dir() / f"card-records-{time.time_ns()}.json"
                        out.write_text(json.dumps(removed, ensure_ascii=False),encoding="utf-8")
                    except OSError as exc:
                        log(f"[回收站] 未能写入删除记录：{exc}")
            size = path.stat().st_size
            return {"ok": True, "path": str(path), "bytes": size, "message": ""}
        except OSError as exc:
            log(f"[数据] 保存 {kind} 失败：{exc}")
            try:
                tmp.unlink(missing_ok=True)
            except OSError:
                pass
            return {"ok": False, "path": str(path), "bytes": 0, "message": f"写入失败：{exc}"}
        except Exception as exc:
            log(f"[数据] 保存 {kind} 异常：{exc}")
            try:
                tmp.unlink(missing_ok=True)
            except OSError:
                pass
            return {"ok": False, "path": str(path), "bytes": 0, "message": f"保存失败：{exc}"}

    def _snapshot_prev_data(self, path: Path) -> None:
        """把现有的数据文件复制一份到 backups/，防止写坏后彻底没救。

        命名 `程序列表.prev_20261202_1912.json`，按**分钟**粒度去重 ——
        用户拖主题色滑杆时一秒能触发好几次保存，不节流会把 backups/ 撑爆。
        """
        try:
            if not path.is_file() or path.stat().st_size <= 0:
                return
            bak_dir = _user_backup_dir()
            stem = path.stem
            suffix = path.suffix
            # 精确到秒：同分钟内连续两次保存（如多窗口/连续操作）也能各留一份上一版
            stamp = time.strftime("%Y%m%d_%H%M%S")
            target = bak_dir / f"{stem}.prev_{stamp}_{time.time_ns()}{suffix}"
            if not target.exists():
                shutil.copy2(path, target)
            self._trim_prev_data(bak_dir, stem, suffix)
        except (OSError, shutil.Error) as exc:
            # 备份失败绝不影响保存本身
            log(f"[数据] 上一版备份失败（不影响本次保存）：{exc}")

    def _trim_prev_data(self, bak_dir: Path, stem: str, suffix: str) -> None:
        """只保留最近 N 份上一版数据，旧的删掉。"""
        try:
            prefix = f"{stem}.prev_"
            olds = sorted(
                (p for p in bak_dir.iterdir()
                 if p.is_file() and p.name.startswith(prefix) and p.name.endswith(suffix)),
                key=lambda p: p.name,
                reverse=True,
            )
            for stale in olds[self._PREV_DATA_KEEP:]:
                try:
                    stale.unlink()
                except OSError:
                    pass
        except OSError:
            pass

    def data_status(self, kind: str) -> dict:
        """诊断一个数据文件的健康状态。

        为什么前端需要它
        ----------------
        前端必须能区分三种情况，否则「一次解析失败 = 整份配置被空数据覆盖」：
          ① 文件不存在      → 首次启动，用默认值，正常写盘
          ② 文件存在且健康  → 正常读写
          ③ 文件存在但读不出来（编码坏 / JSON 坏 / 0 字节）→ **禁止写回**，
             先把原文备份好、界面提示用户，由用户确认后才允许覆盖

        `load_app_data` 对前两种都返回空串/正常内容，前端无法自己分辨 ② 和 ③，
        所以单开这个方法。

        返回 {"ok","exists","bytes","healthy","quarantinePath","message"}
        """
        try:
            path = self._data_file(kind)
        except KeyError:
            return {"ok": False, "exists": False, "bytes": 0, "healthy": False,
                    "quarantinePath": "", "message": f"未知数据类型：{kind}"}

        if not path.is_file():
            # 不存在 = 首次启动，属于正常状态（healthy=True 表示"可以正常写盘"）
            return {"ok": True, "exists": False, "bytes": 0, "healthy": True,
                    "quarantinePath": "", "message": ""}

        try:
            size = path.stat().st_size
        except OSError as exc:
            return {"ok": False, "exists": True, "bytes": 0, "healthy": False,
                    "quarantinePath": "", "message": f"读取文件信息失败：{exc}"}

        # 0 字节：既不是"没有数据"也不是合法内容，是写坏了
        if size <= 0:
            q = self._quarantine_bad_data(path, kind, "文件是空的（0 字节）")
            return {"ok": True, "exists": True, "bytes": 0, "healthy": False,
                    "quarantinePath": q,
                    "message": f"{path.name} 是空文件（可能上次保存时断电或进程被结束）"}

        try:
            text, _enc = self._read_text_tolerant(path)
        except UnicodeDecodeError as exc:
            q = self._quarantine_bad_data(path, kind, "编码无法识别")
            return {"ok": True, "exists": True, "bytes": size, "healthy": False,
                    "quarantinePath": q,
                    "message": f"{path.name} 编码无法识别：{exc}"}
        except OSError as exc:
            return {"ok": False, "exists": True, "bytes": size, "healthy": False,
                    "quarantinePath": "", "message": f"读取失败：{exc}"}

        # ⚠️ 「内容全是空白」也等于坏了，不能只看 size<=0。
        #    实测：只有 BOM（3 字节）、或只剩几个空格/换行的文件，size 都不为 0，
        #    但里面没有任何 JSON —— 这就是写坏之后最典型的形态。
        #    以前只判 `size <= 0`，这种文件会被误判成 healthy=True，
        #    前端于是正常写盘，把用户原本还能抢救的数据彻底冲掉。
        if not text.strip():
            q = self._quarantine_bad_data(path, kind, "内容为空或只有空白字符")
            return {"ok": True, "exists": True, "bytes": size, "healthy": False,
                    "quarantinePath": q,
                    "message": f"{path.name} 里没有任何内容（可能上次保存时断电或进程被结束）"}

        if text.strip():
            try:
                json.loads(text)
            except json.JSONDecodeError as exc:
                q = self._quarantine_bad_data(path, kind, f"JSON 损坏：{exc}")
                return {"ok": True, "exists": True, "bytes": size, "healthy": False,
                        "quarantinePath": q,
                        "message": f"{path.name} 不是合法 JSON：{exc}"}

        return {"ok": True, "exists": True, "bytes": size, "healthy": True,
                "quarantinePath": "", "message": ""}

    def _backup_write_meta(self, dir_path: Path, meta: dict) -> bool:
        """把备份说明写进 backup.json。成功返回 True；失败返回 False，调用方绝不能再删源文件。"""
        try:
            (dir_path / "backup.json").write_text(
                json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8"
            )
            return True
        except (OSError, TypeError, ValueError) as exc:
            log(f"[备份] 写 meta 失败：{exc}")
            return False

    def backup_path(self, source: str, reason: str, label: str = "", archive: str = "none", cards=None) -> dict:
        """把 library 里的一个文件 / 目录备份走（删除、重定向之前调用）。

        返回 {"ok","id","dir","name","bytes","message","archive","archiveFormat","archiveBytes"}

        archive:
          "none"（默认）→ 直接 move 到 backups/（同卷重命名，最快）
          "zip" / "7z"  → 先在备份目录里生成压缩包，**压缩成功后才删源**

        为什么默认用 move 而不是 copy：backups/ 和 library/ 都在程序根目录下，
        **同一个卷** → move 是重命名，2GB 的游戏目录也是毫秒级。
        真拷一份 2GB 会让"删个卡片"变成等半分钟，用户肯定会以为程序卡死了。
        """
        try:
            raw = source.strip() if isinstance(source, str) else ""
            if not raw:
                return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0, "message": "路径无效"}
            src = _resolve_app_path(raw)
            if src is None:
                return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0, "message": "路径无效"}
            # restoreRel 用字面路径算：library 是 junction 时 src 已 resolve 到程序目录外，
            # _rel_to_app(src) 返回空串 → 还原时嵌套路径被扔回 library 根目录。
            try:
                literal_src = Path(raw)
                if not literal_src.is_absolute():
                    literal_src = APP_DIR / literal_src
                restore_rel = _rel_to_app(literal_src)
            except (OSError, ValueError):
                restore_rel = _rel_to_app(src)
            if not src.exists():
                return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0, "message": "源不存在"}
            try:
                lib = _user_library_dir().resolve()
            except OSError as exc:
                return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0, "message": f"库目录不可用：{exc}"}
            # 只备份 library 里的东西：备份用户电脑上别处的文件既不合理也没权限保证
            if lib not in src.parents and src != lib:
                return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0, "message": "只能备份程序目录里的副本"}
            if src == lib:
                return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0, "message": "不能备份整个 library"}

            # 目录名 = 时间戳，用户可以一眼看出是什么时候的。
            #
            # ⚠️ 每份备份都是**一个目录**，内容放在里面：
            #     backups/20261118_120000_tool.exe/tool.exe
            #     backups/20261118_120000_tool.exe/backup.json
            # 不能直接把文件挪成 backups/xxx.exe —— 那样它自己就是个文件，
            # backup.json 没地方放，list_backups（只扫目录）也会把它漏掉（踩过）。
            stamp = time.strftime("%Y%m%d_%H%M%S")
            base_id = f"{stamp}_{_safe_file_name(src.name)}"
            backup_root = _user_backup_dir()

            # ⚠️ 取名字 + 占位**必须是原子的**，不能「先 exists() 预检再 mkdir()」。
            #
            # 为什么（实测过的真 Bug）：
            #   exists() 和 mkdir() 之间夹着 `_path_size(src)`（递归 walk 整个目录），
            #   拷一个几千文件的游戏目录就是几十~几百毫秒，窗口非常宽。
            #   两个同名条目的 backup_path 并发跑时（前端删除多个条目用 Promise.all、
            #   或者用户双击「删除」）：
            #     A: exists(False) → _path_size(...) → mkdir 成功 → move 数据进 A
            #     B: exists(False) → _path_size(...) → mkdir 抛 FileExistsError
            #        → except 里 rmtree(dest_dir)  ← **删的是 A 的备份目录**
            #   A 的数据此刻已经不在 library 了，于是磁盘上彻底消失，
            #   而 A 的返回值还是 ok=True，前端照样提示「已备份」并把卡片删掉。
            #   → 用户原始文件永久丢失。
            #
            # 修法：循环 mkdir(exist_ok=False)，谁 mkdir 成功谁就拥有这个名字。
            # 失败就换 _2 / _3 重试。并且用 `claimed` 标记「这个目录确实是我建的」，
            # 只有 claimed 为真才允许 rmtree —— 绝不能删别人的目录。
            dest_dir = None
            claimed = False
            for i in range(1, 1000):
                cand = backup_root / (base_id if i == 1 else f"{base_id}_{i}")
                try:
                    cand.mkdir(parents=True, exist_ok=False)
                    dest_dir = cand
                    claimed = True
                    break
                except FileExistsError:
                    continue            # 别人占了，换下一个
                except OSError as exc:
                    # 盘满 / 权限：这时候还没建出目录，不能 rmtree 任何东西
                    log(f"[备份] 无法创建备份目录 {cand}：{exc}")
                    return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0,
                            "message": f"备份失败：{exc}"}

            if dest_dir is None or not claimed:
                return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0,
                        "message": "备份失败：同名备份太多，请先清理 backups/"}

            # 体积在**占位之后**再算：既不影响抢占名字，也不会白算一份
            size = _path_size(src)
            src_kind = "dir" if src.is_dir() else "file"

            # 用户开了「备份压缩」时走压缩分支：先出包，**成功之后才删源**
            fmt = archive.strip().lower() if isinstance(archive, str) else ""
            if fmt in ("zip", "7z"):
                tool = _archive_backend_for(fmt)
                if not tool.get("ok"):
                    if claimed:
                        shutil.rmtree(dest_dir, ignore_errors=True)
                    return {
                        "ok": False, "id": "", "dir": "", "name": "", "bytes": 0,
                        "message": (tool.get("message") or "没有找到可用的压缩工具")
                        + "，可以在 设置 → 高级 → 备份压缩 里点「安装第三方库」",
                    }

                inner_name = f"{_safe_file_name(src.name)}.{fmt}"
                inner = dest_dir / inner_name
                try:
                    log(f"[备份] 开始压缩 {src} -> {inner_name}")
                    _create_archive(src, inner, fmt, tool)
                    if not inner.is_file() or inner.stat().st_size <= 0:
                        raise OSError("压缩包没有生成成功")
                except Exception as exc:  # noqa: BLE001
                    log(f"[备份] 压缩失败 {src} -> {dest_dir}：{exc}")
                    if claimed:
                        shutil.rmtree(dest_dir, ignore_errors=True)
                    return {
                        "ok": False, "id": "", "dir": "", "name": "", "bytes": 0,
                        "message": f"压缩备份失败：{exc}（原文件没有动）",
                    }

                # ⚠️ 必须先把 backup.json 写好并确认成功，才能删源文件！
                #    以前先删源再写 meta，而 meta 写失败只记日志仍返回 ok=True，
                #    之后还原时找不到 backup.json，会把 .zip 压缩包原样当内容搬进 library。
                arc_bytes = inner.stat().st_size
                meta = {
                    "id": dest_dir.name,
                    "name": label or src.name,
                    "originalName": src.name,
                    "reason": reason,
                    "createdAt": int(time.time() * 1000),
                    "bytes": size,
                    "kind": src_kind,
                    "cards": cards or [],
                    "restoreRel": restore_rel,
                    "archive": True,
                    "archiveFormat": fmt,
                    "archiveName": inner_name,
                    "archiveBytes": arc_bytes,
                    "archiveTool": tool.get("label") or fmt,
                }
                try:
                    meta_ok = bool(self._backup_write_meta(dest_dir, meta))
                except Exception as exc:  # noqa: BLE001
                    log(f"[备份] 写 meta 异常：{exc}")
                    meta_ok = False
                if not meta_ok:
                    if claimed:
                        shutil.rmtree(dest_dir, ignore_errors=True)
                    return {
                        "ok": False, "id": "", "dir": "", "name": "", "bytes": 0,
                        "message": "备份说明文件（backup.json）写入失败，已中止备份并清理压缩包，原文件未动",
                    }

                # 压缩包与元数据都落盘后才删源。删失败只记日志并提示用户手动清理，
                # 备份本身是完整的，不能因为源被占用就把整份备份判成失败。
                src_removed = True
                try:
                    if src_kind == "dir":
                        shutil.rmtree(src)
                    else:
                        src.unlink()
                except OSError as exc:
                    src_removed = False
                    log(f"[备份] 已压缩但清理源失败（备份完整，可手动删）：{exc}")
                log(
                    f"[备份] 已压缩备份 {src} -> {inner}（原 {_human_bytes(size)} → "
                    f"{_human_bytes(arc_bytes)}，{tool.get('label') or fmt}，原因：{reason}）"
                )
                return {
                    "ok": True,
                    "id": dest_dir.name,
                    "dir": str(dest_dir),
                    "name": label or src.name,
                    "bytes": size,
                    "archive": True,
                    "archiveFormat": fmt,
                    "archiveBytes": arc_bytes,
                    "message": ""
                    if src_removed
                    else "压缩完成，但原文件没删掉（可能被占用），请手动清理",
                }

            try:
                # 内容统一落在备份目录里面（保留原名，还原时要用）
                #
                # ⚠️ 如果源文件**本身就叫 backup.json**（用户完全可能把任意文件
                #    复制进库再改名叫这个），原名落点会和下面的元数据文件撞车：
                #    先 move 成 backups/<id>/backup.json，紧接着 _backup_write_meta
                #    把同一个路径覆盖成元数据 → 用户文件内容永久丢失，
                #    还原时还会报「备份里没有内容」。
                #    所以撞名时改存成 `content`（无扩展名，不会和元数据混淆），
                #    元数据里记下原始文件名，还原时按它改回去。
                inner_name = src.name
                if inner_name.lower() == "backup.json":
                    inner_name = "content"
                inner = dest_dir / inner_name
                # 极端情况：改名后仍撞（比如原来就叫 content）继续加后缀
                n = 2
                while inner.exists() and inner_name != src.name:
                    inner_name = f"content_{n}"
                    inner = dest_dir / inner_name
                    n += 1
                # ⚠️ 用 _move_with_progress 而不是 shutil.move：
                #    library 被用户做成 junction 指向别的盘时（项目自己推荐的做法），
                #    move 会退化成真实的 copytree，几十 GB 且无任何进度反馈。
                # 普通移动备份同样先写好 backup.json 再搬源文件，避免源已搬走却无元数据可还原
                meta = {
                    "id": dest_dir.name,
                    "name": label or src.name,
                    "originalName": src.name,
                    "reason": reason,
                    "createdAt": int(time.time() * 1000),
                    "bytes": size,
                    "kind": src_kind,
                    "cards": cards or [],
                    "restoreRel": restore_rel,
                }
                try:
                    meta_ok = bool(self._backup_write_meta(dest_dir, meta))
                except Exception as exc:  # noqa: BLE001
                    log(f"[备份] 写 meta 异常：{exc}")
                    meta_ok = False
                if not meta_ok:
                    if claimed:
                        shutil.rmtree(dest_dir, ignore_errors=True)
                    return {
                        "ok": False, "id": "", "dir": "", "name": "", "bytes": 0,
                        "message": "备份说明文件（backup.json）写入失败，已中止备份，原文件未动",
                    }
                _move_with_progress(src, inner, label=f"备份 {src.name}")
            except (OSError, shutil.Error) as exc:
                log(f"[备份] 备份失败 {src} -> {dest_dir}：{exc}")
                # ⚠️ 只有 claimed 才能清理。claimed 为真 = 这个目录是我刚 mkdir
                #    出来的，里面只可能有我自己的半截数据，删它安全。
                #    （并发场景下如果这里误删，删的就是别人的完整备份 → 永久丢数据）
                if claimed:
                    shutil.rmtree(dest_dir, ignore_errors=True)
                return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0, "message": f"备份失败：{exc}"}
            log(f"[备份] 已备份 {src} -> {dest_dir}（{_human_bytes(size)}，原因：{reason}）")
            return {
                "ok": True,
                "id": dest_dir.name,
                "dir": str(dest_dir),
                "name": label or src.name,
                "bytes": size,
                "message": "",
            }
        except Exception as exc:
            log(f"[备份] 备份异常：{exc}")
            return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0, "message": f"备份失败：{exc}"}

    def list_backups(self) -> dict:
        """列出所有备份（设置 → 高级 里的备份面板用），新的在前。"""
        items: list[dict] = []
        try:
            root = _user_backup_dir()
            for child in root.iterdir():
                if not child.is_dir():
                    continue
                # 程序内部的隐藏备份（如背景防丢副本）不是用户备份：
                # 列出来只会让用户误删，删了背景就没有最后的还原源了。
                if child.name in _INTERNAL_BACKUP_DIRS:
                    continue
                meta: dict = {}
                meta_file = child / "backup.json"
                if meta_file.is_file():
                    try:
                        loaded = json.loads(meta_file.read_text(encoding="utf-8"))
                        if isinstance(loaded, dict):
                            meta = loaded
                    except (OSError, ValueError, UnicodeDecodeError):
                        meta = {}
                for key in ("createdAt", "bytes", "archiveBytes"):
                    if key in meta:
                        try:
                            meta[key] = int(meta[key])
                        except (TypeError, ValueError, OverflowError):
                            meta.pop(key)
                # 没 meta 的（用户手动塞进来的）也列出来，不要让它们凭空消失
                try:
                    size = _path_size(child)
                except OSError:
                    size = 0
                items.append(
                    {
                        "id": child.name,
                        "dir": str(child),
                        "name": str(meta.get("name") or child.name),
                        "originalName": str(meta.get("originalName") or ""),
                        "reason": str(meta.get("reason") or "未知"),
                        "createdAt": meta.get("createdAt")
                        or int(child.stat().st_mtime * 1000),
                        "bytes": meta.get("bytes", size),
                        "kind": str(meta.get("kind") or ("dir" if child.is_dir() else "file")),
                        "cards":meta.get("cards",[]),
                        "restoreRel": str(meta.get("restoreRel") or ""),
                        # 压缩备份：界面上显示「zip · 3.2 MB」，还原时后端会自动解压
                        "archive": bool(meta.get("archive")),
                        "archiveFormat": str(meta.get("archiveFormat") or ""),
                        "archiveBytes": meta.get("archiveBytes", 0),
                        "archiveTool": str(meta.get("archiveTool") or ""),
                    }
                )
        except OSError as exc:
            return {"ok": False, "items": [], "message": f"读取备份目录失败：{exc}"}
        items.sort(key=lambda x: x.get("createdAt", 0), reverse=True)
        return {"ok": True, "items": items, "message": ""}

    def restore_backup(self, backup_id: str) -> dict:
        """把一份备份放回 library（重定向 / 删除的反悔按钮）。

        备份结构是 `backups/<id>/<原文件或目录>`，所以还原要把**里面那个内容**
        挪回 library，而不是把整个备份目录挪进去（那样会套一层壳）。
        目标名已存在时加 (2) 后缀，不覆盖现有文件。
        """
        extract_dir: Path | None = None
        try:
            raw = backup_id.strip() if isinstance(backup_id, str) else ""
            if not raw or "/" in raw or "\\" in raw or raw in (".", ".."):
                return {"ok": False, "path": "", "message": "备份 id 无效"}
            # 背景防丢副本不是「可还原到 library 的备份」，从面板里还原它
            # 会把 png 挪进 library 并删掉空目录 —— 等于毁掉背景的还原源。
            if raw.lower() in {d.lower() for d in _INTERNAL_BACKUP_DIRS}:
                return {
                    "ok": False,
                    "path": "",
                    "message": "这是程序内部的背景备份，不能在备份面板里还原",
                }
            root = _user_backup_dir().resolve()
            src_dir = (root / raw).resolve()
            # 越界检查：只允许还原 backups/ 里面的东西。
            # ⚠️ 必须显式比 `== root`：`Path.parents` 不含自身，所以 `..` / `.`
            #    解析成 root 时 `root not in root.parents` 恰好为 True 挡住；
            #    但一旦有人改成 3.9+ 的 `is_relative_to`（语义**包含**自身），
            #    这一行就会对整个 backups 根目录放行 → rmtree 全部备份。
            if src_dir == root or root not in src_dir.parents:
                return {"ok": False, "path": "", "message": "备份 id 无效"}
            if not src_dir.is_dir():
                return {"ok": False, "path": "", "message": "备份不存在（可能已被删除）"}

            # 读 meta（还原记录 + 原名）
            meta: dict = {}
            meta_file = src_dir / "backup.json"
            if meta_file.is_file():
                try:
                    loaded = json.loads(meta_file.read_text(encoding="utf-8"))
                    if isinstance(loaded, dict):
                        meta = loaded
                except (OSError, ValueError, UnicodeDecodeError):
                    meta = {}
            restore_rel = str(meta.get("restoreRel") or "")
            original_name = str(meta.get("originalName") or "")

            # 压缩备份：备份目录里只有 backup.json + 一个压缩包，
            # 内容要先解到临时目录，再按普通备份的方式放回 library。
            archive_file: Path | None = None
            arc_fmt = str(meta.get("archiveFormat") or "")
            arc_name = str(meta.get("archiveName") or "")
            is_archive_backup = bool(meta.get("archive"))
            if not is_archive_backup and not original_name:
                # 有原名的普通备份可能本身就是 ZIP / 7z，必须原样还原。
                # 兼容旧版在元数据写失败后留下的坏备份（目录里没有有效 archive 记录、只剩一个
                # <原名>.zip/.7z）：自动识别为压缩备份解压还原，绝不把 .zip 当原程序搬进 library。
                try:
                    others = [p for p in src_dir.iterdir()
                              if p.name != "backup.json" and p.name != "__restore_tmp"]
                except OSError:
                    others = []
                if len(others) == 1 and others[0].is_file() and others[0].suffix.lower() in (".zip", ".7z"):
                    cand = others[0]
                    is_archive_backup = True
                    arc_fmt = cand.suffix.lstrip(".").lower()
                    arc_name = cand.name
                    if not original_name:
                        original_name = cand.name[: -len(cand.suffix)]
            if is_archive_backup:
                if not arc_fmt or not arc_name:
                    return {"ok": False, "path": "", "message": "备份信息不完整（缺少压缩格式）"}
                archive_file = src_dir / arc_name
                if not archive_file.is_file():
                    return {"ok": False, "path": "", "message": "压缩包不存在（可能已损坏）"}
                import tempfile

                extract_dir = Path(tempfile.mkdtemp(prefix="__restore_tmp_", dir=src_dir))
                try:
                    log(f"[备份] 开始解压 {arc_name}（{arc_fmt}）")
                    _extract_archive(archive_file, arc_fmt, extract_dir)
                except Exception as exc:  # noqa: BLE001
                    log(f"[备份] 解压失败 {archive_file}：{exc}")
                    return {"ok": False, "path": "", "message": f"解压失败：{exc}"}

            # 备份目录里除了 backup.json 的那一项就是内容。
            # 压缩备份的内容在解压临时目录里，那里没有元数据文件 ——
            # 不能跳过名为 backup.json 的条目：用户备份的原文件/目录本身就可能叫这个名字。
            content: Path | None = None
            try:
                scan_dir = extract_dir if extract_dir is not None else src_dir
                entries = [p for p in scan_dir.iterdir()
                           if extract_dir is not None or p.name != "backup.json"]
                if extract_dir is None and original_name:
                    expected = "content" if original_name.lower() == "backup.json" else original_name
                    content = next((p for p in entries if p.name == expected), None)
                elif len(entries) == 1:
                    content = entries[0]
                elif len(entries) > 1:
                    return {"ok": False, "path": "", "message": "备份内有多个条目，无法确定还原对象，已保留原备份"}
            except OSError as exc:
                return {"ok": False, "path": "", "message": f"读取备份失败：{exc}"}
            if content is None:
                return {"ok": False, "path": "", "message": "备份里没有内容（可能已损坏）"}

            lib = _user_library_dir()
            name = original_name or content.name

            # ⚠️ 优先按 meta 里记下的 `restoreRel` 还原到**原位**。
            #    「复制目录」进来的卡片存的是 `library\游戏\bin\game.exe` 这种
            #    嵌套相对路径；如果只按文件名扔回库根（library\game.exe），
            #    卡片原路径仍然不存在 → 界面继续描红失效，用户以为没还原成功
            #    （接口还返回 ok，更容易被误解）。
            #
            #    安全约束：restoreRel 必须是 library 内的相对路径，
            #    且不能有 `..` 之类的穿越，否则退回"放库根"。
            dest: Path | None = None
            if restore_rel:
                try:
                    rel_norm = restore_rel.replace("/", "\\").strip().lstrip("\\")
                    lib_name = lib.name + "\\"
                    if rel_norm.lower().startswith(lib_name.lower()):
                        rel_norm = rel_norm[len(lib_name):]
                    parts = [p for p in rel_norm.split("\\") if p and p != "."]
                    if parts and ".." not in parts:
                        target = lib.joinpath(*parts)
                        target.parent.mkdir(parents=True, exist_ok=True)
                        if not target.exists():
                            dest = target
                        else:
                            # 原位已有同名文件：加 (2) 后缀，不覆盖现有数据
                            dest = _unique_dest(target.parent, _safe_file_name(target.name))
                except (OSError, ValueError) as exc:
                    log(f"[备份] 还原路径解析失败，退回库根：{exc}")

            if dest is None:
                dest = _unique_dest(lib, _safe_file_name(name))

            try:
                _move_with_progress(content, dest, label=f"还原 {name}")
            except (OSError, shutil.Error) as exc:
                log(f"[备份] 还原失败 {content} -> {dest}：{exc}")
                return {"ok": False, "path": "", "message": f"还原失败：{exc}"}

            # 内容已经拿出来了，把空壳备份目录清掉（留着只会变成"空文件"的坏备份）
            #
            # ⚠️ 只有在目录**真的空了**（只剩已删掉的 backup.json）时才 rmdir。
            #    以前 rmdir 失败就 shutil.rmtree(ignore_errors=True) ——
            #    用户手动往备份目录里多放了一份文件时，那份会被静默删掉。
            try:
                meta_file.unlink(missing_ok=True)
                # 压缩备份：解压临时目录 + 压缩包本体一起清掉
                # （内容已经挪进 library 了，留着压缩包只会让备份面板里多一份"幽灵"）
                if extract_dir is not None:
                    shutil.rmtree(extract_dir, ignore_errors=True)
                    extract_dir = None
                if archive_file is not None:
                    archive_file.unlink(missing_ok=True)
                src_dir.rmdir()
            except OSError:
                # 还有别的条目留在里面：保留目录，并明确告诉用户
                try:
                    leftover = [p.name for p in src_dir.iterdir()]
                except OSError:
                    leftover = []
                if leftover:
                    log(f"[备份] {raw} 里还有未还原的条目，已保留：{leftover[:5]}")
                    return {
                        "ok": True,
                        "path": str(dest),
                        "rel": _rel_to_app(dest),
                        "restoreRel": restore_rel,
                        "message": f"已还原主体，备份目录里还有 {len(leftover)} 个条目未还原，已保留在 {src_dir}",
                    }

            log(f"[备份] 已还原 {raw} -> {dest}")
            return {
                "ok": True,
                "path": str(dest),
                "rel": _rel_to_app(dest),
                "restoreRel": restore_rel,
                "message": "",
            }
        except Exception as exc:
            log(f"[备份] 还原异常：{exc}")
            return {"ok": False, "path": "", "message": f"还原失败：{exc}"}
        finally:
            if extract_dir is not None:
                shutil.rmtree(extract_dir, ignore_errors=True)

    def delete_backups(self, backup_ids=None) -> dict:
        """删掉一份或多份备份（**不可恢复**，所以前端必须有二次确认）。"""
        if isinstance(backup_ids, str):
            backup_ids = [backup_ids]
        if not isinstance(backup_ids, list):
            return {"ok": False, "removed": [], "failed": [], "message": "参数必须是 id 数组"}

        try:
            root = _user_backup_dir().resolve()
        except OSError as exc:
            return {"ok": False, "removed": [], "failed": [], "message": f"备份目录不可用：{exc}"}

        removed: list[str] = []
        failed: list[dict] = []
        for raw in backup_ids:
            if not isinstance(raw, str) or not raw.strip():
                continue
            # 程序内部的隐藏备份（背景防丢副本）绝不允许从这里删：
            # 它不出现在面板里，但旧版本 / 手改数据仍可能把 id 传进来。
            if raw.strip().lower() in {d.lower() for d in _INTERNAL_BACKUP_DIRS}:
                failed.append(
                    {"id": raw, "message": "这是程序内部的背景备份，不能在备份面板里删除"}
                )
                continue
            try:
                target = (root / raw.strip()).resolve()
            except OSError:
                failed.append({"id": raw, "message": "路径无效"})
                continue
            # 越界检查同上：显式排除 root 自身
            if target == root or root not in target.parents:
                failed.append({"id": raw, "message": "越界"})
                continue
            try:
                if target.is_dir():
                    shutil.rmtree(target)
                elif target.exists():
                    target.unlink()
                removed.append(raw)
            except OSError as exc:
                failed.append({"id": raw, "message": str(exc)})
        if removed:
            log(f"[备份] 已删除 {len(removed)} 份备份")
        return {
            "ok": not failed,
            "removed": removed,
            "failed": failed,
            "message": f"{len(failed)} 份没删掉" if failed else "",
        }

    def archive_tools_status(self) -> dict:
        """当前能用哪些压缩格式、后端是什么。

        返回 {"ok","formats":[{"format","available","kind","tool","label","message"}],"message"}

        前端据此显示「已找到 7-Zip」「没有找到压缩工具 + 安装按钮」。
        注意：zip 永远可用（Python 标准库），只有 7z 需要系统工具或 py7zr。
        """
        seven = _find_7z_tool()
        formats = [
            {
                "format": "zip",
                "available": True,
                "kind": "builtin",
                "tool": "",
                "label": "Python 内置 zip",
                "message": "",
            },
            {
                "format": "7z",
                "available": bool(seven.get("ok")),
                "kind": str(seven.get("kind") or ""),
                "tool": str(seven.get("tool") or ""),
                "label": str(seven.get("label") or ""),
                "message": str(seven.get("message") or ""),
            },
        ]
        return {
            "ok": True,
            "formats": formats,
            "message": ""
            if seven.get("ok")
            else "系统里没有找到 7z 压缩工具（7-Zip / Bandizip），可以点下面的按钮安装第三方库。",
        }

    def install_archive_backend(self) -> dict:
        """安装 py7zr —— 没有系统压缩工具时的 7z 后端（pip install py7zr）。

        为什么不在启动时自动装：装包要联网、要几十秒，用户没开压缩功能时
        完全不需要它。做成显式按钮，装失败也能把 pip 的报错原文带回界面。
        """
        try:
            importlib.invalidate_caches()
            if importlib.util.find_spec("py7zr") is not None:
                return {"ok": True, "message": "py7zr 已经装好了，不用重复安装。"}
        except (ImportError, ValueError):
            pass

        exe = sys.executable or ""
        if not exe:
            return {"ok": False, "message": "拿不到当前 Python 解释器路径，无法自动安装。"}
        # 打包成 exe 时 sys.executable 是程序自己：拿它跑 `-m pip` 只会再启动一个
        # 本程序（还会卡住等待），绝不能这么干。
        if getattr(sys, "frozen", False):
            return {
                "ok": False,
                "message": "当前是打包版，无法自动安装 Python 库。请手动安装 7-Zip 或 Bandizip，程序会自动识别它们。",
            }
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
        try:
            log("[备份] 开始安装 py7zr（7z 压缩后端）")
            proc = subprocess.run(
                [exe, "-m", "pip", "install", "--upgrade", "py7zr"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=420,
                creationflags=flags,
            )
        except (OSError, subprocess.SubprocessError) as exc:
            return {"ok": False, "message": f"安装失败：{exc}"}

        output = (proc.stdout or "") + "\n" + (proc.stderr or "")
        tail = "\n".join([ln for ln in output.strip().splitlines() if ln.strip()][-6:])
        if proc.returncode != 0:
            log(f"[备份] py7zr 安装失败：{tail}")
            return {"ok": False, "message": tail or f"pip 返回 {proc.returncode}"}

        try:
            importlib.invalidate_caches()
            installed = importlib.util.find_spec("py7zr") is not None
        except (ImportError, ValueError):
            installed = False
        if not installed:
            return {"ok": False, "message": tail or "安装命令执行完了，但没能导入 py7zr。"}
        log("[备份] py7zr 安装完成")
        return {"ok": True, "message": "安装完成，7z 格式现在可以用了。"}

    def check_disk_space(self, target_dir: str, need_bytes: int) -> dict:
        """复制前检查磁盘够不够（用户明确要求：拷 2GB 游戏前先看空间）。

        返回 {"ok","enough","free","need","message"}
        ok=False 表示检查本身失败（比如路径读不到），此时**不阻止**复制 ——
        宁可让复制自己报错，也不要因为检查不了就拦住用户。
        """
        try:
            raw = target_dir.strip() if isinstance(target_dir, str) else ""
            target = Path(raw) if raw else _user_library_dir()
            if not target.is_absolute():
                target = APP_DIR / target
            # 取最近的、真实存在的父目录（目标可能还没建）
            probe = target
            for _ in range(40):
                if probe.exists():
                    break
                parent = probe.parent
                if parent == probe:
                    break
                probe = parent
            free = _free_bytes(probe)
            need = int(need_bytes) if isinstance(need_bytes, (int, float)) else 0
            if free < 0:
                return {
                    "ok": False,
                    "enough": True,
                    "free": -1,
                    "need": need,
                    "message": "无法读取磁盘剩余空间（不影响复制，继续即可）",
                }
            enough = free >= need
            return {
                "ok": True,
                "enough": enough,
                "free": free,
                "need": need,
                "message": ""
                if enough
                else f"磁盘空间不足：需要 {_human_bytes(need)}，{probe.anchor or '目标盘'} 只剩 {_human_bytes(free)}",
            }
        except Exception as exc:
            return {
                "ok": False,
                "enough": True,
                "free": -1,
                "need": 0,
                "message": f"检查磁盘失败：{exc}",
            }

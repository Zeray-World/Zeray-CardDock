"""
目录扫描与刷新同步
==================

给启动器的「导入」和「刷新」两个功能提供后端能力：

  scan_dir()       扫一个目录，返回里面有什么（文件/子目录、大小、修改时间），
                   并递归统计「如果全展开会有多少张卡片」—— 用来在导入前
                   告诉用户数量，避免手滑生成上万个卡片。
  diff_dir()       对比「分页里现有卡片」和「目录当前实际内容」，算出要新增
                   哪些、要移除哪些。刷新就是拿这个结果去改数据。

设计要点（都是踩过或想清楚才这么定的）
--------------------------------------
1. **只读不写**：本模块只负责「看」，不删任何用户文件、不改任何卡片数据。
   真正的数据增删由前端决定（前端才有「用户删过的卡片」这类记忆）。

2. **扫描有上限**：目录套目录 10 层、每层几百个的情况真实存在。
   遍历时必须设上限（默认最多 20000 项、深度 12 层），否则 IO 会卡死
   界面。超限时返回 truncated=True，让前端提示用户「内容太多」。

3. **区分「一个都没有」和「读不了」**：权限不足的目录返回 error，
   不是返回空列表 —— 空列表会让前端以为「目录被清空了」然后删光卡片。

4. **快捷方式不参与刷新**：.lnk 指向别处，目录里 .lnk 本身没变就不该动它。
   这个判断放在 is_skippable()，前端和后端都用同一套规则。
"""

from __future__ import annotations

import logging
import os
import stat
import time
from pathlib import Path

# 独立 logger：本模块不反向 import main（避免循环依赖）。
# 只是留痕，不影响功能 —— 权限问题发生时能在日志里查到是哪个目录。
_logger = logging.getLogger("zerayui.reflect")

# ── 扫描上限（防止目录套目录把界面拖死）────────────────────────────

MAX_ENTRIES = 20000      # 一次扫描最多处理多少条目
MAX_DEPTH = 12           # 最多往下钻几层
MAX_SECONDS = 8.0        # 一次扫描最多花多少秒（硬超时，防止网络盘卡住）

# 这些扩展名「不参与刷新」：快捷方式指向别处，本身没有内容会变；
# 系统缓存文件/临时文件也不该变成卡片。
SKIP_EXTS = {
    ".lnk", ".url", ".tmp", ".temp", ".crdownload", ".part", ".partial",
    ".lock", ".db-shm", ".db-wal",
}
SKIP_NAMES = {"desktop.ini", "thumbs.db", ".ds_store", "iconcache.db"}
# 以这些开头的文件是系统/编辑器垃圾（~$xxx.docx 这类 Office 锁文件）
SKIP_PREFIXES = ("~$", ".~", "~")


def is_skippable(name: str) -> bool:
    """
    这个文件名该不该在扫描/刷新时跳过。

    规则集中在这里，前端也有同样一份（launchers.ts 的 isSkippableEntry），
    两边必须一致，否则「后端说没变、前端说变了」会反复刷新。
    """
    lower = name.lower()
    if lower in SKIP_NAMES:
        return True
    if lower.startswith(SKIP_PREFIXES):
        return True
    ext = os.path.splitext(lower)[1]
    return ext in SKIP_EXTS


def _entry_info(p: Path) -> dict:
    """
    读一个条目的信息。读不到就返回最小信息（不抛异常）。

    返回：{name, path, isDir, size, mtime, ext}
    mtime 用秒级整数即可（前端只用来排序/判断变化，不需要纳秒精度）
    """
    info = {
        "name": p.name,
        "path": str(p),
        "isDir": False,
        "size": 0,
        "mtime": 0,
        "ext": "",
    }
    try:
        st = p.stat()
        info["isDir"] = stat.S_ISDIR(st.st_mode)
        info["size"] = 0 if info["isDir"] else int(st.st_size)
        info["mtime"] = int(st.st_mtime)
        info["ext"] = "" if info["isDir"] else p.suffix.lower()
    except OSError as exc:
        # 记录原始异常：stat 失败的目录若按默认 isDir=False 往下走会被当成文件、不递归子目录，
        # 导致子目录下所有已有卡误判 removed（diff_dir 会拦截 _stat_error 并作废 removed）。
        info["_stat_error"] = exc
    return info


def _count_descendants(root: Path, depth_left: int, budget: dict) -> dict:
    """
    递归统计 root 下面一共有多少文件 / 多少目录。

    budget 是共享的计数器（dict 里放 count / files / dirs / start / truncated），
    这样多个分支共用同一个上限，不会各算各的把总量放大。

    ⚠️ 深度用完时必须标记 truncated=True：
    否则调用方看到的是一个"完整"的偏小数字，导入向导就会显示
    「会建 23 张卡」而实际有一百多张 —— 数量保护和提示全部失真。
    """
    result = {"files": 0, "dirs": 0, "truncated": False}
    if depth_left <= 0:
        # ⚠️ 深度用完：还有内容没数完吗？**要看一眼才知道**。
        # 以前无条件 truncated=True，导致「恰好到 MAX_DEPTH 且最内层是空目录」时
        # 误报「内容太多，统计已截断」，导入向导显示的数字也没意义。
        # 这里只探一下这一层有没有东西：有 → 真的数不全；空 → 其实数完了。
        try:
            with os.scandir(root) as it:
                for entry in it:
                    if is_skippable(entry.name):
                        continue
                    # 只要发现一个真实条目，就说明确实还有没数到的内容
                    result["truncated"] = True
                    break
        except OSError:
            # 读不了这个目录，也当作数不全（保守，避免给用户偏小的数字）
            result["truncated"] = True
        return result

    try:
        with os.scandir(root) as it:
            for entry in it:
                if budget["count"] >= MAX_ENTRIES:
                    budget["truncated"] = True
                    result["truncated"] = True
                    return result
                if time.time() - budget["start"] > MAX_SECONDS:
                    budget["truncated"] = True
                    result["truncated"] = True
                    return result

                budget["count"] += 1
                if is_skippable(entry.name):
                    continue

                try:
                    if entry.is_dir(follow_symlinks=False):
                        result["dirs"] += 1
                        sub = _count_descendants(Path(entry.path), depth_left - 1, budget)
                        result["files"] += sub["files"]
                        result["dirs"] += sub["dirs"]
                        result["truncated"] = result["truncated"] or sub["truncated"]
                    elif entry.is_file(follow_symlinks=False):
                        result["files"] += 1
                except OSError:
                    result["truncated"] = True
                    continue
    except OSError:
        # 读不了这个目录也当作数不全，绝不返回偏小数字还标 truncated=False
        result["truncated"] = True

    return result


def _has_real_entries(d: Path) -> bool:
    """这个目录里有没有「真实条目」（跳过 .lnk / desktop.ini 这类我们本来就不扫的）。

    用来区分两种「深度用完」：
      有东西  → 真的没扫全，标 truncated
      空的    → 其实已经数全了，不该标 truncated

    ⚠️ 为什么需要它：`diff_dir` 在「恰好撞到 MAX_DEPTH、而最深层是空目录」时
    曾无条件标 truncated=True，前端 `canRemove = !truncated` 因此永久跳过删卡 ——
    用户在磁盘上删了文件，卡片永远不消失，每次刷新还弹「目录内容太多」这句假话。
    `_count_descendants` 早就有同样的探法，这里保持一致。

    读不了目录时返回 True（保守：宁可标截断也别误删卡片）。
    """
    try:
        with os.scandir(d) as it:
            for entry in it:
                if is_skippable(entry.name):
                    continue
                return True
    except OSError:
        return True
    return False


def scan_dir(path: str, include_descendants: bool = True) -> dict:
    """
    扫描一个目录，返回它的直接子项 + 递归统计。

    参数
    ----
    path : 目录绝对路径
    include_descendants : 是否递归统计子孙数量（算「全展开要多少张卡」用）。
                          目录很大时会慢，所以给了 MAX_SECONDS 硬上限。

    返回
    ----
    {
      "ok": bool,
      "path": str,
      "name": str,
      "entries": [ {name, path, isDir, size, mtime, ext}, ... ],  # 直接子项
      "fileCount": int,      # 直接子项里的文件数
      "dirCount": int,       # 直接子项里的目录数
      "totalFiles": int,     # 递归：所有文件数
      "totalDirs": int,      # 递归：所有目录数
      "totalCards": int,     # 递归全展开一共会有多少张卡片（文件+目录）
      "truncated": bool,     # 是否因为上限而截断（结果不完整）
      "message": str,
    }
    """
    empty = {
        "ok": False, "path": "", "name": "", "entries": [],
        "fileCount": 0, "dirCount": 0,
        "totalFiles": 0, "totalDirs": 0, "totalCards": 0,
        "truncated": False, "message": "",
    }

    raw = (path or "").strip() if isinstance(path, str) else ""
    if not raw:
        return {**empty, "message": "路径为空"}

    try:
        root = Path(raw)
    except (TypeError, ValueError):
        return {**empty, "message": "路径无效"}

    if not root.is_dir():
        return {**empty, "message": "不是有效的文件夹"}

    try:
        root = root.resolve()
    except OSError:
        return {**empty, "message": "无法解析路径"}

    entries: list[dict] = []
    file_count = 0
    dir_count = 0
    truncated = False

    try:
        with os.scandir(root) as it:
            for entry in it:
                if len(entries) >= MAX_ENTRIES:
                    truncated = True
                    break
                if is_skippable(entry.name):
                    continue
                info = _entry_info(Path(entry.path))
                entries.append(info)
                if info["isDir"]:
                    dir_count += 1
                else:
                    file_count += 1
    except PermissionError:
        # 权限不足 ≠ 空目录。必须明确报错，否则前端会以为「东西被删光了」
        return {**empty, "message": "没有权限读取这个文件夹", "path": str(root),
                "name": root.name}
    except OSError as exc:
        return {**empty, "message": f"读取失败：{exc}", "path": str(root),
                "name": root.name}

    # 子项排序：目录在前、名字自然序（让界面显示稳定，不受文件系统枚举顺序影响）
    entries.sort(key=lambda e: (0 if e["isDir"] else 1, e["name"].lower()))

    total_files = file_count
    total_dirs = dir_count
    if include_descendants:
        budget = {"count": len(entries), "start": time.time(), "truncated": False}
        for e in entries:
            if not e["isDir"]:
                continue
            sub = _count_descendants(Path(e["path"]), MAX_DEPTH - 1, budget)
            total_files += sub["files"]
            total_dirs += sub["dirs"]
            if sub["truncated"]:
                truncated = True
        if budget["truncated"]:
            truncated = True

    return {
        "ok": True,
        "path": str(root),
        "name": root.name,
        "entries": entries,
        "fileCount": file_count,
        "dirCount": dir_count,
        "totalFiles": total_files,
        "totalDirs": total_dirs,
        # 全展开 = 每个文件一张卡 + 每个目录一张卡（文件夹卡片）
        "totalCards": total_files + total_dirs,
        "truncated": truncated,
        "message": "",
    }


def _norm(p: str) -> str:
    """路径归一化（Windows 不分大小写，正反斜杠也等价）。"""
    return os.path.normcase(os.path.normpath(str(p or ""))).replace("/", "\\")


def diff_dir(path: str, existing: list[str], depth: int = 1) -> dict:
    """
    对比「目录当前实际内容」和「分页里已有的卡片路径」。

    参数
    ----
    path : 要对比的目录
    existing : 分页里现有卡片的路径列表（会自动归一化后比较）
    depth : 往下看几层。
            1 = 只看直接子项（导入时选「平铺文件」就是这个模式）
            2 = 看子目录及其内容（选「每个子目录各一张卡」）
            0 = 无限递归（选「递归全展开」）

    返回
    ----
    {
      "ok": bool,
      "added":  [ {name, path, isDir, size, mtime, rel}, ... ],  # 目录里有、卡片里没有
      "removed": [ str, ... ],                                   # 卡片里有、目录里没有的路径
      "unchanged": int,
      "truncated": bool,
      "message": str,
    }
    """
    empty = {"ok": False, "added": [], "removed": [], "unchanged": 0,
             "truncated": False, "message": ""}

    raw = (path or "").strip() if isinstance(path, str) else ""
    if not raw:
        return {**empty, "message": "路径为空"}

    try:
        root = Path(raw)
    except (TypeError, ValueError):
        return {**empty, "message": "路径无效"}

    if not root.is_dir():
        return {**empty, "message": "源目录不存在（可能被移动或删除了）"}

    try:
        root = root.resolve()
    except OSError:
        return {**empty, "message": "无法解析路径"}

    # 现有卡片路径归一化表：path -> 原样路径（用于返回 removed）
    existing_norm: dict[str, str] = {}
    for e in existing or []:
        if isinstance(e, str) and e.strip():
            existing_norm[_norm(e)] = e

    current: dict[str, dict] = {}
    truncated = False
    # 读不了的目录（路径 + 异常）。按用户要求「区分异常类型」：
    #   权限问题 → 整轮结果不可信，调用方不能拿 removed 去删卡
    #   其它 OSError（断线/超时）→ 同样跳过删除，但提示文案不同
    unreadable: list[tuple[str, OSError]] = []
    # depth=0 表示「无限递归」，实际用 MAX_DEPTH 兜底；
    # depth>=1 表示「用户就只要这么多层」，是**设计范围**而不是截断。
    unlimited_depth = depth == 0
    depth_left = MAX_DEPTH if unlimited_depth else max(1, depth)
    budget = {"count": 0, "start": time.time(), "truncated": False}

    def walk(d: Path, level: int) -> None:
        nonlocal truncated
        if budget["count"] >= MAX_ENTRIES or time.time() - budget["start"] > MAX_SECONDS:
            truncated = True
            budget["truncated"] = True
            return
        try:
            with os.scandir(d) as it:
                for entry in it:
                    if budget["count"] >= MAX_ENTRIES:
                        truncated = True
                        return
                    if time.time() - budget["start"] > MAX_SECONDS:
                        truncated = True
                        return
                    if is_skippable(entry.name):
                        continue
                    budget["count"] += 1
                    info = _entry_info(Path(entry.path))
                    stat_err = info.pop("_stat_error", None)
                    if stat_err is not None:
                        # stat 失败的条目可能是子目录（权限拒读属性等），没扫进去就不能删它下面的卡：
                        # 走与 scandir 失败一致的「数据不可信」通道，清空 removed 并标截断。
                        unreadable.append((str(entry.path), stat_err))
                        truncated = True
                        budget["truncated"] = True
                        continue
                    try:
                        info["rel"] = str(Path(entry.path).relative_to(root))
                    except ValueError:
                        info["rel"] = entry.name
                    current[_norm(entry.path)] = info
                    if info["isDir"]:
                        if level > 1:
                            walk(Path(entry.path), level - 1)
                        elif unlimited_depth:
                            # ⚠️ 只有「无限递归模式撞到 MAX_DEPTH」才算真截断：
                            # 用户要的是全展开，但我们没法再往下，名单确实不完整。
                            #
                            # 但要**探一眼**这个目录里到底有没有东西：
                            # 恰好 12 层嵌套、最深层是空目录时，其实内容已经数全了，
                            # 无条件标记 truncated 会让前端永久跳过删卡
                            # （每次刷新都不删，还弹「目录内容太多，已跳过删除」）。
                            # 和 _count_descendants 里的同类修法保持一致。
                            if _has_real_entries(Path(entry.path)):
                                truncated = True
                        # ⚠️ 非无限递归（depth>=1）走到边界**不标记 truncated**：
                        # 那是用户选的扫描范围（files=1层 / folders=2层），
                        # 名单在「这个范围」内是完整的。
                        #
                        # 这里曾经无条件 truncated=True，后果很严重：
                        # 只要被导入的文件夹里存在**任意一个子文件夹**，
                        # depth=1 模式每次刷新都 truncated=True →
                        # 前端 (sync-engine) 认为"扫不全"而**永久跳过删除** →
                        # 用户在磁盘上删了文件，卡片永远不消失，
                        # 还每次弹「目录内容太多，已跳过删除」。
                        # 实测：3 个文件 + 1 个空文件夹就会触发。
        except OSError as exc:
            # ⚠️ 读不了某个目录，**绝不能**当成「这个目录空了」。
            #
            # 这是本文件第 3 条设计原则在**子目录**上的落地点，以前只做在根目录
            # （scan_dir 的 except 会返回 error），walk() 里却是静默 return ——
            # 后果：该子目录下的条目一条都不进 current → 全部落进 removed，
            # 而 truncated 还是 False → 前端 sync-engine 的 `canRemove = !truncated`
            # 判真 → **把这一整批卡片从 程序列表.json 删掉**。
            # 文件在磁盘上完好，卡片却没了（用户自定义的名字/图标/排序一起丢）。
            #
            # 修法按用户选择「区分异常类型」处理：
            #   - PermissionError（ACL / 提权创建的目录 / 占用）：
            #     这是**稳定存在**的状态，重试也不会好。标记 truncated 会让
            #     这个分页永远不删卡（用户会以为"磁盘上删了卡片不消失"）。
            #     所以走「数据不可信」这条路 → 让调用方整轮不删。
            #   - 其它 OSError（网络盘断开、移动盘拔出、超时）：
            #     多半是暂时性的，标记 truncated 让本次跳过删除，下次好了再说。
            #
            # 两种都**必须**让 removed 结果作废，区别只在于给用户什么提示。
            unreadable.append((str(d), exc))
            truncated = True
            budget["truncated"] = True

    walk(root, depth_left)

    added = [v for k, v in current.items() if k not in existing_norm]
    # removed 里要排除「扫描阶段被主动跳过的类型」（.lnk / desktop.ini / 临时文件）。
    # 理由：这些文件明明还在目录里，只是我们不扫它们；如果当成 removed 返回，
    # 前端会以为「目录里没了」→ 每刷新一次就把所有快捷方式卡片删光（实测踩到）。
    removed = [
        v for k, v in existing_norm.items()
        if k not in current and not is_skippable(os.path.basename(v))
    ]
    unchanged = len(current) - len(added)

    # 新增项排序：目录在前、名字自然序（和 scan_dir 一致，界面看着稳定）
    added.sort(key=lambda e: (0 if e["isDir"] else 1, e["name"].lower()))

    # 有读不了的目录时，removed 结果**不可信**（那些条目可能只是没扫到）。
    # 按用户要求区分异常类型给不同提示：
    #   - 权限问题：这是稳定状态，重试也没用 → 明确告诉用户，让他处理权限
    #   - 其它（断线/超时）：多半暂时 → 提示稍后再试
    #
    # ⚠️ 即使 truncated 已经为 True，这里也要把 removed 清空 —— 不能指望
    #    前端「看到 truncated 就不删」，因为前端还可能在别处用这个数组。
    #    后端直接给一个空 removed 才是最安全的契约。
    read_error = ""
    if unreadable:
        perm = [p for p, e in unreadable if isinstance(e, PermissionError)]
        other = [p for p, e in unreadable if not isinstance(e, PermissionError)]
        removed = []
        if perm and not other:
            read_error = (
                f"有 {len(perm)} 个子目录没有读取权限，本次不删除任何卡片"
                f"（避免误删）。可以给这个目录加读权限，或用管理员身份运行。"
            )
        elif other and not perm:
            read_error = (
                f"有 {len(other)} 个子目录这次读不了（网络盘/移动盘可能断开了），"
                f"本次不删除任何卡片。稍后可以再刷新一次。"
            )
        else:
            read_error = (
                f"有 {len(unreadable)} 个子目录读不了（{len(perm)} 个权限不足、"
                f"{len(other)} 个暂时读取失败），本次不删除任何卡片。"
            )
        # reflect.py 是独立模块（不反向 import main，避免循环依赖），
        # 所以这里不能调 main.log()。用标准 logging 留痕，main.py 里配了
        # 根 logger 的话会一起进 main.log；没配也不影响功能。
        _logger.warning(
            "[目录] diff_dir 有目录读不了，已作废 removed：%s",
            "；".join(f"{p}（{e}）" for p, e in unreadable[:5]),
        )

    return {
        "ok": True,
        "added": added,
        "removed": removed,
        "unchanged": unchanged,
        "truncated": truncated or budget["truncated"],
        # 有目录读不了时，前端必须把它当成「数据不可信」：
        # ok 仍然为 True（目录本身是好的，能扫的部分也有用），
        # 但 unreadable=True + removed 已清空，前端据此决定是否提示。
        "unreadable": bool(unreadable),
        "message": read_error,
    }


def path_stats(paths: list[str]) -> dict:
    """
    批量查路径状态（体积、是否存在、是文件还是目录）。

    刷新时要用它给新卡片补 size（排序「按大小」需要），
    也用来发现「卡片指向的东西已经没了」。
    """
    if paths is None:
        return {"ok": True, "items": {}, "count": 0}
    if not isinstance(paths, (list, tuple)):
        raise ValueError("paths 必须是路径字符串列表")
    items: dict[str, dict] = {}
    for raw in paths:
        if not isinstance(raw, str) or not raw.strip():
            continue
        p = Path(raw)
        try:
            if not p.exists():
                items[raw] = {"exists": False, "isDir": False, "size": 0, "mtime": 0}
                continue
            st = p.stat()
            is_dir = stat.S_ISDIR(st.st_mode)
            size = 0
            # 目录体积没算完时置 True：调用方（sync-engine）拿到的是偏小的
            # 随机值，不能拿它覆盖卡片上已有的体积 —— 否则「按大小排序」
            # 会来回跳，每次刷新数字都不一样（实测 node_modules 差 400MB）。
            partial = False
            if is_dir:
                # 目录体积要递归算，但不能太慢：给个 3 秒上限
                total = 0
                start = time.time()
                try:
                    for r, _ds, fs in os.walk(p):
                        if time.time() - start > 3.0:
                            partial = True
                            break
                        for f in fs:
                            try:
                                total += (Path(r) / f).stat().st_size
                            except OSError:
                                continue
                except OSError:
                    partial = True
                size = total
            else:
                size = int(st.st_size)
            items[raw] = {
                "exists": True,
                "isDir": is_dir,
                "size": size,
                "mtime": int(st.st_mtime),
                # size 是否是"没算完的偏小值"
                "partial": partial,
            }
        except OSError:
            items[raw] = {"exists": False, "isDir": False, "size": 0, "mtime": 0}
    return {"ok": True, "items": items, "count": len(items)}


# 供 main.py 判断是否可用（模块级即可，无外部依赖）
def available() -> bool:
    return True


if __name__ == "__main__":
    import json
    import sys

    if len(sys.argv) < 2:
        print("用法: python reflect.py <目录路径>")
        raise SystemExit(1)

    r = scan_dir(sys.argv[1])
    # 只打印摘要，别把上千条 entries 全打出来
    summary = {k: v for k, v in r.items() if k != "entries"}
    summary["entries_sample"] = r.get("entries", [])[:5]
    print(json.dumps(summary, ensure_ascii=False, indent=2))

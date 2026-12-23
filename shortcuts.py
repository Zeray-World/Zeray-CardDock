"""
Windows 快捷方式解析（.lnk → 真正指向的目标）
================================================

用户需求（原话）：
    「如果拷进来一份快捷方式，那么启动的时候就不要用快捷方式的路径，
      而是直接把快捷方式展开，找到快捷方式真正代表的路径，然后再启动那个。」

为什么不能只写一句 `os.startfile("x.lnk")`
------------------------------------------
`.lnk` 是一条「指向别处的链接」，它自己不是程序：

  · 卡片里存 lnk 路径 → 换台电脑、原程序改名/挪位置，lnk 就成了死链，
    界面却还是一张"看起来正常"的卡片，点下去报的是一句系统级错误码；
  · 「在文件夹中打开」「抽图标」「复制进 library」「判断是否失效」这些
    全都不能用 lnk 自身的信息（lnk 自己永远存在、体积只有 1KB、
    图标也不一定是原程序的）。

所以本项目统一做法：**凡是拿到 .lnk，先展开成它真正指向的东西再往下做。**

解析实现（两级，互为兜底）
--------------------------
1. **纯 Python 解析 MS-SHLLINK 二进制**（首选）
   不装任何依赖、不弹窗、不启动子进程，毫秒级，离线可用。
   按 [MS-SHLLINK] 逐字段读：
     ShellLinkHeader(76B) → LinkTargetIDList → LinkInfo → StringData → ExtraData
   目标路径的来源优先级（从可靠到兜底）：
     LinkInfo(LocalBasePath + CommonPathSuffix，Unicode 优先)
     → EnvironmentVariableDataBlock（带 %SystemRoot% 这类环境变量）
     → RelativePath（相对 lnk 自身所在目录解析）
     → LinkTargetIDList（逐级拼 ShellItem 名字）
2. **PowerShell + WScript.Shell**（兜底）
   只有上面完全拿不到目标、或拿到的目标不存在时才用 —— 这条要起子进程，
   约 300ms，所以**绝不能**放在每次点击的必经路径上。

⚠️ 只做"解析"，不改任何文件：本模块所有函数都是只读的。
   真要写 lnk 得用 COM，这里刻意不做（不需要，且改用户 lnk 风险高）。

兼容性
------
· 非 Windows 上 `resolve()` 直接返回 is_shortcut=False，调用方按原逻辑走；
· 任何异常都不外抛：解析失败返回 ok=False + message，调用方降级用原路径启动。
"""

from __future__ import annotations

import os
import struct
import subprocess
import threading
from pathlib import Path

__all__ = [
    "is_shortcut",
    "parse_raw",
    "resolve",
    "clear_cache",
]


_IS_WINDOWS = os.name == "nt"

# resolve() 的进程内缓存：lnk 解析结果按「路径 + 大小 + mtime」记一份。
# 存在的唯一理由：兜底那条 PowerShell 是 300ms 级，批量接口一次问几百个路径
# 时不能每个死链都起一个子进程。文件一改（mtime 变）键就变，自然失效。
_RESOLVE_CACHE: dict[str, dict] = {}
_RESOLVE_CACHE_LOCK = threading.Lock()


def clear_cache() -> int:
    """清空解析缓存，返回清掉的条数（改过 lnk / 排查问题时用）。"""
    with _RESOLVE_CACHE_LOCK:
        n = len(_RESOLVE_CACHE)
        _RESOLVE_CACHE.clear()
    return n

# ShellLinkHeader 里的 LinkCLSID：00021401-0000-0000-C000-000000000046
_LINK_CLSID = bytes.fromhex("0114020000000000c000000000000046")

# ---- LinkFlags（MS-SHLLINK 2.1.1）----
_F_IDLIST = 0x00000001        # 有 LinkTargetIDList
_F_LINKINFO = 0x00000002      # 有 LinkInfo
_F_NAME = 0x00000004          # 有 NAME_STRING（描述）
_F_RELPATH = 0x00000008       # 有 RELATIVE_PATH
_F_WORKDIR = 0x00000010       # 有 WORKING_DIR
_F_ARGS = 0x00000020          # 有 COMMAND_LINE_ARGUMENTS
_F_ICON = 0x00000040          # 有 ICON_LOCATION
_F_UNICODE = 0x00000080       # StringData 是 UTF-16LE
_F_FORCE_NO_LINKINFO = 0x00000100
_F_RUN_AS_USER = 0x00002000   # 快捷方式勾了「以管理员身份运行」

# LinkInfo 里的 VolumeIDAndLocalBasePath / CommonNetworkRelativeLinkAndPathSuffix
_LI_LOCAL = 0x00000001
_LI_NETWORK = 0x00000002

# ExtraData 里「目标 = 环境变量 + 路径」的块
_SIG_ENVIRONMENT = 0xA0000001


# ── 小工具：按偏移读定长 / 变长字段 ────────────────────────────────


def _u16(buf: bytes, off: int) -> int:
    if off < 0 or off + 2 > len(buf):
        raise ValueError("读越界（u16）")
    return struct.unpack_from("<H", buf, off)[0]


def _u32(buf: bytes, off: int) -> int:
    if off < 0 or off + 4 > len(buf):
        raise ValueError("读越界（u32）")
    return struct.unpack_from("<I", buf, off)[0]


def _cstr(buf: bytes, off: int, limit: int | None = None) -> str:
    """读 ANSI 空终止字符串（按当前代码页解码，中文路径才不会变问号）。"""
    if off <= 0 or off >= len(buf):
        return ""
    end = buf.find(b"\x00", off)
    if end < 0:
        end = len(buf)
    if limit is not None:
        end = min(end, off + limit)
    return buf[off:end].decode("mbcs", errors="replace").strip()


def _utf16_at(buf: bytes, off: int) -> str:
    """读一段 UTF-16LE 字符串（到双字节 0 或缓冲区末尾）。"""
    if off <= 0 or off >= len(buf):
        return ""
    end = off
    while end + 1 < len(buf):
        if buf[end] == 0 and buf[end + 1] == 0:
            break
        end += 2
    return buf[off:end].decode("utf-16-le", errors="replace").strip()


# ── LinkInfo ─────────────────────────────────────────────────────


def _parse_linkinfo(blob: bytes) -> dict:
    """解析 LinkInfo 结构，返回 {local, network, unicode, ansi}。

    local    : 本地完整路径（LocalBasePath + CommonPathSuffix）
    network  : UNC 路径（CommonNetworkRelativeLink.NetName + suffix）
    unicode  : 是否用到了 Unicode 字段（调试信息）
    """
    out: dict = {"local": "", "network": "", "unicode": False}
    if len(blob) < 0x1C:
        return out

    # ⚠️ 字段顺序（MS-SHLLINK 2.3 LinkInfo）：
    #   Size(0) HeaderSize(4) Flags(8) VolumeIDOffset(12) LocalBasePathOffset(16)
    #   CommonNetworkRelativeLinkOffset(20) CommonPathSuffixOffset(24)
    #   [LocalBasePathOffsetUnicode(28) CommonPathSuffixOffsetUnicode(32)]  ← HeaderSize>=0x24 才有
    # 一开始把 12 当成 LocalBasePathOffset，结果读到的是 VolumeID 开头 →
    # 整条链路退化成「用相对路径兜底」，实测拿到 `..\..\..\Windows\...` 这种没归一化的路径。
    header_size = _u32(blob, 4)
    flags = _u32(blob, 8)
    base_off = _u32(blob, 16)
    net_off = _u32(blob, 20)
    suffix_off = _u32(blob, 24)

    base_u = suffix_u = 0
    if header_size >= 0x24 and len(blob) >= 0x24:
        base_u = _u32(blob, 28) if len(blob) >= 0x2C else 0
        suffix_u = _u32(blob, 32) if len(blob) >= 0x30 else 0

    if flags & _LI_LOCAL:
        # Unicode 优先：纯 ANSI 走 mbcs 有极小概率把非 GBK 字符解坏
        if base_u or suffix_u:
            base = _utf16_at(blob, base_u)
            suffix = _utf16_at(blob, suffix_u)
            if base:
                out["unicode"] = True
            out["local"] = _join_path(base, suffix)
        if not out["local"]:
            base = _cstr(blob, base_off)
            suffix = _cstr(blob, suffix_off)
            out["local"] = _join_path(base, suffix)

    if flags & _LI_NETWORK and net_off:
        try:
            # CommonNetworkRelativeLink: size(4) flags(4) netNameOff(4)
            # deviceNameOff(4) providerType(4) [netNameOffU(4) deviceNameOffU(4)]
            nflags = _u32(blob, net_off + 4)
            net_name_off = _u32(blob, net_off + 8)
            net_name_u = 0
            if nflags & 0x00000001 and len(blob) >= net_off + 0x18:
                net_name_u = _u32(blob, net_off + 0x14)
            name = _utf16_at(blob, net_off + net_name_u) if net_name_u else ""
            if not name:
                name = _cstr(blob, net_off + net_name_off)
            suffix = ""
            if suffix_u:
                suffix = _utf16_at(blob, suffix_u)
            if not suffix:
                suffix = _cstr(blob, suffix_off)
            out["network"] = _join_path(name, suffix)
        except (ValueError, struct.error):
            pass

    return out


def _join_path(base: str, suffix: str) -> str:
    """把 LinkInfo 的 base 和 suffix 拼起来（suffix 可能是空的）。"""
    base = (base or "").strip()
    suffix = (suffix or "").strip()
    if not base:
        return suffix
    if not suffix:
        return base
    if base.endswith("\\") or suffix.startswith("\\"):
        return base + suffix
    return base + "\\" + suffix


# ── LinkTargetIDList（兜底来源）─────────────────────────────────


def _parse_idlist(blob: bytes) -> str:
    """从 ShellItem 列表里拼出目标路径（best-effort）。

    只在 LinkInfo / 环境变量块都拿不到目标时才用。拼不出来就返回 ""，
    调用方会走 PowerShell 兜底 —— **宁可空着，也不能猜一个错的路径**。

    结构：[MS-SHLLINK] 2.2.2 ShellItem：ItemIDSize(2) + ItemID。
    文件系统项的 ItemID 以 0x1F 开头，名字在偏移 14 处（ANSI，可能带 UTF-16 副本）。
    """
    parts: list[str] = []
    pos = 0
    while pos + 2 <= len(blob):
        size = _u16(blob, pos)
        if size < 2:
            break
        item = blob[pos + 2 : pos + size]
        pos += size
        if not item:
            continue
        if item[0] != 0x1F or len(item) < 14:
            # 0x2F = 卷（盘符），0x1F 之外的项（控制面板 / UWP 等）不参与拼路径
            continue
        name = _item_name(item)
        if not name:
            return ""
        parts.append(name)
    if len(parts) < 2:
        return ""
    # 第一段是盘符（"C:\\"），后面是各级名字
    drive = parts[0].replace("/", "\\").rstrip("\\")
    if len(drive) != 2 or drive[1] != ":":
        return ""
    rest = "\\".join(p.strip("\\") for p in parts[1:] if p.strip("\\"))
    return f"{drive}\\{rest}" if rest else drive + "\\"


def _item_name(item: bytes) -> str:
    """从文件系统 ShellItem 里取名字（偏移 14 的 ANSI，或后面的 UTF-16 副本）。"""
    raw = item[14:]
    ansi_end = raw.find(b"\x00")
    if ansi_end < 0:
        return ""
    ansi = raw[:ansi_end].decode("mbcs", errors="replace").strip()

    # ANSI 之后按双字节对齐，剩余部分可能是 UTF-16 名字
    tail_off = ansi_end + 1
    if tail_off % 2 != 0:
        tail_off += 1
    if tail_off + 2 <= len(raw):
        tail = raw[tail_off:]
        # 结尾可能带 2 字节填充 0
        text = tail.decode("utf-16-le", errors="replace").strip("\x00").strip()
        if text and "\x00" not in text and text.isprintable():
            return text
    return ansi


# ── StringData / ExtraData ───────────────────────────────────────


def _read_stringdata(buf: bytes, pos: int, unicode: bool) -> tuple[str, int]:
    """读一段 StringData（COUNT 在开头，单位是字符数）。返回 (文本, 新偏移)。"""
    if pos + 2 > len(buf):
        raise ValueError("StringData 读越界")
    count = _u16(buf, pos)
    pos += 2
    if unicode:
        nbytes = count * 2
        raw = buf[pos : pos + nbytes]
        return raw.decode("utf-16-le", errors="replace").rstrip("\x00"), pos + nbytes
    raw = buf[pos : pos + count]
    return raw.decode("mbcs", errors="replace").rstrip("\x00"), pos + count


def _parse_extradata(buf: bytes, pos: int) -> dict:
    """扫 ExtraData 块，只挑我们需要的：环境变量目标块。"""
    out: dict = {"env_target": ""}
    while pos + 8 <= len(buf):
        try:
            size = _u32(buf, pos)
            sig = _u32(buf, pos + 4)
        except ValueError:
            break
        if size < 8 or pos + size > len(buf):
            break
        data = buf[pos + 8 : pos + size]
        if sig == _SIG_ENVIRONMENT:
            # EnvironmentVariableDataBlock: 260B ANSI + 520B UTF-16（都以 0 结尾）
            ansi = data[:260].split(b"\x00", 1)[0].decode("mbcs", errors="replace").strip()
            uni = ""
            if len(data) >= 260 + 2:
                uni = _utf16_at(data, 260)
            out["env_target"] = uni or ansi
        pos += size
        # 最后一块后面可能跟着 4 字节 0 收尾
        if size >= 4 and pos + 4 <= len(buf) and buf[pos : pos + 4] == b"\x00\x00\x00\x00":
            break
    return out


# ── 主解析 ───────────────────────────────────────────────────────


def is_shortcut(path: str | os.PathLike) -> bool:
    """这个路径是不是 Windows 快捷方式（只看扩展名，不读文件）。"""
    try:
        return Path(path).suffix.lower() == ".lnk"
    except (TypeError, ValueError):
        return False


def parse_raw(path: str | os.PathLike) -> dict:
    """解析一个 .lnk 文件，返回它自己记录的原样字段（**不做**路径解析/递归）。

    返回 dict：
      target_raw   lnk 里记录的目标（可能含 %环境变量%、可能是相对的）
      args         启动参数
      work_dir     工作目录
      icon         图标位置（"exe,0" 这种，逗号后面的索引留原样）
      description  描述
      run_as_admin 是否勾了「以管理员身份运行」
      method       目标是从哪个字段拿到的（调试用）
      rel_path     相对路径字段（相对 lnk 自身目录）

    失败抛异常，调用方 `resolve()` 会吞掉并降级。
    """
    if not isinstance(path, (str, os.PathLike)):
        raise ValueError("快捷方式路径无效")
    raw_path = os.fspath(path)
    if isinstance(raw_path, bytes):
        raw_path = os.fsdecode(raw_path)
    if not raw_path.strip():
        raise ValueError("快捷方式路径为空")
    data = Path(raw_path).read_bytes()
    if len(data) < 0x4C:
        raise ValueError("文件太小，不是有效的快捷方式")
    if _u32(data, 0) != 0x4C:
        raise ValueError("头部长度不对，不是 ShellLink")
    if data[4:20] != _LINK_CLSID:
        raise ValueError("CLSID 不匹配，不是 ShellLink")

    flags = _u32(data, 20)
    unicode = bool(flags & _F_UNICODE)

    pos = 0x4C
    idlist = b""
    if flags & _F_IDLIST:
        size = _u16(data, pos)
        pos += 2
        idlist = data[pos : pos + size]
        pos += size

    linkinfo: dict = {"local": "", "network": ""}
    if flags & _F_LINKINFO and not (flags & _F_FORCE_NO_LINKINFO):
        size = _u32(data, pos)
        if size >= 0x1C and pos + size <= len(data):
            linkinfo = _parse_linkinfo(data[pos : pos + size])
        pos += size

    name = relpath = work_dir = args = icon = ""
    try:
        if flags & _F_NAME:
            name, pos = _read_stringdata(data, pos, unicode)
        if flags & _F_RELPATH:
            relpath, pos = _read_stringdata(data, pos, unicode)
        if flags & _F_WORKDIR:
            work_dir, pos = _read_stringdata(data, pos, unicode)
        if flags & _F_ARGS:
            args, pos = _read_stringdata(data, pos, unicode)
        if flags & _F_ICON:
            icon, pos = _read_stringdata(data, pos, unicode)
    except (ValueError, struct.error):
        # StringData 半截损坏：已经读到的字段照样有用，继续
        pass

    extra = _parse_extradata(data, pos)

    # 目标来源优先级：本地 LinkInfo > 网络 LinkInfo > 环境变量块 > IDList
    target = ""
    method = ""
    if linkinfo.get("local"):
        target, method = linkinfo["local"], "linkinfo"
    elif linkinfo.get("network"):
        target, method = linkinfo["network"], "linkinfo-network"
    elif extra.get("env_target"):
        target, method = extra["env_target"], "environment"
    elif idlist:
        target, method = _parse_idlist(idlist), "idlist"
    if not target and relpath:
        target, method = relpath, "relative"

    return {
        "target_raw": target,
        "method": method,
        "args": args,
        "work_dir": work_dir,
        "icon": icon,
        "description": name,
        "rel_path": relpath,
        "run_as_admin": bool(flags & _F_RUN_AS_USER),
    }


def _expand_env(text: str) -> str:
    """展开 %SystemRoot% / %ProgramFiles% 这类环境变量（未定义的保持原样）。"""
    if not text or "%" not in text:
        return text
    try:
        return os.path.expandvars(text)
    except Exception:
        return text


def _resolve_via_shell(path: Path) -> dict:
    """PowerShell + WScript.Shell 兜底解析（只在纯解析失败时调用）。

    为什么要它：极少数 lnk 的目标只体现在 ShellItem（例如库/控制面板/打包应用），
    MS-SHLLINK 二进制里没有可用的路径字段，而系统自己知道它指向哪。
    代价是一次子进程（约 300ms），所以只在兜底路径上跑。
    """
    empty = {"target": "", "args": "", "work_dir": "", "icon": "", "description": ""}
    if not _IS_WINDOWS:
        return empty
    try:
        ps_path = str(path).replace("'", "''")
        script = (
            "$ErrorActionPreference='Stop';"
            "$s=(New-Object -ComObject WScript.Shell).CreateShortcut('" + ps_path + "');"
            "$o=[ordered]@{t=$s.TargetPath;a=$s.Arguments;w=$s.WorkingDirectory;"
            "i=$s.IconLocation;d=$s.Description};"
            "($o.GetEnumerator()|ForEach-Object{$_.Key+'='+[string]$_.Value}) -join \"`n\""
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
            timeout=12,
            creationflags=flags,
        )
        if proc.returncode != 0:
            return empty
        text = proc.stdout.decode("mbcs", errors="replace")
        got: dict[str, str] = {}
        for line in text.splitlines():
            if "=" in line:
                k, v = line.split("=", 1)
                got[k.strip()] = v.strip()
        return {
            "target": got.get("t", ""),
            "args": got.get("a", ""),
            "work_dir": got.get("w", ""),
            "icon": got.get("i", ""),
            "description": got.get("d", ""),
        }
    except Exception:
        return empty


def _looks_like_path(text: str) -> bool:
    """解析出来的字符串像不像一个真实文件系统路径。

    用来挡住 shell 命名空间（`::{26EE0668-...}`、`Microsoft.Windows.Photos_...`）
    这类"不是路径的目标" —— 它们交给系统自己打开才是对的，我们不能改写。
    """
    if not text:
        return False
    if text.startswith("::") or text.startswith("shell:"):
        return False
    if text.startswith("\\\\"):
        return True
    return len(text) > 2 and text[1] == ":" and (text[2] in "\\/")


def resolve(path: str | os.PathLike, max_depth: int = 8) -> dict:
    """把 .lnk（可层层嵌套）展开成最终真实目标。**永不抛异常。**

    带一层按「路径 + 大小 + 修改时间」的缓存：`paths_exist` / `path_stats` /
    `make_thumbnails_batch` 这类批量接口会一次问几百个路径，其中有几个 lnk
    就解析几次没问题（纯 Python 解析是微秒级），但**兜底那条 PowerShell 路径
    是 300ms 级**，几十个死链叠起来就会让整个界面卡住。缓存让同一份 lnk
    在一次运行里只真正解析一次（on-disk 改了 mtime 就自动失效）。

    返回 dict：
      ok            是否成功拿到一个可用目标
      is_shortcut   入参是不是 .lnk（False 时其它字段基本为空）
      source        入参原路径
      target        最终目标绝对路径（可能不存在，用 exists 判断）
      exists        目标当前是否存在
      is_dir        目标是目录
      args          启动参数（取最外层 lnk 的）
      work_dir      工作目录（同上；lnk 里没写就留空，交给调用方决定）
      icon          图标位置（"xxx.exe,0" 原样）
      description   描述文字
      run_as_admin  快捷方式是否要求管理员启动
      method        目标来源（linkinfo / environment / idlist / relative / shell）
      chain         展开链路（多个 .lnk 嵌套时能看到每一层）
      message       失败原因（给界面显示）

    调用约定（很重要）：
      ok=False  ≠  出错。它表示"这不是快捷方式 / 展开不出来"，
      调用方应当**照原逻辑用原路径启动**，不要把卡片判成失效。
    """
    # 缓存键：路径 + 大小 + mtime。lnk 只有 1~4KB，stat 一次比解析便宜得多。
    try:
        key_path = Path(str(path))
        st = key_path.stat()
        cache_key = f"{key_path}|{st.st_size}|{st.st_mtime_ns}"
    except (OSError, TypeError, ValueError):
        cache_key = ""

    if cache_key:
        with _RESOLVE_CACHE_LOCK:
            hit = _RESOLVE_CACHE.get(cache_key)
        if hit is not None:
            # ⚠️ 失败结果（例如移动盘当时没插）不能一直缓存到 lnk 变化/重启：
            #    目标后来出现或恢复了，下一次刷新/体检应该能立刻解析成功。
            #    这里只做一个很便宜的 exists 检查；目标仍不存在才复用失败缓存
            #    （避免死链反复走 PowerShell 兜底），存在就重新解析。
            stale_fail = False
            if not hit.get("ok"):
                cached_target = str(hit.get("target") or "").strip()
                try:
                    stale_fail = bool(cached_target) and Path(cached_target).exists()
                except OSError:
                    stale_fail = False
            if not stale_fail:
                # 返回副本：调用方可能就地改字段，不能污染缓存里的那份
                return {**hit, "chain": list(hit.get("chain") or [])}

    result = _resolve_uncached(path, max_depth)

    if cache_key:
        with _RESOLVE_CACHE_LOCK:
            # 上限保护：用户开着一个上万文件的目录时不能无限涨
            if len(_RESOLVE_CACHE) > 4096:
                _RESOLVE_CACHE.clear()
            _RESOLVE_CACHE[cache_key] = {
                **result, "chain": list(result.get("chain") or [])
            }
    return result


def _resolve_uncached(path: str | os.PathLike, max_depth: int) -> dict:
    """真正的解析实现（不缓存）。逻辑见 resolve() 的文档。"""
    out = {
        "ok": False,
        "is_shortcut": False,
        "source": str(path) if path is not None else "",
        "target": "",
        "exists": False,
        "is_dir": False,
        "args": "",
        "work_dir": "",
        "icon": "",
        "description": "",
        "run_as_admin": False,
        "method": "",
        "chain": [],
        "message": "",
    }
    try:
        if not path:
            return out
        cur = Path(str(path))
        if cur.suffix.lower() != ".lnk":
            return out

        out["is_shortcut"] = True

        first = True
        method = ""
        for _ in range(max(1, int(max_depth))):
            # 每一层都要真实存在才继续：lnk 自身丢了就没得展开
            if not cur.is_file():
                out["message"] = f"快捷方式本身不存在：{cur}"
                out["target"] = str(cur)
                return out
            out["chain"].append(str(cur))

            try:
                info = parse_raw(cur)
            except Exception as exc:  # 不是合法 lnk / 半截文件
                info = {}
                out["message"] = f"读取快捷方式失败：{exc}"

            target = _expand_env(info.get("target_raw", "") or "")
            if not target:
                # 纯解析拿不到目标：走 PowerShell 兜底（慢，但这时才需要）
                shell = _resolve_via_shell(cur)
                target = _expand_env(shell.get("target", "") or "")
                method = "shell-primary" if target else ""
                if target:
                    info = {**info, **{
                        k: v for k, v in shell.items() if v and not info.get(k)
                    }}
            if target and not method:
                method = info.get("method", "")

            if not target:
                out["target"] = str(cur)
                out["message"] = out["message"] or "这个快捷方式里没有可用的目标路径"
                return out

            # 相对路径（极少见）：相对 lnk 自己所在的目录解析，并归一化掉 "..\"
            #
            # ⚠️ 关键判断顺序：**能解析出路径就用它，哪怕目标不存在**。
            #    以前是「解析出来的候选不存在 → 直接报『不是普通文件路径』」，
            #    于是死链（目标被卸载/换盘）会得到一句**误导性**的错误：
            #    它明明是个正常的路径，只是文件没了。
            #    实测：notepad.lnk 记的是 `..\..\..\..\..\..\Windows\System32\notepad.exe`，
            #    normpath 后是 `C:\Windows\System32\notepad.exe`（路径完全正确），
            #    但这台机器上记事本已改成 Store 版、该文件不存在 →
            #    用户看到「不是普通文件路径」，与事实不符。
            #    正确做法：把解析结果当 target，走下面的 exists=False 分支，
            #    提示「目标不存在」。只有**连路径形状都不像**才算真失败。
            if not _looks_like_path(target):
                cand = cur.parent / target
                cand = Path(os.path.normpath(str(cand)))
                if cand.exists():
                    target = str(cand)
                elif _looks_like_path(str(cand)):
                    # 解析成功但目标不在：保留这个路径，让 exists 判断去说明情况
                    target = str(cand)
                else:
                    # 连归一化都救不回来 → 问一次系统（它可能有别的上下文，
                    # 比如 lnk 的「工作目录」字段参与解析）
                    shell = _resolve_via_shell(cur)
                    st = _expand_env(shell.get("target", "") or "")
                    if st and _looks_like_path(st):
                        target = st
                        method = "shell-relative"
                    else:
                        out["target"] = target
                        out["message"] = f"快捷方式指向的不是普通文件路径：{target}"
                        return out
            else:
                # 绝对路径也归一化：Windows 会给 "C:\A\..\..\C:\B" 这种带冗余段的写法
                try:
                    if ".." in target or "/" in target:
                        target = os.path.normpath(target)
                except (OSError, ValueError):
                    pass

            nxt = Path(target)

            if first:
                # 参数 / 工作目录 / 图标 / 描述取最外层 lnk 的 —— 那才是用户点的那一张
                out["args"] = (info.get("args") or "").strip()
                out["work_dir"] = _expand_env((info.get("work_dir") or "").strip())
                out["icon"] = (info.get("icon") or "").strip()
                out["description"] = (info.get("description") or "").strip()
                out["run_as_admin"] = bool(info.get("run_as_admin"))
                first = False

            cur = nxt
            # 目标还是 lnk → 继续展开（AllowLinkToLink 场景）
            if cur.suffix.lower() != ".lnk":
                break

        out["target"] = str(cur)
        out["method"] = method or "linkinfo"
        try:
            out["exists"] = cur.exists()
            out["is_dir"] = cur.is_dir() if out["exists"] else False
        except OSError:
            out["exists"] = False
        if not out["exists"]:
            # 目标不在时，纯解析有可能读漏（例如被系统重定向过的程序）。
            # 再问一次系统，问到不同的答案就以系统为准。
            shell = _resolve_via_shell(Path(out["chain"][0]))
            st = _expand_env(shell.get("target", "") or "")
            if st and Path(st) != cur and _looks_like_path(st):
                try:
                    if Path(st).exists():
                        out["target"] = st
                        out["exists"] = True
                        out["is_dir"] = Path(st).is_dir()
                        out["method"] = "shell"
                        cur = Path(st)
                except OSError:
                    pass
        if not out["exists"]:
            out["message"] = f"快捷方式指向的目标不存在：{out['target']}"
        out["ok"] = out["exists"]
        return out
    except Exception as exc:  # noqa: BLE001 - 解析层绝不能让调用方炸掉
        out["ok"] = False
        out["is_shortcut"] = is_shortcut(path or "")
        out["message"] = f"展开快捷方式失败：{exc}"
        return out

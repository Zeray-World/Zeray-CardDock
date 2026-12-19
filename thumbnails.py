"""
缩略图与系统图标
================

给启动器卡片生成「和资源管理器里长得一样」的缩略图：
  - 图片          → 真实内容缩略图
  - 视频 / 音频   → 首帧画面（系统 shell 自己解码，不需要 ffmpeg）
  - dll / txt / md / 未知类型 → 系统关联图标（dll 就是那个齿轮）
  - exe / lnk     → 程序自己的图标

实现思路
--------
Windows 的 `IShellItemImageFactory::GetImage()` 是资源管理器画缩略图用的**同一个**
COM 接口。调它拿到的位图，和用户在资源管理器里看到的完全一致 —— 包括用户
自己改过的文件图标（比如某个 dll 被换了图标，这里也会跟着变）。

调用链：
    路径 ──SHCreateItemFromParsingName──> IShellItem
         ──GetImage(SIIGBF)──────────────> HBITMAP
         ──Pillow（Image.frombuffer）────> PNG
         ──缓存到 <项目根>/thumbnails/<哈希>.png

为什么用 Pillow 而不是手写 PNG 编码
-----------------------------------
手写 PNG 要自己算 zlib / CRC32 / IHDR / IDAT，大约 60 行且容易在边界情况出
错（宽高非 4 倍数、位深、行序上下颠倒）。Pillow 一行 `Image.frombuffer`
就搞定，而且它还能顺手处理 DIB 到 RGBA 的转换。这个项目不追求「零依赖」，
能少写 60 行易错代码就用库。

为什么缓存
----------
单张缩略图 100~770ms（要起 COM、让 shell 解码）。一个目录里几百张卡，
不缓存的话每次刷新都会卡死。缓存键 = 路径 + 文件大小 + 修改时间：
文件没变就直接命中，变了自动重新生成。

跨机器/跨用户注意
-----------------
缓存目录在项目根的 `thumbnails/`，跟着项目走。换机器后旧缓存仍然有效
（键里是文件绝对路径，路径不同自然会重新生成，不会串图）。
"""

from __future__ import annotations

import ctypes
import hashlib
import os
import sys
import threading
import time
import uuid
from ctypes import POINTER, Structure, byref, c_int, c_void_p, c_wchar_p
from pathlib import Path

# ── 常量 ─────────────────────────────────────────────────────────

# SIIGBF（IShellItemImageFactory::GetImage 的标志位，来自 Windows SDK shobjidl.h）
SIIGBF_RESIZETOFIT = 0x00       # 等比缩放到给定尺寸内（默认，最常用）
SIIGBF_BIGGERSIZEOK = 0x01      # 允许返回比请求更大的图
SIIGBF_ICONONLY = 0x04          # 只要图标，不要缩略图

# IShellItemImageFactory 的 IID：{bcc18b79-ba16-442f-80c4-8a59c30c463b}
_IID_ISHELLITEMIMAGEFACTORY = (
    b"\x79\x8b\xc1\xbc\x16\xba\x2f\x44\x80\xc4\x8a\x59\xc3\x0c\x46\x3b"
)

# 想拿「缩略图优先，没有就退回系统图标」时用的标志组合
_FLAGS_THUMB_FIRST = SIIGBF_RESIZETOFIT | SIIGBF_BIGGERSIZEOK


# ── Win32 结构体 ─────────────────────────────────────────────────


class GUID(Structure):
    _fields_ = [
        ("Data1", ctypes.c_ulong),
        ("Data2", ctypes.c_ushort),
        ("Data3", ctypes.c_ushort),
        ("Data4", ctypes.c_ubyte * 8),
    ]

    def __init__(self, raw: bytes | None = None):
        super().__init__()
        if raw:
            if len(raw) != 16:
                raise ValueError("GUID 必须是 16 字节")
            ctypes.memmove(byref(self), raw, 16)


class SIZE(Structure):
    _fields_ = [("cx", c_int), ("cy", c_int)]


class BITMAP(Structure):
    _fields_ = [
        ("bmType", ctypes.c_long),
        ("bmWidth", ctypes.c_long),
        ("bmHeight", ctypes.c_long),
        ("bmWidthBytes", ctypes.c_long),
        ("bmPlanes", ctypes.c_ushort),
        ("bmBitsPixel", ctypes.c_ushort),
        ("bmBits", c_void_p),
    ]


class BITMAPINFOHEADER(Structure):
    _fields_ = [
        ("biSize", ctypes.c_ulong),
        ("biWidth", ctypes.c_long),
        ("biHeight", ctypes.c_long),
        ("biPlanes", ctypes.c_ushort),
        ("biBitCount", ctypes.c_ushort),
        ("biCompression", ctypes.c_ulong),
        ("biSizeImage", ctypes.c_ulong),
        ("biXPelsPerMeter", ctypes.c_long),
        ("biYPelsPerMeter", ctypes.c_long),
        ("biClrUsed", ctypes.c_ulong),
        ("biClrImportant", ctypes.c_ulong),
    ]


class BITMAPINFO(Structure):
    _fields_ = [("bmiHeader", BITMAPINFOHEADER), ("bmiColors", ctypes.c_ulong * 3)]


# ── 是否可用 ─────────────────────────────────────────────────────

_IS_WINDOWS = os.name == "nt"
_INIT_LOCK = threading.Lock()

# 注意：**不要**用「已初始化过的线程 id 集合」来判断 COM 就绪。
#
# ⚠️ 这是一条实测踩到的坑（约 25% 的缩略图永久失败）：
# Windows 的线程 id 会**被复用**。pywebview 每个 JS API 调用都在新建的线程里跑，
# 线程结束后 tid 被系统回收，下一个新线程可能拿到**同一个 tid**。
# 如果用一个只增不减的 `_READY_THREADS` 集合记住"这个 tid 初始化过"，
# 新线程就会误以为自己已经初始化 COM，实际没有 → SHCreateItemFromParsingName
# 返回 0x800401F0（CO_E_NOTINITIALIZED）→ 缩略图失败，
# 而前端会把失败也缓存起来不再重试 → 卡片永久退化成首字母色块。
# 实测 1200 次真实调用里 299 次（24.9%）就是这个失败。
#
# 正确做法：每次都用 `CoGetApartmentType` **实测当前线程**的 COM 状态。
# 它是查询而不是初始化，幂等、无副作用，代价是一次极轻的系统调用。


def available() -> bool:
    """缩略图能力是否可用（非 Windows 一律不可用，调用方据此降级）。"""
    if not _IS_WINDOWS:
        return False
    try:
        import PIL.Image  # noqa: F401
    except ImportError:
        return False
    return True


def backend_note() -> str:
    """给日志/界面用的一句话说明当前后端状态。"""
    if not _IS_WINDOWS:
        return "当前系统不是 Windows，缩略图不可用"
    try:
        import PIL  # noqa: F401
    except ImportError:
        return "缺少 Pillow，无法生成缩略图（运行 安装依赖.py 可自动安装）"
    return "Windows Shell 缩略图后端就绪"


_CO_E_NOTINITIALIZED = 0x800401F0


def _com_is_ready_here() -> bool | None:
    """
    实测**当前线程**的 COM 是否已初始化。返回 True/False；查不出来返回 None。

    用 CoGetApartmentType（Vista+，Win11 必有）—— 它是**查询**不是初始化，
    幂等、不改变线程状态，所以每次调用都问一遍是安全的。

    返回 hr：
      S_OK                    本线程已初始化
      CO_E_NOTINITIALIZED     本线程**没**初始化
      其它                    反常，当「不知道」处理
    """
    try:
        apt_type = ctypes.c_int(-1)
        apt_qual = ctypes.c_int(0)
        hr = ctypes.windll.ole32.CoGetApartmentType(
            ctypes.byref(apt_type), ctypes.byref(apt_qual)
        )
        hr_u = hr & 0xFFFFFFFF
        if hr_u == 0:
            return True
        if hr_u == _CO_E_NOTINITIALIZED:
            return False
        return None
    except Exception:
        return None


def _ensure_com() -> bool:
    """
    确保**当前线程**初始化了 COM。

    ⚠️ 必须每次都实测，不能靠缓存「哪个 tid 初始化过」——
    Windows 会复用线程 id，而 pywebview 每个 JS 调用都是新线程。
    详见本文件 _INIT_LOCK 上方那段说明（实测 24.9% 的缩略图失败源于此）。

    流程：
      1. 用 CoGetApartmentType 问本线程现在什么状态
      2. 已就绪 → 直接返回
      3. 没就绪 / 查不出来 → 调 CoInitializeEx 初始化一次
      4. 初始化后再查一次确认（避免「以为成功其实没成」）

    CoInitializeEx 的返回值语义（这里都要当成「可用」）：
      S_OK (0)                  首次初始化成功
      S_FALSE (1)               本线程之前已经初始化过
      RPC_E_CHANGED_MODE        本线程已被初始化成别的模型（MTA）——
                                shell 的缩略图接口在这个模式下也能用，
                                所以不当作失败
    """
    if not _IS_WINDOWS:
        return False

    if _com_is_ready_here() is True:
        return True

    with _INIT_LOCK:
        # 拿到锁后再复查：两个线程同时进来时，前一个可能刚初始化完
        if _com_is_ready_here() is True:
            return True
        try:
            # COINIT_APARTMENTTHREADED = 0x2。shell 的某些组件要求 STA。
            hr = ctypes.windll.ole32.CoInitializeEx(None, 0x2)
            hr_u = hr & 0xFFFFFFFF
            if hr_u in (0, 1) or hr_u == 0x80010106:  # S_OK / S_FALSE / RPC_E_CHANGED_MODE
                return _com_is_ready_here() is not False
            return False
        except Exception:
            return False


def _vtbl(obj: c_void_p, index: int, restype, *argtypes):
    """从 COM 对象的 vtable 里取第 index 个方法，包成可调用的函数。"""
    vtbl_ptr = ctypes.cast(obj, POINTER(POINTER(c_void_p)))[0]
    fn_ptr = vtbl_ptr[index]
    proto = ctypes.WINFUNCTYPE(restype, c_void_p, *argtypes)
    return proto(fn_ptr)


def _com_release(obj: c_void_p | None) -> None:
    """调用 IUnknown::Release（vtable 第 2 项）。"""
    if not obj:
        return
    try:
        _vtbl(obj, 2, ctypes.c_ulong)(obj)
    except Exception:
        pass


def _get_hbitmap(path: str, size: int, flags: int) -> tuple[int, int, int]:
    """
    调 Shell 拿 HBITMAP。返回 (hbitmap, 宽, 高)，调用方负责 DeleteObject。

    失败抛 OSError（上层决定是退回图标还是彻底放弃）。
    """
    shell32 = ctypes.windll.shell32

    shell32.SHCreateItemFromParsingName.argtypes = [
        c_wchar_p,
        c_void_p,
        POINTER(GUID),
        POINTER(c_void_p),
    ]
    shell32.SHCreateItemFromParsingName.restype = ctypes.c_long

    iid = GUID(_IID_ISHELLITEMIMAGEFACTORY)
    item = c_void_p()
    hr = shell32.SHCreateItemFromParsingName(str(path), None, byref(iid), byref(item))
    if (hr & 0xFFFFFFFF) != 0 or not item:
        raise OSError(f"SHCreateItemFromParsingName 失败 hr=0x{hr & 0xFFFFFFFF:08X}")

    hbmp = c_void_p()
    try:
        # vtable: IUnknown(0=QueryInterface,1=AddRef,2=Release) + GetImage(3)
        get_image = _vtbl(item, 3, ctypes.c_long, SIZE, ctypes.c_ulong, POINTER(c_void_p))
        hr = get_image(item, SIZE(size, size), flags, byref(hbmp))
        if (hr & 0xFFFFFFFF) != 0 or not hbmp:
            raise OSError(f"GetImage 失败 hr=0x{hr & 0xFFFFFFFF:08X}")

        bm = BITMAP()
        gdi32 = ctypes.windll.gdi32
        gdi32.GetObjectW.argtypes = [c_void_p, c_int, c_void_p]
        gdi32.GetObjectW.restype = c_int
        if not gdi32.GetObjectW(hbmp, ctypes.sizeof(BITMAP), byref(bm)):
            raise OSError("GetObjectW 失败")
        return hbmp.value, bm.bmWidth, abs(bm.bmHeight)
    except Exception:
        # hbmp 是 GDI 位图句柄（HBITMAP），不是 COM 对象：
        # 以前这里调 _com_release(hbmp)，把位图句柄当 vtable 指针解引用 →
        # 读取非法地址导致进程闪退，而且位图句柄本身没被释放（泄漏）。
        # GetObjectW 失败时 hbmp 已经拿到有效值，必须用 DeleteObject 释放。
        if hbmp:
            try:
                ctypes.windll.gdi32.DeleteObject(c_void_p(hbmp.value))
            except Exception:
                pass
        raise
    finally:
        _com_release(item)


def _hbitmap_to_pil(hbmp: int, width: int, height: int):
    """HBITMAP → PIL.Image（RGBA）。"""
    from PIL import Image

    gdi32 = ctypes.windll.gdi32
    user32 = ctypes.windll.user32

    hdc_screen = user32.GetDC(None)
    hdc = gdi32.CreateCompatibleDC(hdc_screen)
    old = gdi32.SelectObject(hdc, c_void_p(hbmp))
    try:
        bi = BITMAPINFO()
        bi.bmiHeader.biSize = ctypes.sizeof(BITMAPINFOHEADER)
        bi.bmiHeader.biWidth = width
        # 负数高度 = 自上而下扫描，拿到的行序才是正的（否则上下颠倒）
        bi.bmiHeader.biHeight = -height
        bi.bmiHeader.biPlanes = 1
        bi.bmiHeader.biBitCount = 32
        bi.bmiHeader.biCompression = 0  # BI_RGB

        buf = ctypes.create_string_buffer(width * height * 4)
        if not gdi32.GetDIBits(hdc, c_void_p(hbmp), 0, height, buf, byref(bi), 0):
            raise OSError("GetDIBits 失败")

        # Shell 给的是 BGRA（DIB 的字节序），Pillow 要 RGBA
        return Image.frombuffer(
            "RGBA", (width, height), buf.raw, "raw", "BGRA", 0, 1
        ).copy()
    finally:
        gdi32.SelectObject(hdc, old)
        gdi32.DeleteDC(hdc)
        user32.ReleaseDC(None, hdc_screen)


# ── 缓存 ─────────────────────────────────────────────────────────

# 缩略图生成算法版本。**改动了 make_thumbnail 的产出逻辑就必须 +1**。
#
# 为什么必须存在（实测踩过的真 Bug）：
#   缓存文件名原本是 `<路径哈希>_<尺寸>_thm.png`，只跟「源文件 + 尺寸」有关。
#   一旦修了生成逻辑（比如修 webp 缩略图），旧缓存的名字一模一样 →
#   `if dst.is_file()` 直接命中 → **永远返回修复前生成的坏图**。
#   而 thumbnails/ 是跟着项目走的（整个文件夹拷到别的电脑也带着），
#   所以坏图会一路带到新机器上，用户重新装一遍都没用。
#   加版本号后，新代码只认 vN 结尾的缓存，旧文件自然被忽略、按需重建。
THUMB_CACHE_VERSION = 2

_CACHE_LOCK = threading.Lock()
# 内存里记「这次运行已经生成过哪些」，避免同一张图在一次批量里反复查磁盘
_MEMO: dict[str, str] = {}


def _thumb_dir() -> Path:
    """缩略图缓存目录（项目根/thumbnails/）。"""
    # 与 main.py 的 APP_DIR 保持一致：本文件就在项目根
    root = Path(__file__).resolve().parent
    d = root / "thumbnails"
    try:
        d.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
    return d


def _cache_key(path: Path) -> str:
    """
    缓存键：绝对路径 + 大小 + 修改时间。

    用这三样而不是只用路径：用户替换了同名文件、或者重新生成过视频，
    缩略图必须跟着变，否则会一直显示旧画面（很难察觉的 bug）。
    """
    try:
        st = path.stat()
        raw = f"{path.resolve()}|{st.st_size}|{st.st_mtime_ns}"
    except OSError:
        raw = str(path)
    return hashlib.sha1(raw.encode("utf-8", "replace")).hexdigest()[:20]


# ── 对外主函数 ───────────────────────────────────────────────────


def make_thumbnail(
    path: str | Path,
    size: int = 96,
    force_icon: bool = False,
) -> dict:
    """
    生成（或命中缓存）一个缩略图 PNG。

    参数
    ----
    path : 目标文件路径
    size : 目标尺寸（正方形边长，像素）。资源管理器小图标约 16、中 48、大 96。
    force_icon : True = 只要图标（不要内容缩略图）。
                 对 dll / txt / md 这类本来就该显示图标的文件设为 True。

    返回
    ----
    {"ok": bool, "url": str, "path": str, "width": int, "height": int, "message": str}
      ok=True 时 url 形如 `/user-thumbs/xxx.png`（由 main.py 的静态路由发出去）
      ok=False 时 message 说明原因，调用方降级成首字母色块 / 内置图标
    """
    empty = {"ok": False, "url": "", "path": "", "width": 0, "height": 0, "message": ""}

    if not available():
        return {**empty, "message": backend_note()}

    try:
        p = Path(path)
    except (TypeError, ValueError):
        return {**empty, "message": "路径无效"}

    if not p.is_file():
        return {**empty, "message": "文件不存在"}

    # ⚠️ Shell COM 只认**绝对路径**：给它相对路径会返回 0x80070002（找不到文件），
    # 明明文件就在眼前却一直失败，非常难查。这里必须先 resolve。
    try:
        p = p.resolve()
    except OSError:
        p = Path(os.path.abspath(str(p)))

    # 尺寸收敛：太小没意义，太大会让缓存文件暴增
    size = max(16, min(int(size or 96), 512))

    key = _cache_key(p)
    suffix = "ico" if force_icon else "thm"
    # ⚠️ 缓存键必须带**生成器版本号**（见 THUMB_CACHE_VERSION）：
    #    改动缩略图算法后，旧缓存不会自动失效 —— 文件名没变就永远命中旧图。
    #    用户把整个文件夹拷到另一台电脑时，thumbnails/ 也会跟着过去，
    #    于是新电脑上看到的全是**旧算法生成的坏图**（比如修复前的 webp 通用图标），
    #    而且永远不会重新生成。带版本号就能让旧缓存自然失效。
    dst = _thumb_dir() / f"{key}_v{THUMB_CACHE_VERSION}_{size}_{suffix}.png"

    # 1) 内存缓存
    memo_key = f"{key}|{size}|{force_icon}"
    with _CACHE_LOCK:
        hit = _MEMO.get(memo_key)
    if hit and Path(hit).is_file():
        return {
            "ok": True,
            "url": f"/user-thumbs/{Path(hit).name}",
            "path": hit,
            "width": size,
            "height": size,
            "message": "",
        }

    # 2) 磁盘缓存
    if dst.is_file() and dst.stat().st_size > 0:
        with _CACHE_LOCK:
            _MEMO[memo_key] = str(dst)
        return {
            "ok": True,
            "url": f"/user-thumbs/{dst.name}",
            "path": str(dst),
            "width": size,
            "height": size,
            "message": "",
        }

    # 3) 真生成
    #
    # ⚠️⚠️ 必须**先试 Pillow 直接解码**，再退回 Shell COM。原因（实测）：
    #
    #   本项目自带的 4 张预设壁纸全是 .webp。实测同一张图存成 5 种格式：
    #     png / jpg / bmp / gif → 缩略图各不相同、颜色正确
    #     webp                  → **退化成一张通用图标**，
    #                             三张内容完全不同的 webp 产出同一个 sha1
    #   也就是 Windows Shell 的缩略图处理器在本机没有注册 webp 解码器，
    #   GetImage() 拿不到内容缩略图，只回了 shell 的通用图片图标。
    #   而 Pillow 自己 Image.open() 读这些 webp 完全正常。
    #
    #   所以：图片类先让 Pillow 直接读（更快、更准、不依赖系统的解码器注册表），
    #   Pillow 读不了（视频首帧、特殊格式、损坏文件）再走 Shell COM。
    #   对 dll/txt 这类 force_icon 的场景**不能**用 Pillow（要的是系统图标，
    #   不是文件内容），所以只在 force_icon=False 时才走这条快路。
    if not force_icon:
        pil_img = _try_pillow_image(p, size)
        if pil_img is not None:
            return _save_thumbnail_png(pil_img, dst, memo_key, size)

    _ensure_com()
    flags = (
        _FLAGS_THUMB_FIRST | SIIGBF_ICONONLY
        if force_icon
        else _FLAGS_THUMB_FIRST
    )

    hbmp = 0
    try:
        hbmp, w, h = _get_hbitmap(str(p), size, flags)
        img = _hbitmap_to_pil(hbmp, w, h)
    except OSError as exc:
        # 缩略图拿不到不算故障：前端会退回首字母色块 / 内置图标。
        # 但如果用户本来要的是图标、连图标都拿不到，值得记一句日志。
        return {**empty, "message": f"读取失败：{exc}"}
    except Exception as exc:  # noqa: BLE001 - COM 层的异常类型很杂，统一兜住
        return {**empty, "message": f"生成异常：{exc}"}
    finally:
        if hbmp:
            try:
                ctypes.windll.gdi32.DeleteObject(c_void_p(hbmp))
            except Exception:
                pass

    # 4) 存 PNG
    #
    # ⚠️ 并发保护（实测踩过的真 Bug）：
    # 前端批量生成缩略图 + 用户手动刷新时，**同一个文件**可能被两个线程
    # 同时请求（比如自动刷新和手动刷新撞一起）。如果两个线程都用固定的
    # `<hash>.png.tmp` 作中转，会撞 WinError 32「另一个程序正在使用此文件」。
    #
    # 解决：临时文件名带上线程 id + 随机数，保证永远唯一；
    # 落点时用 os.replace（Windows 上是原子的）—— 谁最后到谁赢，
    # 但内容是一致的（同一个源文件 + 同一尺寸），不会出现坏图。
    try:
        tmp = dst.parent / f"{dst.stem}.{threading.get_ident()}.{uuid.uuid4().hex[:8]}.tmp"
        try:
            img.save(str(tmp), format="PNG", optimize=True)
            os.replace(tmp, dst)
        finally:
            # 中转文件无论是成功还是失败都清掉，别在 thumbnails/ 里堆垃圾
            try:
                if tmp.exists():
                    tmp.unlink()
            except OSError:
                pass
        with _CACHE_LOCK:
            _MEMO[memo_key] = str(dst)
        return {
            "ok": True,
            "url": f"/user-thumbs/{dst.name}",
            "path": str(dst),
            "width": img.width,
            "height": img.height,
            "message": "",
        }
    except OSError as exc:
        # 极端情况：另一个线程刚刚已经写好了这个文件（replace 竞争失败），
        # 那就当成成功返回 —— 文件确实在那儿，能用。
        if dst.is_file() and dst.stat().st_size > 0:
            with _CACHE_LOCK:
                _MEMO[memo_key] = str(dst)
            return {
                "ok": True,
                "url": f"/user-thumbs/{dst.name}",
                "path": str(dst),
                "width": img.width,
                "height": img.height,
                "message": "",
            }
        return {**empty, "message": f"保存失败：{exc}"}


def _try_pillow_image(p: Path, size: int):
    """用 Pillow 直接把图片文件解码成一张 size×size 的方形缩略图。

    返回 PIL.Image（RGBA）或 None。**任何失败都返回 None**，
    由调用方退回 Shell COM —— 这条快路不允许抛异常影响主流程。

    为什么需要（实测的真 Bug）：
    Windows Shell 的图片缩略图依赖系统注册的解码器。本机实测情况下
    `.webp` 没有可用的 shell 缩略图处理器，GetImage() 只返回一张**通用图标**，
    于是「三张内容完全不同的 webp 产出同一个 sha1」——
    界面上所有 webp 素材卡的预览图全是一个样，用户完全分不清。
    而 Pillow 读 webp 完全正常。项目里 4 张预设壁纸就是 webp。

    行为对齐 Shell 的 SIIGBF_RESIZETOFIT：等比缩放后居中放进 size×size 的
    透明画布，不裁切、不变形。这样和 COM 那条路的观感一致。
    """
    try:
        from PIL import Image
    except ImportError:
        return None

    # 这些不是「图片」，交给 Shell 处理（视频首帧、exe 自带图标等）
    try:
        with Image.open(p) as probe:
            fmt = (probe.format or "").upper()
            if fmt in ("MP4", "AVI", "MOV", "WEBM", "MKV"):
                return None
            probe.verify()
    except Exception:
        # 不是图片 / 文件损坏 / 不支持的格式 —— 让 Shell 去试
        return None

    try:
        from PIL import ImageOps
    except ImportError:
        ImageOps = None

    try:
        img = Image.open(p)
        # 按 EXIF Orientation 先把手机竖拍照片转正：Pillow 默认不应用方向，
        # 转成 PNG 后 EXIF 也会丢失，缩略图会横着 / 倒着。
        if ImageOps is not None:
            try:
                img = ImageOps.exif_transpose(img)
            except Exception:
                pass
        img.load()
        # 统一成 RGBA：带透明通道的 png/webp 不会丢掉 alpha
        if img.mode not in ("RGB", "RGBA"):
            img = img.convert("RGBA")
        elif img.mode == "RGB":
            img = img.convert("RGBA")

        iw, ih = img.size
        if iw <= 0 or ih <= 0:
            return None

        # 等比缩放到 size 以内（向上取整避免 1px 黑边）
        scale = min(size / iw, size / ih)
        nw = max(1, int(round(iw * scale)))
        nh = max(1, int(round(ih * scale)))
        resized = img.resize((nw, nh), Image.LANCZOS)

        # 放进透明方形画布并居中，与 Shell 的 RESIZETOFIT 观感一致
        canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        canvas.paste(resized, ((size - nw) // 2, (size - nh) // 2), resized)
        return canvas
    except Exception:
        return None


def _save_thumbnail_png(img, dst: Path, memo_key: str, size: int) -> dict:
    """把 PIL.Image 存成缓存 PNG 并返回标准结果字典。

    与 Shell 那条路**共用同一套并发保护**：临时文件名带线程 id + 随机数，
    落点用 os.replace（Windows 上原子）。同一张图被两个线程同时请求时，
    谁最后到谁赢，内容一致，不会出现坏图。
    """
    try:
        tmp = dst.parent / f"{dst.stem}.{threading.get_ident()}.{uuid.uuid4().hex[:8]}.tmp"
        try:
            img.save(str(tmp), format="PNG", optimize=True)
            os.replace(tmp, dst)
        finally:
            try:
                if tmp.exists():
                    tmp.unlink()
            except OSError:
                pass
        with _CACHE_LOCK:
            _MEMO[memo_key] = str(dst)
        return {
            "ok": True,
            "url": f"/user-thumbs/{dst.name}",
            "path": str(dst),
            "width": img.width,
            "height": img.height,
            "message": "",
        }
    except OSError as exc:
        # 另一个线程刚好已经写好了这个文件：当成成功
        if dst.is_file() and dst.stat().st_size > 0:
            with _CACHE_LOCK:
                _MEMO[memo_key] = str(dst)
            return {
                "ok": True,
                "url": f"/user-thumbs/{dst.name}",
                "path": str(dst),
                "width": img.width,
                "height": img.height,
                "message": "",
            }
        return {"ok": False, "url": "", "path": "", "width": 0, "height": 0,
                "message": f"保存失败：{exc}"}


def make_thumbnails_batch(
    paths: list[str],
    size: int = 96,
    force_icon_for: list[str] | None = None,
) -> dict:
    """
    批量生成缩略图。返回 {"ok", "items": {原路径: 结果}, "count", "message"}

    为什么要批量接口：前端一次导入几百个文件时，逐个 JS 往返调用会让
    WebView 的 IPC 成为瓶颈（每调用一次都有序列化开销）。批量走一次，
    后端循环处理，前端只等一个结果。

    force_icon_for：这些路径强制只要图标（通常是 dll/txt 这类扩展名）。
    """
    if not available():
        return {"ok": False, "items": {}, "count": 0, "message": backend_note()}

    force_set = {str(x).lower() for x in (force_icon_for or [])}
    items: dict[str, dict] = {}
    ok_count = 0

    for raw in paths or []:
        if not isinstance(raw, str) or not raw.strip():
            continue
        force_icon = str(Path(raw).suffix).lower() in force_set
        r = make_thumbnail(raw, size=size, force_icon=force_icon)
        items[raw] = r
        if r.get("ok"):
            ok_count += 1

    return {
        "ok": ok_count > 0,
        "items": items,
        "count": ok_count,
        "message": "" if ok_count else "一张都没能生成",
    }


def clear_cache(older_than_days: int | None = None) -> dict:
    """
    清理缩略图缓存。返回 {"ok", "removed", "freed", "message"}

    older_than_days=None 时全清；给了天数就只删那么久之前的。
    缓存目录是自动重建的，删了不影响功能，只是下次要重新生成。
    """
    d = _thumb_dir()
    removed = 0
    freed = 0
    cutoff = (
        time.time() - older_than_days * 86400 if older_than_days is not None else None
    )

    try:
        for f in d.glob("*.png"):
            try:
                if cutoff is not None and f.stat().st_mtime >= cutoff:
                    continue
                sz = f.stat().st_size
                f.unlink()
                removed += 1
                freed += sz
            except OSError:
                continue
    except OSError as exc:
        return {"ok": False, "removed": removed, "freed": freed, "message": str(exc)}

    with _CACHE_LOCK:
        _MEMO.clear()

    return {"ok": True, "removed": removed, "freed": freed, "message": ""}


def cache_info() -> dict:
    """缓存占用情况（设置页展示用）。"""
    d = _thumb_dir()
    count = 0
    total = 0
    try:
        for f in d.glob("*.png"):
            try:
                count += 1
                total += f.stat().st_size
            except OSError:
                continue
    except OSError:
        pass
    return {"dir": str(d), "count": count, "bytes": total}


if __name__ == "__main__":
    # 自测：直接 python thumbnails.py <某个文件路径>
    if len(sys.argv) < 2:
        print(backend_note())
        print(f"缓存目录：{cache_info()['dir']}")
        raise SystemExit(0)

    target = sys.argv[1]
    t0 = time.time()
    r = make_thumbnail(target, 128)
    cost = (time.time() - t0) * 1000
    print(f"{target}\n  -> {r}  ({cost:.0f} ms)")

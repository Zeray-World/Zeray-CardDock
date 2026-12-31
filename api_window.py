"""窗口控制、全屏、置顶、托盘菜单、应用图标、全局热键、自启、管理员与运行日志接口（从 main.py 拆出的 Mixin，方法体保持原实现）。


main.py 在定义完全部模块级常量与工具函数之后才导入本模块的 Mixin。


"""


from __future__ import annotations


from pathlib import Path
import ctypes
import json
import os
import studio
import sys
import threading
import time

from main import (
    APP_DIR,
    APP_TITLE,
    CUSTOM_ICON_FILE,
    DEFAULT_ICON_FILE,
    LOG_FILE,
    _HK_MOD_NOREPEAT,
    _HK_WM_HOTKEY,
    _HK_WM_QUIT,
    _LOG_LOCK,
    _autostart_command,
    _read_text_tolerant_impl,
    _resolve_app_path,
    log,
    parse_global_hotkey,
    read_autostart_command,
    read_window_prefs,
    write_autostart,
    write_window_prefs,
)

# _HK_SUSPENDED 仅由本模块内的热键方法读写
_HK_SUSPENDED = False

class ApiWindowMixin:
    """窗口控制、全屏、置顶、托盘菜单、应用图标、全局热键、自启、管理员与运行日志接口。"""

    def _hwnd(self) -> int:
        """取原生窗口句柄（WinForms Form.Handle）。拿不到返回 0。"""
        try:
            return int(self._window.native.Handle.ToInt32())
        except Exception:
            return 0

    def minimize(self) -> bool:
        try:
            self._window.minimize()
            return True
        except Exception as exc:
            log(f"[窗口] 最小化失败：{exc}")
            return False

    def start_drag(self) -> bool:
        """由前端标题栏触发的窗口拖动。

        为什么不用 `WM_NCLBUTTONDOWN + HTCAPTION`（网上最常见的无边框拖动写法）：
        实测在**没有 WS_CAPTION** 的窗口上，系统的标题栏移动循环根本不会启动
        （DefWindowProc 要先确认窗口有标题栏样式），窗口纹丝不动；
        而为了拖动把 WS_CAPTION 加回去，系统标题栏就又出来了。

        所以这里自己跟光标：记下按下时的光标与窗口位置，开一个后台线程轮询
        光标位置去 `SetWindowPos`，直到左键松开。好处是不依赖窗口样式，
        光标移出窗口也不会断；代价是没有 Aero Snap 的贴边分屏。

        最大化时被拖动：先还原再接着拖（和系统行为一致，不会让最大化窗口乱跑）。
        """
        hwnd = self._hwnd()
        if not hwnd:
            return False
        if self._drag_thread is not None and self._drag_thread.is_alive():
            return True
        try:
            user32 = ctypes.windll.user32

            class _POINT(ctypes.Structure):
                _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]

            class _RECT(ctypes.Structure):
                _fields_ = [
                    ("left", ctypes.c_long),
                    ("top", ctypes.c_long),
                    ("right", ctypes.c_long),
                    ("bottom", ctypes.c_long),
                ]

            pt = _POINT()
            rect = _RECT()
            if not user32.GetCursorPos(ctypes.byref(pt)):
                return False
            if not user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                return False

            self._drag_origin = (pt.x, pt.y, rect.left, rect.top)
            self._drag_thread = threading.Thread(
                target=self._drag_loop, args=(hwnd,), daemon=True
            )
            self._drag_thread.start()
            return True
        except Exception as exc:
            log(f"[窗口] 拖动失败：{exc}")
            return False

    def _drag_loop(self, hwnd: int) -> None:
        """拖动线程：跟着光标移动窗口，左键一松就退出。"""
        user32 = ctypes.windll.user32

        class _POINT(ctypes.Structure):
            _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]

        class _RECT(ctypes.Structure):
            _fields_ = [
                ("left", ctypes.c_long),
                ("top", ctypes.c_long),
                ("right", ctypes.c_long),
                ("bottom", ctypes.c_long),
            ]

        VK_LBUTTON = 0x01
        SWP_NOSIZE = 0x0001
        SWP_NOZORDER = 0x0004
        SWP_NOACTIVATE = 0x0010
        origin = self._drag_origin
        if not origin:
            return
        start_cx, start_cy, win_x, win_y = origin
        restored = False
        try:
            while user32.GetAsyncKeyState(VK_LBUTTON) & 0x8000:
                pt = _POINT()
                if not user32.GetCursorPos(ctypes.byref(pt)):
                    time.sleep(0.02)
                    continue
                dx = pt.x - start_cx
                dy = pt.y - start_cy
                # 移动超过阈值才动窗口：单纯点一下标题栏不应该抖
                if not restored and (abs(dx) > 3 or abs(dy) > 3) and self._maximized:
                    self._window.restore()
                    self._maximized = False
                    restored = True
                    rect = _RECT()
                    if user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                        win_x, win_y = rect.left, rect.top
                        start_cx, start_cy = pt.x, pt.y
                        dx = dy = 0
                if abs(dx) > 0 or abs(dy) > 0:
                    user32.SetWindowPos(
                        hwnd,
                        0,
                        win_x + dx,
                        win_y + dy,
                        0,
                        0,
                        SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                    )
                time.sleep(0.012)
        except Exception as exc:
            log(f"[窗口] 拖动中断：{exc}")
        finally:
            self._drag_origin = None

    def minimize_to_tray(self) -> bool:
        """最小化到托盘：有托盘时隐藏窗口，没有托盘时退回普通最小化。

        为什么不直接 hide：托盘创建失败（比如系统策略限制）时 hide 会让
        窗口彻底找不回来，用户只能杀进程。所以必须先确认托盘可用。
        """
        try:
            if self._tray_ready:
                self._window.hide()
                return True
            self._window.minimize()
            return True
        except Exception as exc:
            log(f"[窗口] 最小化到托盘失败：{exc}")
            return False

    def toggle_maximize(self) -> bool:
        """最大化 / 还原，返回操作后是否处于最大化状态。全屏中点击 = 退出全屏。"""
        try:
            if getattr(self, "_fullscreen", False):
                self._exit_fullscreen_via_gui()
                return False
            if self._maximized:
                self._window.restore()
                self._maximized = False
            else:
                self._window.maximize()
                self._maximized = True
            return self._maximized
        except Exception as exc:
            log(f"[窗口] 最大化切换失败：{exc}")
            return self._maximized

    def is_maximized(self) -> bool:
        """返回当前是否最大化（由 Python 侧记录）。"""
        return bool(self._maximized)

    def _emit_frontend_event(self, name: str, detail_js: str) -> None:
        """后台线程向前端派发 window 自定义事件（GUI 线程里同步 evaluate_js 会自己等自己）。"""
        script = f"window.dispatchEvent(new CustomEvent('{name}',{{detail:{detail_js}}}))"

        def _send() -> None:
            try:
                self._window.evaluate_js(script)
            except Exception:
                pass

        threading.Thread(target=_send, name="frontend-event", daemon=True).start()

    def _enter_fullscreen_sync(self) -> None:
        """**[GUI 线程]** 进入无边框全屏：铺满整块屏幕（含任务栏区域）。"""
        if os.name != "nt":
            return
        try:
            hwnd = self._hwnd()
            if not hwnd:
                log("[全屏] 拿不到窗口句柄，无法进入全屏")
                return
            if getattr(self, "_fullscreen", False):
                return
            from ctypes import wintypes as _wt
            from System.Windows.Forms import Screen as _Screen  # type: ignore

            user32 = ctypes.windll.user32
            rect = _wt.RECT()
            if not user32.GetWindowRect(ctypes.c_void_p(hwnd), ctypes.byref(rect)):
                log("[全屏] 读取窗口位置失败")
                return
            GWL_STYLE = -16
            WS_OVERLAPPEDWINDOW = 0x00CF0000
            WS_POPUP = 0x80000000
            WS_VISIBLE = 0x10000000
            SWP_FRAMECHANGED = 0x0020
            SWP_SHOWWINDOW = 0x0040
            style = int(user32.GetWindowLongW(ctypes.c_void_p(hwnd), GWL_STYLE)) & 0xFFFFFFFF
            self._fullscreen_prev_rect = (int(rect.left), int(rect.top), int(rect.right), int(rect.bottom))
            self._fullscreen_prev_style = style
            self._fullscreen_prev_maximized = bool(self._maximized)
            bounds = _Screen.FromControl(self._window.native).Bounds
            new_style = (style & ~WS_OVERLAPPEDWINDOW) | WS_POPUP | WS_VISIBLE
            signed_style = new_style - 0x100000000 if new_style > 0x7FFFFFFF else new_style
            user32.SetWindowLongW(ctypes.c_void_p(hwnd), GWL_STYLE, ctypes.c_long(signed_style))
            user32.SetWindowPos(
                ctypes.c_void_p(hwnd),
                ctypes.c_void_p(-1),  # HWND_TOPMOST：压过任务栏
                int(bounds.X), int(bounds.Y), int(bounds.Width), int(bounds.Height),
                SWP_FRAMECHANGED | SWP_SHOWWINDOW,
            )
            self._fullscreen = True
            self._maximized = False
            # 通知前端（标题栏图标 / 设置页状态同步）——必须后台线程发，GUI 线程同步 evaluate_js 会卡死
            self._emit_frontend_event("app-fullscreen-changed", "{fullscreen:true}")
            log(f"[全屏] 已进入全屏：({int(bounds.X)},{int(bounds.Y)}) {int(bounds.Width)}x{int(bounds.Height)}")
        except Exception as exc:
            log(f"[全屏] 进入全屏失败：{exc}")

    def _exit_fullscreen_sync(self) -> None:
        """**[GUI 线程]** 退出全屏：还原原来窗口样式 / 位置（进全屏前是最大化就回到最大化）。"""
        if not getattr(self, "_fullscreen", False):
            return
        try:
            hwnd = self._hwnd()
            if hwnd and os.name == "nt":
                user32 = ctypes.windll.user32
                GWL_STYLE = -16
                SWP_FRAMECHANGED = 0x0020
                SWP_SHOWWINDOW = 0x0040
                SWP_NOACTIVATE = 0x0010
                prev_style = getattr(self, "_fullscreen_prev_style", None)
                was_max = bool(getattr(self, "_fullscreen_prev_maximized", False))
                self._fullscreen = False
                if prev_style is not None:
                    signed_style = prev_style - 0x100000000 if prev_style > 0x7FFFFFFF else prev_style
                    user32.SetWindowLongW(ctypes.c_void_p(hwnd), GWL_STYLE, ctypes.c_long(signed_style))
                if was_max:
                    self._window.maximize()
                    self._maximized = True
                else:
                    prev_rect = getattr(self, "_fullscreen_prev_rect", None) or (100, 100, 1380, 920)
                    l, t, r, b = prev_rect
                    insert_after = -1 if self._always_on_top else -2  # TOPMOST / NOTOPMOST
                    user32.SetWindowPos(
                        ctypes.c_void_p(hwnd),
                        ctypes.c_void_p(insert_after),
                        int(l), int(t), int(r - l), int(b - t),
                        SWP_FRAMECHANGED | SWP_SHOWWINDOW | SWP_NOACTIVATE,
                    )
                    self._maximized = False
            else:
                self._fullscreen = False
            self._emit_frontend_event("app-fullscreen-changed", "{fullscreen:false}")
            log("[全屏] 已退出全屏")
        except Exception as exc:
            self._fullscreen = False
            log(f"[全屏] 退出全屏失败：{exc}")

    def _exit_fullscreen_via_gui(self) -> bool:
        if not getattr(self, "_fullscreen", False):
            return False
        return bool(self._gui_invoke(self._exit_fullscreen_sync))

    def set_fullscreen(self, enabled: bool = False) -> dict:
        """开关全屏模式（设置 → 外观 → 全屏）：全屏铺满整块屏幕（含任务栏区域）。"""
        want = bool(enabled)
        if os.name != "nt":
            return {"ok": False, "fullscreen": False, "message": "仅 Windows 支持全屏功能"}
        result: dict = {}

        def _apply() -> None:
            if want:
                self._enter_fullscreen_sync()
            else:
                self._exit_fullscreen_sync()
            result.update(
                {
                    "ok": True,
                    "fullscreen": bool(self._fullscreen),
                    "message": "" if bool(self._fullscreen) == want else "全屏切换未生效（窗口尚未就绪）",
                }
            )

        if not self._gui_invoke(_apply):
            return {
                "ok": False,
                "fullscreen": bool(self._fullscreen),
                "message": "界面尚未就绪，无法切换全屏",
            }
        return result or {"ok": True, "fullscreen": bool(self._fullscreen), "message": ""}

    def get_fullscreen_state(self) -> dict:
        return {
            "ok": True,
            "fullscreen": bool(getattr(self, "_fullscreen", False)),
        }

    def _dispatch_exit_dialog(self) -> None:
        """让前端弹出「确认退出」弹窗（跟随主题的自绘 UI）。

        ⚠️ 必须丢到后台线程里发 evaluate_js：
        系统关闭（Alt+F4 / 任务栏关闭）走的是 WinForms FormClosing，本来就在
        GUI 线程上；而 pywebview 的 evaluate_js 要等 WebView 回包（回包回调
        同样排在 GUI 线程）。在 GUI 线程里同步调用 = 自己等自己，
        表现就是「弹窗出现了，但整个窗口点不动、拖不动、关不掉」。
        """
        if self._exit_dialog_open:
            return
        self._exit_dialog_open = True

        def _worker() -> None:
            # 先让 FormClosing 返回、args.Cancel 生效，再派发前端事件
            time.sleep(0.08)
            try:
                self._window.evaluate_js(
                    "window.dispatchEvent(new CustomEvent('zeray-exit-request'))"
                )
            except Exception as exc:
                log(f"[窗口] 无法通知前端弹退出确认，直接退出：{exc}")
                # ⚠️ 先复位再销毁：destroy() 自己吞异常，万一销毁失败（窗口被
                #    别的线程占着 / 句柄异常），_exit_dialog_open 留在 True 会让
                #    之后所有 close() 都在 `if self._exit_dialog_open: return`
                #    处直接返回 —— 弹窗永远不会再派发，窗口彻底关不掉。
                self._exit_dialog_open = False
                self._exit_confirmed = True
                self.destroy()

        threading.Thread(target=_worker, daemon=True).start()

    def close(self) -> None:
        """按用户设定的关闭行为处理窗口。"""
        # ⚠️ 用 self.get_close_behavior() 而不是直接读文件再 .lower()：
        # 那个方法已经做了类型容错，手改坏的 窗口设置.json 不会让窗口关不掉。
        behavior = self.get_close_behavior()
        log(f"[窗口] 关闭请求，行为={behavior}")

        if behavior == "minimize":
            self.minimize_to_tray()
            return
        if behavior == "close":
            self._exit_confirmed = True
            self.destroy()
            return

        # 默认 ask：交给前端自绘确认框（不再用系统原生对话框）
        if self._exit_dialog_open:
            return
        self._dispatch_exit_dialog()

    def on_window_closing(self) -> bool:
        """Alt+F4 / 任务栏关闭 / 系统关闭统一入口。

        ⚠️ pywebview 这里的返回值语义是「反的」：
        WinForms 后端写的是 `should_cancel = closing.set()`，
        而 `Event.set()` 只有在**某个处理函数返回 False** 时才返回 True，
        随后 `args.Cancel = True` 把这次关闭拦下来。
        所以：返回 False = 取消关闭（自己接手处理），返回 True = 放行。
        （写成 True=取消 会让 Alt+F4 直接退掉，确认弹窗根本弹不出来。）
        """
        if self._exit_confirmed:
            return True

        behavior = self.get_close_behavior()
        log(f"[窗口] 系统关闭事件，行为={behavior}")
        if behavior == "close":
            return True
        if behavior == "minimize":
            # 同样别在 FormClosing 里同步调 GUI：丢后台线程，等这次关闭被取消
            # 之后再由 GUI 线程把窗口藏起来（hide 内部走 Invoke）。
            threading.Thread(target=self.minimize_to_tray, daemon=True).start()
            return False
        if self._exit_dialog_open:
            return False
        self._dispatch_exit_dialog()
        return False

    def confirm_exit(self, minimize: bool = False, remember: bool = False) -> dict:
        """前端确认退出 / 缩小到托盘。

        参数
        ----
        minimize : True = 缩小到托盘；False = 退出程序
        remember : True = 勾了「不再提醒」，把这次的选择写进关闭行为，
                   下次直接按这个行为走，不再弹窗（设置 → 通用 → 关闭行为可改回「每次询问」）
        """
        self._exit_dialog_open = False
        if remember:
            self.set_close_behavior("minimize" if minimize else "close")
        if minimize:
            self.minimize_to_tray()
            return {"ok": True, "action": "minimize", "behavior": self.get_close_behavior()}
        self._exit_confirmed = True
        self.destroy()
        return {"ok": True, "action": "exit", "behavior": self.get_close_behavior()}

    def cancel_exit(self) -> dict:
        """用户点了「取消」：只关闭确认框，什么都不做。"""
        self._exit_dialog_open = False
        return {"ok": True}

    def destroy(self) -> None:
        try:
            self._stop_global_hotkeys()
        except Exception as exc:
            log(f"[全局热键] 退出时停止监听失败：{exc}")
        try:
            self._hide_tray()
            self._window.destroy()
        except Exception as exc:
            log(f"[窗口] 销毁失败：{exc}")

    def _gui_invoke(self, fn) -> bool:
        """把 fn 排到 WinForms 主线程执行（托盘/图标都是 GUI 对象）。"""
        try:
            from System import Action  # type: ignore

            self._window.native.Invoke(Action(fn))
            return True
        except Exception as exc:
            log(f"[窗口] GUI 线程调用失败：{exc}")
            return False

    def _icon_path(self) -> Path:
        if CUSTOM_ICON_FILE.is_file():
            return CUSTOM_ICON_FILE
        return DEFAULT_ICON_FILE

    def _load_global_hotkeys_from_settings(self) -> list[str]:
        """从 设置.json 读已保存的组合键列表（启动时注册用，读坏不抛异常）。"""
        try:
            text, _ = _read_text_tolerant_impl(APP_DIR / "设置.json")
            data = json.loads(text) if text and text.strip() else {}
            raw = data.get("zerayui_global_hotkeys") if isinstance(data, dict) else None
            if isinstance(raw, list):
                return [x.strip() for x in raw if isinstance(x, str) and x.strip()]
        except Exception as exc:
            log(f"[全局热键] 读取设置失败：{exc}")
        return []

    def _stop_global_hotkeys(self) -> None:
        """停掉热键监听线程（线程退出前会自行 UnregisterHotKey）。"""
        th = self._hotkey_thread
        tid = self._hotkey_thread_id
        self._hotkey_thread = None
        self._hotkey_thread_id = None
        if th is not None and th.is_alive():
            try:
                if tid and os.name == "nt":
                    user32 = ctypes.WinDLL("user32", use_last_error=True)
                    user32.PostThreadMessageW.argtypes = [
                        ctypes.c_uint32,
                        ctypes.c_uint,
                        ctypes.c_size_t,
                        ctypes.c_size_t,
                    ]
                    user32.PostThreadMessageW.restype = ctypes.c_bool
                    user32.PostThreadMessageW(tid, _HK_WM_QUIT, 0, 0)
            except Exception as exc:
                log(f"[全局热键] 停止监听线程失败：{exc}")
            th.join(timeout=1.5)

    def _trigger_global_hotkey(self) -> None:
        """WM_HOTKEY 到达：切回 GUI 线程执行窗口显隐（避免跨线程动 WinForms）。"""
        try:
            if not self._gui_invoke(self._toggle_main_window):
                self._toggle_main_window()
        except Exception as exc:
            log(f"[全局热键] 触发切换失败：{exc}")

    def _toggle_main_window(self) -> None:
        """全局热键动作：主窗口可见且在前台 → 隐藏；否则唤出并抢前台。"""
        try:
            hwnd = self._hwnd()
            user32 = ctypes.WinDLL("user32", use_last_error=True)
            user32.GetForegroundWindow.restype = ctypes.c_void_p
            user32.IsWindowVisible.argtypes = [ctypes.c_void_p]
            user32.IsWindowVisible.restype = ctypes.c_bool
            user32.IsIconic.argtypes = [ctypes.c_void_p]
            user32.IsIconic.restype = ctypes.c_bool
            visible = bool(user32.IsWindowVisible(hwnd)) if hwnd else False
            iconic = bool(user32.IsIconic(hwnd)) if hwnd else False
            fg = int(user32.GetForegroundWindow() or 0)
            if visible and not iconic and hwnd and fg == hwnd:
                # 正在使用主窗口：隐藏到托盘（托盘不可用时退回最小化，别把窗口藏丢）
                if self._tray_ready:
                    self._window.hide()
                else:
                    self._window.minimize()
                return
            if iconic:
                try:
                    self._window.restore()
                except Exception:
                    pass
            # 从托盘隐藏 / 最小化 / 被其它窗口盖住 → 显示并激活
            self._on_tray_open()
        except Exception as exc:
            log(f"[全局热键] 切换主窗口显示/隐藏失败：{exc}")

    def _apply_global_hotkeys(self, combos: list[str]) -> dict:
        """（重新）注册全部全局热键；每个组合独立注册，失败项不影响其它项。"""
        if os.name != "nt":
            return {
                "ok": False,
                "supported": False,
                "combos": [],
                "results": [],
                "message": "全局热键仅支持 Windows",
            }
        cleaned = [c.strip() for c in (combos or []) if isinstance(c, str) and c.strip()]
        if len(cleaned) > 32:
            cleaned = cleaned[:32]
        with self._hotkey_lock:
            self._stop_global_hotkeys()
            regular_count=len(cleaned)
            bindings=list(self._studio_bindings)
            cleaned.extend(pair[0] for pair in bindings)
            if not cleaned:
                self._hotkey_combos = []
                self._hotkey_results = []
                return {"ok": True, "supported": True, "combos": [], "results": [], "message": ""}

            results: list[dict] = [{} for _ in cleaned]
            ready = threading.Event()
            holder: dict = {}

            def worker() -> None:
                try:
                    from ctypes import wintypes

                    user32 = ctypes.WinDLL("user32", use_last_error=True)
                    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
                    user32.RegisterHotKey.argtypes = [
                        wintypes.HWND,
                        ctypes.c_int,
                        wintypes.UINT,
                        wintypes.UINT,
                    ]
                    user32.RegisterHotKey.restype = wintypes.BOOL
                    user32.UnregisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int]
                    user32.UnregisterHotKey.restype = wintypes.BOOL
                    user32.GetMessageW.argtypes = [
                        ctypes.POINTER(wintypes.MSG),
                        wintypes.HWND,
                        wintypes.UINT,
                        wintypes.UINT,
                    ]
                    user32.GetMessageW.restype = ctypes.c_int
                    kernel32.GetCurrentThreadId.restype = wintypes.DWORD
                    tid = int(kernel32.GetCurrentThreadId())
                    holder["tid"] = tid
                    self._hotkey_thread_id = tid

                    registered: list[int] = []
                    seen: set[str] = set()
                    for idx, combo in enumerate(cleaned):
                        parsed = parse_global_hotkey(combo)
                        if parsed is None:
                            results[idx] = {
                                "combo": combo,
                                "ok": False,
                                "message": "组合键无效：最多 3 个键，且至少需要一个修饰键 + 一个主键",
                            }
                            continue
                        mods, vk, norm = parsed
                        if norm in seen:
                            results[idx] = {
                                "combo": norm,
                                "ok": False,
                                "message": "与前面的组合键重复",
                            }
                            continue
                        hid = idx + 1
                        ctypes.set_last_error(0)
                        ok = bool(user32.RegisterHotKey(None, hid, mods | _HK_MOD_NOREPEAT, vk))
                        if ok:
                            seen.add(norm)
                            registered.append(hid)
                            results[idx] = {"combo": norm, "ok": True, "message": ""}
                        else:
                            err = ctypes.get_last_error()
                            if err == 1409:
                                msg = "已被系统或其他程序占用"
                            elif err:
                                msg = f"注册失败（错误码 {err}）"
                            else:
                                msg = "注册失败（可能被系统或其他程序占用）"
                            results[idx] = {"combo": norm, "ok": False, "message": msg}

                    ready.set()
                    msg = wintypes.MSG()
                    # 阻塞等消息：WM_HOTKEY 由系统投递到本线程消息队列，
                    # PostThreadMessageW(WM_QUIT) 会让 GetMessageW 返回 0 退出。
                    while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
                        if msg.message == _HK_WM_HOTKEY and not _HK_SUSPENDED:
                            index=int(msg.wParam)-1
                            if regular_count<=index<len(cleaned):
                                studio.trigger(self,bindings[index-regular_count][1])
                            else:
                                self._trigger_global_hotkey()
                        else:
                            user32.TranslateMessage(ctypes.byref(msg))
                            user32.DispatchMessageW(ctypes.byref(msg))
                    for hid in registered:
                        try:
                            user32.UnregisterHotKey(None, hid)
                        except Exception:
                            pass
                except Exception as exc:
                    log(f"[全局热键] 监听线程异常：{exc}")
                    if not ready.is_set():
                        for idx, combo in enumerate(cleaned):
                            if not results[idx]:
                                results[idx] = {
                                    "combo": combo,
                                    "ok": False,
                                    "message": "全局热键初始化失败",
                                }
                        ready.set()
                finally:
                    if self._hotkey_thread_id == holder.get("tid"):
                        self._hotkey_thread_id = None

            th = threading.Thread(target=worker, name="zeray-global-hotkey", daemon=True)
            self._hotkey_thread = th
            th.start()
            ready.wait(timeout=2.0)
            if not ready.is_set():
                results = [{"combo": c, "ok": False, "message": "注册超时"} for c in cleaned]
            normalized = [r.get("combo", c) for r, c in zip(results, cleaned)]
            self._hotkey_combos = normalized[:regular_count]
            self._hotkey_results = results[:regular_count]
            return {
                "ok": True,
                "supported": True,
                "combos": self._hotkey_combos,
                "results": self._hotkey_results,
                "studio": results[regular_count:],
                "message": "",
            }

    def get_global_hotkeys(self) -> dict:
        """读取当前全局热键绑定与每个组合的注册状态。"""
        return {
            "ok": True,
            "supported": os.name == "nt",
            "combos": list(self._hotkey_combos),
            "results": list(self._hotkey_results),
            "message": "" if os.name == "nt" else "全局热键仅支持 Windows",
        }

    def set_hotkey_suspended(self, suspended: bool = False) -> dict:
        """临时挂起 / 恢复全局热键触发（录制组合键时调用，避免按下旧热键直接隐藏窗口）。"""
        global _HK_SUSPENDED
        _HK_SUSPENDED = bool(suspended)
        log(f"[全局热键] 临时挂起触发：{_HK_SUSPENDED}")
        return {"ok": True, "suspended": _HK_SUSPENDED}

    def set_global_hotkeys(self, combos=None) -> dict:
        """更新全局热键绑定（只能用于「唤出 / 隐藏主窗口」）。"""
        supported = os.name == "nt"
        if not isinstance(combos, (list, tuple)):
            return {
                "ok": False,
                "supported": supported,
                "combos": list(self._hotkey_combos),
                "results": list(self._hotkey_results),
                "message": "参数格式错误：需要组合键数组",
            }
        try:
            return self._apply_global_hotkeys([c for c in combos if isinstance(c, str)])
        except Exception as exc:
            log(f"[全局热键] 应用绑定失败：{exc}")
            return {
                "ok": False,
                "supported": supported,
                "combos": list(self._hotkey_combos),
                "results": list(self._hotkey_results),
                "message": f"应用失败：{exc}",
            }

    def _on_tray_open(self, sender=None, args=None) -> None:
        """从托盘恢复主界面（左键单击 / 菜单「打开主界面」/ 双击都会走这里）。"""
        try:
            self._window.show()
            if self._maximized:
                self._window.maximize()
            # show() 只保证可见，不保证抢到前台（最小化到托盘后尤其明显，
            # 窗口会出现在其它窗口后面）。这里再显式激活一次。
            try:
                self._window.native.Activate()
            except Exception:
                pass
        except Exception as exc:
            log(f"[托盘] 打开主界面失败：{exc}")

    def _on_tray_mouse_up(self, sender=None, args=None) -> None:
        """托盘图标的鼠标动作：左键 = 打开主界面，右键 = 弹自绘菜单。"""
        try:
            from System.Windows.Forms import MouseButtons  # type: ignore
        except Exception:
            return
        if args is None:
            return
        if args.Button == MouseButtons.Right:
            self._show_tray_menu()
        elif args.Button == MouseButtons.Left:
            self._on_tray_open()

    def _show_tray_menu(self) -> None:
        """在光标位置弹出跟随主题的托盘菜单。"""
        try:
            from System.Drawing import Point  # type: ignore
            from System.Windows.Forms import Cursor, Screen  # type: ignore

            self._close_tray_menu()
            menu = self._build_tray_menu(self._tray_palette())
            pos = Cursor.Position
            area = Screen.FromPoint(pos).WorkingArea
            x = min(max(area.Left + 4, pos.X - menu.Width + 8), area.Right - menu.Width - 4)
            # 默认弹在光标上方（任务栏在下面时才是"向上"）；上面放不下就往下弹
            y = pos.Y - menu.Height - 8
            if y < area.Top + 4:
                y = pos.Y + 8
            menu.Location = Point(x, y)
            self._tray_menu = menu
            menu.Show()
            menu.Activate()
        except Exception as exc:
            log(f"[托盘] 打开菜单失败：{exc}")

    def _close_tray_menu(self) -> None:
        menu = getattr(self, "_tray_menu", None)
        self._tray_menu = None
        if menu is None:
            return
        try:
            # Form.Close() 会自己 Dispose，这里不要再手动 Dispose：
            # 在菜单项 Click 事件里销毁自己容易踩到 CLR 的访问冲突。
            menu.Close()
        except Exception:
            pass

    def _on_tray_exit(self, sender=None, args=None) -> None:
        # 托盘里的「退出」是用户明确的退出动作，不再弹确认框
        self._exit_confirmed = True
        self.destroy()

    @staticmethod
    def _normalize_display_name(name) -> str:
        """程序名清洗：去首尾空白 / 换行压成空格 / 最长 40 字；空 = 默认 APP_TITLE。"""
        text = str(name or "").replace("\r", " ").replace("\n", " ").strip()
        text = " ".join(text.split())
        return text[:40] if text else APP_TITLE

    def _apply_app_display_name_sync(self, name: str) -> str:
        """**[GUI 线程内调用]** 把程序名应用到原生窗口标题（任务栏 / Alt-Tab）与托盘提示。"""
        display = self._normalize_display_name(name)
        self._app_display_name = display
        hwnd = self._hwnd()
        if hwnd:
            try:
                ctypes.windll.user32.SetWindowTextW(ctypes.c_void_p(hwnd), ctypes.c_wchar_p(display))
            except Exception as exc:
                log(f"[窗口] 设置程序名失败：{exc}")
        try:
            if self._tray is not None:
                self._tray.Text = display[:63]
        except Exception as exc:
            log(f"[托盘] 更新程序名失败：{exc}")
        return display

    def set_app_display_name(self, name: str = "") -> dict:
        """设置程序自定义名称：窗口标题（任务栏显示）与托盘提示同步更新。传空 = 恢复默认。"""
        display = self._normalize_display_name(name)
        ok = self._gui_invoke(lambda: self._apply_app_display_name_sync(display))
        if not ok:
            return {"ok": False, "name": self._app_display_name or APP_TITLE, "message": "无法应用到窗口/托盘（界面尚未就绪）"}
        log(f"[窗口] 程序名已更新为：{display}")
        return {"ok": True, "name": display, "message": ""}

    def get_app_display_name(self) -> str:
        return self._app_display_name or APP_TITLE

    @staticmethod
    def _normalize_tray_entry(raw) -> dict | None:
        if not isinstance(raw, dict):
            return None
        path = raw.get("path")
        if not isinstance(path, str) or not path.strip():
            return None
        name = raw.get("name")
        return {
            "name": name.strip() if isinstance(name, str) and name.strip() else path.strip(),
            "path": path.strip(),
            "kind": raw.get("kind") if isinstance(raw.get("kind"), str) else "program",
            "args": raw.get("args") if isinstance(raw.get("args"), str) else "",
            "workDir": raw.get("workDir") if isinstance(raw.get("workDir"), str) else "",
            "admin": bool(raw.get("admin")),
            "isDir": bool(raw.get("isDir")),
        }

    def set_tray_menu_config(self, config=None) -> dict:
        """接收前端推送的托盘右键菜单配置（前端已按程序列表 / 最近使用解析好条目）。

        config = {
          "openLabel": "打开主界面", "exitLabel": "退出",
          "showFavorites": bool, "favorites": [entry...],
          "showRecent": bool, "recent": [entry...],
          "showCustom": bool, "custom": [entry...],
        }
        每组最多取前 3 条（前端也会截断，后端再兜一层）。
        """
        if not isinstance(config, dict):
            config = {}

        def clean_label(value, fallback: str) -> str:
            text = " ".join(str(value or "").split())
            return text[:24] if text else fallback

        groups: list[dict] = []
        for list_key, flag_key, title in (
            ("favorites", "showFavorites", "收藏内容"),
            ("recent", "showRecent", "最近使用"),
            ("custom", "showCustom", "自定义程序入口"),
        ):
            if not config.get(flag_key):
                continue
            raw_list = config.get(list_key)
            if not isinstance(raw_list, list):
                continue
            entries: list[dict] = []
            seen: set[str] = set()
            for raw in raw_list:
                entry = self._normalize_tray_entry(raw)
                if entry is None:
                    continue
                marker = os.path.normcase(entry["path"])
                if marker in seen:
                    continue
                seen.add(marker)
                entries.append(entry)
                if len(entries) >= 3:
                    break
            if entries:
                groups.append({"title": title, "entries": entries})
        self._tray_menu_config = {
            "openLabel": clean_label(config.get("openLabel"), "打开主界面"),
            "exitLabel": clean_label(config.get("exitLabel"), "退出"),
            "groups": groups,
        }
        return {"ok": True, "groups": len(groups)}

    def _tray_launch_entry(self, entry: dict) -> None:
        """托盘菜单点中「收藏 / 最近 / 自定义入口」条目：后台线程启动，不卡菜单。"""
        def _run() -> None:
            try:
                path = str(entry.get("path") or "")
                if not path:
                    return
                if path.startswith('carddock://'):
                    studio.trigger(self,path.split('/')[-1])
                    return
                kind = entry.get("kind") or "program"
                if kind == "file" or entry.get("isDir"):
                    # 文件 / 目录：与卡片「系统默认方式打开」一致（资源管理器 / 默认程序）。
                    # 卡片 path 可能是相对程序根目录的路径（如 library\xxx），必须先按 APP_DIR 解析，
                    # 否则从其它工作目录启动时 os.startfile 找不到文件、静默失败只写日志。
                    resolved = _resolve_app_path(path)
                    if resolved is None:
                        log(f"[托盘菜单] 路径无效：{path}")
                        return
                    os.startfile(str(resolved))  # type: ignore[attr-defined]
                    return
                r = self.launch_program(
                    path,
                    str(entry.get("args") or ""),
                    str(entry.get("workDir") or ""),
                    bool(entry.get("admin")),
                )
                if isinstance(r, dict) and not r.get("ok"):
                    log(f"[托盘菜单] 启动失败 {path}：{r.get('message')}")
            except Exception as exc:
                log(f"[托盘菜单] 启动异常：{type(exc).__name__}: {exc}")

        threading.Thread(target=_run, name="tray-menu-launch", daemon=True).start()

    def _build_tray(self) -> None:
        """在 GUI 线程里创建托盘图标。失败只记日志，不影响主程序。"""
        try:
            from System.Windows.Forms import NotifyIcon  # type: ignore
            from System.Drawing import Icon as SysIcon  # type: ignore

            icon = NotifyIcon()
            icon.Icon = SysIcon(str(self._icon_path()))
            icon.Text = (self._app_display_name or APP_TITLE)[:63]

            # 菜单不挂给 NotifyIcon（那是系统样式的原生菜单，改不动配色），
            # 右键时我们自己弹一个跟随主题的窗口。
            icon.MouseUp += self._on_tray_mouse_up
            icon.Visible = True
            self._tray = icon
            self._tray_ready = True
            log("[托盘] 已创建系统托盘图标")
        except Exception as exc:
            self._tray = None
            self._tray_ready = False
            log(f"[托盘] 创建失败（最小化将退回任务栏）：{exc}")

    @staticmethod
    def _system_uses_light_theme() -> bool:
        """读 Windows「应用使用浅色主题」开关。

        为什么需要：设置里的 `theme-mode` 可能是 system（默认），
        托盘菜单拿不到浏览器的 prefers-color-scheme，只能直接问注册表。
        """
        try:
            import winreg

            with winreg.OpenKey(
                winreg.HKEY_CURRENT_USER,
                r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
            ) as key:
                value, _ = winreg.QueryValueEx(key, "AppsUseLightTheme")
                return bool(value)
        except Exception:
            return False

    @staticmethod
    def _normalize_hex(value) -> str:
        """把设置里的主题色洗成 `#RRGGBB`，不合法就回到默认青色。"""
        text = str(value or "").strip()
        if text.startswith("#"):
            text = text[1:]
        if len(text) == 3:
            text = "".join(ch * 2 for ch in text)
        if len(text) != 6:
            return "#98DDD0"
        try:
            int(text, 16)
        except ValueError:
            return "#98DDD0"
        return "#" + text.upper()

    @staticmethod
    def _mix_hex(fg: str, bg: str, alpha: float) -> str:
        """把 fg 按 alpha 混到 bg 上，得到不透明的十六进制色。

        WinForms 菜单项悬停必须是实色（不支持半透明），
        所以要自己算一遍「主题色淡淡铺在底色上」的结果。
        """
        a = max(0.0, min(1.0, alpha))
        out = []
        for i in (1, 3, 5):
            f = int(fg[i : i + 2], 16)
            b = int(bg[i : i + 2], 16)
            out.append(round(f * a + b * (1 - a)))
        return "#{:02X}{:02X}{:02X}".format(*out)

    def _tray_palette(self, settings: dict | None = None) -> dict:
        """算托盘菜单的一套颜色。

        `settings` 传 None 时读磁盘上的 设置.json（启动时）；
        保存设置成功后由调用方直接把新内容传进来，省一次读盘。
        """
        if settings is None:
            settings = {}
            try:
                text, _ = _read_text_tolerant_impl(APP_DIR / "设置.json")
                data = json.loads(text) if text.strip() else {}
                if isinstance(data, dict):
                    settings = data
            except Exception:
                settings = {}

        mode = str(settings.get("theme-mode") or "system")
        if mode == "system":
            light = self._system_uses_light_theme()
        else:
            light = mode == "light"

        accent = self._normalize_hex(settings.get("theme-primary-color"))
        if light:
            bg, fg, border, sep = "#FFFFFF", "#16202E", "#D8DDE6", "#E8EBF1"
            hover = self._mix_hex(accent, "#FFFFFF", 0.22)
        else:
            bg, fg, border, sep = "#1C1F26", "#F2F5FA", "#3A3F4B", "#31353F"
            hover = self._mix_hex(accent, "#1C1F26", 0.32)
        return {
            "light": light,
            "accent": accent,
            "bg": bg,
            "fg": fg,
            "hover": hover,
            "border": border,
            "sep": sep,
        }

    def _build_tray_menu(self, palette: dict):
        """构建一份「跟随主题」的托盘菜单（无边框窗口，不是原生菜单）。

        为什么不用 ContextMenuStrip：
        原生菜单的底色/高亮由系统渲染器决定，Python(pythonnet) 侧对
        `ToolStripRenderer` 的 OnRender* 覆盖和 `ProfessionalColorTable`
        的颜色覆盖都不可靠（实测菜单还是白底、悬停还是系统蓝），
        只能改到 `BackColor`——底色能变，但一悬停又露出系统蓝高亮。
        所以这里用 WinForms 自己画一个小窗口：底色、文字、悬停、边框
        全部来自主题（深/浅 + 主题色），和界面是同一套观感。
        """
        from System.Drawing import Color, ContentAlignment, Font, Region, Size  # type: ignore
        from System.Drawing.Drawing2D import GraphicsPath  # type: ignore
        from System.Windows.Forms import (  # type: ignore
            Button,
            Cursors,
            DockStyle,
            FlatStyle,
            Form,
            FormBorderStyle,
            FormStartPosition,
            Keys,
            Padding,
            Panel,
            Timer,
        )

        def color(hex_str: str) -> Color:
            h = hex_str.lstrip("#")
            return Color.FromArgb(255, int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))

        bg = color(palette["bg"])
        fg = color(palette["fg"])
        hover = color(palette["hover"])
        border = color(palette["border"])
        muted = color(self._mix_hex(palette["fg"], palette["bg"], 0.55))

        # 菜单行：打开主界面 / 退出 / 收藏内容（前 3）/ 最近使用（前 3）/ 自定义程序入口（最多 3）
        cfg = getattr(self, "_tray_menu_config", None) or {}
        rows: list[dict] = [
            {"kind": "action", "text": cfg.get("openLabel") or "打开主界面", "action": self._on_tray_open},
            {"kind": "action", "text": cfg.get("exitLabel") or "退出", "action": self._on_tray_exit},
        ]
        for group in cfg.get("groups") or []:
            entries = group.get("entries") or []
            if not entries:
                continue
            rows.append({"kind": "header", "text": str(group.get("title") or "")})
            for entry in entries:
                rows.append(
                    {
                        "kind": "action",
                        "text": str(entry.get("name") or entry.get("path") or "未命名"),
                        "action": (lambda e=entry: self._tray_launch_entry(e)),
                    }
                )

        item_h = 32
        header_h = 22
        pad = 5
        width = 212
        height = pad * 2 + sum(header_h if r["kind"] == "header" else item_h for r in rows) + len(rows)

        form = Form()
        # .NET 的枚举成员叫 None，和 Python 关键字同名，只能 getattr 取
        form.FormBorderStyle = getattr(FormBorderStyle, "None")
        form.ShowInTaskbar = False
        form.TopMost = True
        form.StartPosition = FormStartPosition.Manual
        # 外圈 1px 用主题边框色，里面盖一块底色 → 相当于画了一圈描边
        form.BackColor = border
        form.Padding = Padding(1)
        form.ClientSize = Size(width, height)
        form.Font = Font("Microsoft YaHei UI", 9.0)

        # 圆角（Region 裁切，四角透出桌面）
        r = 10
        path = GraphicsPath()
        path.AddArc(0, 0, r, r, 180, 90)
        path.AddArc(width - r, 0, r, r, 270, 90)
        path.AddArc(width - r, height - r, r, r, 0, 90)
        path.AddArc(0, height - r, r, r, 90, 90)
        path.CloseFigure()
        form.Region = Region(path)

        body = Panel()
        body.Dock = DockStyle.Fill
        body.BackColor = bg
        form.Controls.Add(body)

        def close_menu() -> None:
            self._close_tray_menu()

        def add_item(text: str, action):
            # 用扁平 Button 而不是 Label：Button 自带 MouseOverBackColor，
            # 悬停高亮由控件自己处理，不依赖 MouseEnter 事件（Label 实测收不到）。
            btn = Button()
            btn.Text = text
            btn.FlatStyle = FlatStyle.Flat
            btn.FlatAppearance.BorderSize = 0
            btn.FlatAppearance.MouseOverBackColor = hover
            btn.FlatAppearance.MouseDownBackColor = hover
            # 不关掉视觉样式时，Flat 按钮会忽略 MouseOverBackColor（还是系统高亮）
            btn.UseVisualStyleBackColor = False
            btn.TextAlign = ContentAlignment.MiddleLeft
            btn.BackColor = bg
            btn.ForeColor = fg
            btn.Padding = Padding(8, 0, 0, 0)
            btn.Cursor = Cursors.Hand
            btn.TabStop = False

            def on_click(sender, e):
                close_menu()
                action()

            btn.Click += on_click
            body.Controls.Add(btn)
            return btn

        def add_header(text: str):
            """分组标题（不可点，灰一点的小字）"""
            lbl = Button()
            lbl.Text = text
            lbl.FlatStyle = FlatStyle.Flat
            lbl.FlatAppearance.BorderSize = 0
            lbl.FlatAppearance.MouseOverBackColor = bg
            lbl.FlatAppearance.MouseDownBackColor = bg
            lbl.UseVisualStyleBackColor = False
            lbl.TextAlign = ContentAlignment.MiddleLeft
            lbl.BackColor = bg
            lbl.ForeColor = muted
            lbl.Padding = Padding(10, 2, 0, 0)
            lbl.TabStop = False
            lbl.Cursor = Cursors.Default
            body.Controls.Add(lbl)
            return lbl

        y_cursor = pad
        for row in rows:
            if row["kind"] == "header":
                hdr = add_header(row["text"])
                hdr.SetBounds(pad, y_cursor, width - pad * 2 - 2, header_h)
                y_cursor += header_h + 1
            else:
                btn = add_item(row["text"], row["action"])
                btn.SetBounds(pad, y_cursor, width - pad * 2 - 2, item_h)
                y_cursor += item_h + 1

        # 失焦自动收起。刚弹出的一瞬间会先收到一次 Deactivate，
        # 用 220ms 的定时器"上膛"，避免菜单一闪就没了。
        armed = {"v": False}

        def on_deactivate(sender, e):
            if armed["v"]:
                close_menu()

        def on_key(sender, e):
            if e.KeyCode == Keys.Escape:
                close_menu()

        form.Deactivate += on_deactivate
        form.KeyPreview = True
        form.KeyDown += on_key

        timer = Timer()
        timer.Interval = 220

        def on_tick(sender, e):
            armed["v"] = True
            timer.Stop()

        timer.Tick += on_tick
        timer.Start()
        return form

    def _apply_tray_icon(self) -> None:
        try:
            from System.Drawing import Icon as SysIcon  # type: ignore

            if self._tray is not None:
                self._tray.Icon = SysIcon(str(self._icon_path()))
        except Exception as exc:
            log(f"[托盘] 更新图标失败：{exc}")

    def _hide_tray(self) -> None:
        self._close_tray_menu()
        try:
            if self._tray is not None:
                self._tray.Visible = False
                self._tray.Dispose()
        except Exception:
            pass
        self._tray = None
        self._tray_ready = False
        self._tray_menu = None

    def _strip_caption(self) -> None:
        """去掉系统标题栏（外层的最小化/最大化/关闭）。

        原理：Windows 只为带 `WS_CAPTION` 的窗口绘制标题栏和系统按钮。
        把这个样式位去掉，标题栏就没了；但保留 `WS_THICKFRAME` 等样式，
        窗口仍然是普通窗口 —— 边缘缩放、最大化/还原、阴影、Alt+F4 都照旧。
        """
        hwnd = self._hwnd()
        if not hwnd:
            log("[窗口] 拿不到窗口句柄，跳过无边框处理")
            return
        try:
            user32 = ctypes.windll.user32
            GWL_STYLE = -16
            WS_CAPTION = 0x00C00000
            SWP_NOMOVE = 0x0002
            SWP_NOSIZE = 0x0001
            SWP_NOZORDER = 0x0004
            SWP_FRAMECHANGED = 0x0020
            style = user32.GetWindowLongW(hwnd, GWL_STYLE)
            user32.SetWindowLongW(hwnd, GWL_STYLE, style & ~WS_CAPTION)
            user32.SetWindowPos(
                hwnd,
                0,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED,
            )
            log("[窗口] 已移除系统标题栏（保留原生缩放/最大化）")
        except Exception as exc:
            log(f"[窗口] 去标题栏失败：{exc}")

    def _apply_window_icon(self) -> None:
        """把 .ico 设为窗口图标（任务栏/Alt+Tab 跟着变）。"""
        hwnd = self._hwnd()
        path = str(self._icon_path())
        if not hwnd or not Path(path).is_file():
            return
        try:
            user32 = ctypes.windll.user32
            IMAGE_ICON = 1
            LR_LOADFROMFILE = 0x10
            WM_SETICON = 0x0080
            big = int(user32.LoadImageW(0, path, IMAGE_ICON, 32, 32, LR_LOADFROMFILE))
            small = int(user32.LoadImageW(0, path, IMAGE_ICON, 16, 16, LR_LOADFROMFILE))
            if big:
                user32.SendMessageW(hwnd, WM_SETICON, 1, big)
                self._icon_handles.append(big)
            if small:
                user32.SendMessageW(hwnd, WM_SETICON, 0, small)
                self._icon_handles.append(small)
        except Exception as exc:
            log(f"[窗口] 设置窗口图标失败：{exc}")

    def gui_ready(self) -> None:
        """GUI 起来之后（pywebview.start 的回调）一次性完成原生初始化。

        ⚠️ 两个坑：
        1. pywebview 的回调可能早于 BrowserView 创建（此时 window.native 还是 None）；
        2. `window.native` 有了、但 WinForms 控件**还没创建句柄**时调 Invoke 会抛
           「在创建窗口句柄之前，不能在控件上调用 Invoke」—— 那时去标题栏/托盘
           全都没做，窗口会带着系统标题栏和双份按钮出现。
        所以等到 native 存在 **且 IsHandleCreated 为真** 再排到 GUI 线程；
        万一 Invoke 还是失败（极端时序），退化成轮询重试而不是直接放弃。
        """
        native = None
        for _ in range(200):  # 最多等 10 秒
            native = getattr(self._window, "native", None)
            if native is not None:
                try:
                    if bool(getattr(native, "IsHandleCreated", True)):
                        break
                except Exception:
                    break
            time.sleep(0.05)
        else:
            log("[窗口] 等待原生窗口超时，跳过无边框 / 托盘初始化")
            return

        def _setup() -> None:
            self._strip_caption()
            # 去掉标题栏后 WinForms 默认会把「最大化」算成整块屏幕（会盖住任务栏），
            # 显式把最大化边界限制在工作区，行为和普通窗口一致。
            try:
                from System.Windows.Forms import Screen  # type: ignore

                form = self._window.native
                form.MaximizedBounds = Screen.FromControl(form).WorkingArea
            except Exception as exc:
                log(f"[窗口] 设置最大化边界失败：{exc}")
            self._apply_window_icon()
            self._build_tray()
            # 启动时恢复用户自定义程序名（设置.json 的 app-display-name → 窗口标题 / 托盘提示）
            try:
                text, _ = _read_text_tolerant_impl(APP_DIR / "设置.json")
                saved_settings = json.loads(text) if text and text.strip() else {}
                saved_name = saved_settings.get("app-display-name") if isinstance(saved_settings, dict) else ""
                if isinstance(saved_name, str) and saved_name.strip():
                    self._apply_app_display_name_sync(saved_name)
            except Exception as exc:
                log(f"[窗口] 读取自定义程序名失败（用默认名）：{exc}")
            # 启动恢复全屏模式（设置.json：fullscreen-mode-enabled）
            try:
                text, _ = _read_text_tolerant_impl(APP_DIR / "设置.json")
                fs_settings = json.loads(text) if text and text.strip() else {}
                if isinstance(fs_settings, dict) and fs_settings.get("fullscreen-mode-enabled") is True:
                    self._enter_fullscreen_sync()
            except Exception as exc:
                log(f"[全屏] 启动恢复全屏失败：{exc}")
            try:
                self._apply_global_hotkeys(self._load_global_hotkeys_from_settings())
            except Exception as exc:
                log(f"[全局热键] 启动注册失败：{exc}")
            if self._start_minimized:
                # 开机自启 + 勾了「开机最小化启动」：窗口刚建好就收进托盘
                self.minimize_to_tray()

        for _ in range(20):
            if self._gui_invoke(_setup):
                return
            time.sleep(0.1)
        log("[窗口] 原生初始化多次重试仍失败（不影响使用，但会保留系统标题栏）")

    def _icon_data_url(self) -> str:
        try:
            from io import BytesIO
            import base64

            from PIL import Image  # type: ignore

            with Image.open(self._icon_path()) as im:
                im = im.convert("RGBA")
                im.thumbnail((96, 96), Image.LANCZOS)
                buf = BytesIO()
                im.save(buf, format="PNG")
            return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
        except Exception:
            return ""

    def get_app_icon(self) -> dict:
        return {
            "ok": DEFAULT_ICON_FILE.is_file() or CUSTOM_ICON_FILE.is_file(),
            "custom": CUSTOM_ICON_FILE.is_file(),
            "path": str(self._icon_path()),
            "preview": self._icon_data_url(),
        }

    def set_app_icon(self, image_path: str) -> dict:
        """把用户选的图片转成根目录的 .ico，并立刻应用为托盘/窗口图标。"""
        try:
            src = Path(image_path)
        except (TypeError, ValueError):
            return {"ok": False, "message": "路径无效"}
        if not src.is_file():
            return {"ok": False, "message": "图片不存在或无法访问"}
        try:
            from PIL import Image  # type: ignore

            with Image.open(src) as im:
                im = im.convert("RGBA")
                # 正方形裁切（居中），避免非正方形图片被拉伸成怪比例
                w, h = im.size
                side = min(w, h)
                if w != h:
                    left = (w - side) // 2
                    top = (h - side) // 2
                    im = im.crop((left, top, left + side, top + side))
                im.save(
                    CUSTOM_ICON_FILE,
                    format="ICO",
                    sizes=[(256, 256), (64, 64), (48, 48), (32, 32), (16, 16)],
                )
        except Exception as exc:
            return {"ok": False, "message": f"图片转 ico 失败：{exc}"}

        def _apply() -> None:
            self._apply_window_icon()
            self._apply_tray_icon()

        self._gui_invoke(_apply)
        log(f"[图标] 已更新程序图标：{CUSTOM_ICON_FILE}")
        return {"ok": True, "path": str(CUSTOM_ICON_FILE), "preview": self._icon_data_url()}

    def reset_app_icon(self) -> dict:
        try:
            if CUSTOM_ICON_FILE.is_file():
                CUSTOM_ICON_FILE.unlink()
        except OSError as exc:
            return {"ok": False, "message": f"删除自定义图标失败：{exc}"}

        def _apply() -> None:
            self._apply_window_icon()
            self._apply_tray_icon()

        self._gui_invoke(_apply)
        log("[图标] 已恢复默认程序图标")
        return {"ok": True, "path": str(self._icon_path()), "preview": self._icon_data_url()}

    @staticmethod
    def _read_topmost(hwnd: int) -> bool:
        """读取窗口真实的置顶位（WS_EX_TOPMOST），而不是我们自己的缓存标志。

        为什么要读真实位：缓存标志一旦和系统状态不一致，
        界面就会出现「开关显示关、窗口其实置顶」这类鬼状态。
        """
        if os.name != "nt" or not hwnd:
            return False
        try:
            GWL_EXSTYLE = -20
            WS_EX_TOPMOST = 0x00000008
            ex = ctypes.windll.user32.GetWindowLongW(
                ctypes.c_void_p(hwnd), GWL_EXSTYLE
            )
            return bool(int(ex) & WS_EX_TOPMOST)
        except Exception:
            return False

    def set_always_on_top(self, enabled: bool) -> dict:
        """把主窗口设为置顶 / 取消置顶，返回真实结果。

        不能用 pywebview 的 window.on_top：它会去调 gui.set_on_top，
        而 js_api 方法跑在独立线程里，与 GUI 主线程互等会造成界面无响应（卡死）。
        这里直接用 Win32 的 SetWindowPos 操作 HWND，最稳且不阻塞。

        返回 {"ok": bool, "enabled": bool, "message": str}：
        必须显式区分「操作是否成功」和「操作后的置顶状态」。
        历史 Bug：这里以前直接返回置顶状态，而取消置顶后状态本来就是 False，
        前端把返回值当成功标志 → 每次关闭都判为失败，开关点不动。
        """
        if os.name != "nt":
            return {
                "ok": False,
                "enabled": False,
                "message": "当前系统不支持窗口置顶（仅 Windows）",
            }

        hwnd = self._get_hwnd()
        if not hwnd:
            log("[窗口] 置顶失败：拿不到窗口句柄")
            return {
                "ok": False,
                "enabled": bool(self._always_on_top),
                "message": "未找到主窗口句柄，无法置顶",
            }

        HWND_TOPMOST = -1
        HWND_NOTOPMOST = -2
        SWP_NOSIZE = 0x0001
        SWP_NOMOVE = 0x0002
        SWP_NOACTIVATE = 0x0010
        insert_after = HWND_TOPMOST if enabled else HWND_NOTOPMOST

        err = 0
        try:
            kernel32 = ctypes.windll.kernel32
            user32 = ctypes.windll.user32
            kernel32.SetLastError(0)
            ok = user32.SetWindowPos(
                ctypes.c_void_p(hwnd),
                ctypes.c_void_p(insert_after),
                0,
                0,
                0,
                0,
                SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE,
            )
            err = int(kernel32.GetLastError())
        except Exception as exc:
            log(f"[窗口] 置顶异常：{exc}")
            return {
                "ok": False,
                "enabled": self._read_topmost(hwnd),
                "message": f"置顶操作异常：{exc}",
            }

        # 无论成败都回读真实置顶位，保证前端拿到的是系统实际状态
        real = self._read_topmost(hwnd)
        self._always_on_top = real
        if ok:
            log(f"[窗口] 置顶请求 enabled={enabled} 成功，当前真实置顶位={real}")
            return {"ok": True, "enabled": real}

        log(f"[窗口] 置顶失败：SetWindowPos 返回 0，GetLastError={err}，真实置顶位={real}")
        return {
            "ok": False,
            "enabled": real,
            "message": f"设置窗口置顶失败（SetWindowPos 返回 0，GetLastError={err}）",
        }

    def _get_hwnd(self) -> int:
        """取主窗口的 HWND（多种途径兜底）。

        pywebview 6.x（Windows / WinForms 后端）会把 WinForms 窗体挂到
        window.native 上，window.native.Handle.ToInt32() 就是本窗口 HWND，
        这是最可靠的来源（实测与本进程顶层窗口枚举结果一致）。
        其余途径（标题查找 / 按 pid 枚举）仅作兜底。
        """
        # 1) 首选 pywebview 6.x 暴露的 WinForms 窗体句柄
        try:
            win = self._window
            native = getattr(win, "native", None)
            if native is not None:
                handle = getattr(native, "Handle", None)
                if handle is not None:
                    v = int(handle.ToInt32())
                    if v:
                        return v
        except Exception:
            pass

        # 2) 某些后端/版本会把句柄直接挂出来
        try:
            win = self._window
            for attr in ("hwnd", "_hwnd"):
                v = getattr(win, attr, None)
                if v:
                    return int(v)
            gui = getattr(win, "gui", None)
            if gui is not None:
                for attr in ("hwnd", "_hwnd"):
                    v = getattr(gui, attr, None)
                    if v:
                        return int(v)
        except Exception:
            pass

        if os.name != "nt":
            return 0

        try:
            user32 = ctypes.windll.user32
            # 句柄是无符号指针，不声明 restype 会按 32 位 int 截断，必须显式声明
            user32.FindWindowW.restype = ctypes.c_void_p
            user32.FindWindowW.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p]

            # 3) 先按当前窗口标题精确查找
            title = ""
            try:
                title = self._window.title or ""
            except Exception:
                title = ""
            for t in (title, APP_TITLE):
                if not t:
                    continue
                h = user32.FindWindowW(None, t)
                if h:
                    return int(h)

            # 4) 枚举顶层窗口，找属于本进程且可见、有标题的那个
            pid_self = os.getpid()
            found = []

            WNDENUMPROC = ctypes.WINFUNCTYPE(
                ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p
            )

            def callback(hwnd, _lparam):
                try:
                    pid = ctypes.c_ulong()
                    user32.GetWindowThreadProcessId(
                        ctypes.c_void_p(hwnd), ctypes.byref(pid)
                    )
                    if pid.value != pid_self:
                        return True
                    if not user32.IsWindowVisible(ctypes.c_void_p(hwnd)):
                        return True
                    # 只要有标题就认为是主窗口
                    length = user32.GetWindowTextLengthW(ctypes.c_void_p(hwnd))
                    if length > 0:
                        found.append(int(hwnd))
                    return True
                except Exception:
                    return True

            user32.EnumWindows(WNDENUMPROC(callback), None)
            if found:
                return found[0]
        except Exception as exc:
            log(f"[窗口] 枚举句柄失败：{exc}")

        return 0

    def get_always_on_top(self) -> bool:
        """返回窗口**真实**的置顶状态（读 WS_EX_TOPMOST，不靠缓存标志）。"""
        hwnd = self._get_hwnd()
        if hwnd:
            real = self._read_topmost(hwnd)
            self._always_on_top = real
            return real
        return bool(self._always_on_top)

    def get_close_behavior(self) -> str:
        raw = read_window_prefs().get("close_behavior")
        if not isinstance(raw, str):
            return "ask"
        value = raw.strip().lower()
        return value if value in self._CLOSE_BEHAVIORS else "ask"

    def set_close_behavior(self, behavior: str) -> bool:
        raw = behavior if isinstance(behavior, str) else ""
        value = raw.strip().lower()
        if value not in self._CLOSE_BEHAVIORS:
            value = "ask"
        prefs = read_window_prefs()
        prefs["close_behavior"] = value
        # 只有真的落盘成功才回 True，否则前端会显示「已保存」但实际不生效
        if not write_window_prefs(prefs):
            return False
        log(f"[窗口] 关闭行为已保存：{value}")
        return True

    def check_nexbox_auto_start(self) -> dict:
        """查询开机自启状态。

        返回 {"ok", "supported", "enabled", "minimizedStart", "message"}。
        非 Windows 时 supported=False，前端据此禁用开关并提示「不支持」。
        """
        if os.name != "nt":
            return {"ok": True, "supported": False, "enabled": False,
                    "minimizedStart": False, "message": "当前系统不支持开机自启"}
        command = read_autostart_command()
        if command and "启动.py" in command and "studio_start.py" not in command:
            if write_autostart(True, _autostart_command("--autostart" in command)):
                command = read_autostart_command()
        return {
            "ok": True,
            "supported": True,
            "enabled": bool(command),
            "minimizedStart": bool(command and "--autostart" in command),
            "message": "",
        }

    def set_nexbox_auto_start(self, enable: bool = False, minimizedStart: bool = False) -> dict:
        """写入 / 删除 HKCU Run 自启项。"""
        if os.name != "nt":
            return {"ok": False, "enabled": False, "message": "当前系统不支持开机自启"}
        want = bool(enable)
        mini = bool(minimizedStart) if want else False
        command = _autostart_command(mini)
        if not write_autostart(want, command):
            return {"ok": False, "enabled": bool(read_autostart_command()),
                    "message": "写入开机自启失败，请检查杀毒软件或权限设置"}
        log(f"[自启] 开机自启已{'开启' if want else '关闭'}"
            + ("（开机最小化启动）" if mini else ""))
        return {"ok": True, "enabled": want, "message": ""}

    def get_system_username(self) -> str:
        try:
            import getpass

            return getpass.getuser()
        except Exception:
            return "User"

    def is_admin(self) -> bool:
        """当前进程是否以管理员身份运行。"""
        try:
            return bool(ctypes.windll.shell32.IsUserAnAdmin())
        except Exception:
            return False

    def restart_as_admin(self) -> dict:
        """以管理员身份重新启动本程序（会弹出 UAC 确认框）。

        做法：用 ShellExecuteW 的 "runas" 谓词启动一个新的提权实例，
        成功后关闭当前窗口，避免出现两个进程。
        """
        if os.name != "nt":
            return {"ok": False, "message": "仅支持 Windows"}

        try:
            if self.is_admin():
                return {"ok": True, "already": True, "message": "当前已经是管理员权限"}
        except Exception:
            pass

        try:
            # 打包版：sys.executable 就是程序本身，直接 runas 起新的自己；
            # 源码运行时 sys.executable 是 Python 解释器，需要带上 main.py。
            python_exe = sys.executable
            if getattr(sys, "frozen", False):
                params = ""
            else:
                script = APP_DIR / "main.py"
                if not script.exists():
                    return {"ok": False, "message": f"找不到入口脚本：{script}"}
                params = f'"{script}"'
            # 透传开发/调试参数，保持重启后行为一致
            for flag in ("--dev", "--debug"):
                if flag in sys.argv:
                    params = f"{params} {flag}".strip()

            # ShellExecuteW 返回 > 32 表示成功；5 表示用户拒绝了 UAC
            ret = ctypes.windll.shell32.ShellExecuteW(
                None,
                "runas",          # 触发 UAC 提权
                python_exe,
                params or None,
                str(APP_DIR),     # 工作目录
                1,                # SW_SHOWNORMAL
            )

            if ret <= 32:
                if ret == 5:
                    msg = "已取消提权（UAC 被拒绝）"
                else:
                    msg = f"提权失败（ShellExecute 返回 {ret}）"
                log(f"[提权] {msg}")
                return {"ok": False, "message": msg}

            log("[提权] 已启动管理员实例，准备关闭当前窗口")
            # ⚠️ 必须先放行关闭事件：destroy() → window.destroy() 在本机 pywebview
            #    WinForms 里走的是 Form.Close() → FormClosing → on_window_closing()。
            #    ask 行为下 _exit_confirmed 为 False 会弹退出确认框、窗口根本不关；
            #    minimize 行为下会被收进托盘——而 destroy() 已先销毁托盘 → 留下
            #    看不见的旧进程占着 5200 端口，新实例只能换随机端口（设置读不到）。
            self._exit_confirmed = True
            self._exit_dialog_open = False
            # 稍等让新窗口起来，再关掉自己，避免"闪一下没了"
            threading.Timer(1.2, self.destroy).start()
            return {"ok": True, "message": "已以管理员身份重新启动"}

        except Exception as exc:
            log(f"[提权] 异常：{exc}")
            return {"ok": False, "message": f"提权失败：{exc}"}

    def read_main_log(self, lines: int = 300) -> dict:
        """读取 main.log 末尾 N 行，供「设置 → 高级 → 运行日志」弹窗直接查看。"""
        try:
            n = int(lines)
        except (TypeError, ValueError):
            n = 300
        n = max(20, min(n, 2000))
        try:
            if not LOG_FILE.is_file():
                return {"ok": True, "text": "（还没有日志内容）", "path": str(LOG_FILE), "size": 0}
            size = LOG_FILE.stat().st_size
            with open(LOG_FILE, "rb") as f:
                if size > 512 * 1024:
                    f.seek(-512 * 1024, os.SEEK_END)
                raw = f.read()
            text = raw.decode("utf-8", errors="replace")
            tail = "\n".join(text.splitlines()[-n:])
            return {"ok": True, "text": tail or "（暂无日志）", "path": str(LOG_FILE), "size": size}
        except OSError as exc:
            return {"ok": False, "text": "", "path": str(LOG_FILE), "size": 0, "message": f"读取日志失败：{exc}"}

    def clear_main_log(self) -> dict:
        """清空 main.log 并写入一条清空标记（在写锁内执行，不会与并发写日志冲突）。"""
        try:
            with _LOG_LOCK:
                if LOG_FILE.exists():
                    try:
                        os.chmod(LOG_FILE, 0o666)
                    except OSError:
                        pass
                LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
                with open(LOG_FILE, "w", encoding="utf-8", newline="\n") as f:
                    f.write(time.strftime("[%Y-%m-%d %H:%M:%S] ") + "[日志] 日志已手动清空\n")
            return {"ok": True, "message": ""}
        except OSError as exc:
            return {"ok": False, "message": f"清空日志失败：{exc}"}

    def open_main_log_folder(self) -> dict:
        """打开 main.log 所在目录（程序根目录）。"""
        try:
            if not LOG_FILE.exists():
                log("[日志] 用户打开日志目录（当前尚无日志内容）")
            os.startfile(str(LOG_FILE.parent))  # type: ignore[attr-defined]
            return {"ok": True, "message": ""}
        except OSError as exc:
            return {"ok": False, "message": f"打开日志所在位置失败：{exc}"}

    def open_main_log_file(self) -> dict:
        """用系统默认关联程序（记事本）直接打开 main.log。"""
        try:
            if not LOG_FILE.exists():
                log("[日志] 初始化 main.log")
            os.startfile(str(LOG_FILE))  # type: ignore[attr-defined]
            return {"ok": True, "message": ""}
        except OSError as exc:
            return {"ok": False, "message": f"打开日志文件失败：{exc}"}

    def log_client(self, event: str, detail: str = "") -> dict:
        """把前端的关键操作记进 main.log（前缀 `[前端]`），方便复盘。

        为什么需要它
        ------------
        前端跑在 WebView 里，`console.log` 用户看不到、也没法发出来。
        用户点了「+ 添加」→ 选目录 → 选入口 → 建卡片 这一整条链路，
        出问题时**唯一能定位的依据**就是每一步实际传了什么参数。

        所以前端在关键节点调这个方法，后端统一落到项目根 `main.log`，
        和已有的 `[文件库]` / `[启动器]` 日志混在一起按时间排序 ——
        一个文件就能看到「前端说要干什么 → 后端收到什么 → 后端返回什么」。

        参数
        ----
        event  : 事件名（`add:pick`、`entry:pick`、`batch:start` 这类）
        detail : 附带的 JSON 字符串（前端 `JSON.stringify` 好再传，别传对象）

        永不抛异常：日志写失败绝不能影响用户操作。
        """
        try:
            ev = str(event or "").strip()[:80] or "(空事件)"
            body = str(detail or "")
            # 单条日志别太长，否则 main.log 会被一个巨大的 JSON 撑爆
            if len(body) > 4000:
                body = body[:4000] + f"…（截断，原长 {len(body)}）"
            log(f"[前端] {ev} {body}".rstrip())
            return {"ok": True, "message": ""}
        except Exception as exc:  # noqa: BLE001 - 日志通道本身绝不能炸
            return {"ok": False, "message": str(exc)}

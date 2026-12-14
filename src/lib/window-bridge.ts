/**
 * pywebview 窗口控制桥接
 *
 * 本应用用 pywebview 做桌面外壳，窗口的拖动 / 缩放 / 最大化都由原生窗口负责，
 * 前端只需要把「最小化 / 最大化 / 关闭」三个按钮的点击映射到 Python 端。
 *
 * Python 端在 main.py 的 Api 类里实现：
 *   minimize() / toggle_maximize() / is_maximized() / close()
 *   get_close_behavior() / set_close_behavior(behavior)
 *
 * 在浏览器里直接调试时（没有 pywebview），自动降级为无操作，不会报错。
 */

type PywebviewApi = {
  minimize?: () => Promise<boolean>;
  toggle_maximize?: () => Promise<boolean>;
  is_maximized?: () => Promise<boolean>;
  close?: () => Promise<void>;
  start_drag?: () => Promise<boolean>;
  confirm_exit?: (minimize: boolean, remember: boolean) => Promise<unknown>;
  cancel_exit?: () => Promise<unknown>;
  get_close_behavior?: () => Promise<string>;
  set_close_behavior?: (behavior: string) => Promise<boolean>;
  ping?: () => Promise<string>;
};

declare global {
  interface Window {
    pywebview?: { api?: PywebviewApi };
  }
}

function api(): PywebviewApi | null {
  return typeof window !== "undefined" ? window.pywebview?.api ?? null : null;
}

/** pywebview 的 api 对象是注入的，注入时机略晚于页面加载，需要等一小会儿 */
export function waitForPywebview(timeoutMs = 3000): Promise<boolean> {
  if (api()) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("pywebviewready", onReady);
      resolve(ok);
    };
    const onReady = () => done(!!api());
    window.addEventListener("pywebviewready", onReady);
    setTimeout(() => done(!!api()), timeoutMs);
  });
}

export const win = {
  async minimize(): Promise<void> {
    try {
      await api()?.minimize?.();
    } catch (e) {
      console.warn("[窗口] 最小化失败", e);
    }
  },

  /** 切换最大化，返回切换后是否最大化（拿不到就返回 false） */
  async toggleMaximize(): Promise<boolean> {
    try {
      const r = await api()?.toggle_maximize?.();
      return !!r;
    } catch (e) {
      console.warn("[窗口] 最大化切换失败", e);
      return false;
    }
  },

  async isMaximized(): Promise<boolean> {
    try {
      return !!(await api()?.is_maximized?.());
    } catch {
      return false;
    }
  },

  /** 关闭：由 Python 端按用户设定的行为处理（询问 / 直接退出 / 最小化） */
  async close(): Promise<void> {
    try {
      const a = api();
      if (a?.close) {
        await a.close();
      } else {
        // 浏览器调试环境：没有原生窗口可关，给个提示
        console.info("[窗口] 当前不在 pywebview 中运行，关闭按钮无实际操作");
      }
    } catch (e) {
      console.warn("[窗口] 关闭失败", e);
    }
  },

  /** 开始拖动窗口（交给系统原生移动循环，支持贴边 / 多屏） */
  async startDrag(): Promise<boolean> {
    try {
      return !!(await api()?.start_drag?.());
    } catch (e) {
      console.warn("[窗口] 拖动失败", e);
      return false;
    }
  },

  /** 退出确认结果：minimize=true 缩小到托盘，remember=true 记住不再提醒 */
  async confirmExit(minimize: boolean, remember: boolean): Promise<boolean> {
    try {
      const fn = api()?.confirm_exit;
      if (typeof fn !== "function") return false;
      await fn(minimize, remember);
      return true;
    } catch (e) {
      console.warn("[窗口] 退出确认失败", e);
      return false;
    }
  },

  /** 取消退出（只关闭确认框） */
  async cancelExit(): Promise<void> {
    try {
      await api()?.cancel_exit?.();
    } catch (e) {
      console.warn("[窗口] 取消退出失败", e);
    }
  },

  async getCloseBehavior(): Promise<"ask" | "close" | "minimize"> {
    try {
      const v = await api()?.get_close_behavior?.();
      return v === "close" || v === "minimize" ? v : "ask";
    } catch {
      return "ask";
    }
  },

  /** 保存关闭行为，返回后端是否真的落盘成功。
   *
   * 后端 set_close_behavior 在文件写不进去（只读/被占用/磁盘满）时返回 False。
   * 以前这里签名是 Promise<void> 且丢掉返回值，前端于是无论成败都当成功：
   * 用户把「关闭按钮行为」改成「最小化到托盘」，界面显示已生效，
   * 但窗口设置.json 根本没写进去，点关闭仍弹「确定要关闭吗」。
   */
  async setCloseBehavior(behavior: "ask" | "close" | "minimize"): Promise<boolean> {
    try {
      const fn = api()?.set_close_behavior;
      // 浏览器调试环境没有后端：不算失败，也不假装保存成功
      if (typeof fn !== "function") return false;
      const r = await fn(behavior);
      return r !== false;
    } catch (e) {
      console.warn("[窗口] 保存关闭行为失败", e);
      return false;
    }
  },
};
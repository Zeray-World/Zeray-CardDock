// 从 src/lib/native-bridge.ts 拆分：pywebview / WebView2 原生桥接核心与 native.call
/**
 * 原生能力桥接（真实后端）
 *
 * 原 NexBox 用 Tauri 的 invoke() 调 Rust。本项目改用 pywebview，
 * 后端能力都挂在 window.pywebview.api 上，这里做统一封装。
 *
 * 用法：
 *   const r = await native.call("is_admin");
 *   const r = await native.call("check_nexbox_auto_start");
 *
 * 浏览器调试时（无 pywebview）返回 null，调用方自行降级。
 */

export type NativeApi = Record<string, (...args: unknown[]) => Promise<unknown>>;

export function getApi(): NativeApi | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { pywebview?: { api?: NativeApi } };
  return w.pywebview?.api ?? null;
}

/**
 * api 是否**已经填充了方法**。
 *
 * pywebview 注入分两步：先执行 api.js 建出 `window.pywebview = { api: {} }`，
 * 再由 finish.js 调 `_createApi(...)` 把 Python 方法逐个挂到 api 上。两步之间
 * api 是空对象 —— 此时只看「api 存在」会误判成「有后端」，随后
 * `native.call()` 找不到方法直接返回 null，界面给出
 * 「当前不在桌面环境」这类**假错误**（测速按钮可点但一点就报错、管理员状态判 false）。
 */
export function hasApiMethods(api: NativeApi | null): api is NativeApi {
  if (!api) return false;
  try {
    return Object.keys(api).length > 0;
  } catch {
    return false;
  }
}

/** 是否运行在 pywebview 桌面环境（要求 api 方法已注入） */
export function hasNative(): boolean {
  return hasApiMethods(getApi());
}

/**
 * 等待并返回 pywebview 的 api 对象。
 *
 * pywebview 的 api 是页面加载完成后才注入的，直接读 window.pywebview.api
 * 很可能拿到 undefined，进而误判为「无后端」并回退到演示数据。
 * 所有需要真实后端的地方都应该用这个（而不是直接读 window.pywebview）。
 */
export async function getNativeApi(
  timeout = 3000
): Promise<Record<string, (...args: unknown[]) => Promise<unknown>> | null> {
  const read = () => {
    if (typeof window === "undefined") return null;
    const w = window as unknown as {
      pywebview?: { api?: Record<string, (...args: unknown[]) => Promise<unknown>> };
    };
    const api = w.pywebview?.api ?? null;
    // 同 hasNative：api 空对象（_createApi 尚未跑）不能当成「已就绪」，
    // 否则调用方拿到空 api 会一路返回 null，被误判成「没有后端」。
    return hasApiMethods(api as NativeApi | null) ? api : null;
  };

  const existing = read();
  if (existing) return existing;

  return new Promise((resolve) => {
    let done = false;
    let timer = 0;
    const finish = (v: ReturnType<typeof read>) => {
      if (done) return;
      done = true;
      window.removeEventListener("pywebviewready", onReady);
      window.clearInterval(timer);
      resolve(v);
    };
    const onReady = () => finish(read());
    window.addEventListener("pywebviewready", onReady);
    // 轮询兜底：某些情况下 ready 事件早于我们的监听
    let tries = 0;
    timer = window.setInterval(() => {
      tries += 1;
      const a = read();
      if (a || tries * 100 >= timeout) finish(a);
    }, 100);
  });
}

/** 是否存在 pywebview 外壳（哪怕 api 方法还没挂上） */
export function hasPywebviewShell(): boolean {
  if (typeof window === "undefined") return false;
  return !!(window as unknown as { pywebview?: unknown }).pywebview;
}

/**
 * 是否处于 WebView2 宿主里（pywebview 在 Windows 上就是用 WebView2 承载页面）。
 *
 * 为什么需要单独判断：pywebview 的注入顺序是「页面加载完成 → NavigationCompleted
 * → 起线程执行 api.js / finish.js 才出现 window.pywebview」。而前端 bundle 在
 * 缓存命中时可能在这之前就跑完了 React 首屏 effect，此时连 `window.pywebview`
 * 这个外壳都还不存在。
 *
 * 以前 getApiReady() 只看 hasPywebviewShell()，外壳不在就当成「浏览器调试」立刻
 * 返回 null —— 实测后果（用户反馈「启动第二次突然出现一堆测试卡片」）：
 *   第二次启动资源走缓存、JS 跑得更早 → 抢在注入之前调 load_app_data → 立刻
 *   返回 null → loadLaunchers 回落到 localStorage 里的旧镜像（以前测试留下的
 *   4 张垃圾卡），界面显示一堆无关卡片；更危险的是此时 healthy 仍为 true，
 *   只要用户随便点一下（切标签/收藏）就会把这堆垃圾整份写回 程序列表.json。
 *
 * WebView2 的 `window.chrome.webview` 由宿主在页面脚本执行前就注入，即使在
 * `window.pywebview` 还没出现时也能可靠判断「这是桌面外壳，不是普通浏览器」。
 */
export function hasWebView2Host(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as { chrome?: { webview?: unknown } };
  return !!w.chrome?.webview;
}

/** 是否运行在桌面外壳里（pywebview 对象已出现，或 WebView2 宿主已存在但 api 还没注入） */
export function isDesktopShell(): boolean {
  return hasPywebviewShell() || hasWebView2Host();
}

/**
 * 取「已就绪」的 api：
 * - 方法已注入 → 直接用
 * - 浏览器调试（压根没有 pywebview 外壳）→ 立刻返回 null，不制造无谓等待
 * - 外壳在、方法还没注入（pywebview 冷启动那几十毫秒）→ 等它注入再取
 *
 * 旧实现直接同步读 api，冷启动那次调用必然拿到空 api → 返回 null →
 * 界面报「当前不在桌面环境」，而调用方（如首页管理员状态）只跑一次，
 * 之后就再也不会纠正。
 */
/**
 * 共享的「等待 api 注入完成」in-flight promise。
 *
 * ⚠️ 为什么必须共享：`getApiReady` 以前每次调用都会自己走一遍 `getNativeApi(3000)`，
 *    各建一个轮询器、各等最多 3 秒。首屏会并发发起 loadLaunchers / dataStatus /
 *    checkPathsExist / getThumbnailCacheInfo 好几个调用 —— pywebview 的 api.js 已注入
 *    但 `_createApi` 还没跑完的那几十毫秒里，这些调用全部被推迟，而且是**各自**推迟。
 *    如果 `_createApi` 因后端异常永远不完成，每个调用都白等满 3 秒，
 *    界面像卡死却没有任何 loading 提示。共享一个 promise 后只等一次。
 */
export let pendingNativeWait: Promise<NativeApi | null> | null = null;

export async function getApiReady(): Promise<NativeApi | null> {
  const direct = getApi();
  if (hasApiMethods(direct)) return direct;
  // ⚠️ 不能只认 window.pywebview：WebView2 宿主里的 api 注入晚于页面首次执行，
  //    外壳还没出现 ≠ 浏览器调试。只要在 WebView2 宿主里就必须等 pywebviewready。
  if (!hasPywebviewShell() && !hasWebView2Host()) return null;
  if (!pendingNativeWait) {
    const p = getNativeApi(5000).then((api) => (api as NativeApi | null) ?? null);
    pendingNativeWait = p;
    // 等完之后清空，让「后端后来才起来」的场景还能重新尝试。
    // ⚠️ 必须比对 `pendingNativeWait === p`：如果这期间已经有新的等待被创建，
    //    无条件置 null 会把那个新的也清掉，下一次调用又要重新等 3 秒。
    void p.finally(() => {
      if (pendingNativeWait === p) pendingNativeWait = null;
    });
  }
  return pendingNativeWait;
}

export const native = {
  /** 调用后端方法；不存在或失败返回 null */
  async call<T = unknown>(method: string, ...args: unknown[]): Promise<T | null> {
    const api = await getApiReady();
    const fn = api?.[method];
    if (typeof fn !== "function") return null;
    try {
      return (await fn(...args)) as T;
    } catch (e) {
      console.warn(`[native] ${method} 调用失败`, e);
      return null;
    }
  },

  /** 调用后端方法，失败时返回调用方给的兜底值 */
  async callOr<T>(method: string, fallback: T, ...args: unknown[]): Promise<T> {
    const api = await getApiReady();
    const fn = api?.[method];
    if (typeof fn !== "function") return fallback;
    try {
      const r = (await fn(...args)) as T | null | undefined;
      return r === null || r === undefined ? fallback : r;
    } catch (e) {
      console.warn(`[native] ${method} 调用失败`, e);
      return fallback;
    }
  },
};

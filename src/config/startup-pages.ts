/**
 * 可选的「默认启动页面」清单。
 *
 * 只列**当前真实存在**的路由（见 src/App.tsx 里的 Route 注册）。
 * 硬件 / Agent / 测速 三个页面已整体删除，这里必须同步删掉 ——
 * 否则设置里还能选到已删页面，选了之后被兜底路由踢回首页，
 * 看起来就像「设置没生效」。
 *
 * App.tsx 的首启跳转与设置页的下拉框共用这份清单，改这里即可同时生效。
 */
export interface StartupPageOption {
  value: string;
  labelKey: string;
}

export const STARTUP_PAGES: StartupPageOption[] = [
  { value: "/", labelKey: "sidebar.home" },
  { value: "/settings", labelKey: "sidebar.settings" },
];

/** 白名单：防止历史脏数据把启动页跳到不存在的路由 */
export const STARTUP_PAGE_VALUES: string[] = STARTUP_PAGES.map((p) => p.value);

export const STARTUP_PAGE_STORE_KEY = "nexbox_startup_page";

/** 读取用户设置的启动页，非法值一律回落首页 */
export function readStartupPage(): string {
  try {
    const v = localStorage.getItem(STARTUP_PAGE_STORE_KEY);
    return v && STARTUP_PAGE_VALUES.includes(v) ? v : "/";
  } catch {
    return "/";
  }
}

/** 校验一个值是否是合法的启动页 */
export function isValidStartupPage(value: unknown): value is string {
  return typeof value === "string" && STARTUP_PAGE_VALUES.includes(value);
}

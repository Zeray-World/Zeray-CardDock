import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";

/** 是否存在打开的浮层（弹窗/菜单/下拉）——浮层自己响应 Esc 关闭，全局返回让路 */
export function isOverlayOpen(): boolean {
  return !!document.querySelector(
    '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'
  );
}

/**
 * 各详情页的入口页映射：Esc 回到打开该页面的入口页，
 * 不按浏览历史一路回退。入口页本身（侧边栏一级页面）不在映射内，按 Esc 无动作。
 *
 * 注意：本版只保留首页 / 硬件 / AI Agent / 网络测速 / 设置五个页面，
 * 都是侧边栏一级页面，没有「子页 → 入口页」的层级关系，故映射表暂为空。
 * 之前残留的 /builtin-tools、/optimization 及其子页映射已随页面删除一并清理
 * （留着会让 Esc 跳到不存在的路由，被兜底路由踢回首页）。
 */
const PAGE_PARENT: Record<string, string> = {};

/**
 * 动态路由（带参数）的返回映射：按前缀匹配，取最长命中。
 * 本版没有带参数的详情子页，故为空；保留该机制供后续加子页时使用。
 */
const PAGE_PARENT_PREFIX: Array<[string, string]> = [];

export function resolveParent(pathname: string): string | undefined {
  let best: [string, string] | undefined;
  for (const rule of PAGE_PARENT_PREFIX) {
    if (pathname.startsWith(rule[0]) && (!best || rule[0].length > best[0].length)) {
      best = rule;
    }
  }
  return best ? best[1] : PAGE_PARENT[pathname];
}

/**
 * 全局 Esc 返回入口页（仅主窗口，挂载于 MainLayout）。
 * 以下情况不处理，交给具体组件：
 * - 事件已被其他处理器消费（preventDefault / stopPropagation）
 * - 焦点在输入框/可编辑元素（页内 Esc 取消编辑、热键录制取消等）
 * - 存在打开的浮层（Chakra Modal / 菜单 / 下拉）
 * - 当前是入口页/一级页面（无上级可返回）
 */
export function useEscBack() {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      if (e.defaultPrevented) return;

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (isOverlayOpen()) return;

      const parent = resolveParent(location.pathname);
      if (!parent) return;
      navigate(parent);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, location.pathname]);
}

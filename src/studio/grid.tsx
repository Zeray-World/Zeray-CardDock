import { useLayoutEffect, useState, useRef } from "react";
import type { LauncherItem } from "../lib/launchers";
/** Large uniform grids render a window plus two rows of overscan. */
export function CardWindow({
  items,
  render,
  enabled,
}: {
  items: LauncherItem[];
  render: (i: LauncherItem, index: number) => React.ReactNode;
  enabled: boolean;
}) {
  const marker = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState([0, 60, 0, 0]);
  const big = enabled && items.length > 250 && !items.some((i) => i.span > 1);
  useLayoutEffect(() => {
    const grid = marker.current?.parentElement;
    const scroll = grid?.closest("[data-dock-scroll]") as HTMLElement;
    if (!big || !grid || !scroll) return;
    let frame = 0;
    const layout = () => {
      const style = getComputedStyle(grid),
        cols = style.gridTemplateColumns.split(" ").length;
      const row =
        grid.querySelector<HTMLElement>(".program-card")?.offsetHeight;
      if (!row) return;
      const gap = parseFloat(style.rowGap) || 0,
        h = Math.round(row) + gap;
      const start = Math.max(0, Math.floor(scroll.scrollTop / h) - 2);
      const total = Math.ceil(items.length / cols);
      const first = Math.min(start, Math.max(0, total - 1));
      const last = Math.min(
        total,
        first + Math.ceil(scroll.clientHeight / h) + 6,
      );
      const next = [
        first * cols,
        last * cols,
        Math.max(0, first * h - gap),
        Math.max(0, (total - last) * h - gap),
      ];
      setRange((prev) => (prev.every((n, k) => n === next[k]) ? prev : next));
    };
    const request = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(layout);
    };
    const observer = new ResizeObserver(request);
    observer.observe(scroll);
    observer.observe(grid);
    scroll.addEventListener("scroll", request);
    const t = setTimeout(request, 800);
    request();
    return () => {
      clearTimeout(t);
      cancelAnimationFrame(frame);
      observer.disconnect();
      scroll.removeEventListener("scroll", request);
    };
  }, [big, items]);
  if (!big) return <>{items.map(render)}</>;
  const [from, to, top, bottom] =
    range[0] >= items.length ? [0, 60, 0, 0] : range;
  return (
    <>
      <div hidden ref={marker} />
      {!!top && <div style={{ gridColumn: "1/-1", height: top }} />}
      {items.slice(from, to).map((it, k) => render(it, k + from))}
      {!!bottom && <div style={{ gridColumn: "1/-1", height: bottom }} />}
    </>
  );
}
export function boxSelect(
  e: React.PointerEvent<HTMLElement>,
  apply: (ids: Set<string>) => void,
) {
  if (
    e.button !== 0 ||
    (e.target as HTMLElement).closest(".program-card,button,input")
  )
    return;
  const root = e.currentTarget,
    box = document.createElement("div");
  if (!root.querySelector(".ds-grid")) return;
  const bounds = root.getBoundingClientRect();
  box.style.cssText =
    "position:fixed;pointer-events:none;border:1px solid;border-radius:5px;z-index:1400";
  const theme = getComputedStyle(root);
  box.style.background = theme.getPropertyValue("--ds-soft");
  box.style.borderColor = theme.getPropertyValue("--ds-accent");
  document.body.appendChild(box);
  const startX = e.clientX,
    startY = e.clientY;
  const move = (v: PointerEvent) => {
    const x = Math.max(bounds.left, Math.min(bounds.right, v.clientX)),
      y = Math.max(bounds.top, Math.min(bounds.bottom, v.clientY));
    const l = Math.min(x, startX),
      t = Math.min(y, startY),
      r = Math.max(x, startX),
      b = Math.max(y, startY);
    Object.assign(box.style, {
      left: l + "px",
      top: t + "px",
      width: r - l + "px",
      height: b - t + "px",
    });
  };
  const finish = () => {
    const rect = box.getBoundingClientRect(),
      ids = new Set<string>();
    if (rect.width + rect.height > 6) {
      root.querySelectorAll<HTMLElement>(".program-card").forEach((c) => {
        const a = c.getBoundingClientRect();
        if (
          a.left < rect.right &&
          a.right > rect.left &&
          a.top < rect.bottom &&
          a.bottom > rect.top
        )
          ids.add(c.dataset.itemId);
      });
      apply(ids);
    }
    box.remove();
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", finish);
    window.removeEventListener("blur", finish);
    window.removeEventListener("pointercancel", finish);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", finish);
  window.addEventListener("blur", finish);
  window.addEventListener("pointercancel", finish);
}

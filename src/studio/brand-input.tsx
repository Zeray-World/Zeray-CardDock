// 从 src/studio/Studio.tsx 拆分：品牌路径输入组件 BrandInput
import { useState, useRef, useEffect, useLayoutEffect, useMemo } from "react";
import {
  activity,
  clearStats,
  hydrate,
  options,
  saveOptions,
  studioCall,
  invoke,
  recover,
  quiet,
  today,
} from "./runtime";

export function BrandInput() {
  const [val, setVal] = useState<string>(() => options.brandName || "Zeray-World");
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef(val);
  latest.current = val;

  const commit = (raw: string) => {
    const next = raw || "Zeray-World";
    options.brandName = next;
    void saveOptions().catch(() => {});
  };
  useEffect(
    () => () => {
      if (timer.current !== undefined) window.clearTimeout(timer.current);
      if (latest.current && options.brandName !== latest.current) {
        options.brandName = latest.current;
        void saveOptions().catch(() => {});
      }
    },
    [],
  );
  return (
    <input
      className="ds-brand-input"
      type="text"
      value={val}
      maxLength={32}
      spellCheck={false}
      aria-label="工作台名称"
      title="自定义工作台名称（自动保存）"
      placeholder="Zeray-World"
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => {
        const next = e.target.value;
        setVal(next);
        latest.current = next;
        options.brandName = next;
        if (timer.current !== undefined) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
          timer.current = undefined;
          if (next) commit(next);
        }, 400);
      }}
      onBlur={() => {
        if (timer.current !== undefined) {
          window.clearTimeout(timer.current);
          timer.current = undefined;
        }
        const trimmed = latest.current.trim() || "Zeray-World";
        setVal(trimmed);
        latest.current = trimmed;
        commit(trimmed);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
      }}
    />
  );
}

/**
 * 万能空值代理（仅用于纯 UI 演示版的 Tauri mock 层）
 *
 * 背景：NexBox 前端大量代码直接读取后端返回值的属性，例如
 *   const info = await invoke("get_disk_health"); info.items.map(...)
 * 在没有 Rust 后端的情况下，mock 若返回 null，这些读取会抛异常，
 * 进而让整页被错误边界接管（表现为「该区域渲染出错」）。
 *
 * 本模块提供一个"读什么都安全"的代理对象：
 *   - 任意属性访问 → 继续返回代理本身
 *   - 数组方法 / 迭代 → 视为空数组
 *   - 数值方法（toFixed 等）→ 返回 "0"
 *   - 布尔判断 → false
 *
 * 注意：目标必须是「普通对象」而不是函数。
 * 因为函数自有属性 prototype 是 non-configurable，Proxy 的 get 必须原样返回它，
 * 否则会触发 TypeError（Proxy invariant violation）。
 */

function makeMagic(): any {
  const target: Record<string, unknown> = {};

  const handler: ProxyHandler<Record<string, unknown>> = {
    get(_t, prop) {
      // —— JS 内部协议 ——
      if (prop === Symbol.toPrimitive) {
        return (hint: string) => (hint === "number" ? 0 : "");
      }
      if (prop === Symbol.iterator) {
        return function* () {
          /* 空迭代：可安全用于 [...x] / for...of */
        };
      }
      if (prop === Symbol.asyncIterator) {
        return async function* () {
          /* 空异步迭代 */
        };
      }
      if (prop === Symbol.toStringTag) return "Object";
      if (prop === "then") return undefined; // 避免被当作 thenable 而让 await 挂起

      // —— 类型转换 / 序列化 ——
      if (prop === "toString" || prop === "toLocaleString") return () => "";
      if (prop === "valueOf") return () => 0;
      if (prop === "toJSON") return () => ({});
      if (prop === "toFixed" || prop === "toPrecision" || prop === "toExponential") return () => "0";
      if (prop === "constructor") return Object;

      // —— 长度 / 计数 ——
      if (prop === "length" || prop === "size" || prop === "count") return 0;

      // —— 数组方法 ——
      if (prop === "map" || prop === "filter" || prop === "slice" || prop === "concat" || prop === "flat") {
        return () => [];
      }
      if (prop === "forEach") return () => undefined;
      if (prop === "some") return () => false;
      if (prop === "every") return () => true;
      if (prop === "find") return () => undefined;
      if (prop === "findIndex") return () => -1;
      if (prop === "reduce") return (_fn?: unknown, init?: unknown) => init;
      if (prop === "join") return () => "";
      if (prop === "includes" || prop === "has" || prop === "test") return () => false;
      if (prop === "push" || prop === "unshift" || prop === "add") return () => 0;
      if (prop === "keys" || prop === "values" || prop === "entries") return () => [];

      // —— 字符串方法（避免 .match / .split / .replace 崩溃）——
      if (prop === "match" || prop === "matchAll" || prop === "split") return () => [];
      if (prop === "replace" || prop === "replaceAll") return () => "";
      if (prop === "trim" || prop === "toLowerCase" || prop === "toUpperCase") return () => "";
      if (prop === "startsWith" || prop === "endsWith") return () => false;
      if (prop === "charAt" || prop === "substring" || prop === "substr") return () => "";

      // —— 其余一律继续返回代理，支持任意深度链式访问 ——
      return makeMagic();
    },

    has() {
      return true;
    },

    // Object.keys / 展开运算符等能正常工作
    ownKeys() {
      return [];
    },

    getOwnPropertyDescriptor() {
      return { configurable: true, enumerable: true, value: makeMagic(), writable: true };
    },
  };

  return new Proxy(target, handler);
}

/** 单例，避免重复创建代理对象 */
export const MAGIC_EMPTY: any = makeMagic();

/** 判断某个命令是否应返回"万能空值" */
export function shouldReturnMagic(cmd: string): boolean {
  return /^(get_|scan_|list_|query_|check_|read_|fetch_)/.test(cmd);
}
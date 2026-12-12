/**
 * 非 Hook 版的 useColorModeValue。
 *
 * 背景：NexBox 原项目里有大量把 `useColorModeValue(...)` 直接写在 JSX 里的写法
 * （例如 `<Text color={useColorModeValue("gray.500", "#999")}>`），
 * 这在 React 中属于「条件式调用 Hook」，会触发 hooks 顺序错误并可能导致整页崩溃。
 *
 * 这里提供一个纯函数替代：直接读取 Chakra 写在 <body> 上的明暗主题 class。
 * 主题切换时 Chakra 会重渲染整棵组件树，因此这里读到的值始终是最新的。
 * 返回的仍是主题 token 字符串（如 "gray.500"），与 useColorModeValue 行为一致。
 */
export function cmv(light: string, dark: string): string {
  if (typeof document === "undefined") return light;
  const body = document.body;
  if (!body) return light;
  return body.classList.contains("chakra-ui-dark") ? dark : light;
}

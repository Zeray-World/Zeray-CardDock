// 从 src/components/home/launcher-tools.tsx 拆分：启动器工具弹窗共享样式常量
export const PANEL_BG = "var(--z-panel-bg)";

export const PANEL_BORDER = "var(--z-panel-border)";

export const TEXT_MAIN = "var(--z-text)";

export const TEXT_SUB = "var(--z-text-sub)";

export const ACCENT = "var(--z-accent)";

export const panelProps = {
  bg: PANEL_BG,
  border: "1px solid",
  borderColor: PANEL_BORDER,
  borderRadius: "20px",
  backdropFilter: "var(--z-backdrop)",
  boxShadow: "0 30px 80px -30px rgba(0,0,0,0.85)",
  color: TEXT_MAIN,
} as const;

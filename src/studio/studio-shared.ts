// 从 src/studio/Studio.tsx 拆分：工作台共享类型、分页配置与辅助函数
import {
  Layers,
  Library,
  TimerReset,
  ArrowLeftRight,
  FolderInput,
  BarChart3,
  SlidersHorizontal,
  HardDrive,
  Globe,
  Plus,
  X,
  Play,
  ChevronUp,
  ChevronDown,
  ArrowRight,
  ArrowLeft,
  Save,
  Check,
  Search,
} from "lucide-react";
import {
  createId,
  normalizeLauncherData,
  isLibraryPath,
  isExecutablePath,
  removeRecentByIds,
  readRecentSync,
  type LauncherData as Data,
  type LauncherItem as Card,
} from "../lib/launchers";

export type Panel =
  | "plan"
  | "link"
  | "edit"
  | "library"
  | "stack"
  | "history"
  | "repair"
  | "scan"
  | "stats"
  | "move"
  | "transfer"
  | "settings"
  | "result";

export const sections = [
  ["library", "收藏库", Library],
  ["plan", "组合启动", Layers],
  ["link", "网址卡片", Globe],
  ["scan", "自动整理", FolderInput],
  ["repair", "路径修复", ArrowLeftRight],
  ["history", "操作历史", TimerReset],
  ["stats", "使用统计", BarChart3],
  ["transfer", "迁移与空间", HardDrive],
  ["settings", "偏好设置", SlidersHorizontal],
] as const;

export const fmt = (n = 0) =>
  n > 1024 ** 3
    ? (n / 1024 ** 3).toFixed(2) + " GB"
    : n > 1024 ** 2
      ? (n / 1024 ** 2).toFixed(1) + " MB"
      : Math.ceil(n / 1024) + " KB";

export type Props = {
  data: Data;
  page: any;
  tab: any;
  selected: Card[];
  save: (d: Data) => Promise<{ ok: boolean; message: string }>;
  launch: (it: Card) => void;
  reveal: (it: Card) => void;
  goto: (hit: any) => void;
  clear: () => void;
  missing: Set<string>;
  active: boolean;
  toast: any;
};

export type Open = {
  page: Panel;
  item?: Card;
  text?: string;
  key: number;
  guide: boolean;
};

export const recent: Data[] = [],
  redo: Data[] = [];

export function hitsOf(d: Data) {
  return (d?.pages || []).flatMap((p) =>
    p.tabs.flatMap((t) =>
      t.items.map((item) => ({
        item,
        pageId: p.id,
        pageName: p.name,
        tabId: t.id,
        tabName: t.name,
      })),
    ),
  );
}

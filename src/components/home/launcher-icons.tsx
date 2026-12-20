/**
 * 启动器图标集
 * ============
 *
 * 用户说「可以用程序提供的图标」——这里就是程序提供的那一套。
 * 图标名以 `preset:<key>` 的形式存进 程序列表.json，换机器/换分辨率都不会丢，
 * 也不占磁盘（对比之下用户自选图片会复制进图标目录）。
 */

import {
  Aperture,
  BookOpen,
  Boxes,
  Briefcase,
  Brush,
  Bug,
  Camera,
  Clapperboard,
  Cloud,
  Code2,
  Coffee,
  Compass,
  Cpu,
  Database,
  Download,
  Dumbbell,
  Film,
  Flame,
  Folder,
  Gamepad2,
  Gift,
  Globe,
  GraduationCap,
  Headphones,
  Heart,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  MessageCircle,
  Monitor,
  Music,
  Package,
  Palette,
  Plane,
  Puzzle,
  Rocket,
  Server,
  Shield,
  ShoppingBag,
  Sparkles,
  Star,
  Terminal,
  Wallet,
  Wrench,
  Zap,
} from "lucide-react";

/** lucide 图标组件的公共签名（不引它的类型，避免版本差异导致类型报错） */
type IconComponent = React.ComponentType<{ size?: number | string; strokeWidth?: number }>;

export interface PresetIcon {
  key: string;
  label: string;
  Icon: IconComponent;
}

/** 程序内置图标库（添加分页 / 更换图标时选） */
export const PRESET_ICONS: PresetIcon[] = [
  { key: "grid", label: "网格", Icon: LayoutGrid },
  { key: "game", label: "游戏", Icon: Gamepad2 },
  { key: "work", label: "工作", Icon: Briefcase },
  { key: "code", label: "代码", Icon: Code2 },
  { key: "browser", label: "浏览", Icon: Globe },
  { key: "film", label: "影视", Icon: Film },
  { key: "music", label: "音乐", Icon: Music },
  { key: "image", label: "图片", Icon: ImageIcon },
  { key: "folder", label: "文件夹", Icon: Folder },
  { key: "tool", label: "工具", Icon: Wrench },
  { key: "chat", label: "聊天", Icon: MessageCircle },
  { key: "study", label: "学习", Icon: GraduationCap },
  { key: "ai", label: "AI", Icon: Sparkles },
  { key: "cloud", label: "云端", Icon: Cloud },
  { key: "design", label: "设计", Icon: Palette },
  { key: "terminal", label: "终端", Icon: Terminal },
  { key: "download", label: "下载", Icon: Download },
  { key: "star", label: "收藏", Icon: Star },
  { key: "flame", label: "热门", Icon: Flame },
  { key: "zap", label: "效率", Icon: Zap },
  { key: "rocket", label: "启动", Icon: Rocket },
  { key: "book", label: "阅读", Icon: BookOpen },
  { key: "camera", label: "摄影", Icon: Camera },
  { key: "heart", label: "常用", Icon: Heart },
  { key: "shield", label: "安全", Icon: Shield },
  { key: "cpu", label: "硬件", Icon: Cpu },
  { key: "monitor", label: "显示", Icon: Monitor },
  { key: "shop", label: "购物", Icon: ShoppingBag },
  { key: "plane", label: "出行", Icon: Plane },
  { key: "fitness", label: "健身", Icon: Dumbbell },
  { key: "audio", label: "音频", Icon: Headphones },
  { key: "debug", label: "调试", Icon: Bug },
  { key: "layers", label: "多开", Icon: Layers },
  { key: "package", label: "软件", Icon: Package },
  { key: "server", label: "服务", Icon: Server },
  { key: "database", label: "数据", Icon: Database },
  { key: "brush", label: "美化", Icon: Brush },
  { key: "coffee", label: "休闲", Icon: Coffee },
  { key: "gift", label: "福利", Icon: Gift },
  { key: "boxes", label: "库存", Icon: Boxes },
  { key: "compass", label: "导航", Icon: Compass },
  { key: "aperture", label: "镜头", Icon: Aperture },
  { key: "clapper", label: "剪辑", Icon: Clapperboard },
  { key: "puzzle", label: "扩展", Icon: Puzzle },
  { key: "wallet", label: "财务", Icon: Wallet },
];

const PRESET_MAP = new Map(PRESET_ICONS.map((p) => [p.key, p]));

/** 取出预设图标的 key（兼容历史数据里不带 preset: 前缀的裸 key） */
export function presetKeyOf(icon: string | undefined): string | null {
  if (!icon) return null;
  if (icon.startsWith("preset:")) return icon.slice("preset:".length);
  if (PRESET_MAP.has(icon)) return icon;
  return null;
}

/** 是否是「一张图片」（用户自选 / 从 exe 抽出来的） */
export function isImageIcon(icon: string | undefined): boolean {
  if (!icon) return false;
  return (
    icon.startsWith("/user-icons/") ||
    // 卡片缩略图（图片预览 / 视频首帧 / dll 齿轮这类系统图标）
    // 走 /user-thumbs/* 路由，和 /user-icons/* 是两个不同的目录，
    // 漏认这个前缀的话，缩略图明明生成了、JSON 里也存了，
    // 卡片却退化成首字母色块（这个坑实测踩过）。
    icon.startsWith("/user-thumbs/") ||
    // 添加图片条目并勾「复制到程序目录」时，缩略图指向的是 library 里的副本
    // （ProgramModal 会用 libraryUrl() 把副本当图标）。不认这个前缀的话，
    // JSON 里明明存了图，卡片却退化成首字母色块（实测踩过）。
    icon.startsWith("/user-library/") ||
    // 「图标管理（按后缀名）」里历史/手改配置可能指向内置预设背景图；
    // 不认这个前缀时设置页预览正常、卡片却退化成首字母色块。
    icon.startsWith("/backgrounds/") ||
    icon.startsWith("data:") ||
    icon.startsWith("blob:") ||
    /^https?:/.test(icon)
  );
}

export function presetIconOf(key: string): PresetIcon {
  return PRESET_MAP.get(key) ?? { key: "grid", label: "网格", Icon: LayoutGrid };
}

interface LauncherIconViewProps {
  icon?: string;
  /** 图标绘制尺寸（px） */
  size?: number;
  /**
   * 预留：目前没有任何调用方传它（颜色跟随主题）。
   * 保留在签名里是为了以后想给某个图标单独配色时不用改所有调用点，
   * 所以这里用 `_color` 标注「有意未使用」。
   */
  color?: string;
  strokeWidth?: number;
}

/**
 * 统一的图标渲染：图片走 <img>，预设走 lucide 组件。
 * 两者都没有时**不在这里兜底**——调用方用首字母色块更好看。
 */
export function LauncherIconView({ icon, size = 22, color: _color, strokeWidth = 1.9 }: LauncherIconViewProps) {
  if (isImageIcon(icon)) {
    return (
      <img
        src={icon}
        alt=""
        style={{
          width: size,
          height: size,
          objectFit: "contain",
          display: "block",
        }}
      />
    );
  }
  const key = presetKeyOf(icon);
  if (!key) return null;
  const { Icon } = presetIconOf(key);
  return <Icon size={size} strokeWidth={strokeWidth} />;
}

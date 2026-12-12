/**
 * 分页排序菜单
 * ============
 *
 * 用户要求：「每一个分页里面增加一个小箭头，分别是按卡片名字排序、按大小排序、
 * 按目录或文件排序……再点击一遍就是文件然后目录。然后再增加一个小按钮，
 * 叫做一键回到默认，默认就是按照添加时间排序。」
 *
 * 为什么做成「一个按钮 + 弹出菜单」而不是四个常驻图标：
 * 工具栏已经有 搜索 / 体检 / 复制程序 / 复制目录 / 导入目录 / 刷新，
 * 再塞 4 个排序图标会挤成一排小方块，很难看清。
 *
 * 交互：点外面 / 按 Esc → 关掉；当前生效的那项打勾。
 * 同一个模式再点一次 = 切换升降序（在父组件用 nextSort 处理）。
 */

import { Box, HStack, Text } from "@chakra-ui/react";
import { ArrowDownAZ, ArrowUpAZ, Check, Clock, FolderTree, HardDrive } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { sortModeLabel, type TabSort, type TabSortMode } from "@/lib/launchers";

const PANEL_BG = "rgba(16,20,30,0.97)";
const TEXT_MAIN = "#F3F6FF";
const TEXT_SUB = "rgba(214,226,245,0.60)";
const ACCENT = "#B9A5FF";

interface SortMenuProps {
  /** 当前排序（undefined = 默认） */
  current: TabSort | undefined;
  /** 用户点了某一项 */
  onPick: (mode: TabSortMode) => void;
  onClose: () => void;
}

interface MenuEntry {
  mode: TabSortMode;
  label: string;
  hint?: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
}

const ENTRIES: MenuEntry[] = [
  {
    mode: "default",
    label: "默认（添加时间）",
    hint: "一键回到默认顺序",
    icon: Clock,
  },
  { mode: "name", label: "按名字", icon: ArrowDownAZ },
  { mode: "size", label: "按大小", icon: HardDrive },
  {
    mode: "type",
    label: "按目录 / 文件",
    hint: "再点一次切换前后",
    icon: FolderTree,
  },
];

export function SortMenu({ current, onPick, onClose }: SortMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  /**
   * ⚠️ 用 **fixed** 定位而不是 absolute。
   *
   * 踩过的真 Bug：这个菜单挂在分页工具栏里，而那一片有好几层
   * `overflow: hidden`（小分页标签条、外层 Flex）。absolute 定位的菜单
   * 会被最近的那个 overflow:hidden 祖先整块裁掉 —— DOM 在、但**一个像素都不渲染**，
   * 用户点「排序」什么也看不到、什么也点不到，整块排序功能 100% 失效。
   *
   * 实测证据（1400×900 窗口）：
   *   菜单矩形 {top:287, bottom:477}
   *   裁剪祖先 {top:210, bottom:281} overflow:hidden
   *   → 菜单顶部 287 > 祖先底部 281，整块在裁剪区外
   *   → 4 个菜单项 elementFromPoint 命中全部 false
   *
   * 改成 fixed 后由按钮的实际位置算出坐标，不再受任何祖先裁剪影响。
   */
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // 点外面 / Esc → 关
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  // 贴着「排序」按钮算位置（fixed 坐标 = 视口坐标）
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const W = 208;
    const margin = 8;
    // 找触发按钮：菜单的锚点是它
    const btn =
      el.parentElement?.querySelector<HTMLElement>("[data-sort-btn]") ??
      el.parentElement;
    const r = btn?.getBoundingClientRect();
    if (!r) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const h = el.offsetHeight || 200;
    // 右对齐按钮，并往回收进视口
    let left = r.right - W;
    left = Math.max(margin, Math.min(left, vw - W - margin));
    // 优先显示在按钮下方；下方放不下就翻到上方
    let top = r.bottom + 6;
    if (top + h > vh - margin) {
      top = Math.max(margin, r.top - h - 6);
    }
    setPos({ left, top });
  }, []);

  // 窗口尺寸变化 / 滚动时重算（fixed 不跟随父容器滚动，必须手动跟）
  useEffect(() => {
    if (!pos) return;
    const recompute = () => {
      const el = ref.current;
      if (!el) return;
      const btn =
        el.parentElement?.querySelector<HTMLElement>("[data-sort-btn]") ??
        el.parentElement;
      const r = btn?.getBoundingClientRect();
      if (!r) return;
      const W = 208;
      const margin = 8;
      const h = el.offsetHeight || 200;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let left = Math.max(margin, Math.min(r.right - W, vw - W - margin));
      let top = r.bottom + 6;
      if (top + h > vh - margin) top = Math.max(margin, r.top - h - 6);
      setPos({ left, top });
    };
    window.addEventListener("resize", recompute);
    window.addEventListener("scroll", recompute, true);
    return () => {
      window.removeEventListener("resize", recompute);
      window.removeEventListener("scroll", recompute, true);
    };
  }, [pos]);

  const activeMode = current?.mode ?? "default";

  return (
    <Box
      ref={ref}
      // fixed：不受任何 overflow:hidden 祖先裁剪（见上方注释）
      position="fixed"
      left={pos ? `${pos.left}px` : "-9999px"}
      top={pos ? `${pos.top}px` : "-9999px"}
      zIndex={1500}
      w="208px"
      py={1.5}
      borderRadius="14px"
      bg={PANEL_BG}
      border="1px solid rgba(255,255,255,0.14)"
      backdropFilter="blur(26px) saturate(1.3)"
      boxShadow="0 24px 60px -22px rgba(0,0,0,0.9)"
      data-sort-menu="1"
    >
      <Text px={3} py={1} fontSize="10.5px" color={TEXT_SUB} letterSpacing="0.02em">
        排序方式
      </Text>

      {ENTRIES.map((entry) => {
        const Icon = entry.icon;
        const active = activeMode === entry.mode;
        // 当前模式显示完整描述（含方向），其它只显示名字
        const label =
          active && entry.mode !== "default"
            ? sortModeLabel(entry.mode, current?.direction ?? "asc")
            : entry.label;
        return (
          <HStack
            key={entry.mode}
            as="button"
            spacing={2.5}
            px={3}
            py={1.5}
            mx={1}
            borderRadius="10px"
            color={active ? ACCENT : TEXT_MAIN}
            fontSize="12.5px"
            textAlign="left"
            cursor="pointer"
            transition="background 0.14s ease"
            _hover={{ bg: "rgba(255,255,255,0.10)" }}
            _active={{ transform: "scale(0.985)" }}
            onClick={() => onPick(entry.mode)}
            data-sort-item={entry.mode}
          >
            <Icon size={13} strokeWidth={2.1} />
            <Box flex={1} minW={0}>
              <Text fontSize="12.5px" noOfLines={1}>
                {label}
              </Text>
              {entry.hint && (
                <Text fontSize="10px" color={TEXT_SUB} noOfLines={1}>
                  {entry.hint}
                </Text>
              )}
            </Box>
            {active && <Check size={13} color={ACCENT} strokeWidth={2.8} />}
          </HStack>
        );
      })}

      {/* 方向提示：只在非默认模式显示 */}
      {current && current.mode !== "default" && (
        <>
          <Box h="1px" bg="rgba(255,255,255,0.10)" my={1} mx={2} />
          <HStack px={3} py={1} spacing={1.5} color={TEXT_SUB}>
            {current.direction === "asc" ? (
              <ArrowUpAZ size={11} />
            ) : (
              <ArrowDownAZ size={11} />
            )}
            <Text fontSize="10px">
              {current.direction === "asc" ? "升序" : "降序"} · 再点一次同一项可切换
            </Text>
          </HStack>
        </>
      )}
    </Box>
  );
}

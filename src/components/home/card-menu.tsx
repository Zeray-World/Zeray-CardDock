/**
 * 卡片 ⋮ 菜单
 * ===========
 *
 * 用户要求：「每一个小卡片的右上角增加一个更多选项，就是那种中间的点」。
 *
 * 为什么自己画而不用 Chakra 的 Menu：
 *   1. 首页背景是用户的壁纸，菜单必须固定深玻璃，不能跟主题色走；
 *   2. 菜单要按屏幕边缘自动翻转（在屏幕最右边点开不能跑出窗口），
 *      Chakra Menu 默认的定位在常驻滚动的卡片区里会错位（实测）。
 *
 * 交互：点外面 / 按 Esc / 滚动卡片区 → 关掉。
 */

import { Box, HStack, Text, VStack } from "@chakra-ui/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useThemeSurface } from "@/hooks/use-theme-surface";
import {
  FolderInput,
  FolderOpen,
  Layers, Heart,
  HeartOff,
  Link2,
  MoveRight,
  Pencil,
  Play,
  Trash2,
} from "lucide-react";
import type { LauncherItem } from "@/lib/launchers";

export interface CardMenuAction {
  key: string;
  label: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  /** 危险操作（红色） */
  danger?: boolean;
  /** 主操作用强调色（收藏 / 取消收藏） */
  accent?: string;
  onSelect: () => void;
}

interface CardContextMenuProps {
  /** 锚点（屏幕坐标）：点 ⋮ 用按钮位置，右键用鼠标位置 */
  anchor: { x: number; y: number } | null;
  item: LauncherItem | null;
  /** 收藏区里点的：只保留「取消收藏 + 打开」几个最基本项 */
  favoriteMode?: boolean;
  onClose: () => void;
  onMore: (item:LauncherItem)=>void;
  onEdit: (item: LauncherItem) => void;
  onRedirect: (item: LauncherItem) => void;
  onToggleFavorite: (item: LauncherItem) => void;
  onMove: (item: LauncherItem) => void;
  onReveal: (item: LauncherItem) => void;
  onLaunch: (item: LauncherItem) => void;
  onDelete: (item: LauncherItem) => void;
  /** 把这张引用卡改成副本卡（拷进 library，之后脱离原文件） */
  onCopyIntoLibrary: (item: LauncherItem) => void;
}

export function CardContextMenu({
  anchor,
  item,
  favoriteMode,
  onClose,
  onEdit,onMore,
  onRedirect,
  onToggleFavorite,
  onMove,
  onReveal,
  onLaunch,
  onDelete,
  onCopyIntoLibrary,
}: CardContextMenuProps) {
  // 菜单皮肤跟着主题（液态玻璃 / 毛玻璃 / 纯色）
  const t = useThemeSurface();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // 贴边修正：菜单宽高固定估一个值即可（内容最多 7 行，不会变）
  useLayoutEffect(() => {
    if (!anchor) {
      setPos(null);
      return;
    }
    const w = 216;
    const h = favoriteMode ? 128 : 334;
    const margin = 8;
    const maxLeft = window.innerWidth - w - margin;
    const maxTop = window.innerHeight - h - margin;
    setPos({
      left: Math.max(margin, Math.min(anchor.x - w, maxLeft)),
      top: Math.max(margin, Math.min(anchor.y, maxTop)),
    });
  }, [anchor, favoriteMode]);

  // 点外面 / Esc / 滚动 → 关
  useEffect(() => {
    if (!anchor) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onScroll = () => onClose();
    // capture: true —— 卡片区是内部滚动容器，冒泡阶段收不到
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [anchor, onClose]);

  if (!item || !anchor) return null;

  const actions: CardMenuAction[] = favoriteMode
    ? [
        {
          key: "launch",
          label: "启动",
          icon: Play,
          onSelect: () => onLaunch(item),
        },
        {
          key: "unfav",
          label: "取消收藏",
          icon: HeartOff,
          accent: "#FF7A9C",
          onSelect: () => onToggleFavorite(item),
        },
      ]
    : [
        {
          key: "fav",
          label: item.favorite ? "取消收藏" : "收藏到主页",
          icon: item.favorite ? HeartOff : Heart,
          accent: item.favorite ? "#FF7A9C" : "#FF6B8A",
          onSelect: () => onToggleFavorite(item),
        },
        {
          key: "redirect",
          label: "重定向到新路径…",
          icon: Link2,
          onSelect: () => onRedirect(item),
        },
        /**
         * 「复制进程序目录」—— 把已经建好的**引用卡**转成**副本卡**。
         *
         * 典型场景（用户原话）：
         *   「我为了方便把工作区复制到程序内部，然后把几个框架引用的路径改成内部，
         *    原来的工作区已经彻底被我删干净了。」
         *
         * 也就是说用户可能先建了一张引用卡，事后才决定"我要的是副本"。
         * 没有这一项的话，他只能删掉重建，而且丢了图标/角标/收藏这些手工设置。
         *
         * 已经在副本里（copied=true）的卡片不显示这一项 —— 再复制一次只会
         * 多出一份无意义的副本。
         */
        ...(item.copied
          ? []
          : [
              {
                key: "copyInto",
                label: "复制进程序目录",
                icon: FolderInput,
                onSelect: () => onCopyIntoLibrary(item),
              },
            ]),
        {
          key: "edit",
          label: "编辑",
          icon: Pencil,
          onSelect: () => onEdit(item),
        },
        {
          key: "move",
          label: "移动到其它分页…",
          icon: MoveRight,
          onSelect: () => onMove(item),
        },
        {
          key: "reveal",
          // ⚠️ 文案要按卡片类型区分，否则用户点「在文件夹中打开」一个目录卡时
          // 会以为要进这个目录，实际却是停在父目录里选中它 → 以为 Bug。
          // 目录卡：进这个目录；文件卡：在所��目录里选中这个文件。
          label: item.isDir === true ? "打开这个目录" : "在文件夹中显示",
          icon: FolderOpen,
          onSelect: () => onReveal(item),
        },
        {
          key: "delete",
          label: "删除",
          icon: Trash2,
          danger: true,
          onSelect: () => onDelete(item),
        },
      ];

  if(!favoriteMode){
    actions.splice(1,0,{key:"studio",label:"卡片工具 · 标签与热键",icon:Layers,onSelect:()=>onMore(item)})
    for(let j=actions.length-1;j>=0;j--)if(((item.plan||item.url)&&["copyInto","redirect","reveal"].includes(actions[j].key))||(item.locked&&["delete","move","edit","redirect","copyInto"].includes(actions[j].key)))actions.splice(j,1)
  }
  return (
    <Box
      ref={ref}
      position="fixed"
      left={pos ? `${pos.left}px` : "-9999px"}
      top={pos ? `${pos.top}px` : "-9999px"}
      zIndex={1600}
      w="216px" maxH="85vh" overflowY="auto"
      py={1.5}
      borderRadius="14px"
      bg={t.cardBg}
      border="1px solid"
      borderColor={t.cardBorder}
      backdropFilter={t.backdropFilter}
      boxShadow="0 24px 60px -22px rgba(0,0,0,0.9)"
      // 出现时别惊动下面的卡片
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {!favoriteMode && (
        <Text
          px={3}
          py={1.5}
          fontSize="11px"
          color={t.cardTextSub}
          noOfLines={1}
          letterSpacing="0.02em"
        >
          {item.name}
        </Text>
      )}

      <VStack spacing={0} align="stretch">
        {actions.map((a) => {
          const Icon = a.icon;
          const color = a.danger ? "#FF9B9B" : a.accent ?? t.cardText;
          return (
            <HStack
              key={a.key}
              as="button"
              // data-card-menu-item 给自动化测试定位用（页面上还有别的「编辑」按钮，
              // 按文字找会点错，实测踩过）
              data-card-menu-item={a.key}
              spacing={2.5}
              px={3}
              py={2}
              mx={1}
              borderRadius="10px"
              color={color}
              fontSize="13px"
              textAlign="left"
              cursor="pointer"
              transition="background 0.14s ease"
              _hover={{
                bg: a.danger ? "rgba(255,90,90,0.22)" : t.cardOverlayBgHover,
                color: a.danger ? "#fff" : color,
              }}
              _active={{ transform: "scale(0.985)" }}
              onClick={() => {
                onClose();
                a.onSelect();
              }}
            >
              <Icon size={14} strokeWidth={2.1} />
              <Text fontSize="13px" fontWeight="normal">
                {a.label}
              </Text>
            </HStack>
          );
        })}
      </VStack>
    </Box>
  );
}

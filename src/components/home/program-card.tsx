/**
 * 首页的程序卡片
 * ==============
 *
 * 蓝色玻璃卡：左边图标，右上程序名，右下路径。
 *   - 点图标 / 点名字  → 启动程序
 *   - 点路径           → 在资源管理器里打开所在文件夹并选中
 *   - 右上角 ⋮         → 更多菜单（编辑 / 重定向 / 收藏 / 移动 / 删除…）
 *   - 卡片上右键       → 弹出同一个菜单（index.html 里全局禁用了右键，
 *                        这里只对卡片区域放行，别处仍然没有右键菜单）
 *
 * 名字和路径是两个不同的动作，所以**不能用整张卡当按钮**（会互相抢点击），
 * 名字区域用 role="button" + tabIndex，键盘也能用。
 */

import {caption,virtual} from "../../studio/model";
import { Box, Flex, HStack, Text, Tooltip } from "@chakra-ui/react";
import { motion } from "framer-motion";
import { AlertTriangle, Check, FolderOpen, MoreVertical } from "lucide-react";
import { useRef, useState } from "react";
import { LauncherIconView, isImageIcon, presetKeyOf } from "@/components/home/launcher-icons";
import { useThemeSurface } from "@/hooks/use-theme-surface";
import { useThumbnail } from "@/hooks/use-thumbnail";
import { getContrastColor, hexToRgba } from "@/lib/color-utils";
import type { IconRule, LauncherItem } from "@/lib/launchers";

/** 紧凑密度的尺寸表：一张卡从 "300x80" 收到 "220x56"，一屏能多放一倍 */
const SIZES = {
  cozy: {
    gap: 14,
    minCol: 320,
    icon: 52,
    iconRadius: 15,
    iconInner: 34,
    px: 4,
    py: 3.5,
    nameSize: "15px",
    pathSize: "11.5px",
    pr: "118px",
    badge: 22,
    badgeIcon: 13,
  },
  compact: {
    gap: 9,
    minCol: 236,
    icon: 38,
    iconRadius: 11,
    iconInner: 24,
    px: 3,
    py: 2,
    nameSize: "13px",
    pathSize: "10px",
    pr: "78px",
    badge: 17,
    badgeIcon: 10,
  },
} as const;

export type CardDensity = keyof typeof SIZES;

/** 卡片尺寸表给 HomePage 拼网格用（gridTemplateColumns 要跟卡片密度对齐） */
export function cardGridStyle(density: CardDensity): { gap: string; columns: string } {
  const s = SIZES[density];
  return {
    gap: `${s.gap}px`,
    columns: `repeat(auto-fill, minmax(${s.minCol}px, 1fr))`,
  };
}

/**
 * 这个 URL 是「缩略图」还是「系统图标」？
 *
 * 两者的显示方式不同：
 *   - 缩略图（图片预览 / 视频首帧）要铺满图标块，像资源管理器那样
 *   - 系统图标（dll 齿轮 / txt 文档 / 程序图标）要内缩留白，否则显得过大
 *
 * 后端用文件名后缀区分：`_thm.png` 是缩略图，`_ico.png` 是强制图标。
 */
function isThumbnailUrl(url: string | undefined): boolean {
  if (!url) return false;
  return url.includes("_thm.") && url.startsWith("/user-thumbs/");
}

interface ProgramCardProps {
  item: LauncherItem;
  index: number;
  launching?: boolean;
  /** 勾选框状态（批量清理失效条目用） */
  selected?: boolean;
  /** 卡片密度（大分页卡片多时自动切紧凑） */
  density?: CardDensity;
  /** 路径失效（点击时提示重定向，而不是静默失败） */
  missing?: boolean;
  /** 来自收藏区（显示「来自 X 分页」小标签） */
  sourceLabel?: string;
  running?:boolean;
  onToggleSelect?: (item: LauncherItem,shift?:boolean) => void;
  onLaunch: (item: LauncherItem) => void;
  onReveal: (item: LauncherItem) => void;
  /** 打开更多菜单（位置由卡片给出，菜单本身在 HomePage 里渲染） */
  onOpenMenu: (item: LauncherItem, anchor: { x: number; y: number }) => void;
  /** 拖拽开始 / 结束（拖到别的分页上搬家） */
  onDragStart?: (item: LauncherItem) => void;
  onDragEnd?: () => void;
  /** 有别的卡片被拖到这张卡上（= 排到这个位置） */
  onDropOnCard?: () => void;
  /** 正在被拖的那张卡是不是"别人"（用来高亮落点） */
  dropHint?: boolean;
  /** 收藏区专用：只给一个"取消收藏"的按钮（用户要求收藏卡不做复杂菜单） */
  favoriteOnly?: boolean;
  onUnfavorite?: (item: LauncherItem) => void;
  /**
   * 极简模式（只影响非首页分页）：正方形卡片，只有图标 + 名字。
   * 点卡片/双击 = 启动；右键 = 弹出和正常模式 ⋮ 一样的菜单。
   * 勾选框、路径、角标、⋮、来源标签、拖拽、高光全部不渲染。
   */
  minimal?: boolean;
  /**
   * 「设置 → 图标管理」里按后缀名配的图标规则。
   *
   * 传下来的原因：卡片自己不知道全局设置，但它要决定显示哪个图标
   * （优先级：卡片自己的 icon > 这里的后缀规则 > 系统缩略图）。
   */
  iconRules?: IconRule[];
}

/** 没有图标时用首字母色块（比空白方块好看，也不会显得像加载失败） */
function LetterTile({ name, size = 52 }: { name: string; size?: number }) {
  const t = useThemeSurface();
  const first = Array.from(name.trim())[0] ?? "?";
  return (
    <Flex
      w={`${size}px`}
      h={`${size}px`}
      flexShrink={0}
      align="center"
      justify="center"
      borderRadius={`${Math.round(size * 0.29)}px`}
      // 浅色底 + 主题色淡染：卡片本身是主题色玻璃，图标位再用同色会糊成一片
      bg={`linear-gradient(140deg, #FFFFFF 0%, ${hexToRgba(t.accent, 0.38)} 100%)`}
      boxShadow="inset 0 1px 0 rgba(255,255,255,0.9), 0 6px 14px -8px rgba(8,30,90,0.55)"
      color={getContrastColor(t.accent)}
      fontSize={`${Math.round(size * 0.38)}px`}
      fontWeight="bold"
      userSelect="none"
    >
      {first.toUpperCase()}
    </Flex>
  );
}

export function ProgramCard({
  item,
  index,
  launching,
  selected,
  density = "cozy",
  missing,
  sourceLabel,
  running,onToggleSelect,
  onLaunch,
  onReveal,
  onOpenMenu,
  onDragStart,
  onDragEnd,
  onDropOnCard,
  dropHint,
  favoriteOnly,
  onUnfavorite,
  minimal = false,
  iconRules,
}: ProgramCardProps) {
  // 卡片皮肤的取色统一走主题（液态玻璃 / 毛玻璃 / 纯色 + 主题色）
  const t = useThemeSurface();
  const [hovered, setHovered] = useState(false);
  /** 拖到本卡上方时高亮（给出"会落在这里"的反馈） */
  const [dragOver, setDragOver] = useState(false);
  const s = SIZES[density];
  const compact = density === "compact";
  /** 拖拽需要"真的移动了"才算，否则点一下也会误判成拖拽 */
  const dragArmed = useRef(false);

  /**
   * 缩略图（图片预览 / 视频首帧 / dll 齿轮这类系统图标）。
   *
   * 懒加载：卡片进入视口才去生成，避免一屏几百张卡同时跑 COM 把界面卡死。
   * 优先级由 hook 内部处理：卡片自己的 icon > 设置里按后缀配的 > 生成的缩略图。
   */
  const thumb = useThumbnail({
    icon: item.icon,
    path: virtual(item)?"":item.path,
    isDir: item.isDir,
    iconLocked: item.iconLocked,
    iconRules: iconRules,
    size: compact ? 64 : 96,
  });

  const openMenu = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    // 菜单以按钮左下角为锚点（HomePage 会做贴边修正）
    onOpenMenu(item, { x: r.right, y: r.bottom + 4 });
  };

  /**
   * ── 极简模式 ────────────────────────────────────────────────────────
   * 正方形卡片：中间是程序图标，下方是程序名。
   *   · 单击整卡 = 启动（双击天然也是启动，handleOpen 有去重）
   *   · 右键 = 弹出和正常模式 ⋮ 完全一样的菜单（位置按鼠标）
   *   · 其余元素（勾选框 / 路径 / 角标 / ⋮ / 来源标签 / 高光 / 拖拽）全不渲染
   * 缩略图仍走上面的 useThumbnail，保证图标和正常模式一致。
   */
  if (minimal) {
    const iconSize = 56;
    return (
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.96 }}
        transition={{ duration: 0.2, delay: Math.min(index, 12) * 0.02 }}
      >
        <Box
          ref={thumb.ref}
          className="program-card program-card-minimal"
          data-item-id={item.id}
          data-running={!!running} data-minimal="1"
          as="button"
          type="button"
          title={item.note||`启动 ${item.name}`}
          aria-label={`启动 ${item.name}`}
          onClick={() => onLaunch(item)}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onOpenMenu(item, { x: e.clientX, y: e.clientY });
          }}
          display="flex"
          flexDirection="column"
          alignItems="center"
          justifyContent="center"
          gap={2}
          w="100%"
          aspectRatio="1 / 1"
          px={2}
          py={3}
          borderRadius="20px"
          border="1px solid"
          borderColor={missing ? "rgba(255,132,132,0.75)" : t.cardBorder}
          bg={t.cardBg}
          backdropFilter={t.backdropFilter}
          boxShadow={t.cardShadow}
          transition="transform 0.18s ease, box-shadow 0.18s ease, background 0.18s ease"
          cursor="pointer"
          _hover={{
            transform: "translateY(-3px)",
            bg: t.cardBgHover,
            boxShadow: t.cardShadowHover,
          }}
          _active={{ transform: "scale(0.96)" }}
        >
          <Flex
            w={`${iconSize}px`}
            h={`${iconSize}px`}
            flexShrink={0}
            align="center"
            justify="center"
            borderRadius="15px"
            bg={
              thumb.url && isThumbnailUrl(thumb.url)
                ? "transparent"
                : t.cardTileBg
            }
            color={t.cardText}
            overflow="hidden"
          >
            {thumb.url && isImageIcon(thumb.url) ? (
              <img
                src={thumb.url}
                alt={item.name}
                width={isThumbnailUrl(thumb.url) ? "100%" : "72%"}
                height={isThumbnailUrl(thumb.url) ? "100%" : "72%"}
                style={{ objectFit: "contain", display: "block", pointerEvents: "none" }}
                draggable={false}
              />
            ) : presetKeyOf(thumb.url) ? (
              <LauncherIconView icon={thumb.url} size={iconSize - 10} />
            ) : (
              <LetterTile name={item.name} size={iconSize - 10} />
            )}
          </Flex>
          <Text
            fontSize="13px"
            fontWeight="semibold"
            color={t.cardText}
            noOfLines={1}
            w="100%"
            textAlign="center"
            lineHeight="1.3"
            textShadow={t.cardTextShadow}
          >
            {item.name}
          </Text>
        </Box>
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 14, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -8, scale: 0.98 }}
      transition={{
        duration: 0.32,
        // 交错进场：最多延后 ~360ms，卡片再多也不会等太久
        delay: Math.min(index, 12) * 0.03,
        ease: [0.22, 1, 0.36, 1],
      }}
      className={item.span>1?"ds-large "+(item.span===3?"ds-tall":""):""}
      style={{contentVisibility:"auto",containIntrinsicSize:compact?"60px":"84px"}}
      draggable={!!onDragStart}
      data-drag-allowed="1"
      onDragStart={() => {
        dragArmed.current = true;
        onDragStart?.(item);
      }}
      onDragEnd={() => {
        dragArmed.current = false;
        setDragOver(false);
        onDragEnd?.();
      }}
    >
      <Box
        ref={thumb.ref}
        className="program-card"
        // 卡片 id：自动化测试 / 调试时按 id 精确定位（按名字找会被"改名后"坑到）
        data-item-id={item.id}
        data-density={density} data-running={!!running} title={item.note||item.tags}
        position="relative"
        overflow="hidden"
        borderRadius="20px"
        border="1px solid"
        borderColor={
          selected
            ? t.cardSelectedRing
            : dragOver || dropHint
              ? t.accentBorder
              : missing
                ? "rgba(255,132,132,0.85)"
                : hovered
                  ? t.cardBorderHover
                  : t.cardBorder
        }
        // 皮肤跟着「设置 → 外观 → 玻璃效果」走：液态玻璃用主题色半透明，
        // 毛玻璃用磨砂灰白，纯色是不透明底；不再写死蓝色渐变。
        bg={t.cardBg}
        backdropFilter={t.backdropFilter}
        boxShadow={
          selected
            ? `0 0 0 2px ${t.cardSelectedRing}, ${t.cardShadow}`
            : dragOver || dropHint
              ? // 有别的卡正被拖到本卡上方：给一圈主题色提示「松手会落在这里」
                `0 0 0 2px ${t.accentBorder}, ${t.cardShadow}`
              : missing
                ? `0 0 0 1px rgba(255,132,132,0.55), ${t.cardShadow}`
                : hovered
                  ? t.cardShadowHover
                  : t.cardShadow
        }
        transform={hovered ? "translateY(-4px)" : "translateY(0)"}
        transition="transform 0.28s cubic-bezier(0.22,1,0.36,1), box-shadow 0.28s ease, border-color 0.28s ease"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        // 拖拽落点：别的卡片被拖到本卡上方时高亮，松手就排到这个位置
        onDragOver={(e) => {
          if (!onDropOnCard) return;
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          if (!onDropOnCard) return;
          e.preventDefault();
          e.stopPropagation();
          setDragOver(false);
          onDropOnCard();
        }}
        // 右键菜单：只在这一块放行（index.html 里全局禁了，这里 stopPropagation 后自己弹）
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onOpenMenu(item, { x: e.clientX, y: e.clientY });
        }}
        /**
         * 整卡点击打开 —— 用户要求：
         *   「想管理卡片就点右上角的菜单。平常点卡片的其他地方就是打开这张卡」
         *
         * 实现方式：只在**根元素**上挂一个 onClick，靠子元素自己 stopPropagation
         * 来决定"这一块不打开"：
         *   - 勾选框 / ⋮ 菜单 / 路径行 / 取消收藏按钮 → 各自 stopPropagation
         *   - 图标 / 名字 → 也有自己的 onClick，**并且必须 stopPropagation**，
         *     否则事件会冒泡到根节点，把 onLaunch 触发两次。
         *     （早期注释写"行为一样所以不用担心"，那个前提在 path 为空字符串的
         *      脏数据卡上不成立：handleOpen 的 1 秒去重会因为 key 都是空串而失效。）
         *   - 其余空白处 → 冒泡到这里 → 打开卡片
         *
         * ⚠️ 用事件委托而不是给每个 Box 加 onClick：
         *    卡片内部嵌套很深（图标、角标、名字、路径、按钮行），
         *    逐层加 onClick 既容易漏、又容易重复触发。
         */
        onClick={() => {
          // 正在拖拽时不触发打开（拖完松手会误判成点击）
          if (dragArmed.current) return;
          onLaunch(item);
        }}
        cursor="pointer"
        sx={{
          // 悬停时一道高光从左往右扫过（纯装饰，不拦截鼠标）
          "& .pg-shine": {
            position: "absolute",
            top: "-40%",
            left: 0,
            width: "45%",
            height: "180%",
            pointerEvents: "none",
            background: t.cardShine,
            transform: "translateX(-160%) skewX(-12deg)",
            transition: "transform 0.75s cubic-bezier(0.22,1,0.36,1)",
          },
          "&:hover .pg-shine": { transform: "translateX(260%) skewX(-12deg)" },
        }}
      >
        <span className="pg-shine" aria-hidden />

        <Flex
          align="center"
          gap={compact ? 2.5 : 3.5}
          px={s.px}
          py={s.py}
          pr={favoriteOnly ? "52px" : s.pr}
          position="relative"
        >
          {/* 图标：点了就启动。大图标 + 右上角角标（两件事，互不顶替） */}
          <Box
            as="button"
            // ⚠️ 必须 stopPropagation：根元素上也有 onClick（整卡点击打开），
            //    事件会继续冒泡到根节点 → onLaunch 被调用两次。
            //    平时靠 handleOpen 里 1 秒去重窗口兜住，但 path 为空字符串的脏数据卡
            //    dedupeKey 也是 ""，而 lastLaunchRef 初值同样是 ""、at=0，
            //    now-0 远大于 1000ms → 去重失效，真的会启动两次、弹两次失败框。
            onClick={(e) => {
              e.stopPropagation();
              onLaunch(item);
            }}
            title={item.note||`启动 ${item.name}`}
            aria-label={`启动 ${item.name}`}
            flexShrink={0}
            borderRadius={`${s.iconRadius}px`}
            cursor="pointer"
            position="relative"
            transition="transform 0.25s cubic-bezier(0.22,1,0.36,1), filter 0.25s ease"
            transform={hovered ? "scale(1.06)" : "scale(1)"}
            filter={launching ? "brightness(0.85)" : "none"}
            _active={{ transform: "scale(0.94)" }}
            _focusVisible={{ outline: `2px solid ${hexToRgba(t.accent, 0.9)}`, outlineOffset: "2px" }}
          >
            {isImageIcon(thumb.url) ? (
              <Flex
                w={`${s.icon}px`}
                h={`${s.icon}px`}
                align="center"
                justify="center"
                borderRadius={`${s.iconRadius}px`}
                bg={t.cardTileBg}
                border={`1px solid ${t.cardTileBorder}`}
                boxShadow={`inset 0 1px 0 ${t.cardTileBorder}`}
                overflow="hidden"
                position="relative"
              >
                {/**
                 * 缩略图（图片预览 / 视频首帧）要**铺满**整个图标块，
                 * 而不是缩成中间一个小图 —— 用户要的是"和资源管理器里看到的一样"，
                 * 资源管理器的缩略图就是占满格子。
                 *
                 * 系统图标（dll 齿轮 / txt 文档）则保持内缩，因为系统图标本身
                 * 周围有透明留白，铺满会显得过大、和别的卡不一致。
                 */}
                {isThumbnailUrl(thumb.url) ? (
                  <img
                    src={thumb.url}
                    alt=""
                    style={{
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                      display: "block",
                    }}
                  />
                ) : (
                  <LauncherIconView icon={thumb.url} size={s.iconInner} />
                )}
              </Flex>
            ) : presetKeyOf(thumb.url) ? (
              <Flex
                w={`${s.icon}px`}
                h={`${s.icon}px`}
                align="center"
                justify="center"
                borderRadius={`${s.iconRadius}px`}
                bg={t.cardTileBg}
                border={`1px solid ${t.cardTileBorder}`}
                boxShadow={`inset 0 1px 0 ${t.cardTileBorder}`}
                color={t.cardText}
                overflow="hidden"
                position="relative"
              >
                <LauncherIconView icon={thumb.url} size={s.iconInner} />
              </Flex>
            ) : (
              <LetterTile name={item.name} size={s.icon} />
            )}

            {/* 角标：贴在大图标右上角。
                配色跟卡片同一套：浅色玻璃底 + 主题色描边，深色图标保证可读。 */}
            {item.badge && (
              <Flex
                position="absolute"
                top={compact ? "-4px" : "-5px"}
                right={compact ? "-4px" : "-5px"}
                w={`${s.badge}px`}
                h={`${s.badge}px`}
                align="center"
                justify="center"
                borderRadius="8px"
                bg={`linear-gradient(150deg, #FFFFFF 0%, ${hexToRgba(t.accent, 0.38)} 100%)`}
                border={`1px solid ${t.accentBorder}`}
                boxShadow="0 4px 10px -3px rgba(8,28,78,0.45), 0 0 0 1.5px rgba(255,255,255,0.45), inset 0 1px 0 rgba(255,255,255,0.95)"
                color={getContrastColor(t.accent)}
                pointerEvents="none"
              >
                <LauncherIconView icon={item.badge} size={s.badgeIcon} />
              </Flex>
            )}
          </Box>

          {/* 名称 + 路径 */}
          <Box flex={1} minW={0}>
            <Box
              as="button"
              // 同样要 stopPropagation，否则会冒泡到根节点再触发一次 onLaunch
              onClick={(e) => {
                e.stopPropagation();
                onLaunch(item);
              }}
              display="block"
              w="100%"
              textAlign="left"
              cursor="pointer"
              title={item.note||`启动 ${item.name}`}
              _focusVisible={{ outline: `2px solid ${hexToRgba(t.accent, 0.9)}`, outlineOffset: "2px" }}
            >
              <HStack spacing={1.5} align="center">
                {missing && (
                  <Tooltip
                    label="这个路径已经失效（文件被移动或删除了）——点 ⋮ 可以「重定向到新路径」"
                    hasArrow
                    placement="top"
                  >
                    <Box as="span" color="#FFD1D1" flexShrink={0} lineHeight={0}>
                      <AlertTriangle size={compact ? 11 : 13} />
                    </Box>
                  </Tooltip>
                )}
                <Text
                  fontSize={s.nameSize}
                  fontWeight="semibold"
                  color={t.cardText}
                  noOfLines={1}
                  letterSpacing="0.01em"
                  textShadow={t.cardTextShadow}
                >
                  {item.name}
                </Text>
              </HStack>
            </Box>

            {compact ? null : (
              <Tooltip label={caption(item)} hasArrow openDelay={500} placement="bottom-start">
                <Box
                  as="button"
                  // 不能冒泡到卡片：点路径是「定位文件」，不是「打开卡片」
                  onClick={(e) => {
                    e.stopPropagation();
                    onReveal(item);
                  }}
                  display="flex"
                  alignItems="center"
                  gap={1.5}
                  mt={1}
                  maxW="100%"
                  cursor="pointer"
                  color={hovered ? t.cardText : t.cardTextSub}
                  transition="color 0.2s ease"
                  _hover={{ textDecoration: "underline", textUnderlineOffset: "2px" }}
                  _focusVisible={{ outline: "2px solid rgba(191,219,254,0.9)", outlineOffset: "2px" }}
                  // ⚠️ 文案按类型区分：目录卡说"打开"，文件卡说"在文件夹中显示"，
                  // 否则用户点目录卡的路径会以为要进去，实际停在父目录 → 以为 Bug
                  title={virtual(item)?"编辑卡片":item.isDir === true ? "打开这个目录" : "在文件夹中显示"}
                >
                  <FolderOpen size={12} style={{ flexShrink: 0 }} />
                  <Text
                    fontSize={s.pathSize}
                    noOfLines={1}
                    sx={{ direction: "ltr", unicodeBidi: "plaintext" }}
                    letterSpacing="0.01em"
                  >
                    {caption(item)}
                  </Text>
                </Box>
              </Tooltip>
            )}

            {/* 收藏区才有的来源标签：让用户知道这张卡的家在哪个分页 */}
            {sourceLabel && (
              <Text
                fontSize="10px"
                color={t.cardTextMuted}
                mt={compact ? 0.5 : 1}
                noOfLines={1}
                letterSpacing="0.02em"
              >
                {sourceLabel}
              </Text>
            )}
          </Box>
        </Flex>

        {/* 左上角：勾选框（常显，批量清理失效条目用）。
            以前在右上角，加 ⋮ 之后位置不够（右上角要塞三个按钮），
            挪到左上角反而更符合"选择框在左边"的习惯。 */}
        {!favoriteOnly && (
          <Box
            as="button"
            type="button"
            aria-label={selected ? "取消选择" : "选择"}
            title={selected ? "取消选择" : "选择"}
            position="absolute"
            top="7px"
            left="7px"
            zIndex={3}
            w="18px"
            h="18px"
            borderRadius="5px"
            border="1.5px solid"
            borderColor={selected ? t.cardSelectedRing : t.cardOverlayBorder}
            bg={selected ? t.cardSelectedRing : t.cardOverlayBg}
            display="grid"
            placeItems="center"
            opacity={selected || hovered ? 1 : 0.55}
            transition="all 0.16s ease"
            _hover={{
              borderColor: t.cardSelectedRing,
              bg: selected ? t.cardSelectedRing : t.cardOverlayBgHover,
              opacity: 1,
            }}
            _focusVisible={{ outline: `2px solid ${hexToRgba(t.accent, 0.95)}`, outlineOffset: "2px" }}
            onClick={(e) => {
              // 不能冒泡到卡片上，否则勾选会顺手启动程序
              e.stopPropagation();
              onToggleSelect?.(item,e.shiftKey);
            }}
          >
            {selected && (
              <Check size={12} color={getContrastColor(t.cardSelectedRing)} strokeWidth={3.2} />
            )}
          </Box>
        )}

        {/* 右上角：⋮ 更多菜单（常显，用户明确要求"中间的点"那个图标）。
            以前这里是悬停出现的铅笔 / 垃圾桶，现在全部收进 ⋮ 里了。 */}
        <Box
          as="button"
          type="button"
          aria-label="更多操作"
          title="更多操作"
          position="absolute"
          top={compact ? "5px" : "6px"}
          right="6px"
          zIndex={3}
          w={compact ? "22px" : "24px"}
          h={compact ? "22px" : "24px"}
          display="grid"
          placeItems="center"
          borderRadius="full"
          color={t.cardOverlayInk}
          bg={t.cardOverlayBg}
          border={`1px solid ${t.cardOverlayBorder}`}
          opacity={hovered ? 1 : 0.82}
          transition="all 0.16s ease"
          _hover={{
            bg: t.cardOverlayBgHover,
            color: t.cardText,
            borderColor: t.cardBorderHover,
          }}
          _focusVisible={{ outline: `2px solid ${hexToRgba(t.accent, 0.95)}`, outlineOffset: "2px" }}
          // openMenu 内部已经 stopPropagation（见它的定义），不会冒泡到卡片
          onClick={openMenu}
        >
          <MoreVertical size={compact ? 13 : 15} strokeWidth={2.6} />
        </Box>

        {/* 收藏区专用：取消收藏（用户要求收藏卡不放复杂菜单） */}
        {favoriteOnly && (
          <Box
            as="button"
            type="button"
            aria-label="取消收藏"
            title="取消收藏（原分页的卡片不会消失）"
            position="absolute"
            top="6px"
            right="6px"
            zIndex={3}
            px={1.5}
            h="22px"
            display="grid"
            placeItems="center"
            borderRadius="full"
            fontSize="10px"
            color="rgba(255,225,235,0.95)"
            bg={t.cardOverlayBg}
            border={`1px solid ${t.cardOverlayBorder}`}
            transition="all 0.16s ease"
            _hover={{ bg: "rgba(255,90,120,0.34)", color: "#fff" }}
            onClick={(e) => {
              e.stopPropagation();
              onUnfavorite?.(item);
            }}
          >
            取消
          </Box>
        )}
      </Box>
    </motion.div>
  );
}
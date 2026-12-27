/**
 * 「+ 添加」选择面板
 * ================
 *
 * 为什么要有这个
 * --------------
 * 以前首页右上角有 4 个按钮都在做"添加"，而且名字很容易混：
 *
 *   [添加]      弹表单，输入路径 → 建 1 张卡
 *   [复制程序]  选一个文件 → 拷进 library → 建 1 张卡
 *   [复制目录]  选一个目录 → 整个拷进 library → 建 1 张卡
 *   [导入目录]  选一个目录 → 扫描 → 建 N 张卡
 *
 * 用户原话：「太麻烦了，我自己的理解力有点麻烦……有没有更好的按钮呀，
 * 能更方便或者更让人一眼就能看懂的添加方式」。
 *
 * 所以合并成一个入口。**但合并时把「复制程序」彻底弄丢了** ——
 * 用户后来想在已有引用卡上改成副本，发现界面上根本没有这条路。
 *
 * 第二版改法（当前）
 * ------------------
 * 每个添加方式后面都跟「引用 / 复制」两个按钮，一次点击同时决定
 * **添什么** 和 **怎么存**：
 *
 *   程序或文件        [引用]  [复制]
 *   一整个文件夹      [引用]  [复制]
 *   文件夹里的东西    [引用]  [复制]
 *
 * 两种存储方式的本质区别（用户原话）：
 *   「复制完了之后，内部和复制的原路径已经没有任何关系了。
 *    我为了方便把工作区复制到内部，然后把几个框架引用的路径改成内部，
 *    原来的工作区已经彻底被我删干净了。」
 *
 *   → **复制 = 彻底独立**。副本和源目录再无关系，刷新永远不碰它。
 *   → **引用 = 跟着源走**。目录变了卡片能自动跟上（增删改）。
 *
 * 文案规则（重要，改文案时守住）
 * ------------------------------
 * - **不用技术词**：不说 "library"、"复制进程序目录"、"引用原目录"
 * - **用日常说法**：「搬进来」、「目录变了会自动同步」、「图片墙」
 * - **必须写清数量**：1 张 / 1 张 / N 张 —— 这是最能帮人做判断的信息
 *
 * 配色规则（重要，改样式时守住）
 * ------------------------------
 * **这里不许写死颜色**。面板主体复用 `LiquidGlassCard`，跟着
 * 「设置 → 外观 → 玻璃效果」在 液态玻璃 / 毛玻璃 / 关闭 之间自动切换；
 * 强调色一律取主题色 `config.primaryColor`（用户改成什么色，按钮/高亮就跟什么色），
 * 深浅文字再用 `useColorModeValue` 跟着明暗模式走。
 * 以前这里写死了紫色（#B9A5FF / rgba(124,92,255,…)），用户换主题色后
 * 整个面板还是紫的，非常割裂。
 */

import {
  Box,
  Button,
  HStack,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalOverlay,
  Text,
  VStack,
  useColorModeValue,
} from "@chakra-ui/react";
import { Copy, FilePlus2, FolderOpen, Gamepad2, Layers, Link2 } from "lucide-react";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { useThemeColor } from "@/contexts/theme-color-context";
import { hexToRgba } from "@/lib/color-utils";

/** 添什么 */
export type AddChoice = "file" | "folder" | "contents" | "game";
/** 怎么存：copy = 拷一份进来（脱离源），link = 引用原位置（跟源同步） */
export type AddStorage = "copy" | "link";

interface AddMenuProps {
  isOpen: boolean;
  onClose: () => void;
  /** 用户选了「添什么」+「怎么存」 */
  onPick: (choice: AddChoice, storage: AddStorage) => void;
  /** 正在处理的选项（点了之后禁用以防连点） */
  busy?: AddChoice | null;
}

interface ChoiceCard {
  key: AddChoice;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  /** 主标题：用用户脑子里的话 */
  title: string;
  /** 一句话说清这是什么 */
  desc: string;
  /** 会建几张卡（最关键的判断信息） */
  count: string;
  /** 额外说明（可选，比如"能自动同步"） */
  hint?: string;
  /** 强调色（"文件夹里的东西"是重点功能） */
  highlight?: boolean;
  /** 两种存储方式各自的补充说明（写在按钮上方的小字） */
  copyHint: string;
  linkHint: string;
}

const CHOICES: ChoiceCard[] = [
  {
    key: "file",
    icon: FilePlus2,
    title: "程序或文件",
    desc: "选一个程序、图片、视频或文档，给它建一张卡片。",
    count: "1 张卡片",
    copyHint: "拷一份进来，原文件可以删",
    linkHint: "指向原位置，文件挪走就失效",
  },
  {
    key: "folder",
    icon: FolderOpen,
    title: "一整个文件夹",
    desc: "把整个文件夹当一个入口，点卡片直接进去。",
    count: "1 张卡片",
    copyHint: "整个搬进来，原文件夹可以删",
    linkHint: "只是记住位置，不占空间",
  },
  {
    key: "contents",
    icon: Layers,
    title: "文件夹里的东西，每个都建一张卡",
    desc: "适合图片墙、素材库、一堆项目文件夹。",
    count: "N 张卡片",
    hint: "引用能自动同步",
    highlight: true,
    copyHint: "全部拷进来，之后随便删原目录",
    linkHint: "目录变了卡片自动跟上",
  },
  {
    key: "game",
    icon: Gamepad2,
    title: "游戏或项目",
    desc: "选一个文件夹目录，再从里面选一个启动脚本，给启动脚本建一张卡片。",
    count: "1 张卡片",
    copyHint: "整个文件夹搬进来，卡片指向里面的启动脚本 —— 原目录随便删",
    linkHint: "不搬，卡片指向原文件夹里的启动脚本 —— 原目录挪走就失效",
  },
];

/** 只留结构和文案，颜色全部在组件里按主题算 */
const STORAGE_BTN = [
  {
    key: "link" as AddStorage,
    label: "引用",
    icon: Link2,
    /** 引用：不占空间、能同步，但依赖原文件 */
  },
  {
    key: "copy" as AddStorage,
    label: "复制",
    icon: Copy,
    /** 复制：占空间、彻底独立 */
  },
];

export function AddMenu({ isOpen, onClose, onPick, busy = null }: AddMenuProps) {
  const { config, getContrastTextColor, getHoverColor } = useThemeColor();
  const accent = config.primaryColor;

  // 明暗两套中性色：玻璃开着时浮在壁纸上，玻璃关掉时也要能看清
  const textMain = useColorModeValue("#16202E", "#F3F6FF");
  const textSub = useColorModeValue("rgba(30,45,65,0.66)", "rgba(214,226,245,0.62)");
  const cardBg = useColorModeValue("rgba(255,255,255,0.52)", "rgba(255,255,255,0.05)");
  const cardBorder = useColorModeValue("rgba(20,32,48,0.10)", "rgba(255,255,255,0.12)");
  const chipBg = useColorModeValue("rgba(20,32,48,0.06)", "rgba(255,255,255,0.08)");
  const chipColor = useColorModeValue("rgba(20,32,48,0.80)", "rgba(226,238,255,0.86)");
  const badgeBg = useColorModeValue("rgba(20,32,48,0.07)", "rgba(255,255,255,0.11)");
  const linkBtnBg = useColorModeValue("rgba(20,32,48,0.05)", "rgba(255,255,255,0.10)");
  const linkBtnBorder = useColorModeValue("rgba(20,32,48,0.14)", "rgba(255,255,255,0.20)");
  const linkBtnColor = useColorModeValue("#1B2534", "rgba(226,238,255,0.92)");
  const linkBtnHover = useColorModeValue("rgba(20,32,48,0.10)", "rgba(255,255,255,0.20)");

  return (
    <Modal isOpen={isOpen} onClose={onClose} isCentered size="lg" motionPreset="scale">
      {/* 遮罩跟着玻璃走：纯色模式不加模糊，玻璃模式才做背景虚化 */}
      <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
      <ModalContent bg="transparent" boxShadow="none" p={0} mx={4}>
        <LiquidGlassCard px={5} pt={4} pb={4} borderRadius="18px" color={textMain}>
          <Text fontSize="17px" fontWeight="bold" pb={1}>
            你要添加什么？
          </Text>
          <ModalCloseButton
            color={textSub}
            borderRadius="full"
            _hover={{ bg: linkBtnHover, color: textMain }}
            _focus={{ boxShadow: "none" }}
          />

          <ModalBody p={0} pt={2}>
            <VStack spacing={2.5} align="stretch">
              <HStack spacing={3}>
                {["组合卡片", "网址卡片"].map((label, i) => (
                  <Button key={label} isDisabled={!!busy} flex={1} size="sm"
                    borderRadius="12px" bg="var(--z-accent-soft)" color={textMain}
                    border="1px solid" borderColor="var(--z-accent-border)"
                    _hover={{ bg: accent, color: getContrastTextColor() }}
                    _active={{ bg: accent, color: getContrastTextColor() }}
                    onClick={() => {
                      onClose();
                      setTimeout(() => window.dispatchEvent(new CustomEvent("studio-open", {
                        detail: i ? "link" : "plan",
                      })), 120);
                    }}>＋ {label}</Button>
                ))}
              </HStack>
              {CHOICES.map((c) => {
                const Icon = c.icon;
                const isBusy = busy === c.key;
                return (
                  <Box
                    key={c.key}
                    px={4}
                    py={3.5}
                    borderRadius="14px"
                    border="1px solid"
                    // 高亮卡片用主题色的低透明度底 + 边框，跟随用户选的主题色
                    borderColor={c.highlight ? hexToRgba(accent, 0.45) : cardBorder}
                    bg={c.highlight ? hexToRgba(accent, 0.10) : cardBg}
                    opacity={busy && !isBusy ? 0.5 : 1}
                    transition="background 0.3s, border-color 0.3s"
                    data-add-card={c.key}
                  >
                    <HStack align="flex-start" spacing={3}>
                      {/* 图标 */}
                      <Box
                        flexShrink={0}
                        w="38px"
                        h="38px"
                        borderRadius="11px"
                        display="grid"
                        placeItems="center"
                        bg={c.highlight ? hexToRgba(accent, 0.22) : chipBg}
                        color={c.highlight ? accent : chipColor}
                        mt="1px"
                      >
                        <Icon size={19} strokeWidth={1.9} />
                      </Box>

                      {/* 文字 + 两个操作按钮 */}
                      <Box flex={1} minW={0}>
                        <HStack spacing={2} mb={0.5} flexWrap="wrap">
                          <Text fontSize="14px" fontWeight="semibold" noOfLines={1}>
                            {c.title}
                          </Text>
                          <Text
                            fontSize="10.5px"
                            px={2}
                            py="1px"
                            borderRadius="full"
                            bg={c.highlight ? hexToRgba(accent, 0.24) : badgeBg}
                            color={c.highlight ? accent : textSub}
                            flexShrink={0}
                            data-add-count={c.count}
                          >
                            {c.count}
                          </Text>
                          {c.hint && (
                            <Text
                              fontSize="10.5px"
                              px={2}
                              py="1px"
                              borderRadius="full"
                              bg="transparent"
                              border="1px solid"
                              borderColor={hexToRgba(accent, 0.45)}
                              color={accent}
                              flexShrink={0}
                            >
                              {c.hint}
                            </Text>
                          )}
                        </HStack>
                        <Text fontSize="12px" color={textSub} lineHeight="tall">
                          {c.desc}
                        </Text>

                        {/* ── 引用 / 复制 ───────────────────────────────
                            每个选项都给两个按钮，一次点击同时决定
                            「添什么」和「怎么存」，不用再进二级菜单。
                            复制 = 主题色实底；引用 = 中性玻璃底。 */}
                        <VStack align="stretch" spacing={1.5} mt={2.5}>
                          {STORAGE_BTN.map((s) => {
                            const SIcon = s.icon;
                            const hint = s.key === "copy" ? c.copyHint : c.linkHint;
                            const isCopy = s.key === "copy";
                            return (
                              <HStack key={s.key} spacing={2}>
                                <Box
                                  as="button"
                                  onClick={() => {
                                    if (busy) return;
                                    onClose();
                                    onPick(c.key, s.key);
                                  }}
                                  disabled={!!busy}
                                  display="flex"
                                  alignItems="center"
                                  gap={1.5}
                                  px={3}
                                  py={1.5}
                                  borderRadius="9px"
                                  border="1px solid"
                                  borderColor={isCopy ? hexToRgba(accent, 0.55) : linkBtnBorder}
                                  bg={isCopy ? accent : linkBtnBg}
                                  color={isCopy ? getContrastTextColor() : linkBtnColor}
                                  fontSize="12.5px"
                                  fontWeight="semibold"
                                  cursor={busy ? "not-allowed" : "pointer"}
                                  transition="all 0.14s ease"
                                  _hover={{
                                    bg: isCopy ? getHoverColor() : linkBtnHover,
                                  }}
                                  _active={{ transform: "scale(0.97)" }}
                                  _focusVisible={{
                                    outline: `2px solid ${hexToRgba(accent, 0.9)}`,
                                    outlineOffset: "2px",
                                  }}
                                  flexShrink={0}
                                  w="72px"
                                  justifyContent="center"
                                  data-add-storage={`${c.key}:${s.key}`}
                                  title={hint}
                                >
                                  <SIcon size={13} />
                                  <Text as="span">{s.label}</Text>
                                </Box>
                                <Text
                                  fontSize="11px"
                                  color={textSub}
                                  noOfLines={1}
                                  title={hint}
                                >
                                  {hint}
                                </Text>
                              </HStack>
                            );
                          })}
                        </VStack>
                      </Box>
                    </HStack>
                  </Box>
                );
              })}
            </VStack>

            <Text fontSize="11px" color={textSub} mt={3} lineHeight="tall">
              简单记法：
              <Text as="span" color={accent} fontWeight="semibold">
                复制
              </Text>{" "}
              = 拷一份进来，之后原文件随便删；{" "}
              <Text as="span" color={textMain} fontWeight="semibold">
                引用
              </Text>{" "}
              = 只记住位置，不占空间，还能跟着目录自动同步。
            </Text>
          </ModalBody>
        </LiquidGlassCard>
      </ModalContent>
    </Modal>
  );
}

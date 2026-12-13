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
 *    我为了方便把工作区复制到程序内部，然后把几个框架引用的路径改成内部，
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
 */

import {
  Box,
  HStack,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalHeader,
  ModalOverlay,
  Text,
  VStack,
} from "@chakra-ui/react";
import { Copy, FilePlus2, FolderOpen, Gamepad2, Layers, Link2 } from "lucide-react";

const PANEL_BG = "rgba(16,20,30,0.96)";
const PANEL_BORDER = "rgba(255,255,255,0.12)";
const TEXT_MAIN = "#F3F6FF";
const TEXT_SUB = "rgba(214,226,245,0.62)";
const ACCENT = "#B9A5FF";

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

const STORAGE_BTN = [
  {
    key: "link" as AddStorage,
    label: "引用",
    icon: Link2,
    /** 引用：不占空间、能同步，但依赖原文件 */
    color: "rgba(226,238,255,0.92)",
    bg: "rgba(255,255,255,0.10)",
    bgHover: "rgba(255,255,255,0.20)",
    border: "rgba(255,255,255,0.20)",
  },
  {
    key: "copy" as AddStorage,
    label: "复制",
    icon: Copy,
    /** 复制：占空间、彻底独立 */
    color: "#0F1220",
    bg: ACCENT,
    bgHover: "#CBB9FF",
    border: ACCENT,
  },
];

export function AddMenu({ isOpen, onClose, onPick, busy = null }: AddMenuProps) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} isCentered size="lg" motionPreset="scale">
      <ModalOverlay bg="rgba(6,10,20,0.66)" backdropFilter="blur(6px)" />
      <ModalContent
        mx={4}
        bg={PANEL_BG}
        border={`1px solid ${PANEL_BORDER}`}
        borderRadius="18px"
        backdropFilter="blur(26px) saturate(1.3)"
        boxShadow="0 30px 80px -30px rgba(0,0,0,0.95)"
        color={TEXT_MAIN}
      >
        <ModalHeader fontSize="17px" fontWeight="bold" pb={1}>
          你要添加什么？
        </ModalHeader>
        <ModalCloseButton
          color={TEXT_SUB}
          borderRadius="full"
          _hover={{ bg: "rgba(255,255,255,0.12)", color: TEXT_MAIN }}
          _focus={{ boxShadow: "none" }}
        />

        <ModalBody pb={4} pt={2}>
          <VStack spacing={2.5} align="stretch">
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
                  borderColor={
                    c.highlight ? "rgba(124,92,255,0.42)" : "rgba(255,255,255,0.12)"
                  }
                  bg={c.highlight ? "rgba(124,92,255,0.10)" : "rgba(255,255,255,0.045)"}
                  opacity={busy && !isBusy ? 0.5 : 1}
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
                      bg={
                        c.highlight
                          ? "rgba(124,92,255,0.28)"
                          : "rgba(255,255,255,0.08)"
                      }
                      color={c.highlight ? ACCENT : "rgba(226,238,255,0.86)"}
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
                          bg={
                            c.highlight
                              ? "rgba(124,92,255,0.30)"
                              : "rgba(255,255,255,0.11)"
                          }
                          color={c.highlight ? ACCENT : TEXT_SUB}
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
                            bg="rgba(255,184,77,0.16)"
                            color="rgba(255,205,130,0.95)"
                            flexShrink={0}
                          >
                            {c.hint}
                          </Text>
                        )}
                      </HStack>
                      <Text fontSize="12px" color={TEXT_SUB} lineHeight="tall">
                        {c.desc}
                      </Text>

                      {/* ── 引用 / 复制 ───────────────────────────────
                          每个选项都给两个按钮，一次点击同时决定
                          「添什么」和「怎么存」，不用再进二级菜单。 */}
                      <VStack align="stretch" spacing={1.5} mt={2.5}>
                        {STORAGE_BTN.map((s) => {
                          const SIcon = s.icon;
                          const hint = s.key === "copy" ? c.copyHint : c.linkHint;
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
                                borderColor={s.border}
                                bg={s.bg}
                                color={s.color}
                                fontSize="12.5px"
                                fontWeight="semibold"
                                cursor={busy ? "not-allowed" : "pointer"}
                                transition="all 0.14s ease"
                                _hover={{ bg: s.bgHover }}
                                _active={{ transform: "scale(0.97)" }}
                                _focusVisible={{
                                  outline: "2px solid rgba(160,138,255,0.9)",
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
                                color={TEXT_SUB}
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

          <Text fontSize="11px" color={TEXT_SUB} mt={3} lineHeight="tall">
            简单记法：<Text as="span" color="rgba(255,205,130,0.95)" fontWeight="semibold">复制</Text>
            {" "}= 拷一份进来，之后原文件随便删；{" "}
            <Text as="span" color="rgba(226,238,255,0.92)" fontWeight="semibold">引用</Text>
            {" "}= 只记住位置，不占空间，还能跟着目录自动同步。
          </Text>
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}

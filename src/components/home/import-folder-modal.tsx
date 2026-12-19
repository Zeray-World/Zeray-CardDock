/**
 * 导入目录向导
 * ============
 *
 * 用户选了一个目录要「加进来」时，先扫一遍、把情况摆清楚，让他决定怎么加。
 *
 * 为什么必须有这一步
 * ------------------
 * 早期的「复制目录」只有两个选项（整个目录 / 目录里的某个 exe），
 * 但用户真实场景是三类：
 *   1. 一个素材目录里有 N 张图，想把**每张图各做一张卡**
 *   2. 一个目录里既有资源又有子目录，想**每个子目录各一张文件夹卡**
 *   3. 目录套目录套目录（10 个目录 × 每个几百个），**必须警告**，
 *      否则一键下去生成几千张卡，界面直接卡死
 *
 * 所以这里先 scan_dir 拿到统计，再给四个选项 + 数量警告（黄 / 红两级）。
 *
 * 交互约定
 * --------
 * - 扫描是异步的：打开弹窗时显示「正在扫描…」，扫完才出选项
 * - 数量超阈值时对应选项变黄/变红并禁用（红色要勾「我知道」才能点）
 * - 关闭 = 什么都不做（绝不偷偷加卡片）
 */

import {
  Box,
  Button,
  Checkbox,
  HStack,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalOverlay,
  Spinner,
  Text,
  VStack,
} from "@chakra-ui/react";
import { AlertTriangle, CheckCircle2, FileStack, FolderOpen, FolderTree, Layers, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { TabSourceMode } from "@/lib/launchers";
import { scanDir, type ScanDirResult } from "@/lib/native-bridge";

const PANEL_BG = "var(--z-panel-bg)";
const PANEL_BORDER = "var(--z-panel-border)";
const TEXT_MAIN = "var(--z-text)";
const TEXT_SUB = "var(--z-text-sub)";
const ACCENT = "var(--z-accent)";
const WARN = "#FFB84D";
const DANGER = "#FF7A7A";

export interface ImportChoice {
  mode: TabSourceMode;
  /** 是否记住这个目录（记住之后这个分页就能刷新同步） */
  remember: boolean;
}

interface ImportFolderModalProps {
  isOpen: boolean;
  /** 用户选中的目录绝对路径（null = 还没选） */
  folderPath: string | null;
  /**
   * true = 复制模式（在「+ 添加」里点了「复制」）。
   * 复制模式下文件会被拷进程序目录，副本和源目录**再无关系**，
   * 所以「记住这个目录 / 自动刷新」在这时没有意义，要隐藏并强制关闭。
   */
  copyIntoLibrary?: boolean;
  /** 超过这个数弹黄色警告 */
  warnThreshold: number;
  /** 超过这个数弹红色警告 + 必须手动确认 */
  hardThreshold: number;
  onClose: () => void;
  onConfirm: (choice: ImportChoice) => void;
}

/** 一个可选的导入方式 */
interface ModeOption {
  mode: TabSourceMode;
  title: string;
  desc: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  /** 按统计数据算出「这个方式会生成多少张卡」 */
  countOf: (r: ScanDirResult) => number;
  /** 没有任何内容可选时是否禁用 */
  disabledWhenEmpty: boolean;
}

const MODES: ModeOption[] = [
  {
    mode: "single",
    // 文案原则：用日常说法，不用"引用原目录 / 建文件夹卡片"这类词；
    // 每项都写清"会建几张卡"，那是最能帮人做判断的信息（见 add-menu.tsx 顶部说明）
    title: "整个文件夹搬进来",
    desc: "就建一张卡，点它直接进这个文件夹。适合把一个项目/素材库整个当入口。",
    icon: FolderOpen,
    countOf: () => 1,
    disabledWhenEmpty: false,
  },
  {
    mode: "files",
    title: "每个文件各一张卡",
    desc: "只加当前这一层的文件（图片、视频、文档）。里面的子文件夹不动。",
    icon: FileStack,
    countOf: (r) => r.fileCount,
    disabledWhenEmpty: true,
  },
  {
    mode: "folders",
    title: "每个子文件夹各一张卡",
    desc: "把下一层的文件夹各自变成一张卡，点进去就是那个文件夹。",
    icon: FolderTree,
    countOf: (r) => r.dirCount,
    disabledWhenEmpty: true,
  },
  {
    mode: "recursive",
    title: "全部都铺成卡片",
    desc: "文件夹里所有层级的东西，每个文件、每个文件夹都建一张卡。内容多时卡片会很多。",
    icon: Layers,
    countOf: (r) => r.totalCards,
    disabledWhenEmpty: true,
  },
];

export function ImportFolderModal({
  isOpen,
  folderPath,
  copyIntoLibrary = false,
  warnThreshold,
  hardThreshold,
  onClose,
  onConfirm,
}: ImportFolderModalProps) {
  const [scanning, setScanning] = useState(false);
  const [scan, setScan] = useState<ScanDirResult | null>(null);
  const [picked, setPicked] = useState<TabSourceMode>("single");
  const [remember, setRemember] = useState(true);
  /** 红色警告下必须勾这个才能继续 */
  const [ackDanger, setAckDanger] = useState(false);

  // 打开时（或换目录时）重新扫描
  useEffect(() => {
    if (!isOpen || !folderPath) {
      setScan(null);
      setAckDanger(false);
      return;
    }
    let cancelled = false;
    setScanning(true);
    setScan(null);
    setAckDanger(false);
    // 「记住这个目录」每次打开都要还原成默认勾选。
    // 不重置的话，用户上一次取消了勾选，之后每次导入都默认不勾，
    // 他会以为"会自动刷新"而实际没绑上源（这个分页永远不自动同步）。
    // 复制模式下不存在"同步"这回事（副本已经脱离源目录），所以强制不勾。
    setRemember(!copyIntoLibrary);
    setPicked("single");
    void (async () => {
      const r = await scanDir(folderPath, true);
      if (cancelled) return;
      setScan(r);
      setScanning(false);
      // 默认选中最「安全」的那项：目录为空就别选「平铺文件」
      setPicked(r.ok && r.fileCount === 0 && r.dirCount > 0 ? "folders" : "single");
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen, folderPath]);

  /** 当前选中方式会生成多少张卡 */
  const pickedCount = useMemo(() => {
    if (!scan?.ok) return 0;
    const opt = MODES.find((m) => m.mode === picked);
    return opt ? opt.countOf(scan) : 0;
  }, [scan, picked]);

  /** 当前选中的方式是不是超了硬阈值（要红色二次确认） */
  const isDanger = pickedCount >= hardThreshold;
  const isWarn = !isDanger && pickedCount >= warnThreshold;
  const canConfirm =
    !!scan?.ok && pickedCount > 0 && (!isDanger || ackDanger) && !scanning;

  return (
    <Modal isOpen={isOpen} onClose={onClose} isCentered size="xl" motionPreset="scale">
      <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
      <ModalContent
        mx={4}
        bg={PANEL_BG}
        border={`1px solid ${PANEL_BORDER}`}
        borderRadius="18px"
        backdropFilter="var(--z-backdrop)"
        boxShadow="0 30px 80px -30px rgba(0,0,0,0.95)"
        color={TEXT_MAIN}
      >
        <ModalHeader fontSize="16px" fontWeight="bold" pb={2}>
          这个目录要怎么加进来？
          <Text as="span" fontSize="11.5px" fontWeight="normal" color={TEXT_SUB} ml={2} noOfLines={1}>
            {folderPath ?? ""}
          </Text>
        </ModalHeader>
        <ModalCloseButton
          color={TEXT_SUB}
          borderRadius="full"
          _hover={{ bg: "var(--z-field-bg)", color: TEXT_MAIN }}
          _focus={{ boxShadow: "none" }}
        />

        <ModalBody pb={2}>
          {scanning ? (
            <HStack justify="center" py={12} spacing={3} color={TEXT_SUB}>
              <Spinner size="sm" />
              <Text fontSize="13px">正在扫描目录内容…</Text>
            </HStack>
          ) : !scan?.ok ? (
            <Box
              borderRadius="12px"
              border="1px dashed rgba(255,122,122,0.45)"
              bg="rgba(120,32,32,0.16)"
              px={4}
              py={5}
              textAlign="center"
            >
              <Text fontSize="13px" color="#FFD1D1" mb={1}>
                读不了这个目录
              </Text>
              <Text fontSize="12px" color={TEXT_SUB}>
                {scan?.message || "目录可能已被移动或删除了。"}
              </Text>
            </Box>
          ) : (
            <>
              {/* 目录概况 */}
              <HStack
                spacing={4}
                px={3.5}
                py={2.5}
                mb={3}
                borderRadius="12px"
                bg="rgba(var(--z-accent-rgb), 0.10)"
                border="1px solid rgba(var(--z-accent-rgb), 0.28)"
                data-import-summary="1"
              >
                <Text fontSize="12px" color={TEXT_SUB}>
                  这一层：<Text as="span" color={TEXT_MAIN} fontWeight="semibold">{scan.fileCount}</Text> 个文件 ·{" "}
                  <Text as="span" color={TEXT_MAIN} fontWeight="semibold">{scan.dirCount}</Text> 个目录
                </Text>
                <Text fontSize="12px" color={TEXT_SUB}>
                  往下全展开共：<Text as="span" color={TEXT_MAIN} fontWeight="semibold">{scan.totalFiles}</Text> 文件 +{" "}
                  <Text as="span" color={TEXT_MAIN} fontWeight="semibold">{scan.totalDirs}</Text> 目录
                </Text>
                {scan.truncated && (
                  <Text fontSize="11px" color={WARN}>
                    （内容太多，统计已截断）
                  </Text>
                )}
              </HStack>

              {/* 四个选项 */}
              <VStack align="stretch" spacing={2}>
                {MODES.map((opt) => {
                  const count = opt.countOf(scan);
                  const empty = count === 0;
                  const disabled = opt.disabledWhenEmpty && empty;
                  const active = picked === opt.mode;
                  const optDanger = count >= hardThreshold;
                  const optWarn = !optDanger && count >= warnThreshold;
                  const Icon = opt.icon;

                  return (
                    <Box
                      key={opt.mode}
                      as="button"
                      disabled={disabled}
                      onClick={() => {
                        if (disabled) return;
                        setPicked(opt.mode);
                        setAckDanger(false);
                      }}
                      textAlign="left"
                      px={3.5}
                      py={2.5}
                      borderRadius="12px"
                      border="1px solid"
                      borderColor={
                        active
                          ? "rgba(var(--z-accent-rgb), 0.85)"
                          : optDanger
                            ? "rgba(255,122,122,0.42)"
                            : optWarn
                              ? "rgba(255,184,77,0.42)"
                              : "var(--z-field-border)"
                      }
                      bg={
                        active
                          ? "rgba(var(--z-accent-rgb), 0.24)"
                          : disabled
                            ? "transparent"
                            : "var(--z-field-bg)"
                      }
                      opacity={disabled ? 0.42 : 1}
                      cursor={disabled ? "not-allowed" : "pointer"}
                      _hover={
                        disabled
                          ? {}
                          : { bg: active ? "rgba(var(--z-accent-rgb), 0.32)" : "var(--z-field-border)" }
                      }
                      _focusVisible={{ outline: "2px solid var(--z-accent)", outlineOffset: "1px" }}
                      transition="all 0.15s ease"
                      data-import-mode={opt.mode}
                    >
                      <HStack spacing={2} mb={0.5}>
                        <Icon size={15} />
                        <Text fontSize="13px" fontWeight="medium">
                          {opt.title}
                        </Text>
                        <Text
                          fontSize="11px"
                          px={1.5}
                          py="1px"
                          borderRadius="full"
                          bg={
                            optDanger
                              ? "rgba(255,122,122,0.22)"
                              : optWarn
                                ? "rgba(255,184,77,0.20)"
                                : "rgba(255,255,255,0.10)"
                          }
                          color={optDanger ? DANGER : optWarn ? WARN : TEXT_SUB}
                          flexShrink={0}
                        >
                          {count} 张
                        </Text>
                      </HStack>
                      <Text fontSize="11.5px" color={TEXT_SUB} lineHeight="tall" pl={6}>
                        {opt.desc}
                      </Text>
                    </Box>
                  );
                })}
              </VStack>

              {/* 数量警告 */}
              {isDanger && (
                <HStack
                  mt={3}
                  px={3.5}
                  py={3}
                  borderRadius="12px"
                  bg="rgba(120,32,32,0.22)"
                  border="1px solid rgba(255,122,122,0.5)"
                  align="flex-start"
                  spacing={2.5}
                  data-import-warning="danger"
                >
                  <Box color={DANGER} flexShrink={0} mt="1px">
                    <AlertTriangle size={15} />
                  </Box>
                  <Box flex={1}>
                    <Text fontSize="12.5px" color="#FFD1D1" fontWeight="medium" mb={1}>
                      要添加 {pickedCount} 张卡片，太多了
                    </Text>
                    <Text fontSize="11.5px" color="rgba(255,209,209,0.82)" lineHeight="tall">
                      请检查后删掉无关紧要的内容，或改选「整个目录 / 每个子目录一张文件夹卡片」。
                      卡片过多会让界面变慢。
                    </Text>
                    <Checkbox
                      mt={2}
                      size="sm"
                      isChecked={ackDanger}
                      onChange={(e) => setAckDanger(e.target.checked)}
                      colorScheme="red"
                      data-import-ack="1"
                    >
                      <Text fontSize="11.5px" color="rgba(255,209,209,0.9)">
                        我知道会添加这么多，继续
                      </Text>
                    </Checkbox>
                  </Box>
                </HStack>
              )}

              {isWarn && (
                <HStack
                  mt={3}
                  px={3.5}
                  py={2.5}
                  borderRadius="12px"
                  bg="rgba(120,90,20,0.20)"
                  border="1px solid rgba(255,184,77,0.42)"
                  align="flex-start"
                  spacing={2.5}
                  data-import-warning="warn"
                >
                  <Box color={WARN} flexShrink={0} mt="1px">
                    <AlertTriangle size={14} />
                  </Box>
                  <Text fontSize="11.5px" color="rgba(255,224,180,0.92)" lineHeight="tall">
                    会添加 <b>{pickedCount}</b> 张卡片，有点多。如果不是你想要的，
                    可以改选「整个目录」或「每个子目录一张卡」。
                  </Text>
                </HStack>
              )}

              {/* 存储方式提示 / 记住目录 = 以后能刷新同步
                  ───────────────────────────────────────────────
                  引用模式：显示「记住这个目录，以后自动刷新同步」（可勾选）
                  复制模式：显示一条说明告诉用户副本会脱离源目录，不提供勾选框
                            （副本已经拷进来了，再"同步"就等于拿源覆盖副本，
                             而用户明确说过复制完就是两份独立的东西） */}
              {copyIntoLibrary ? (
                <HStack
                  mt={3}
                  px={3.5}
                  py={2.5}
                  borderRadius="12px"
                  bg="rgba(var(--z-accent-rgb), 0.10)"
                  border="1px solid rgba(var(--z-accent-rgb), 0.30)"
                  spacing={2.5}
                  data-import-copy-notice="1"
                >
                  <Box color="var(--z-accent)" flexShrink={0}>
                    <CheckCircle2 size={14} />
                  </Box>
                  <Box flex={1}>
                    <Text fontSize="12px" color={TEXT_MAIN} fontWeight="semibold">
                      复制模式：文件会拷进程序目录
                    </Text>
                    <Text fontSize="11px" color={TEXT_SUB} mt={0.5} lineHeight="tall">
                      拷完之后就和这个文件夹没关系了 —— 原目录可以直接删，
                      卡片照样能打开。但也因为脱离了源目录，<b>不会自动同步</b>。
                    </Text>
                  </Box>
                </HStack>
              ) : (
                <HStack
                  mt={3}
                  px={3.5}
                  py={2.5}
                  borderRadius="12px"
                  bg="var(--z-field-bg)"
                  border="1px solid var(--z-field-border)"
                  spacing={2.5}
                >
                  <Box color={ACCENT} flexShrink={0}>
                    <RefreshCw size={14} />
                  </Box>
                  <Box flex={1}>
                    <Checkbox
                      size="sm"
                      isChecked={remember}
                      onChange={(e) => setRemember(e.target.checked)}
                      sx={{
                        "& .chakra-checkbox__control": {
                          borderColor: "var(--z-field-border)",
                          bg: "transparent",
                          _checked: {
                            bg: "var(--z-accent)",
                            borderColor: "var(--z-accent)",
                            color: "var(--z-on-accent)",
                          },
                        },
                      }}
                      data-import-remember="1"
                    >
                      <Text fontSize="12px" color={TEXT_MAIN}>
                        记住这个目录，以后自动刷新同步
                      </Text>
                    </Checkbox>
                    <Text fontSize="11px" color={TEXT_SUB} pl={6} mt={0.5}>
                      勾上之后，目录里新增的图片 / 目录会自动出现在这个分页里
                      （可在 设置 → 高级 里改刷新间隔，或改成只手动刷新）
                    </Text>
                  </Box>
                </HStack>
              )}
            </>
          )}
        </ModalBody>

        <ModalFooter pt={3}>
          <Button
            size="sm"
            variant="ghost"
            mr={2}
            color={TEXT_SUB}
            _hover={{ bg: "var(--z-field-bg)", color: TEXT_MAIN }}
            onClick={onClose}
          >
            取消
          </Button>
          <Button
            size="sm"
            px={5}
            borderRadius="full"
            bg="linear-gradient(135deg, var(--z-accent) 0%, var(--z-accent-2) 100%)"
            color="var(--z-on-accent)"
            isDisabled={!canConfirm}
            _hover={{ filter: "brightness(1.1)" }}
            _disabled={{ opacity: 0.42, cursor: "not-allowed" }}
            onClick={() => onConfirm({ mode: picked, remember })}
            data-import-confirm="1"
          >
            添加 {pickedCount > 0 ? `${pickedCount} 张卡片` : ""}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

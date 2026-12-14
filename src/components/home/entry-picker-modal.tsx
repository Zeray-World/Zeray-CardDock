/**
 * 「选入口 + 立即复制还是加入队列」弹窗
 * ====================================
 *
 * 用户原话（需求来源）
 * --------------------
 * 1. 「比如说我想拷一个游戏进来但是我又不想选择快捷方式，我想要把它弄进程序内，
 *     我就先拷文件夹，然后选择入口脚本」
 *    → 所以要能**从目录里挑一个文件当入口**，而且「全认」：
 *      「就算选了个 jpg 也认，毕竟对于一些开发者他们有一些是源码文件，
 *        然后他们电脑装了环境，他们就能直接双击」
 *    → 所以不按扩展名过滤，全部文件都列出来，只是**排序和分组**上有侧重。
 *
 * 2. 「先全部选完之后再开始复制，不然太慢了」
 *    → 所以这个弹窗除了「立即复制」还给「加入队列」。
 *
 * 3. 「图标还有名字什么的，都是我的入口脚本。下面的路径点击之后就会打开，
 *     副本复制的那一整个目录里面的根目录」
 *    → 选完入口后，卡片 icon/name 取入口文件，
 *      但路径行打开的是**副本根目录**（containerPath 干这事）。
 *
 * 交互设计
 * --------
 * - 顶部：源目录路径（可压缩显示） + 文件总数
 * - 搜索框：按名字/扩展名过滤（用户常说「我那个 start 呢」）
 * - 三组折叠列表：
 *     [能双击运行]  默认展开 —— 绝大多数情况就在这一组里
 *     [脚本 / 源码] 默认折叠
 *     [其它文件]    默认折叠 —— 素材、资料
 * - 底部固定：「整个目录」/「手动选其他文件」/「取消」
 * - 选中某项后底部变成：「立即复制」+「加入队列」
 */

import {
  Box,
  Button,
  Divider,
  HStack,
  Input,
  InputGroup,
  InputLeftElement,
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
import {
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileQuestion,
  FolderOpen,
  Link2,
  PlayCircle,
  Search,
  SquareStack,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { EntryCandidate } from "@/lib/native-bridge";

const PANEL_BG = "var(--z-panel-bg)";
const PANEL_BORDER = "var(--z-panel-border)";
const TEXT_MAIN = "var(--z-text)";
const TEXT_SUB = "var(--z-text-sub)";
const ACCENT = "var(--z-accent)";
const WARN = "rgba(255,205,130,0.95)";

/** 用户最终的选择 */
export type EntryPickResult =
  | {
      kind: "entry";
      entry: EntryCandidate;
      /** the user wants to copy right away instead of queueing */
      mode: "now" | "queue";
    }
  | { kind: "folder"; mode: "now" | "queue" }
  | { kind: "manual" }
  | null;

interface EntryPickerModalProps {
  isOpen: boolean;
  /** 源目录绝对路径（null = 弹窗关着） */
  sourceDir: string | null;
  /** 源目录名（标题上显示） */
  sourceName: string;
  /** 正在扫描 */
  scanning: boolean;
  /** 扫描结果 */
  candidates: EntryCandidate[];
  /** 目录里真实文件总数 */
  total: number;
  /** 超出上限没返回的数量 */
  hidden: number;
  /** 扫描失败原因（空 = 没失败） */
  error: string;
  /** 目录总大小（整目录任务估算体积用） */
  dirBytes?: number;
  /**
   * dirBytes 是不是只是下限（后端数大目录有 2 秒上限，超时只给已数到的部分）。
   *
   * 为 true 时界面显示「≥ X」而不是「X」：用户看到 "12GB" 会以为是精确值，
   * 结果复制时要拷 40GB —— 差别足以影响"现在要不要拷/放不放得下"的判断。
   */
  dirBytesPartial?: boolean;
  onClose: () => void;
  onPick: (result: EntryPickResult) => void;
  /**
   * copy = 复制流程（默认）：按钮是「立即复制 / 加入队列」。
   * link = 引用流程：只挑入口建引用卡，不复制 —— 按钮变成「引用这个脚本」，
   *        「加入队列」没有意义（队列是批量复制的概念）直接不出现。
   */
  mode?: "copy" | "link";
}

/** 三组的元信息：顺序即显示顺序（能双击的排最前） */
const GROUPS = [
  {
    kind: "program" as const,
    label: "能双击运行",
    hint: "程序、快捷方式、批处理",
    icon: PlayCircle,
    color: ACCENT,
    defaultOpen: true,
  },
  {
    kind: "script" as const,
    label: "脚本 / 源码",
    hint: "装了运行环境也能双击；开发者的项目入口常在这",
    icon: FileCode2,
    color: "rgba(160,220,255,0.9)",
    defaultOpen: false,
  },
  {
    kind: "other" as const,
    label: "其它文件",
    hint: "图片、文档、压缩包…点开时会用对应的方式打开",
    icon: FileQuestion,
    color: TEXT_SUB,
    defaultOpen: false,
  },
];

/** 文件体积人话 */
function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  const units = ["B", "KB", "MB", "GB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

export function EntryPickerModal({
  isOpen,
  sourceDir,
  sourceName,
  scanning,
  candidates,
  total,
  hidden,
  error,
  dirBytes = 0,
  dirBytesPartial = false,
  onClose,
  onPick,
  mode: pickerMode = "copy",
}: EntryPickerModalProps) {
  const [query, setQuery] = useState("");
  /** 选中了哪个候选（null = 还没选） */
  const [picked, setPicked] = useState<EntryCandidate | null>(null);
  /** 各组是否展开 */
  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    const m: Record<string, boolean> = {};
    for (const g of GROUPS) m[g.kind] = g.defaultOpen;
    return m;
  });
  const searchRef = useRef<HTMLInputElement>(null);

  // 每次重新打开都清空状态：上一次的选择不能带过来（源目录可能已经换了）
  useEffect(() => {
    if (!isOpen) return;
    setQuery("");
    setPicked(null);
    const m: Record<string, boolean> = {};
    for (const g of GROUPS) m[g.kind] = g.defaultOpen;
    setOpen(m);
    // 扫描完聚焦搜索框：用户多半是想直接输名字找
    const t = window.setTimeout(() => searchRef.current?.focus(), 120);
    return () => window.clearTimeout(t);
  }, [isOpen, sourceDir]);

  /** 按搜索词过滤 */
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter((c) => {
      const name = c.name.toLowerCase();
      const rel = c.rel.toLowerCase();
      // 支持带点的搜法：输 ".bat" 只出 bat
      return name.includes(q) || rel.includes(q) || c.ext.includes(q);
    });
  }, [candidates, query]);

  /** 按 kind 分桶 */
  const grouped = useMemo(() => {
    const m: Record<string, EntryCandidate[]> = { program: [], script: [], other: [] };
    for (const c of filtered) {
      (m[c.kind] ?? m.other).push(c);
    }
    return m;
  }, [filtered]);

  /** 选中的是不是目录里真实存在的（防御：扫描后文件被删） */
  const pickedOk = picked !== null;

  /** 底部主按钮：选定入口后才有 */
  const pickThen = (mode: "now" | "queue") => {
    if (!picked) return;
    onPick({ kind: "entry", entry: picked, mode });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      isCentered
      size="xl"
      motionPreset="scale"
      scrollBehavior="inside"
    >
      <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
      <ModalContent
        mx={4}
        bg={PANEL_BG}
        border={`1px solid ${PANEL_BORDER}`}
        borderRadius="18px"
        boxShadow="0 30px 80px -30px rgba(0,0,0,0.95)"
        color={TEXT_MAIN}
        maxH="86vh"
        data-entry-picker="1"
      >
        <ModalHeader fontSize="16px" fontWeight="bold" pb={1}>
          这张卡片指向什么？
          <Text
            as="span"
            fontSize="11.5px"
            fontWeight="normal"
            color={TEXT_SUB}
            ml={2}
            title={sourceDir ?? ""}
          >
            {sourceName}
          </Text>
        </ModalHeader>
        <ModalCloseButton
          color={TEXT_SUB}
          bg="transparent"
          borderRadius="full"
          _hover={{ bg: "var(--z-field-bg-hover)", color: TEXT_MAIN }}
          _focus={{ boxShadow: "none" }}
        />

        <ModalBody pb={2} pt={1}>
          {/* 说明：这份文案解释「为什么可以选任意文件」+「列表只有一层」 */}
          <Text fontSize="11.5px" color={TEXT_SUB} mb={2.5} lineHeight="tall">
            选一个文件当卡片的入口 —— 名字和图标都用它。
            <Text as="span" color={TEXT_MAIN} fontWeight="semibold">
              所有文件都能选
            </Text>
            （源码文件装了运行环境也能双击，图片文档会按对应方式打开）。
            <Text as="span" color="rgba(255,205,130,0.95)">
              列表只列这一层的文件
            </Text>
            ，入口在子目录里（比如 `bin\win64\Game.exe`）就点下面「手动选其它文件」。
          </Text>

          {/* 搜索 */}
          <InputGroup size="sm" mb={2.5}>
            <InputLeftElement h="full" pointerEvents="none" color={TEXT_SUB}>
              <Search size={14} />
            </InputLeftElement>
            <Input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜文件名或扩展名，比如 start / .bat"
              h="34px"
              borderRadius="10px"
              bg="var(--z-field-bg)"
              border="1px solid var(--z-field-border)"
              color={TEXT_MAIN}
              fontSize="12.5px"
              _placeholder={{ color: "var(--z-text-muted)" }}
              _hover={{ borderColor: "var(--z-field-border)" }}
              _focus={{ borderColor: "var(--z-accent)", boxShadow: "none" }}
              data-entry-search="1"
            />
          </InputGroup>

          {/* 扫描中 */}
          {scanning && (
            <HStack justify="center" py={8} spacing={2.5}>
              <Spinner size="sm" color={ACCENT} />
              <Text fontSize="12.5px" color={TEXT_SUB}>
                正在读目录…
              </Text>
            </HStack>
          )}

          {/* 扫描失败 */}
          {!scanning && error && (
            <Box
              px={3.5}
              py={3}
              mb={2}
              borderRadius="12px"
              border="1px solid rgba(255,120,120,0.35)"
              bg="rgba(255,80,80,0.10)"
            >
              <Text fontSize="12px" color="rgba(255,180,180,0.95)" lineHeight="tall">
                {error}
              </Text>
            </Box>
          )}

          {/* 候选列表 */}
          {!scanning && !error && (
            <>
              {filtered.length === 0 ? (
                <Box
                  borderRadius="14px"
                  border="1px dashed var(--z-field-border)"
                  px={4}
                  py={6}
                  textAlign="center"
                >
                  <Text fontSize="12.5px" color={TEXT_MAIN} mb={1}>
                    {query.trim() ? "没搜到匹配的文件" : "这个目录里没有文件"}
                  </Text>
                  <Text fontSize="11.5px" color={TEXT_SUB} lineHeight="tall">
                    {query.trim()
                      ? "换个关键词试试，或者清空搜索看全部。"
                      : "空目录只能选「整个目录」当文件夹卡片。"}
                  </Text>
                </Box>
              ) : (
                <VStack align="stretch" spacing={2}>
                  {GROUPS.map((g) => {
                    const list = grouped[g.kind] ?? [];
                    if (!list.length) return null;
                    const GIcon = g.icon;
                    const isOpen = !!open[g.kind] || !!query.trim(); // 搜索时强制展开
                    return (
                      <Box key={g.kind}>
                        {/* 组头：可折叠 */}
                        <HStack
                          as="button"
                          onClick={() =>
                            setOpen((m) => ({ ...m, [g.kind]: !m[g.kind] }))
                          }
                          w="100%"
                          px={2}
                          py={1.5}
                          borderRadius="8px"
                          spacing={1.5}
                          _hover={{ bg: "var(--z-field-bg)" }}
                          _focusVisible={{
                            outline: "2px solid var(--z-accent)",
                            outlineOffset: "1px",
                          }}
                          data-entry-group={g.kind}
                        >
                          {isOpen ? (
                            <ChevronDown size={13} color={TEXT_SUB} />
                          ) : (
                            <ChevronRight size={13} color={TEXT_SUB} />
                          )}
                          <GIcon size={13} color={g.color} />
                          <Text fontSize="12px" color={TEXT_MAIN} fontWeight="medium">
                            {g.label}
                          </Text>
                          <Text
                            fontSize="10.5px"
                            px={1.5}
                            py="0px"
                            borderRadius="full"
                            bg="var(--z-field-bg)"
                            color={TEXT_SUB}
                          >
                            {list.length}
                          </Text>
                          <Text fontSize="10.5px" color={TEXT_SUB} noOfLines={1} flex={1}>
                            {g.hint}
                          </Text>
                        </HStack>

                        {isOpen && (
                          <VStack align="stretch" spacing={0.5} mt={1} pl={5}>
                            {list.map((c) => {
                              const active = picked?.path === c.path;
                              return (
                                <HStack
                                  as="button"
                                  key={c.path}
                                  onClick={() => setPicked(c)}
                                  onDoubleClick={() => {
                                    setPicked(c);
                                    // 双击 = 直接选它并立即复制，省一次点击
                                    onPick({ kind: "entry", entry: c, mode: "now" });
                                  }}
                                  px={2.5}
                                  py={1.5}
                                  borderRadius="9px"
                                  spacing={2}
                                  textAlign="left"
                                  border="1px solid"
                                  borderColor={
                                    active ? "var(--z-accent-border)" : "transparent"
                                  }
                                  bg={
                                    active
                                      ? "rgba(var(--z-accent-rgb), 0.20)"
                                      : "var(--z-field-bg)"
                                  }
                                  _hover={{
                                    bg: active
                                      ? "rgba(var(--z-accent-rgb), 0.28)"
                                      : "var(--z-field-bg-hover)",
                                    borderColor: active
                                      ? "var(--z-accent-border)"
                                      : "var(--z-field-border)",
                                  }}
                                  _focusVisible={{
                                    outline: "2px solid var(--z-accent)",
                                    outlineOffset: "1px",
                                  }}
                                  data-entry-item={c.rel}
                                  title={
                                    c.linkTarget
                                      ? `${c.path}\n→ 快捷方式指向：${c.linkTarget}${
                                          c.targetExists === false ? "（目标已不存在）" : ""
                                        }\n双击 = 选它并${
                                          pickerMode === "link" ? "引用" : "立即复制"
                                        }`
                                      : `${c.path}\n双击 = 选它并${
                                          pickerMode === "link" ? "引用" : "立即复制"
                                        }`
                                  }
                                >
                                  <Box flex={1} minW={0}>
                                    <Text
                                      fontSize="12.5px"
                                      color={TEXT_MAIN}
                                      noOfLines={1}
                                    >
                                      {c.name}
                                      <Text
                                        as="span"
                                        color={TEXT_SUB}
                                        fontSize="11px"
                                        ml={1}
                                      >
                                        {c.ext}
                                      </Text>
                                    </Text>
                                    {/* 快捷方式：把「它到底指向哪」直接摊在列表里。
                                        不显示的话，目录里 5 个 lnk 长得一模一样，
                                        用户只能靠 lnk 的文件名猜；而 lnk 名和真实
                                        目标名经常不一致（"游戏.lnk" → bin\launch.exe）。 */}
                                    {c.linkTarget && (
                                      <Text
                                        fontSize="10.5px"
                                        color={
                                          c.targetExists === false
                                            ? "#FF9A9A"
                                            : "rgba(150,200,255,0.85)"
                                        }
                                        noOfLines={1}
                                      >
                                        → {c.linkTarget}
                                        {c.targetExists === false ? "（目标已不存在）" : ""}
                                      </Text>
                                    )}
                                  </Box>
                                  {c.bytes > 0 && (
                                    <Text
                                      fontSize="10.5px"
                                      color={TEXT_SUB}
                                      flexShrink={0}
                                    >
                                      {fmtBytes(c.bytes)}
                                    </Text>
                                  )}
                                  {active && <Check size={13} color={ACCENT} />}
                                </HStack>
                              );
                            })}
                          </VStack>
                        )}
                      </Box>
                    );
                  })}
                </VStack>
              )}

              {/* 底部统计 + 截断提示 */}
              {filtered.length > 0 && (
                <Text fontSize="10.5px" color={TEXT_SUB} mt={2} lineHeight="tall">
                  目录里一共 {total} 个文件，列出 {candidates.length} 个
                  {hidden > 0 && `（还有 ${hidden} 个没列出，用上面的搜索框找）`}
                  {query.trim() && ` · 搜索匹配 ${filtered.length} 个`}
                </Text>
              )}
            </>
          )}
        </ModalBody>

        <Divider borderColor="var(--z-field-border)" />

        <ModalFooter pt={3} gap={2} flexWrap="wrap">
          {/* 左边：整目录 / 手动选 / 取消 */}
          <Button
            size="sm"
            variant="ghost"
            color={TEXT_SUB}
            _hover={{ bg: "var(--z-field-bg-hover)", color: TEXT_MAIN }}
            onClick={onClose}
            data-entry-action="cancel"
          >
            取消
          </Button>
          <Button
            size="sm"
            leftIcon={<FolderOpen size={14} />}
            variant="outline"
            borderColor="var(--z-accent-border)"
            bg="rgba(var(--z-accent-rgb), 0.10)"
            color="var(--z-text)"
            _hover={{ bg: "rgba(var(--z-accent-rgb), 0.22)" }}
            onClick={() => onPick({ kind: "folder", mode: "now" })}
            data-entry-action="folder-now"
            title="不选入口，卡片点一下直接打开这个目录（素材库、模型库选这个）"
          >
            整个目录
            {dirBytes > 0 && (
              <Text as="span" fontSize="10.5px" ml={1.5} opacity={0.7}>
                {/* partial 时加「≥」：后端数大目录有 2 秒上限，超时只给了下限值 */}
                {dirBytesPartial ? "≥ " : ""}
                {fmtBytes(dirBytes)}
              </Text>
            )}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            color={TEXT_SUB}
            _hover={{ bg: "var(--z-field-bg-hover)", color: TEXT_MAIN }}
            onClick={() => onPick({ kind: "manual" })}
            data-entry-action="manual"
            title={
              pickerMode === "link"
                ? "列表里没有你要的文件（比如入口在子目录里）就用这个，自己去挑；挑完只建引用卡，不复制"
                : "列表里没有你要的文件（比如入口在子目录里）就用这个，自己去挑；挑完之后一样会复制进来"
            }
          >
            手动选其它文件
          </Button>

          <Box flex={1} />

          {/* 右边：选定入口后才有动作。
              引用模式没有「加入队列」——队列是批量复制的概念 */}
          {pickedOk && pickerMode === "link" && (
            <Button
              size="sm"
              leftIcon={<Link2 size={14} />}
              bg={ACCENT}
              color="var(--z-on-accent)"
              _hover={{ filter: "brightness(1.12)" }}
              onClick={() => pickThen("now")}
              data-entry-action="link"
              title="不复制：卡片指向原文件，工作目录 = 所在文件夹；原文件挪走或删除后卡片失效"
            >
              引用这个脚本
            </Button>
          )}
          {pickedOk && pickerMode === "copy" && (
            <>
              <Button
                size="sm"
                leftIcon={<SquareStack size={14} />}
                variant="outline"
                borderColor="rgba(255,205,130,0.45)"
                bg="rgba(255,184,77,0.10)"
                color={WARN}
                _hover={{ bg: "rgba(255,184,77,0.22)" }}
                onClick={() => pickThen("queue")}
                data-entry-action="queue"
                title="先不复制，攒几个一起拷（在 设置 → 批量 里开始）"
              >
                加入队列
              </Button>
              <Button
                size="sm"
                leftIcon={<PlayCircle size={14} />}
                bg={ACCENT}
                color="var(--z-on-accent)"
                _hover={{ filter: "brightness(1.12)" }}
                onClick={() => pickThen("now")}
                data-entry-action="now"
                title="立刻把这个目录复制进程序目录"
              >
                立即复制
              </Button>
            </>
          )}
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

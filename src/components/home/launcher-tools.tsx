/**
 * 启动器的小工具弹窗集合
 * ======================
 *
 * 1. MoveToPageModal      「移动到其它分页…」（点卡片 ⋮ → 移动）
 * 2. HealthCheckModal     「全量体检」（失效路径 / 重复卡片 / 越界副本）
 * 3. SearchPalette        「Ctrl+K 全局搜索」→ 回车直接启动
 * 4. BackupsPanel         「设置 → 高级 → 备份」（列出 / 打开 / 还原 / 勾选删）
 *
 * 全部深玻璃，理由同 launcher-modals：首页壁纸可能是纯白也可能纯黑。
 */

import { indexHits, rankHits,caption } from "../../studio/model";
import { invoke,options,activity } from "../../studio/runtime";
import {
  Box,
  Button,
  Flex,
  HStack,
  IconButton,
  Input,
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
import { AlertTriangle, Check, FolderOpen, RotateCcw, Search, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { LauncherIconView } from "@/components/home/launcher-icons";
import type { BackupItem } from "@/lib/native-bridge";
import type { LauncherItem } from "@/lib/launchers";

const PANEL_BG = "var(--z-panel-bg)";
const PANEL_BORDER = "var(--z-panel-border)";
const TEXT_MAIN = "var(--z-text)";
const TEXT_SUB = "var(--z-text-sub)";
const ACCENT = "var(--z-accent)";

const panelProps = {
  bg: PANEL_BG,
  border: "1px solid",
  borderColor: PANEL_BORDER,
  borderRadius: "20px",
  backdropFilter: "var(--z-backdrop)",
  boxShadow: "0 30px 80px -30px rgba(0,0,0,0.85)",
  color: TEXT_MAIN,
} as const;

/* ------------------------------------------------------------------ */
/*                      移动到其它分页                                 */
/* ------------------------------------------------------------------ */

export interface MoveTarget {
  pageId: string;
  tabId: string;
  pageName: string;
  tabName: string;
}

interface MoveToPageModalProps {
  isOpen: boolean;
  item: LauncherItem | null;
  /** 可选目标（已排除卡片当前所在的小分页） */
  targets: MoveTarget[];
  onClose: () => void;
  onMove: (target: MoveTarget) => void;
}

export function MoveToPageModal({ isOpen, item, targets, onClose, onMove }: MoveToPageModalProps) {
  const [picked, setPicked] = useState<string>("");

  useEffect(() => {
    if (!isOpen) return;
    setPicked("");
  }, [isOpen, item?.id]);

  return (
    <Modal isOpen={isOpen} onClose={onClose} isCentered size="md" motionPreset="scale">
      <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
      <ModalContent {...panelProps} mx={4}>
        <ModalHeader fontSize="15px">
          移动到其它分页
          <Text as="span" fontSize="12px" fontWeight="normal" color={TEXT_SUB} ml={2}>
            「{item?.name ?? ""}」
          </Text>
        </ModalHeader>
        <ModalCloseButton
          color={TEXT_SUB}
          bg="transparent"
          borderRadius="full"
          _hover={{ bg: "var(--z-field-bg-hover)", color: TEXT_MAIN }}
          _focus={{ boxShadow: "none" }}
        />
        <ModalBody pb={2}>
          {targets.length === 0 ? (
            <Text fontSize="12.5px" color={TEXT_SUB} lineHeight="tall">
              没有别的分页可放。先去「添加分页」建一个，再回来移动。
            </Text>
          ) : (
            <VStack align="stretch" spacing={1.5} maxH="320px" overflowY="auto" pr={1}>
              {targets.map((t) => {
                const key = `${t.pageId}|${t.tabId}`;
                const active = picked === key;
                return (
                  <HStack
                    key={key}
                    as="button"
                    spacing={2.5}
                    px={3}
                    py={2}
                    borderRadius="11px"
                    bg={active ? "rgba(var(--z-accent-rgb), 0.28)" : "var(--z-field-bg)"}
                    border="1px solid"
                    borderColor={active ? "rgba(var(--z-accent-rgb), 0.60)" : "var(--z-field-border)"}
                    color={TEXT_MAIN}
                    cursor="pointer"
                    transition="all 0.15s ease"
                    _hover={{ bg: active ? "rgba(var(--z-accent-rgb), 0.36)" : "var(--z-field-bg-hover)" }}
                    onClick={() => setPicked(key)}
                  >
                    <Text fontSize="9.5px" color={TEXT_SUB} flexShrink={0}>
                      {active ? "●" : "○"}
                    </Text>
                    <Text fontSize="12.5px" noOfLines={1}>
                      {t.pageName}
                      <Text as="span" color={TEXT_SUB}>
                        {" / "}
                        {t.tabName}
                      </Text>
                    </Text>
                  </HStack>
                );
              })}
            </VStack>
          )}
        </ModalBody>
        <ModalFooter pt={3}>
          <Button
            size="sm"
            variant="ghost"
            mr={2}
            color={TEXT_SUB}
            _hover={{ bg: "var(--z-field-bg-hover)", color: TEXT_MAIN }}
            onClick={onClose}
          >
            取消
          </Button>
          <Button
            size="sm"
            px={5}
            borderRadius="full"
            bg={`linear-gradient(135deg, ${ACCENT} 0%, var(--z-accent-2) 100%)`}
            color="var(--z-on-accent)"
            _hover={{ filter: "brightness(1.08)" }}
            isDisabled={!picked}
            onClick={() => {
              const t = targets.find((x) => `${x.pageId}|${x.tabId}` === picked);
              if (t) onMove(t);
            }}
          >
            移动
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/*                          全量体检                                   */
/* ------------------------------------------------------------------ */

export interface HealthIssue {
  kind: "missing" | "duplicate" | "outside";
  /** 涉及卡片的展示名 */
  name: string;
  /** 说明（给用户看的一句话） */
  detail: string;
  /** 定位用：卡片 id + owner */
  itemId: string;
  pageName: string;
  tabName: string;
}

interface HealthCheckModalProps {
  isOpen: boolean;
  running: boolean;
  issues: HealthIssue[];
  /** 统计：一共检查了多少张卡 */
  checked: number;
  onClose: () => void;
  /** 删掉勾选的卡片（只删记录，不动文件） */
  onCleanup: (itemIds: string[]) => void;
}

export function HealthCheckModal({
  isOpen,
  running,
  issues,
  checked,
  onClose,
  onCleanup,
}: HealthCheckModalProps) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!isOpen) return;
    setSelected(new Set());
  }, [isOpen]);

  const grouped = useMemo(() => {
    const missing = issues.filter((i) => i.kind === "missing");
    const duplicate = issues.filter((i) => i.kind === "duplicate");
    const outside = issues.filter((i) => i.kind === "outside");
    return { missing, duplicate, outside };
  }, [issues]);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const Section = ({
    title,
    items,
    color,
    hint,
  }: {
    title: string;
    items: HealthIssue[];
    color: string;
    hint: string;
  }) => {
    if (!items.length) return null;
    return (
      <VStack align="stretch" spacing={1.5}>
        <HStack spacing={2}>
          <Text fontSize="12px" fontWeight="semibold" color={color}>
            {title} · {items.length}
          </Text>
          <Text fontSize="10.5px" color={TEXT_SUB}>
            {hint}
          </Text>
        </HStack>
        {items.map((it) => {
          const key = `${it.itemId}`;
          const active = selected.has(key);
          return (
            <HStack
              key={key}
              as="button"
              spacing={2}
              px={2.5}
              py={1.5}
              borderRadius="10px"
              bg={active ? "rgba(var(--z-accent-rgb), 0.22)" : "var(--z-field-bg)"}
              border="1px solid"
              borderColor={active ? "rgba(var(--z-accent-rgb), 0.50)" : "var(--z-field-border)"}
              _hover={{ bg: "var(--z-field-bg-hover)" }}
              disabled={it.kind==="outside"} onClick={() => toggle(key)}
              textAlign="left"
            >
              <Flex
                w="14px"
                h="14px"
                flexShrink={0}
                borderRadius="4px"
                border="1.4px solid"
                borderColor={active ? "var(--z-accent)" : "var(--z-text-muted)"}
                bg={active ? "var(--z-accent)" : "transparent"}
                align="center"
                justify="center"
              >
                {active && <Check size={10} color="var(--z-on-accent)" strokeWidth={3.4} />}
              </Flex>
              <Box minW={0} flex={1}>
                <Text fontSize="12px" color={TEXT_MAIN} noOfLines={1}>
                  {it.name}
                </Text>
                <Text fontSize="10.5px" color={TEXT_SUB} noOfLines={1}>
                  {it.pageName} / {it.tabName} · {it.detail}
                </Text>
              </Box>
            </HStack>
          );
        })}
      </VStack>
    );
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} isCentered size="lg" motionPreset="scale">
      <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
      <ModalContent {...panelProps} mx={4}>
        <ModalHeader fontSize="15px">全量体检</ModalHeader>
        <ModalCloseButton
          color={TEXT_SUB}
          bg="transparent"
          borderRadius="full"
          _hover={{ bg: "var(--z-field-bg-hover)", color: TEXT_MAIN }}
          _focus={{ boxShadow: "none" }}
        />
        <ModalBody pb={2}>
          {running ? (
            <HStack spacing={2} color={TEXT_SUB} fontSize="12.5px" py={6} justify="center">
              <Spinner size="sm" />
              <Text>正在检查所有卡片的路径…</Text>
            </HStack>
          ) : issues.length === 0 ? (
            checked < 0 ? (
              // 后端读不到磁盘：不能显示"一切正常"骗人
              <VStack spacing={2} py={6}>
                <Box color="rgba(255,206,138,0.95)">
                  <AlertTriangle size={26} />
                </Box>
                <Text fontSize="13px" color={TEXT_MAIN}>
                  这次没查成
                </Text>
                <Text fontSize="11.5px" color={TEXT_SUB} textAlign="center" lineHeight="tall">
                  读不到磁盘（当前不在桌面环境，或后端没起来）。
                  <br />
                  请用「启动.py」打开程序后再体检。
                </Text>
              </VStack>
            ) : (
              <VStack spacing={2} py={6}>
                <Box color="rgba(160,235,190,0.95)">
                  <Check size={26} />
                </Box>
                <Text fontSize="13px" color={TEXT_MAIN}>
                  一切正常
                </Text>
                <Text fontSize="11.5px" color={TEXT_SUB}>
                  检查了 {checked} 张卡片，没有发现失效路径或重复卡片。
                </Text>
              </VStack>
            )
          ) : (
            <VStack align="stretch" spacing={4} maxH="380px" overflowY="auto" pr={1}>
              <Section
                title="路径失效"
                items={grouped.missing}
                color="#FFB0B0"
                hint="文件被移动或删除了，点卡片 ⋮ 可以重定向"
              />
              <Section
                title="重复卡片"
                items={grouped.duplicate}
                color="#FFD9A0"
                hint="路径、参数、工作目录和权限相同"
              />
              <Section
                title="只读提示"
                items={grouped.outside}
                color="#A8D8FF"
                hint="离线设备和未引用副本不会被清理"
              />
            </VStack>
          )}
        </ModalBody>
        <ModalFooter pt={3}>
          <Button
            size="sm"
            variant="ghost"
            mr="auto"
            color={TEXT_SUB}
            _hover={{ bg: "var(--z-field-bg-hover)", color: TEXT_MAIN }}
            onClick={() => setSelected(new Set(issues.filter(i=>i.kind!=="outside").map((i) => i.itemId)))}
            isDisabled={running || !issues.length}
          >
            全选
          </Button>
          <Button
            size="sm"
            variant="ghost"
            mr={2}
            color={TEXT_SUB}
            _hover={{ bg: "var(--z-field-bg-hover)", color: TEXT_MAIN }}
            onClick={onClose}
          >
            关闭
          </Button>
          <Button
            size="sm"
            px={5}
            borderRadius="full"
            leftIcon={<Trash2 size={14} />}
            bg="linear-gradient(135deg, #FF6B6B 0%, #E03B3B 100%)"
            color="#fff"
            _hover={{ filter: "brightness(1.08)" }}
            isDisabled={running || selected.size === 0}
            onClick={() => onCleanup([...selected])}
          >
            仅移除记录（{selected.size}）
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/*                       Ctrl+K 全局搜索                              */
/* ------------------------------------------------------------------ */

export interface SearchHit {
  item: LauncherItem;
  pageName: string;
  tabName: string;
  pageId: string;
  tabId: string;
}

interface SearchPaletteProps {
  isOpen: boolean;
  hits: SearchHit[];
  onClose: () => void;
  onLaunch: (hit: SearchHit,revealFile?:boolean) => void;
  /** 滚到原分页（用户想管理而不是启动时） */
  onReveal: (hit: SearchHit) => void;
}

export function SearchPalette({ isOpen, hits, onClose, onLaunch, onReveal }: SearchPaletteProps) {
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setQ("");
    setCursor(0);
    // 打开就聚焦：Ctrl+K 的整个价值就在"打完字直接回车"
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [isOpen]);

  const index=useMemo(()=>isOpen?indexHits(hits):[],[hits,isOpen])
  const filtered=useMemo(()=>rankHits(index,q,activity),[index,q])
  const [limit,setLimit]=useState(60)
  useEffect(()=>{if(cursor>=limit)setLimit(cursor+60)
    else document.querySelector('[data-search-index="'+cursor+'"]')?.scrollIntoView({block:"nearest"})
  },[cursor,limit])
  useEffect(() => {
    // 结果变了就把光标收回第一行，否则回车会启动一个已经不在列表里的项
    setCursor(0);
  }, [q]);

  const active = filtered[Math.min(cursor, Math.max(0, filtered.length - 1))];

  return (
    <Modal isOpen={isOpen} onClose={onClose} isCentered size="lg" motionPreset="scale">
      <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
      <ModalContent {...panelProps} mx={4}>
        <ModalBody pt={4} pb={2}>
          <HStack spacing={2.5}>
            <Box color={TEXT_SUB}>
              <Search size={16} />
            </Box>
            <Input
              ref={inputRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if(e.nativeEvent.isComposing||e.keyCode===229)return;
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setCursor((c) => Math.max(0, Math.min(c + 1, filtered.length - 1)));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setCursor((c) => Math.max(c - 1, 0));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  // ⚠️ Ctrl+Enter 和 Enter 是**两个互斥的动作**，不能都执行：
                  //   Enter       → 启动程序
                  //   Ctrl+Enter  → 跳到这张卡所在分页（想管理它，不是想启动它）
                  // 以前写成「先无条件 onLaunch 再判断 ctrlKey 调 onReveal」，
                  // 按 Ctrl+Enter 会**同时启动程序并跳分页** —— 用户只是想跳过去看看，
                  // 结果程序被启动了。必须先判断 ctrlKey 再决定做哪一个。
                  if (!active) return;
                  if (e.ctrlKey) {
                    onReveal(active);
                  } else {
                    onLaunch({...active,item:e.shiftKey?{...active.item,admin:true}:active.item}, e.altKey);
                  }
                } else if (e.key === "Escape") {
                  onClose();
                }
              }}
              variant="unstyled"
              placeholder="搜索名称、拼音、标签或路径 · Ctrl ↵ 定位 · Shift ↵ 提权 · Alt ↵ 目录"
              fontSize="13.5px"
              color={TEXT_MAIN}
              _placeholder={{ color: "var(--z-text-muted)" }}
            />
            <Text fontSize="10.5px" color={TEXT_SUB} flexShrink={0}>
              ESC 关闭
            </Text>
          </HStack>

          <Box h="1px" bg="var(--z-field-border)" my={3} />

          <VStack align="stretch" spacing={0.5} maxH="360px" overflowY="auto" pr={1}>
            {q.trim()&&options.plugins.map(p=><Button size="sm" bg="var(--z-accent-soft)" color={TEXT_MAIN} _hover={{bg:"var(--z-field-bg-hover)"}} key={p.name} onClick={()=>{void invoke("link",p.url.replace("{q}",encodeURIComponent(q))).then(onClose).catch(e=>alert(String(e)))}}>{p.name} · 搜索「{q}」</Button>)}
            {filtered.length === 0 ? (
              <Text fontSize="12px" color={TEXT_SUB} py={6} textAlign="center">
                没有匹配的卡片
              </Text>
            ) : (
              filtered.slice(0,limit).map((h, i) => {
                const isActive = active?.item.id === h.item.id && active?.tabId === h.tabId;
                return (
                  <HStack
                    data-search-index={i} key={`${h.item.id}-${h.tabId}`}
                    spacing={2.5}
                    px={2.5}
                    py={2}
                    borderRadius="10px"
                    bg={isActive ? "rgba(var(--z-accent-rgb), 0.26)" : "transparent"}
                    _hover={{ bg: "var(--z-field-bg-hover)" }}
                    cursor="pointer"
                    onMouseEnter={() => setCursor(i)}
                    onMouseDown={(e) => {
                      // 防止 blur 抢在前面把弹窗关掉
                      e.preventDefault();
                      onLaunch(h);
                    }}
                  >
                    <Flex
                      w="24px"
                      h="24px"
                      flexShrink={0}
                      align="center"
                      justify="center"
                      borderRadius="7px"
                      bg="var(--z-field-bg)"
                      overflow="hidden"
                    >
                      {h.item.icon ? (
                        <LauncherIconView icon={h.item.icon} size={17} />
                      ) : (
                        <Text fontSize="11px" fontWeight="bold" color="var(--z-text)">
                          {(Array.from(h.item.name)[0] ?? "?").toUpperCase()}
                        </Text>
                      )}
                    </Flex>
                    <Box minW={0} flex={1}>
                      <Text fontSize="12.5px" color={TEXT_MAIN} noOfLines={1}>
                        {h.item.name}
                      </Text>
                      <Text fontSize="10.5px" color={TEXT_SUB} noOfLines={1}>
                        {h.pageName} / {h.tabName} · {caption(h.item)}
                      </Text>
                    </Box>
                    {h.item.favorite && (
                      <Text fontSize="10px" color="#FF9BB5" flexShrink={0}>
                        ♥
                      </Text>
                    )}
                  </HStack>
                );
              })
            )}
            {filtered.length>limit&&<Button bg="var(--z-field-bg)" color={TEXT_MAIN} _hover={{bg:"var(--z-accent-soft)"}} onClick={()=>setLimit(n=>n+60)}>继续显示 · 共 {filtered.length} 项</Button>}
          </VStack>
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/*                            备份面板                                */
/* ------------------------------------------------------------------ */

interface BackupsPanelProps {
  isOpen: boolean;
  items: BackupItem[];
  loading: boolean;
  busyId: string;
  onClose: () => void;
  /** 打开备份所在目录（直接看里面的文件） */
  onOpenDir: (item: BackupItem) => void;
  /** 还原一份 */
  onRestore: (item: BackupItem) => void;
  /** 删掉勾选的多份 */
  onDelete: (ids: string[]) => void;
  /** 全删 */
  onDeleteAll: (ids: string[]) => void;
}

function fmtTime(ms: number): string {
  if (!ms) return "时间未知";
  try {
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
      d.getMinutes()
    )}:${pad(d.getSeconds())}`;
  } catch {
    return "时间未知";
  }
}

function fmtSize(bytes: number): string {
  if (!bytes || bytes < 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return i <= 1 ? `${Math.round(v)} ${units[i]}` : `${v.toFixed(1)} ${units[i]}`;
}

const REASON_LABEL: Record<string, string> = {
  delete: "删除时备份",
  "delete-page": "删除分页时备份",
  redirect: "重定向时备份",
  cleanup: "批量删除时备份",
};

export function BackupsPanel({
  isOpen,
  items,
  loading,
  busyId,
  onClose,
  onOpenDir,
  onRestore,
  onDelete,
  onDeleteAll,
}: BackupsPanelProps) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!isOpen) return;
    setSelected(new Set());
  }, [isOpen]);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} isCentered size="xl" motionPreset="scale">
      <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
      <ModalContent {...panelProps} mx={4}>
        <ModalHeader fontSize="15px">
          备份
          <Text as="span" fontSize="11.5px" fontWeight="normal" color={TEXT_SUB} ml={2}>
            删除 / 重定向时自动留的副本，可还原
          </Text>
        </ModalHeader>
        <ModalCloseButton
          color={TEXT_SUB}
          bg="transparent"
          borderRadius="full"
          _hover={{ bg: "var(--z-field-bg-hover)", color: TEXT_MAIN }}
          _focus={{ boxShadow: "none" }}
        />
        <ModalBody pb={2}>
          {loading ? (
            <HStack spacing={2} color={TEXT_SUB} fontSize="12.5px" py={6} justify="center">
              <Spinner size="sm" />
              <Text>正在读取备份…</Text>
            </HStack>
          ) : items.length === 0 ? (
            <VStack spacing={1.5} py={8}>
              <Text fontSize="13px" color={TEXT_MAIN}>
                还没有备份
              </Text>
              <Text fontSize="11.5px" color={TEXT_SUB} textAlign="center" lineHeight="tall">
                删除或重定向程序目录里的文件时，会自动把原文件移到 backups/ 目录，
                在这里可以还原或删掉。
              </Text>
            </VStack>
          ) : (
            <VStack align="stretch" spacing={1.5} maxH="380px" overflowY="auto" pr={1}>
              {items.map((it) => {
                const active = selected.has(it.id);
                return (
                  <HStack
                    key={it.id}
                    spacing={2.5}
                    px={2.5}
                    py={2}
                    borderRadius="11px"
                    bg={active ? "rgba(var(--z-accent-rgb), 0.22)" : "var(--z-field-bg)"}
                    border="1px solid"
                    borderColor={active ? "rgba(var(--z-accent-rgb), 0.50)" : "var(--z-field-border)"}
                  >
                    <Box
                      as="button"
                      w="14px"
                      h="14px"
                      flexShrink={0}
                      borderRadius="4px"
                      border="1.4px solid"
                      borderColor={active ? "var(--z-accent)" : "var(--z-text-muted)"}
                      bg={active ? "var(--z-accent)" : "transparent"}
                      display="grid"
                      placeItems="center"
                      onClick={() => toggle(it.id)}
                      aria-label={active ? "取消选择" : "选择"}
                    >
                      {active && <Check size={10} color="var(--z-on-accent)" strokeWidth={3.4} />}
                    </Box>
                    <Box minW={0} flex={1}>
                      <HStack spacing={2}>
                        <Text fontSize="12.5px" color={TEXT_MAIN} noOfLines={1} fontWeight="medium">
                          {it.name}
                        </Text>
                        <Text fontSize="10px" color="var(--z-accent)" flexShrink={0}>
                          {REASON_LABEL[it.reason] ?? it.reason}
                        </Text>
                      </HStack>
                      <Text fontSize="10.5px" color={TEXT_SUB} noOfLines={1}>
                        {fmtTime(it.createdAt)} · {fmtSize(it.bytes)} · {it.kind === "dir" ? "目录" : "文件"}
                        {it.archive
                          ? ` · ${(it.archiveFormat || "压缩").toUpperCase()} 压缩后 ${fmtSize(it.archiveBytes ?? 0)}`
                          : ""}
                      </Text>
                    </Box>
                    <IconButton
                      aria-label="打开备份所在路径"
                      title="打开这个备份的路径，直接看里面的文件"
                      size="xs"
                      minW="26px"
                      h="26px"
                      borderRadius="full"
                      variant="ghost"
                      color="var(--z-text-sub)"
                      _hover={{ bg: "var(--z-field-bg-hover)", color: TEXT_MAIN }}
                      icon={<FolderOpen size={13} />}
                      onClick={() => onOpenDir(it)}
                    />
                    <Button
                      size="xs"
                      h="26px"
                      px={2.5}
                      minW="auto"
                      borderRadius="full"
                      variant="ghost"
                      color="rgba(180,235,205,0.9)"
                      leftIcon={
                        busyId === it.id ? (
                          <Spinner size="xs" />
                        ) : (
                          <RotateCcw size={12} />
                        )
                      }
                      _hover={{ bg: "rgba(56,161,105,0.24)", color: "#fff" }}
                      isDisabled={!!busyId}
                      onClick={() => onRestore(it)}
                    >
                      还原
                    </Button>
                  </HStack>
                );
              })}
            </VStack>
          )}
        </ModalBody>
        <ModalFooter pt={3}>
          <Text fontSize="11px" color={TEXT_SUB} mr="auto">
            共 {items.length} 份
          </Text>
          <Button
            size="sm"
            variant="ghost"
            mr={2}
            color={TEXT_SUB}
            _hover={{ bg: "var(--z-field-bg-hover)", color: TEXT_MAIN }}
            isDisabled={items.length === 0 || !!busyId}
            onClick={() => setSelected(new Set(items.map((i) => i.id)))}
          >
            全选
          </Button>
          <Button
            size="sm"
            variant="ghost"
            mr={2}
            color={TEXT_SUB}
            _hover={{ bg: "var(--z-field-bg-hover)", color: TEXT_MAIN }}
            isDisabled={items.length === 0 || !!busyId}
            onClick={() =>
              setSelected((prev) => {
                // 反选 = 已勾的取消、没勾的勾上（按当前列表算，删掉的不会残留）
                const next = new Set<string>();
                for (const it of items) {
                  if (!prev.has(it.id)) next.add(it.id);
                }
                return next;
              })
            }
          >
            反选
          </Button>
          <Button
            size="sm"
            variant="ghost"
            mr={2}
            color={TEXT_SUB}
            _hover={{ bg: "var(--z-field-bg-hover)", color: TEXT_MAIN }}
            onClick={onClose}
          >
            关闭
          </Button>
          <Button
            size="sm"
            variant="ghost"
            mr={2}
            color="rgba(255,190,190,0.9)"
            leftIcon={<Trash2 size={13} />}
            _hover={{ bg: "rgba(224,59,59,0.22)", color: "#fff" }}
            isDisabled={selected.size === 0 || !!busyId}
            onClick={() => {
              onDelete([...selected]);
              setSelected(new Set());
            }}
          >
            删除选中（{selected.size}）
          </Button>
          <Button
            size="sm"
            px={4}
            borderRadius="full"
            bg="linear-gradient(135deg, #FF6B6B 0%, #E03B3B 100%)"
            color="#fff"
            leftIcon={<X size={13} />}
            _hover={{ filter: "brightness(1.08)" }}
            isDisabled={items.length === 0 || !!busyId}
            onClick={() => {
              onDeleteAll(items.map((i) => i.id));
              setSelected(new Set());
            }}
          >
            全部删除
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
// 从 src/components/home/launcher-tools.tsx 拆分：全局搜索面板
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
import type { LauncherItem } from "@/lib/launchers";
import { TEXT_MAIN, TEXT_SUB, panelProps } from "./launcher-tool-common";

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

export interface SearchPaletteProps {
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

// 从 src/components/home/launcher-tools.tsx 拆分：备份管理面板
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
import type { BackupItem } from "@/lib/native-bridge";
import { TEXT_MAIN, TEXT_SUB, panelProps } from "./launcher-tool-common";

/* ------------------------------------------------------------------ */
/*                            备份面板                                */
/* ------------------------------------------------------------------ */

export interface BackupsPanelProps {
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

export function fmtTime(ms: number): string {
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

export function fmtSize(bytes: number): string {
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

export const REASON_LABEL: Record<string, string> = {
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

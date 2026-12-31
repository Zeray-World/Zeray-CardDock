// 从 src/components/home/launcher-tools.tsx 拆分：卡片全量体检弹窗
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
import { TEXT_MAIN, TEXT_SUB, panelProps } from "./launcher-tool-common";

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

export interface HealthCheckModalProps {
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

// 从 src/pages/HomePage.tsx 的 HomePage 拆分：首页多选批量操作工具条
import {
  Box,
  Text,
  HStack,
  VStack,
  Input,
  IconButton,
  Button,
  Tooltip,
  Flex,
  Spinner,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalHeader,
  ModalOverlay,
  useColorModeValue,
} from "@chakra-ui/react";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCheck, ChevronRight, Heart, LayoutGrid, Plus, FolderPlus, Search, Sparkles, Stethoscope, Trash2, X, RefreshCw, ArrowUpDown, AlertTriangle, Grid2X2, Rows3, Play, Pause, SkipBack, SkipForward } from "lucide-react";

export function HomeBulkBarSection(props: Record<string, any>) {
  const { bulkFavorite, items, selectedIds, selectedItems, setBulkConfirm, setSelectedIds, studio, t } = props;
  return (
    <>
{selectedIds.size > 0 && (
        <motion.div
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18 }}
        >
          <HStack
            mt={3}
            spacing={2}
            px={3}
            py={2}
            borderRadius="14px"
            bg={t.cardBg}
            border="1px solid"
            borderColor={t.cardBorder}
            backdropFilter={t.backdropFilter}
            flexShrink={0}
          >
            <Text fontSize="12.5px" color={t.controlText} fontWeight="medium">
              已选 {selectedItems.length} 个
            </Text>
            <Button size="xs" variant="unstyled" className="ds-action ds-primary" onClick={()=>studio.show("plan")}>创建组合</Button>
            <Button size="xs" variant="unstyled" className="ds-action" onClick={()=>studio.show("move")}>批量移动</Button>
            <Box flex={1} />
            <Button
              size="xs"
              h="28px"
              px={3}
              borderRadius="full"
              variant="ghost"
              color={t.controlText}
              leftIcon={<CheckCheck size={13} />}
              _hover={{ bg: t.controlBgHover, color: t.controlTextHover }}
              onClick={() =>
                setSelectedIds(
                  selectedItems.length === items.length
                    ? new Set()
                    : new Set(items.map((it) => it.id))
                )
              }
            >
              {selectedItems.length === items.length ? "取消全选" : "全选本页"}
            </Button>
            <Button
              size="xs"
              h="28px"
              px={3}
              borderRadius="full"
              variant="ghost"
              color="rgba(255,190,210,0.9)"
              leftIcon={<Heart size={13} />}
              _hover={{ bg: "rgba(255,90,120,0.22)", color: "#fff" }}              onClick={() => bulkFavorite(true)}
            >
              收藏选中
            </Button>
            <Button
              size="xs"
              h="28px"
              px={3}
              borderRadius="full"
              bg="linear-gradient(135deg, #FF6B6B 0%, #E03B3B 100%)"
              color="#fff"
              leftIcon={<Trash2 size={13} />}
              _hover={{ filter: "brightness(1.08)" }}
              onClick={() => setBulkConfirm(true)}
            >
              删除选中
            </Button>
            <IconButton
              aria-label="取消选择"
              size="xs"
              h="28px"
              minW="28px"
              borderRadius="full"
              variant="ghost"
              color={t.controlText}
              icon={<X size={13} />}
              _hover={{ bg: t.controlBgHover, color: t.controlTextHover }}
              onClick={() => setSelectedIds(new Set())}
            />
          </HStack>
        </motion.div>
      )}
    </>
  );
}

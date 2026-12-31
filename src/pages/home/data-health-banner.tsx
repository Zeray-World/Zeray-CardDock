// 从 src/pages/HomePage.tsx 的 HomePage 拆分：数据健康异常提示横幅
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
import { CheckCheck, ChevronRight, Heart, LayoutGrid, Plus, FolderPlus, Search, Sparkles, Stethoscope, Trash2, X, RefreshCw, ArrowUpDown, AlertTriangle, Grid2X2, Rows3, Play, Pause, SkipBack, SkipForward } from "lucide-react";

export function HomeDataHealthBanner(props: Record<string, any>) {
  const { dataHealthy, dataProblem } = props;
  return (
    <>
{!dataHealthy && (
        <Box
          mb={3}
          px={4}
          py={3}
          borderRadius="14px"
          bg="rgba(120,32,32,0.42)"
          border="1px solid rgba(255,140,140,0.55)"
          backdropFilter="blur(12px)"
          flexShrink={0}
        >
          <HStack spacing={2} align="flex-start">
            <Box color="#FFD1D1" flexShrink={0} mt="2px">
              <AlertTriangle size={16} />
            </Box>
            <Box minW={0}>
              <Text fontSize="13px" fontWeight="bold" color="#FFE3E3">
                数据保护模式：程序列表.json 读不出来，本次改动不会保存
              </Text>
              <Text fontSize="11.5px" color="rgba(255,226,226,0.82)" mt={1} noOfLines={3}>
                {dataProblem?.message || "文件可能已损坏"}
                {dataProblem?.quarantinePath
                  ? `　原文件已备份到：${dataProblem.quarantinePath}`
                  : ""}
                　请先备份/修复该文件，然后重启程序。修好后这个提示会自动消失。
              </Text>
            </Box>
          </HStack>
        </Box>
      )}
    </>
  );
}

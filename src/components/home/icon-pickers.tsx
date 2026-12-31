// 从 src/components/home/launcher-modals.tsx 拆分：大图标、角标与小图标选择器
import {
  Box,
  Button,
  FormControl,
  FormHelperText,
  FormLabel,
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
  SimpleGrid,
  Spinner,
  Text,
  Tooltip,
  VStack,
} from "@chakra-ui/react";
import { AlertTriangle, Check, ImagePlus, RefreshCw, RotateCcw, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  LauncherIconView,
  PRESET_ICONS,
  isImageIcon,
  presetKeyOf,
} from "@/components/home/launcher-icons";
import {
  copyProgramToLibrary,
  extractProgramIcon,
  getPathInfo,
  libraryUrl,
  pickBackgroundFile,
  pickProgramFile,
  saveLauncherIcon,
} from "@/lib/native-bridge";
import { TEXT_MAIN, TEXT_SUB } from "./modal-common";

/* ------------------------------------------------------------------ */
/*                          图标选择器                                  */
/* ------------------------------------------------------------------ */

export interface BigIconPickerProps {
  /** 大图标：`/user-icons/xxx.png`，留空=首字母色块 */
  value: string;
  /** 角标（只用于预览合成效果） */
  badge: string;
  onChange: (icon: string) => void;
  /** 从 exe 重新抽一次图标；不传则没有这个按钮 */
  onExtract?: () => void;
  extracting?: boolean;
}

/**
 * 大图标选择器。
 *
 * 和角标**完全分开**：这里只管卡片左侧那个 52px 的方块（程序自己的图标
 * 或用户自选的图片），内置图标那一套挪去 BadgePicker 当角标用。
 */
export function BigIconPicker({ value, badge, onChange, onExtract, extracting }: BigIconPickerProps) {
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState("");

  const pickImage = async () => {
    if (picking) return;
    setPicking(true);
    setError("");
    try {
      const picked = await pickBackgroundFile("image");
      if (!picked.ok) return; // 用户取消：静默
      const saved = await saveLauncherIcon(picked.path);
      if (!saved.ok) {
        setError(saved.message || "图标保存失败");
        return;
      }
      onChange(saved.url);
    } finally {
      setPicking(false);
    }
  };

  return (
    <VStack align="stretch" spacing={2}>
      <HStack justify="space-between">
        <Text fontSize="12px" color={TEXT_SUB}>
          大图标（程序自己的图标 / 自选图片）
        </Text>
        <HStack spacing={1}>
          {onExtract && (
            <Button
              size="xs"
              variant="ghost"
              leftIcon={extracting ? <Spinner size="xs" /> : <RefreshCw size={13} />}
              color={TEXT_SUB}
              borderRadius="full"
              _hover={{ bg: "rgba(255,255,255,0.10)", color: TEXT_MAIN }}
              onClick={onExtract}
              isDisabled={extracting}
              title="重新从这个程序里提取图标"
            >
              从程序取
            </Button>
          )}
          <Button
            size="xs"
            variant="ghost"
            leftIcon={picking ? <Spinner size="xs" /> : <ImagePlus size={13} />}
            color={TEXT_SUB}
            borderRadius="full"
            _hover={{ bg: "rgba(255,255,255,0.10)", color: TEXT_MAIN }}
            onClick={() => void pickImage()}
            isDisabled={picking}
          >
            选图片
          </Button>
          {value && (
            <IconButton
              aria-label="清除大图标"
              title="清除（回到首字母色块）"
              size="xs"
              variant="ghost"
              borderRadius="full"
              color={TEXT_SUB}
              _hover={{ bg: "rgba(255,255,255,0.10)", color: TEXT_MAIN }}
              icon={<RotateCcw size={13} />}
              onClick={() => onChange("")}
            />
          )}
        </HStack>
      </HStack>

      <HStack spacing={3}>
        {/* 预览：直接把「大图标 + 角标」的合成效果画出来，所见即所得 */}
        <Box position="relative" flexShrink={0}>
          <Box
            w="56px"
            h="56px"
            borderRadius="16px"
            bg="rgba(255,255,255,0.10)"
            border="1px solid rgba(255,255,255,0.16)"
            display="flex"
            alignItems="center"
            justifyContent="center"
            overflow="hidden"
            color="#EAF2FF"
          >
            {value ? (
              <LauncherIconView icon={value} size={38} />
            ) : (
              <Text fontSize="11px" color={TEXT_SUB}>
                首字母
              </Text>
            )}
          </Box>
          {badge && (
            <Flex
              position="absolute"
              top="-5px"
              right="-5px"
              w="22px"
              h="22px"
              align="center"
              justify="center"
              borderRadius="8px"
              bg="linear-gradient(150deg, #FFFFFF 0%, #E3EEFF 100%)"
              border="1px solid rgba(122,166,255,0.55)"
              boxShadow="0 4px 10px -3px rgba(8,28,78,0.60), 0 0 0 1.5px rgba(255,255,255,0.55), inset 0 1px 0 rgba(255,255,255,0.95)"
              color="#2A57CF"
              pointerEvents="none"
            >
              <LauncherIconView icon={badge} size={13} />
            </Flex>
          )}
        </Box>
        <Text fontSize="11.5px" color={TEXT_SUB} lineHeight="tall" flex={1}>
          点「浏览…」选 exe 会自动把程序图标取到这里。没取到就显示名字首字母，不影响使用。
        </Text>
      </HStack>

      {error && (
        <Text fontSize="11.5px" color="#FF8F8F">
          {error}
        </Text>
      )}
    </VStack>
  );
}

/** 角标选择器：内置图标库 + 自选图片 + 「不显示」 */
export function BadgePicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState("");
  const selectedKey = presetKeyOf(value);

  const pickImage = async () => {
    if (picking) return;
    setPicking(true);
    setError("");
    try {
      const picked = await pickBackgroundFile("image");
      if (!picked.ok) return;
      const saved = await saveLauncherIcon(picked.path);
      if (!saved.ok) {
        setError(saved.message || "图标保存失败");
        return;
      }
      onChange(saved.url);
    } finally {
      setPicking(false);
    }
  };

  return (
    <VStack align="stretch" spacing={2}>
      <HStack justify="space-between">
        <Text fontSize="12px" color={TEXT_SUB}>
          角标（贴在大图标右上角的小图标）
        </Text>
        <HStack spacing={1}>
          <Button
            size="xs"
            variant="ghost"
            leftIcon={picking ? <Spinner size="xs" /> : <ImagePlus size={13} />}
            color={TEXT_SUB}
            borderRadius="full"
            _hover={{ bg: "rgba(255,255,255,0.10)", color: TEXT_MAIN }}
            onClick={() => void pickImage()}
            isDisabled={picking}
          >
            选图片
          </Button>
          <Button
            size="xs"
            variant="ghost"
            leftIcon={<X size={13} />}
            color={TEXT_SUB}
            borderRadius="full"
            _hover={{ bg: "rgba(255,255,255,0.10)", color: TEXT_MAIN }}
            onClick={() => onChange("")}
            isDisabled={!value}
          >
            不显示
          </Button>
        </HStack>
      </HStack>

      <Box
        maxH="118px"
        overflowY="auto"
        pr={1}
        sx={{
          "&::-webkit-scrollbar": { width: "5px" },
          "&::-webkit-scrollbar-thumb": {
            background: "rgba(255,255,255,0.18)",
            borderRadius: "3px",
          },
        }}
      >
        <SimpleGrid columns={11} spacing={1}>
          {PRESET_ICONS.map(({ key, label: presetLabel, Icon }) => {
            const active = selectedKey === key;
            return (
              <Tooltip key={key} label={presetLabel} hasArrow openDelay={300} placement="top">
                <Box
                  as="button"
                  onClick={() => onChange(`preset:${key}`)}
                  w="100%"
                  h="28px"
                  borderRadius="9px"
                  display="flex"
                  alignItems="center"
                  justifyContent="center"
                  color={active ? "var(--z-on-accent)" : "var(--z-text-sub)"}
                  bg={active ? "var(--z-accent-soft)" : "transparent"}
                  border="1px solid"
                  borderColor={active ? "var(--z-accent)" : "transparent"}
                  transition="all 0.15s ease"
                  _hover={{ bg: "rgba(255,255,255,0.10)", color: "#fff" }}
                  _focusVisible={{ outline: "2px solid var(--z-accent)", outlineOffset: "1px" }}
                >
                  <Icon size={15} />
                </Box>
              </Tooltip>
            );
          })}
        </SimpleGrid>
      </Box>

      {error && (
        <Text fontSize="11.5px" color="#FF8F8F">
          {error}
        </Text>
      )}
    </VStack>
  );
}

export interface IconPickerProps {
  /** 当前图标：`preset:xxx` 或 `/user-icons/xxx.png` */
  value: string;
  onChange: (icon: string) => void;
  /** 顶部小标题（不传则不显示，避免和外层 FormLabel 重复） */
  label?: string;
}

export function IconPicker({ value, onChange, label }: IconPickerProps) {
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState("");
  const selectedKey = presetKeyOf(value);

  const pickImage = async () => {
    if (picking) return;
    setPicking(true);
    setError("");
    try {
      const picked = await pickBackgroundFile("image");
      if (!picked.ok) return; // 用户取消：静默
      const saved = await saveLauncherIcon(picked.path);
      if (!saved.ok) {
        setError(saved.message || "图标保存失败");
        return;
      }
      onChange(saved.url);
    } finally {
      setPicking(false);
    }
  };

  return (
    <VStack align="stretch" spacing={2.5}>
      <HStack justify="space-between">
        <Text fontSize="12px" color={TEXT_SUB}>
          {label ?? "图标（只在程序里显示，不会改程序本身）"}
        </Text>
        <HStack spacing={1.5}>
          {value && (
            <IconButton
              aria-label="恢复默认图标"
              title="清除自定义图标"
              size="xs"
              variant="ghost"
              borderRadius="full"
              color={TEXT_SUB}
              _hover={{ bg: "rgba(255,255,255,0.10)", color: TEXT_MAIN }}
              icon={<RotateCcw size={13} />}
              onClick={() => onChange("")}
            />
          )}
          <Button
            size="xs"
            variant="ghost"
            leftIcon={picking ? <Spinner size="xs" /> : <ImagePlus size={13} />}
            color={TEXT_SUB}
            borderRadius="full"
            _hover={{ bg: "rgba(255,255,255,0.10)", color: TEXT_MAIN }}
            onClick={() => void pickImage()}
            isDisabled={picking}
          >
            选一张图片
          </Button>
        </HStack>
      </HStack>

      <HStack spacing={3}>
        <Box
          w="46px"
          h="46px"
          flexShrink={0}
          borderRadius="13px"
          bg="rgba(255,255,255,0.10)"
          border="1px solid rgba(255,255,255,0.16)"
          display="flex"
          alignItems="center"
          justifyContent="center"
          overflow="hidden"
          color="#EAF2FF"
        >
          {value ? (
            <LauncherIconView icon={value} size={isImageIcon(value) ? 30 : 24} />
          ) : (
            <Text fontSize="11px" color={TEXT_SUB}>
              无
            </Text>
          )}
        </Box>
        <Box
          flex={1}
          maxH="128px"
          overflowY="auto"
          pr={1}
          sx={{
            "&::-webkit-scrollbar": { width: "5px" },
            "&::-webkit-scrollbar-thumb": {
              background: "rgba(255,255,255,0.18)",
              borderRadius: "3px",
            },
          }}
        >
          <SimpleGrid columns={9} spacing={1}>
            {PRESET_ICONS.map(({ key, label: presetLabel, Icon }) => {
              const active = selectedKey === key;
              return (
                <Tooltip key={key} label={presetLabel} hasArrow openDelay={300} placement="top">
                  <Box
                    as="button"
                    onClick={() => onChange(`preset:${key}`)}
                    w="100%"
                    h="30px"
                    borderRadius="9px"
                    display="flex"
                    alignItems="center"
                    justifyContent="center"
                    color={active ? "var(--z-on-accent)" : "var(--z-text-sub)"}
                    bg={active ? "var(--z-accent-soft)" : "transparent"}
                    border="1px solid"
                    borderColor={active ? "var(--z-accent)" : "transparent"}
                    transition="all 0.15s ease"
                    _hover={{ bg: "rgba(255,255,255,0.10)", color: "#fff" }}
                    _focusVisible={{ outline: "2px solid var(--z-accent)", outlineOffset: "1px" }}
                  >
                    <Icon size={16} />
                  </Box>
                </Tooltip>
              );
            })}
          </SimpleGrid>
        </Box>
      </HStack>

      {error && (
        <Text fontSize="11.5px" color="#FF8F8F">
          {error}
        </Text>
      )}
    </VStack>
  );
}

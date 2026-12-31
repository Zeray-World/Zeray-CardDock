// 从 src/components/home/launcher-modals.tsx 拆分：弹窗通用样式常量与 ToggleRow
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

// 这些是**模块级常量**（在 import 时就定死），组件里没法用 hook，
// 所以统一指向 useThemeCssVars() 挂到 :root 的 CSS 变量，
// 这样液态玻璃 / 毛玻璃 / 纯色 + 主题色一变，所有弹窗跟着变。
export const PANEL_BG = "var(--z-panel-bg)";

export const PANEL_BORDER = "var(--z-panel-border)";

export const TEXT_MAIN = "var(--z-text)";

export const TEXT_SUB = "var(--z-text-sub)";

export const FIELD_BG = "var(--z-field-bg)";

export const FIELD_BORDER = "var(--z-field-border)";

export const ACCENT = "var(--z-accent)";

export const panelProps = {
  bg: PANEL_BG,
  border: "1px solid",
  borderColor: PANEL_BORDER,
  borderRadius: "20px",
  backdropFilter: "var(--z-backdrop)",
  boxShadow: "0 30px 80px -30px rgba(0,0,0,0.85)",
  color: TEXT_MAIN,
} as const;

export const fieldProps = {
  bg: FIELD_BG,
  borderColor: FIELD_BORDER,
  color: TEXT_MAIN,
  borderRadius: "12px",
  _placeholder: { color: "var(--z-text-muted)" },
  _hover: { borderColor: "var(--z-accent-border)" },
  _focus: { borderColor: ACCENT, boxShadow: "0 0 0 1px var(--z-accent-border)" },
} as const;

/* ------------------------------------------------------------------ */
/*                        小号勾选行（自绘，保证深色下可读）              */
/* ------------------------------------------------------------------ */

export interface ToggleRowProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  title: string;
  desc?: string;
  disabled?: boolean;
}

export function ToggleRow({ checked, onChange, title, desc, disabled }: ToggleRowProps) {
  return (
    <HStack
      as="button"
      type="button"
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      align="flex-start"
      spacing={2.5}
      w="100%"
      textAlign="left"
      cursor={disabled ? "not-allowed" : "pointer"}
      opacity={disabled ? 0.55 : 1}
      _focusVisible={{ outline: "2px solid var(--z-accent)", outlineOffset: "2px" }}
      borderRadius="10px"
      py={0.5}
    >
      <Box
        w="17px"
        h="17px"
        mt="1px"
        flexShrink={0}
        borderRadius="5px"
        border="1.5px solid"
        borderColor={checked ? ACCENT : "var(--z-text-muted)"}
        bg={checked ? ACCENT : "transparent"}
        display="grid"
        placeItems="center"
        transition="all 0.16s ease"
      >
        {checked && <Check size={11} color="var(--z-on-accent)" strokeWidth={3} />}
      </Box>
      <Box flex={1} minW={0}>
        <Text fontSize="12.5px" color={TEXT_MAIN} lineHeight="1.5">
          {title}
        </Text>
        {desc && (
          <Text fontSize="11.5px" color={TEXT_SUB} lineHeight="1.5" mt={0.5}>
            {desc}
          </Text>
        )}
      </Box>
    </HStack>
  );
}

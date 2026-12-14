/**
 * 启动器的弹窗：加/改程序、选目录里的主程序、加/改分页、危险操作确认
 * ==================================================================
 *
 * 统一用**深色玻璃**面板，不跟主题色走：
 * 首页背景是用户自己的壁纸（可能是纯白也可能纯黑），
 * 只有固定深色 + 描边才能保证两种情况下文字都看得清
 * （Agent 页当初就是因为这个原因固定深色的，见维护文档 §2.2）。
 */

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
  isShortcutPath,
  viewerKindOf,
  type LauncherItem,
  type LauncherItemKind,
} from "@/lib/launchers";
import {
  copyProgramToLibrary,
  extractProgramIcon,
  getPathInfo,
  libraryUrl,
  pickBackgroundFile,
  pickProgramFile,
  saveLauncherIcon,
} from "@/lib/native-bridge";

// 这些是**模块级常量**（在 import 时就定死），组件里没法用 hook，
// 所以统一指向 useThemeCssVars() 挂到 :root 的 CSS 变量，
// 这样液态玻璃 / 毛玻璃 / 纯色 + 主题色一变，所有弹窗跟着变。
const PANEL_BG = "var(--z-panel-bg)";
const PANEL_BORDER = "var(--z-panel-border)";
const TEXT_MAIN = "var(--z-text)";
const TEXT_SUB = "var(--z-text-sub)";
const FIELD_BG = "var(--z-field-bg)";
const FIELD_BORDER = "var(--z-field-border)";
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

const fieldProps = {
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

interface ToggleRowProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  title: string;
  desc?: string;
  disabled?: boolean;
}

function ToggleRow({ checked, onChange, title, desc, disabled }: ToggleRowProps) {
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

/* ------------------------------------------------------------------ */
/*                          图标选择器                                  */
/* ------------------------------------------------------------------ */

interface BigIconPickerProps {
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
function BigIconPicker({ value, badge, onChange, onExtract, extracting }: BigIconPickerProps) {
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
function BadgePicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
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

interface IconPickerProps {
  /** 当前图标：`preset:xxx` 或 `/user-icons/xxx.png` */
  value: string;
  onChange: (icon: string) => void;
  /** 顶部小标题（不传则不显示，避免和外层 FormLabel 重复） */
  label?: string;
}

function IconPicker({ value, onChange, label }: IconPickerProps) {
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

/* ------------------------------------------------------------------ */
/*                       加 / 改 程序                                   */
/* ------------------------------------------------------------------ */

export interface ProgramFormValue {
  name: string;
  /** 最终要写进卡片的路径（复制过的话就是 library 里的副本） */
  path: string;
  /** 大图标（图片 URL；空 = 首字母色块） */
  icon: string;
  /** 右上角角标（预设图标或图片 URL；空 = 不显示） */
  badge: string;
  kind: LauncherItemKind;
  copied: boolean;
  originalPath?: string;
  /** 启动参数（原样拼给程序） */
  args?: string;
  /** 工作目录（留空 = 程序所在目录） */
  workDir?: string;
  /** 以管理员身份启动 */
  admin?: boolean;
}

interface ProgramModalProps {
  isOpen: boolean;
  mode: "create" | "edit";
  initial?: LauncherItem | null;
  pageName: string;
  /** 「添加时复制到程序目录」的当前设置值，作为默认勾选状态 */
  copyDefault: boolean;
  /**
   * 查重函数：给定路径，返回已有卡片的名字（没有重复返回 null）。
   *
   * ⚠️ 必须是「按当前输入路径现算」，不能是上层传下来的一个固定字符串：
   * 以前上层只拿 `initial.path`（编辑时的旧路径）去查，用户在弹窗里
   * 新选/新填的路径**根本没参与查重**，导致「同路径提醒」永远不出现（实测确认的 Bug）。
   */
  findDuplicate?: (path: string) => string | null;
  onClose: () => void;
  onSubmit: (value: ProgramFormValue) => void;
}

interface ProgramForm {
  name: string;
  path: string;
  icon: string;
  badge: string;
  kind: LauncherItemKind;
  copy: boolean;
  args: string;
  workDir: string;
  admin: boolean;
}

const EMPTY_FORM: ProgramForm = {
  name: "",
  path: "",
  icon: "",
  badge: "",
  kind: "program",
  copy: false,
  args: "",
  workDir: "",
  admin: false,
};

export function ProgramModal({
  isOpen,
  mode,
  initial,
  pageName,
  copyDefault,
  findDuplicate,
  onClose,
  onSubmit,
}: ProgramModalProps) {
  const [form, setForm] = useState<ProgramForm>(EMPTY_FORM);
  const [error, setError] = useState("");
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [autoIconLoading, setAutoIconLoading] = useState(false);
  /** 高级启动选项折叠状态（默认收起） */
  const [advancedOpen, setAdvancedOpen] = useState(false);
  /** 用户手动改过名字后，换路径不再覆盖名字（否则会一边选一边被冲掉） */
  const nameTouched = useRef(false);
  /**
   * 快捷方式的展开结果（路径框里是 .lnk 时才去问后端）。
   *
   * 为什么要显示：用户拷进来一份快捷方式，界面得让他看见
   * 「这个 lnk 到底指向哪」—— 否则卡片名字叫「游戏」，指向却是个早就
   * 被删掉的盘符，点下去才报错，用户根本无从判断哪里出了问题。
   */
  const [shortcutInfo, setShortcutInfo] = useState<{
    target: string;
    exists: boolean;
    message: string;
  } | null>(null);
  /** 打开就把光标放进路径框：省一次点击，也避免默认聚焦关闭按钮产生一圈怪光晕 */
  const pathRef = useRef<HTMLInputElement>(null);

  /** initial 可能是内联字面量/状态对象，父组件重渲染会换引用 ——
   *  绝不能放进 effect 依赖，否则开着弹窗每几秒就把表单重置（同分页改名丢字 bug）。
   *  用 ref 持有最新值，只在 isOpen 翻转时初始化一次。 */
  const initialRef = useRef(initial);
  initialRef.current = initial;

  useEffect(() => {
    if (!isOpen) return;
    nameTouched.current = mode === "edit";
    setError("");
    setBusy(false);
    setAutoIconLoading(false);
    setAdvancedOpen(
      !!(initialRef.current && (initialRef.current.args || initialRef.current.workDir || initialRef.current.admin))
    );
    setForm(
      initialRef.current
        ? {
            name: initialRef.current.name,
            path: initialRef.current.path,
            icon: initialRef.current.icon ?? "",
            badge: initialRef.current.badge ?? "",
            kind: initialRef.current.kind ?? "program",
            copy: false,
            args: initialRef.current.args ?? "",
            workDir: initialRef.current.workDir ?? "",
            admin: initialRef.current.admin === true,
          }
        : { ...EMPTY_FORM, copy: copyDefault }
    );
    // 故意只依赖 isOpen / mode / copyDefault（原始值）：开着期间绝不重置表单
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, mode, copyDefault]);

  const patch = (v: Partial<ProgramForm>) => setForm((prev) => ({ ...prev, ...v }));

  /**
   * 路径框里是 .lnk 时，问后端「它真正指向哪」，显示成一行提示。
   *
   * 加 250ms 防抖：用户手打路径时每敲一个字符都会触发，不防抖就是每次按键
   * 一次 IPC（后端还要 stat 磁盘）。
   * 只对 .lnk 触发：普通 exe 卡片不需要，多问一次纯属浪费。
   */
  useEffect(() => {
    const raw = form.path.trim();
    if (!isOpen || !/\.lnk$/i.test(raw)) {
      setShortcutInfo(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        const info = await getPathInfo(raw);
        if (cancelled) return;
        // 后端不可用（浏览器调试）时不显示提示，别报假错
        if (!info.ok) {
          setShortcutInfo(null);
          return;
        }
        setShortcutInfo({
          target: info.target || info.path || "",
          exists: info.exists === true,
          message: info.linkMessage || "",
        });
      })();
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [form.path, isOpen]);

  /** 从 exe 抽图标（浏览…之后自动跑一次，也能手动点「从程序取」重试） */
  const extractIcon = async (programPath: string) => {
    // ⭐ 快捷方式也允许抽图标：后端会先展开成真身再抽（.lnk 直接抽只能得到
    //   「lnk 文件类型图标」，所有快捷方式长得一模一样，等于没有图标）。
    if (!/\.(exe|lnk)$/i.test(programPath)) return;
    setAutoIconLoading(true);
    try {
      const icon = await extractProgramIcon(programPath);
      if (icon.ok && icon.url) {
        // 用户自己选过的图片优先，不覆盖
        setForm((prev) => (prev.icon ? prev : { ...prev, icon: icon.url }));
      }
    } finally {
      setAutoIconLoading(false);
    }
  };

  /** 选文件：自动填名字 + （可选）自动抽 exe 图标 */
  const chooseFile = async () => {
    if (picking) return;
    setPicking(true);
    setError("");
    try {
      const r = await pickProgramFile(form.kind === "file" ? "any" : "program");
      if (!r.ok) return;
      // 只有用户**真的手动改过名字**才保留；「浏览过」不算改过 ——
      // 否则连续换两次文件时，名字会残留在上一个文件上（路径已是 B、名字还是 A）。
      const nextName = nameTouched.current && form.name.trim() ? form.name : r.name;
      patch({ path: r.path, name: nextName });

      // 已经有自定义图标就别覆盖（用户选的优先）；非程序文件也不抽图标
      if (!form.icon && form.kind === "program") await extractIcon(r.path);
    } finally {
      setPicking(false);
    }
  };

  const submit = async () => {
    if (busy) return;
    const rawPath = form.path.trim();
    const name =
      form.name.trim() || rawPath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "") || "";
    if (!rawPath) {
      setError("先选一个文件，或者把完整路径填进来");
      return;
    }

    // ⭐ 快捷方式不再"不能复制"：后端会先展开成它真正指向的文件再复制。
    //   （见 main.py copy_program_to_library：展开失败才回退成拒绝并给出原因）
    const willCopy = form.copy;
    if (!willCopy) {
      onSubmit({
        name,
        path: rawPath,
        icon: form.icon,
        badge: form.badge,
        kind: form.kind,
        copied: false,
        args: form.args.trim() || undefined,
        workDir: form.workDir.trim() || undefined,
        admin: form.admin || undefined,
      });
      return;
    }

    // 复制：失败就停在弹窗里说清楚，不要偷偷存一个指向"没复制成功"的卡片
    setBusy(true);
    setError("");
    try {
      const r = await copyProgramToLibrary(rawPath);
      if (!r.ok) {
        setError(r.message || "复制失败");
        return;
      }
      let icon = form.icon;
      // 图片文件复制完可以顺手把自身当图标（比首字母块直观）
      if (!icon && viewerKindOf(rawPath) === "image") {
        const u = await libraryUrl(r.rel || r.path);
        if (u.ok) icon = u.url;
      }
      onSubmit({
        name,
        // 存相对路径：换电脑、换盘符都还能打开
        path: r.rel || r.path,
        icon,
        badge: form.badge,
        kind: form.kind,
        copied: true,
        originalPath: rawPath,
        args: form.args.trim() || undefined,
        workDir: form.workDir.trim() || undefined,
        admin: form.admin || undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const shortcut = isShortcutPath(form.path);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      isCentered
      size="lg"
      motionPreset="scale"
      initialFocusRef={pathRef}
    >
      <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
      <ModalContent {...panelProps} mx={4}>
        <ModalHeader fontSize="16px" fontWeight="bold">
          {mode === "create" ? "添加" : "编辑"}
          <Text as="span" fontSize="12px" fontWeight="normal" color={TEXT_SUB} ml={2}>
            加到「{pageName}」
          </Text>
        </ModalHeader>
        <ModalCloseButton
          color={TEXT_SUB}
          bg="transparent"
          borderRadius="full"
          _hover={{ bg: "rgba(255,255,255,0.12)", color: TEXT_MAIN }}
          _focus={{ boxShadow: "none" }}
        />

        <ModalBody pb={2}>
          <VStack spacing={4} align="stretch">
            <FormControl>
              <FormLabel fontSize="12px" color={TEXT_SUB} mb={1.5}>
                文件路径
              </FormLabel>
              <HStack spacing={2}>
                <Input
                  {...fieldProps}
                  ref={pathRef}
                  value={form.path}
                  onChange={(e) => {
                    // 手动改路径不锁名字：名字框留空时，提交会自动按新路径的文件名取名；
                    // 名字框有内容也不拦（那是用户自己起的，交给上面的浏览逻辑判断）
                    patch({ path: e.target.value });
                  }}
                  placeholder={
                    form.kind === "program"
                      ? "C:\\Program Files\\App\\App.exe"
                      : "D:\\图片\\风景.jpg"
                  }
                  fontSize="13px"
                  spellCheck={false}
                />
                <Button
                  size="sm"
                  flexShrink={0}
                  h="40px"
                  px={4}
                  borderRadius="12px"
                  bg="rgba(255,255,255,0.10)"
                  color={TEXT_MAIN}
                  border="1px solid"
                  borderColor="rgba(255,255,255,0.16)"
                  leftIcon={picking ? <Spinner size="xs" /> : undefined}
                  _hover={{ bg: "rgba(255,255,255,0.18)" }}
                  onClick={() => void chooseFile()}
                  isDisabled={picking || busy}
                >
                  浏览…
                </Button>
              </HStack>
              <FormHelperText fontSize="11.5px" color={TEXT_SUB} mt={1.5}>
                {form.kind === "program"
                  ? "支持 exe / lnk / bat / cmd。点「浏览…」会自动带出名字（exe / lnk 还会带出图标）。"
                  : "图片、视频、文档都可以放进来。点「浏览…」选文件。"}
              </FormHelperText>

              {/* 快捷方式实际指向：路径框里是 .lnk 才显示。
                  这一行是「拷进来一份快捷方式」这个场景的核心反馈 ——
                  用户必须能看见它到底指向哪，否则卡片名和真实目标对不上时
                  完全无从排查（点下去只报一句系统错误码）。 */}
              {shortcutInfo && (
                <HStack
                  spacing={2}
                  mt={2}
                  px={2.5}
                  py={2}
                  borderRadius="10px"
                  bg={
                    shortcutInfo.exists
                      ? "rgba(120,196,255,0.10)"
                      : "rgba(255,120,120,0.12)"
                  }
                  border="1px solid"
                  borderColor={
                    shortcutInfo.exists
                      ? "rgba(120,196,255,0.28)"
                      : "rgba(255,120,120,0.32)"
                  }
                  align="flex-start"
                >
                  <Box
                    color={shortcutInfo.exists ? "#8CCBFF" : "#FF9A9A"}
                    flexShrink={0}
                    mt="1px"
                  >
                    <AlertTriangle size={13} />
                  </Box>
                  <Box minW={0}>
                    <Text fontSize="11.5px" color="rgba(240,246,255,0.88)" lineHeight="tall">
                      {shortcutInfo.exists
                        ? "这是快捷方式，点开会启动它真正指向的目标："
                        : "这个快捷方式指向的目标现在打不开："}
                    </Text>
                    <Text
                      fontSize="11.5px"
                      color={shortcutInfo.exists ? "#BFDFFF" : "#FFC9C9"}
                      lineHeight="tall"
                      mt={0.5}
                      wordBreak="break-all"
                    >
                      {shortcutInfo.target || "（读不出来）"}
                    </Text>
                    {shortcutInfo.exists && (
                      <Text fontSize="11px" color={TEXT_SUB} lineHeight="tall" mt={1}>
                        启动时程序会先展开这个快捷方式再启动目标，不会拿 lnk 本身去启动。
                      </Text>
                    )}
                    {!shortcutInfo.exists && shortcutInfo.message && (
                      <Text fontSize="11px" color="rgba(255,201,201,0.9)" lineHeight="tall" mt={1}>
                        {shortcutInfo.message}
                      </Text>
                    )}
                  </Box>
                </HStack>
              )}

              {/* 重复路径提醒：同一路径已经有卡片时先说一声，别让用户建出一堆一模一样的东西。
                  按**当前输入框里的路径**实时判断（编辑时排除自己那张卡）。 */}
              {(() => {
                const p = form.path.trim();
                if (!p || !findDuplicate) return null;
                const dup = findDuplicate(p);
                if (!dup) return null;
                return (
                  <HStack
                    spacing={2}
                    mt={2}
                    px={2.5}
                    py={2}
                    borderRadius="10px"
                    bg="rgba(255,196,120,0.10)"
                    border="1px solid rgba(255,196,120,0.28)"
                    align="flex-start"
                  >
                    <Box color="#FFCE8A" flexShrink={0} mt="1px">
                      <AlertTriangle size={13} />
                    </Box>
                    <Text fontSize="11.5px" color="rgba(240,246,255,0.88)" lineHeight="tall">
                      已经有卡片指向这个路径了（「{dup}」）。仍然可以添加，只是会有两张一样的卡。
                    </Text>
                  </HStack>
                );
              })()}
            </FormControl>

            <FormControl>
              <FormLabel fontSize="12px" color={TEXT_SUB} mb={1.5}>
                显示名称
              </FormLabel>
              <Input
                {...fieldProps}
                value={form.name}
                onChange={(e) => {
                  nameTouched.current = true;
                  patch({ name: e.target.value });
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void submit();
                }}
                placeholder="留空则用文件名"
                fontSize="13px"
              />
            </FormControl>

            {/* 这一项决定"点一下会发生什么"，所以在最上面单独占一行 */}
            <Box
              borderRadius="14px"
              border="1px solid rgba(255,255,255,0.10)"
              bg="rgba(255,255,255,0.04)"
              px={3}
              py={2.5}
            >
              <ToggleRow
                checked={form.kind === "file"}
                onChange={(next) =>
                  patch({ kind: next ? "file" : "program" })
                }
                title="这不是可启动程序（图片 / 视频 / 文档）"
                desc={
                  form.kind === "file"
                    ? "点击时按「设置 → 高级 → 程序启动器」里选的方式打开：系统默认程序，或程序内置查看器。"
                    : "默认按程序启动。放图片、视频这种不是程序的文件时，勾上这一项。"
                }
              />
            </Box>

            {mode === "create" && (
              <Box px={1}>
                <ToggleRow
                  checked={form.copy}
                  onChange={(next) => patch({ copy: next })}
                  title="复制到程序目录（随拷随用）"
                  desc={
                    form.copy
                      ? shortcut
                        ? "会先把快捷方式展开成它真正指向的程序，再把那个程序复制进 程序根/library/ —— 之后即使原程序被删、快捷方式失效，这张卡也能用。"
                        : "会把文件复制进 程序根/library/，卡片指向副本 —— 原文件可以删，整个文件夹拷到别的电脑也能用。"
                      : shortcut
                        ? "不复制：卡片指向这个快捷方式，启动时程序会自动展开成它真正指向的目标来启动（目标被删/挪走后卡片会失效）。"
                        : "不复制：卡片指向原文件，原文件被移动或删除后卡片就失效了。"
                  }
                />
              </Box>
            )}

            {/* 高级启动选项：默认折叠（99% 的卡片用不到，展开会吓到人） */}
            {form.kind === "program" && (
              <Box
                borderRadius="14px"
                border="1px solid rgba(255,255,255,0.10)"
                bg="rgba(255,255,255,0.04)"
                px={3}
                py={2.5}
              >
                <HStack
                  as="button"
                  w="100%"
                  justify="space-between"
                  onClick={() => setAdvancedOpen((v) => !v)}
                  color={TEXT_MAIN}
                >
                  <Text fontSize="12.5px" fontWeight="medium">
                    高级启动选项
                    {(form.args.trim() || form.workDir.trim() || form.admin) && (
                      <Text as="span" fontSize="10.5px" color={ACCENT} ml={2}>
                        已设置
                      </Text>
                    )}
                  </Text>
                  <Text fontSize="11px" color={TEXT_SUB}>
                    {advancedOpen ? "收起" : "展开"}
                  </Text>
                </HStack>

                {advancedOpen && (
                  <VStack align="stretch" spacing={3} mt={3}>
                    <Box>
                      <Text fontSize="11px" color={TEXT_SUB} mb={1}>
                        启动参数（原样传给程序，有引号自己加）
                      </Text>
                      <Input
                        {...fieldProps}
                        value={form.args}
                        onChange={(e) => patch({ args: e.target.value })}
                        placeholder="-windowed -novid"
                        fontSize="12.5px"
                        spellCheck={false}
                      />
                    </Box>
                    <Box>
                      <Text fontSize="11px" color={TEXT_SUB} mb={1}>
                        工作目录（留空 = 程序所在目录）
                      </Text>
                      <Input
                        {...fieldProps}
                        value={form.workDir}
                        onChange={(e) => patch({ workDir: e.target.value })}
                        placeholder="留空就行，一般不用填"
                        fontSize="12.5px"
                        spellCheck={false}
                      />
                    </Box>
                    <ToggleRow
                      checked={form.admin}
                      onChange={(next) => patch({ admin: next })}
                      title="以管理员身份启动"
                      desc="启动时会弹 UAC 确认。只对 .exe 有意义，普通工具不要开。"
                    />
                  </VStack>
                )}
              </Box>
            )}

            <Box>
              {autoIconLoading && (
                <HStack spacing={1.5} mb={2} color={TEXT_SUB} fontSize="11.5px">
                  <Spinner size="xs" />
                  <Text>正在从这个程序里提取图标…</Text>
                </HStack>
              )}

              <VStack align="stretch" spacing={3.5}>
                <BigIconPicker
                  value={form.icon}
                  badge={form.badge}
                  onChange={(icon) => patch({ icon })}
                  onExtract={
                    /\.exe$/i.test(form.path.trim())
                      ? () => void extractIcon(form.path.trim())
                      : undefined
                  }
                  extracting={autoIconLoading}
                />
                <Box h="1px" bg="rgba(255,255,255,0.10)" />
                <BadgePicker value={form.badge} onChange={(badge) => patch({ badge })} />
              </VStack>
            </Box>

            {error && (
              <Text fontSize="12px" color="#FF8F8F">
                {error}
              </Text>
            )}
          </VStack>
        </ModalBody>

        <ModalFooter pt={3}>
          <Button
            size="sm"
            variant="ghost"
            mr={2}
            color={TEXT_SUB}
            _hover={{ bg: "rgba(255,255,255,0.10)", color: TEXT_MAIN }}
            onClick={onClose}
            isDisabled={busy}
          >
            取消
          </Button>
          <Button
            size="sm"
            px={5}
            leftIcon={busy ? <Spinner size="xs" /> : <Check size={14} />}
            borderRadius="full"
            bg="linear-gradient(135deg, var(--z-accent) 0%, var(--z-accent-2) 100%)"
            color="var(--z-on-accent)"
            boxShadow="0 8px 22px -10px rgba(0,0,0,0.55)"
            _hover={{ filter: "brightness(1.08)" }}
            _active={{ transform: "scale(0.97)" }}
            onClick={() => void submit()}
            isDisabled={busy}
          >
            {busy ? "正在复制…" : mode === "create" ? "添加" : "保存"}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/*                       加 / 改 分页                                   */
/* ------------------------------------------------------------------ */

export interface PageFormValue {
  name: string;
  icon: string;
  /** 大分页 = 进左侧导航栏；小分页 = 进当前分页的标签条 */
  scope: PageScope;
}

export type PageScope = "big" | "small";

interface PageModalProps {
  isOpen: boolean;
  mode: "create" | "edit";
  initial?: { name: string; icon: string } | null;
  /** 新建时默认选中的层级 */
  defaultScope?: PageScope;
  /** 当前所在分页的名字（小分页会加进这个分页；编辑模式也用它做提示） */
  hostPageName?: string;
  onClose: () => void;
  onSubmit: (value: PageFormValue) => void;
  /**
   * 删除这个分页（只在编辑模式出现）。
   *
   * 分页标签上只有「点一下切换 / 双击编辑」两个动作，右键菜单在 index.html 里
   * 被全局禁用 —— 不给一个看得见的入口就永远删不掉。
   * 主页 / 设置不允许删，守卫在 HomePage 里。
   */
  onDelete?: () => void;
}

export function PageModal({
  isOpen,
  mode,
  initial,
  defaultScope = "small",
  hostPageName,
  onClose,
  onSubmit,
  onDelete,
}: PageModalProps) {
  const [form, setForm] = useState<PageFormValue>({
    name: "",
    icon: "preset:grid",
    scope: defaultScope,
  });
  const [error, setError] = useState("");
  const nameRef = useRef<HTMLInputElement>(null);

  /**
   * initial 是调用方在 JSX 里内联构造的对象字面量 —— 父组件每次重渲染
   * （主页有好几个秒级 setInterval：时钟、运行时长等）都会生成**新引用**。
   * 如果把 initial 放进 effect 依赖，弹窗开着时每几秒就会把表单重置回
   * 原名一次，正在输入的新名字全被冲掉（「改名丢字」bug 的真凶）。
   * 所以用 ref 持有最新值，effect 只在 isOpen 翻转（打开瞬间）跑一次。
   */
  const initialRef = useRef(initial);
  initialRef.current = initial;

  useEffect(() => {
    if (!isOpen) return;
    setError("");
    const cur = initialRef.current;
    setForm(
      cur
        ? { name: cur.name, icon: cur.icon || "preset:grid", scope: defaultScope }
        : { name: "", icon: "preset:grid", scope: defaultScope }
    );
    // 故意只依赖 isOpen：打开瞬间初始化一次即可，开着期间绝不重置
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const submit = () => {
    // 名字可以留空：HomePage 会补成「新分页N」（需求：忘了起名别拦着用户）
    onSubmit({
      name: form.name.trim(),
      icon: form.icon || "preset:grid",
      scope: form.scope,
    });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      isCentered
      size="md"
      motionPreset="scale"
      initialFocusRef={nameRef}
    >
      <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
      <ModalContent {...panelProps} mx={4}>
        <ModalHeader fontSize="16px" fontWeight="bold">
          {mode === "create" ? "添加分页" : "编辑分页"}
        </ModalHeader>
        <ModalCloseButton
          color={TEXT_SUB}
          bg="transparent"
          borderRadius="full"
          _hover={{ bg: "rgba(255,255,255,0.12)", color: TEXT_MAIN }}
          _focus={{ boxShadow: "none" }}
        />

        <ModalBody pb={2}>
          <VStack spacing={4} align="stretch">
            {/* 新建时先选层级：大分页进导航栏，小分页进当前分页的标签条 */}
            {mode === "create" && (
              <FormControl>
                <FormLabel fontSize="12px" color={TEXT_SUB} mb={1.5}>
                  放在哪
                </FormLabel>
                <HStack spacing={2} align="stretch">
                  {(
                    [
                      {
                        key: "big" as PageScope,
                        title: "大分页",
                        desc: "加到左侧导航栏，和「主页」平级",
                      },
                      {
                        key: "small" as PageScope,
                        title: "小分页",
                        desc: `加到「${hostPageName || "当前分页"}」的标签条里`,
                      },
                    ]
                  ).map((opt) => {
                    const active = form.scope === opt.key;
                    return (
                      <Box
                        key={opt.key}
                        as="button"
                        type="button"
                        onClick={() => setForm((p) => ({ ...p, scope: opt.key }))}
                        flex={1}
                        textAlign="left"
                        px={3}
                        py={2.5}
                        borderRadius="12px"
                        border="1px solid"
                        borderColor={active ? "var(--z-accent)" : "rgba(255,255,255,0.14)"}
                        bg={active ? "var(--z-accent-soft)" : "rgba(255,255,255,0.04)"}
                        transition="all 0.16s ease"
                        _hover={{ bg: active ? "var(--z-accent-soft)" : "rgba(255,255,255,0.09)" }}
                        _focusVisible={{ outline: "2px solid var(--z-accent)", outlineOffset: "2px" }}
                      >
                        <Text fontSize="12.5px" color={active ? "#fff" : TEXT_MAIN} fontWeight="medium">
                          {opt.title}
                        </Text>
                        <Text fontSize="11px" color={TEXT_SUB} mt={1} lineHeight="tall">
                          {opt.desc}
                        </Text>
                      </Box>
                    );
                  })}
                </HStack>
              </FormControl>
            )}

            <FormControl>
              <FormLabel fontSize="12px" color={TEXT_SUB} mb={1.5}>
                分页名称
              </FormLabel>
              <Input
                {...fieldProps}
                ref={nameRef}
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") submit();
                }}
                placeholder="比如：游戏、工作、常用工具"
                fontSize="13px"
              />
              <FormHelperText fontSize="11.5px" color={TEXT_SUB} mt={1.5}>
                留空也行，会自动叫「新分页N」，之后双击标签就能改名。
              </FormHelperText>
            </FormControl>

            <IconPicker
              value={form.icon}
              onChange={(icon) => setForm((p) => ({ ...p, icon }))}
              label="分页图标"
            />

            {error && (
              <Text fontSize="12px" color="#FF8F8F">
                {error}
              </Text>
            )}
          </VStack>
        </ModalBody>

        <ModalFooter pt={3}>
          {mode === "edit" && onDelete && (
            <Button
              size="sm"
              mr="auto"
              variant="ghost"
              borderRadius="full"
              color="#FF9B9B"
              leftIcon={<Trash2 size={14} />}
              _hover={{ bg: "rgba(255,90,90,0.18)", color: "#FFC9C9" }}
              onClick={onDelete}
            >
              删除分页
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            mr={2}
            color={TEXT_SUB}
            _hover={{ bg: "rgba(255,255,255,0.10)", color: TEXT_MAIN }}
            onClick={onClose}
          >
            取消
          </Button>
          <Button
            size="sm"
            px={5}
            leftIcon={<Check size={14} />}
            borderRadius="full"
            bg="linear-gradient(135deg, var(--z-accent) 0%, var(--z-accent-2) 100%)"
            color="var(--z-on-accent)"
            boxShadow="0 8px 22px -10px rgba(0,0,0,0.55)"
            _hover={{ filter: "brightness(1.08)" }}
            _active={{ transform: "scale(0.97)" }}
            onClick={submit}
          >
            {mode === "create" ? "创建分页" : "保存"}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/*                       删除分页（选 + 二次确认）                        */
/* ------------------------------------------------------------------ */

export interface DeleteTabNode {
  tabId: string;
  name: string;
  icon: string;
  itemCount: number;
  /** 这次会连带删掉多少个 library 副本 */
  libraryCount: number;
  deletable: boolean;
  /** 不可删时的原因（主页 / 最后一个分页） */
  reason?: string;
}

export interface DeletePageNode {
  pageId: string;
  name: string;
  icon: string;
  /** 整页一起删时的统计 */
  itemCount: number;
  libraryCount: number;
  deletable: boolean;
  reason?: string;
  tabs: DeleteTabNode[];
}

export interface DeletePick {
  kind: "big" | "small";
  pageId: string;
  tabId?: string;
  name: string;
  itemCount: number;
  libraryCount: number;
}

interface DeletePageModalProps {
  isOpen: boolean;
  nodes: DeletePageNode[];
  onClose: () => void;
  onDelete: (pick: DeletePick) => void;
}

/**
 * 删除分页：先出列表（左图标右名字），选中一个点「卸载」，
 * 再弹一层确认写清后果（条目全消失 + library 副本一起删），确认后才真删。
 */
export function DeletePageModal({ isOpen, nodes, onClose, onDelete }: DeletePageModalProps) {
  const [sel, setSel] = useState<DeletePick | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setSel(null);
    setConfirming(false);
  }, [isOpen]);

  const pickRow = (node: DeletePageNode, tab?: DeleteTabNode) => {
    if (tab) {
      if (!tab.deletable) return;
      setSel({
        kind: "small",
        pageId: node.pageId,
        tabId: tab.tabId,
        name: tab.name,
        itemCount: tab.itemCount,
        libraryCount: tab.libraryCount,
      });
      return;
    }
    if (!node.deletable) return;
    setSel({
      kind: "big",
      pageId: node.pageId,
      name: node.name,
      itemCount: node.itemCount,
      libraryCount: node.libraryCount,
    });
  };

  const isSel = (node: DeletePageNode, tab?: DeleteTabNode) => {
    if (!sel) return false;
    if (tab) return sel.kind === "small" && sel.pageId === node.pageId && sel.tabId === tab.tabId;
    return sel.kind === "big" && sel.pageId === node.pageId;
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} isCentered size="md" motionPreset="scale">
      <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
      <ModalContent {...panelProps} mx={4}>
        <ModalHeader fontSize="16px" fontWeight="bold">
          {confirming ? "确认删除" : "删除分页"}
        </ModalHeader>
        <ModalCloseButton
          color={TEXT_SUB}
          bg="transparent"
          borderRadius="full"
          _hover={{ bg: "rgba(255,255,255,0.12)", color: TEXT_MAIN }}
          _focus={{ boxShadow: "none" }}
        />

        <ModalBody pb={2}>
          {!confirming ? (
            <VStack align="stretch" spacing={2.5}>
              <Text fontSize="12px" color={TEXT_SUB}>
                选一个要删掉的分页。「主页」和「设置」不能删。
              </Text>
              <Box
                maxH="340px"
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
                <VStack align="stretch" spacing={1.5}>
                  {nodes.map((node) => (
                    <Box key={node.pageId}>
                      {/* 大分页一行：点它 = 删整页 */}
                      <Box
                        as="button"
                        type="button"
                        w="100%"
                        textAlign="left"
                        onClick={() => pickRow(node)}
                        cursor={node.deletable ? "pointer" : "not-allowed"}
                        opacity={node.deletable ? 1 : 0.55}
                        px={3}
                        py={2.5}
                        borderRadius="12px"
                        border="1px solid"
                        borderColor={
                          isSel(node) ? "var(--z-accent)" : "rgba(255,255,255,0.10)"
                        }
                        bg={isSel(node) ? "var(--z-accent-soft)" : "rgba(255,255,255,0.04)"}
                        transition="all 0.15s ease"
                        _hover={
                          node.deletable
                            ? { bg: "rgba(255,255,255,0.09)" }
                            : { bg: "rgba(255,255,255,0.04)" }
                        }
                      >
                        <HStack spacing={2.5}>
                          <Flex
                            w="26px"
                            h="26px"
                            flexShrink={0}
                            align="center"
                            justify="center"
                            borderRadius="8px"
                            bg="rgba(255,255,255,0.10)"
                            color="#E6F0FF"
                          >
                            <LauncherIconView icon={node.icon} size={15} />
                          </Flex>
                          <Box flex={1} minW={0}>
                            <Text fontSize="13px" color={TEXT_MAIN} noOfLines={1}>
                              {node.name}
                            </Text>
                            <Text fontSize="11px" color={TEXT_SUB} mt={0.5}>
                              大分页 · {node.tabs.length} 个小分页 · {node.itemCount} 个条目
                              {node.libraryCount > 0 ? ` · ${node.libraryCount} 个副本` : ""}
                            </Text>
                          </Box>
                          {!node.deletable && (
                            <Text fontSize="11px" color="var(--z-text-muted)" flexShrink={0}>
                              {node.reason ?? "不能删"}
                            </Text>
                          )}
                        </HStack>
                      </Box>

                      {/* 小分页缩进一行一个 */}
                      <VStack align="stretch" spacing={1} pl={5} pr={0} mt={1}>
                        {node.tabs.map((tab) => (
                          <Box
                            key={tab.tabId}
                            as="button"
                            type="button"
                            w="100%"
                            textAlign="left"
                            onClick={() => pickRow(node, tab)}
                            cursor={tab.deletable ? "pointer" : "not-allowed"}
                            opacity={tab.deletable ? 1 : 0.5}
                            px={2.5}
                            py={2}
                            borderRadius="10px"
                            border="1px solid"
                            borderColor={
                              isSel(node, tab) ? "var(--z-accent)" : "transparent"
                            }
                            bg={isSel(node, tab) ? "var(--z-accent-soft)" : "transparent"}
                            transition="all 0.15s ease"
                            _hover={tab.deletable ? { bg: "rgba(255,255,255,0.07)" } : undefined}
                          >
                            <HStack spacing={2}>
                              <LauncherIconView icon={tab.icon} size={13} />
                              <Text fontSize="12.5px" color={TEXT_MAIN} noOfLines={1} flex={1}>
                                {tab.name}
                              </Text>
                              <Text fontSize="10.5px" color={TEXT_SUB} flexShrink={0}>
                                {tab.itemCount} 个
                                {!tab.deletable && tab.reason ? ` · ${tab.reason}` : ""}
                              </Text>
                            </HStack>
                          </Box>
                        ))}
                      </VStack>
                    </Box>
                  ))}
                </VStack>
              </Box>
            </VStack>
          ) : (
            <VStack align="stretch" spacing={2.5}>
              <Text fontSize="14px" color={TEXT_MAIN} fontWeight="medium">
                {sel?.kind === "big" ? `删除大分页「${sel.name}」？` : `删除分页「${sel?.name}」？`}
              </Text>
              <Text fontSize="12.5px" color={TEXT_SUB} lineHeight="tall">
                这个分页里的 <b style={{ color: "#FFC9C9" }}>{sel?.itemCount ?? 0} 个条目</b>会全部消失。
                {sel?.kind === "big" ? "它下面的小分页也会一起删掉。" : ""}
              </Text>
              {(sel?.libraryCount ?? 0) > 0 && (
                <Text fontSize="12.5px" color={TEXT_SUB} lineHeight="tall">
                  其中 <b style={{ color: "#FFC9C9" }}>{sel?.libraryCount} 个</b>是复制到程序根目录的，
                  它们在 <code>library/</code> 里的文件也会一起删除。
                </Text>
              )}
              <Text fontSize="12.5px" color="#FF9B9B" lineHeight="tall">
                此操作不可恢复。
              </Text>
            </VStack>
          )}
        </ModalBody>

        <ModalFooter pt={3}>
          {!confirming ? (
            <>
              <Button
                size="sm"
                variant="ghost"
                mr={2}
                color={TEXT_SUB}
                _hover={{ bg: "rgba(255,255,255,0.10)", color: TEXT_MAIN }}
                onClick={onClose}
              >
                取消
              </Button>
              <Button
                size="sm"
                px={5}
                borderRadius="full"
                leftIcon={<Trash2 size={14} />}
                bg={sel ? "linear-gradient(135deg, #FF6B6B 0%, #E03B3B 100%)" : "rgba(255,255,255,0.10)"}
                color={sel ? "#fff" : "rgba(255,255,255,0.45)"}
                _hover={sel ? { filter: "brightness(1.08)" } : undefined}
                _active={sel ? { transform: "scale(0.97)" } : undefined}
                isDisabled={!sel}
                onClick={() => setConfirming(true)}
              >
                卸载
              </Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant="ghost"
                mr={2}
                color={TEXT_SUB}
                _hover={{ bg: "rgba(255,255,255,0.10)", color: TEXT_MAIN }}
                onClick={() => setConfirming(false)}
              >
                返回
              </Button>
              <Button
                size="sm"
                px={5}
                borderRadius="full"
                leftIcon={<Trash2 size={14} />}
                bg="linear-gradient(135deg, #FF6B6B 0%, #E03B3B 100%)"
                color="#fff"
                _hover={{ filter: "brightness(1.08)" }}
                _active={{ transform: "scale(0.97)" }}
                onClick={() => sel && onDelete(sel)}
              >
                确认删除
              </Button>
            </>
          )}
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/*                          确认弹窗                                    */
/* ------------------------------------------------------------------ */

interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  description: string;
  confirmText?: string;
  onClose: () => void;
  onConfirm: () => void;
}

export function ConfirmDialog({
  isOpen,
  title,
  description,
  confirmText = "删除",
  onClose,
  onConfirm,
}: ConfirmDialogProps) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} isCentered size="sm" motionPreset="scale">
      <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
      <ModalContent {...panelProps} mx={4}>
        <ModalHeader fontSize="15px">{title}</ModalHeader>
        <ModalCloseButton
          color={TEXT_SUB}
          bg="transparent"
          borderRadius="full"
          _hover={{ bg: "rgba(255,255,255,0.12)", color: TEXT_MAIN }}
          _focus={{ boxShadow: "none" }}
        />
        <ModalBody pb={2}>
          <Text fontSize="13px" color={TEXT_SUB} lineHeight="tall" whiteSpace="pre-wrap">
            {description}
          </Text>
        </ModalBody>
        <ModalFooter pt={3}>
          <Button
            size="sm"
            variant="ghost"
            mr={2}
            color={TEXT_SUB}
            _hover={{ bg: "rgba(255,255,255,0.10)", color: TEXT_MAIN }}
            onClick={onClose}
          >
            取消
          </Button>
          <Button
            size="sm"
            px={5}
            borderRadius="full"
            bg="linear-gradient(135deg, #FF6B6B 0%, #E03B3B 100%)"
            color="#fff"
            boxShadow="0 8px 22px -10px rgba(224,59,59,0.95)"
            _hover={{ filter: "brightness(1.08)" }}
            _active={{ transform: "scale(0.97)" }}
            leftIcon={<X size={14} />}
            onClick={onConfirm}
          >
            {confirmText}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

// 从 src/components/home/launcher-modals.tsx 拆分：添加/编辑分页弹窗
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
import { TEXT_MAIN, TEXT_SUB, fieldProps, panelProps } from "./modal-common";
import { IconPicker } from "./icon-pickers";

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

export interface PageModalProps {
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

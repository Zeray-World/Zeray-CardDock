// 从 src/components/home/launcher-modals.tsx 拆分：添加/编辑程序弹窗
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
import { ACCENT, TEXT_MAIN, TEXT_SUB, ToggleRow, fieldProps, panelProps } from "./modal-common";
import { BadgePicker, BigIconPicker } from "./icon-pickers";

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

export interface ProgramModalProps {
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
  findDuplicate?: (path: string, config: ProgramForm) => string | null;
  onClose: () => void;
  onSubmit: (value: ProgramFormValue) => void;
}

export interface ProgramForm {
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

export const EMPTY_FORM: ProgramForm = {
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
                const dup = findDuplicate(p,form);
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

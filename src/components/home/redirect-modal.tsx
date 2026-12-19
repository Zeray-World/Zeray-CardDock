/**
 * 重定向到新路径
 * ==============
 *
 * 用户需求（原话整理）：
 *   1. 点卡片 ⋮ →「重定向到新路径…」→ 可以重新选一个路径；
 *   2. **如果这张卡当初是「复制到程序目录」的**：
 *      选完路径要弹一个小弹窗告诉用户：
 *      「原先是复制进来的，程序内部存着一份副本。重定向会删掉程序内部的资源、
 *        重新复制新路径的内容，卡片改为指向新内容，是否确定？」
 *      → 确认后才动手。
 *   3. **如果只是快捷方式 / 外部路径**：不啰嗦，选完直接换。
 *
 * 为什么确认文案要分两套：用户明确说了「快捷方式不值钱，别啰嗦」，
 * 而"删掉程序里那份副本"是不可逆的（除非开了备份），必须让用户点头。
 *
 * 视觉：跟 launcher-modals 同一套深玻璃（首页壁纸可能是纯白也可能纯黑）。
 */

import {
  Box,
  Button,
  HStack,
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
import { AlertTriangle, ArrowRight, Check, Copy, FileSearch, FolderOpen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  checkDiskSpace,
  getPathInfo,
  pickFolder,
  pickProgramFile,
  type PathInfoResult,
} from "@/lib/native-bridge";
import { isCopiedItem, type LauncherItem } from "@/lib/launchers";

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

/** 体积给人看的形式（弹窗里比较副本大小用） */
function human(bytes: number): string {
  if (!bytes || bytes < 0) return "未知";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return i <= 1 ? `${Math.round(v)} ${units[i]}` : `${v.toFixed(1)} ${units[i]}`;
}

export interface RedirectValue {
  /** 选中的新路径（用户原始文件 / 目录，不是副本） */
  sourcePath: string;
  /** 选的是目录还是文件 */
  isDir: boolean;
  /** 用户改过的显示名（空 = 自动取新文件名） */
  name: string;
  /** 新路径如果是目录：里面扫到的 exe，交给上层让用户挑主程序 */
  dirExes: Array<{ name: string; path: string; rel: string }>;
}

interface RedirectModalProps {
  isOpen: boolean;
  item: LauncherItem | null;
  /** 正在处理（复制中） */
  busy?: boolean;
  /** 后端回来的错误信息 */
  error?: string;
  onClose: () => void;
  /** 用户确认「下一步」 */
  onConfirm: (value: RedirectValue) => void;
}

export function RedirectModal({
  isOpen,
  item,
  busy,
  error,
  onClose,
  onConfirm,
}: RedirectModalProps) {
  const [sourcePath, setSourcePath] = useState("");
  const [isDir, setIsDir] = useState(false);
  const [name, setName] = useState("");
  const [info, setInfo] = useState<PathInfoResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [picking, setPicking] = useState(false);
  const [localError, setLocalError] = useState("");
  const [dirExes, setDirExes] = useState<Array<{ name: string; path: string; rel: string }>>([]);
  const [space, setSpace] = useState<{ free: number; need: number; enough: boolean; message: string } | null>(
    null
  );
  /** 探测本身失败（后端不可用）：此时放行，不拦用户 */
  const [probeUnverified, setProbeUnverified] = useState(false);
  /** 探测请求序号：路径变化后丢弃过期探测结果，避免用旧路径的 isDir/大小覆盖新输入 */
  const probeSeqRef = useRef(0);

  const copied = item ? isCopiedItem(item) : false;
  const shortcut = item ? /\.lnk$/i.test(item.path) : false;

  // 每次打开重置：上一次选的路径不能残留（否则用户会以为默认就是它）
  useEffect(() => {
    if (!isOpen) return;
    setSourcePath("");
    setIsDir(false);
    probeSeqRef.current += 1;
    setName("");
    setInfo(null);
    setLocalError("");
    setDirExes([]);
    setSpace(null);
    setChecking(false);
    setPicking(false);
    setProbeUnverified(false);
  }, [isOpen, item?.id]);

  /** 探测新路径：存在性 + 大小 + 是否在 library + 磁盘够不够 */
  const probe = async (path: string) => {
    const seq = ++probeSeqRef.current;
    setChecking(true);
    setLocalError("");
    // 探测期间旧路径的结果不再有效，先清空再等新结果
    setInfo(null);
    setSpace(null);
    setProbeUnverified(false);
    try {
      const r = await getPathInfo(path);
      if (seq !== probeSeqRef.current) return;

      // 后端不可用（浏览器调试 / 老后端）：**不能判成"路径不存在"**
      // 那会让「下一步」永远灰着，用户什么提示都看不到，彻底卡死。
      // 这种情况放行，让真正执行时由后端给出准确错误。
      if (!r.ok) {
        setInfo(null);
        setSpace(null);
        setProbeUnverified(true);
        const base = path.split(/[\\/]/).pop() ?? "";
        const fallbackName = base.replace(/\.[^.]+$/, "");
        setName((prev) => (prev.trim() ? prev : fallbackName));
        return;
      }

      setProbeUnverified(false);
      setInfo(r);
      // isDir 必须以后端探测结果为准：手动输入/粘贴目录路径不会经过「选目录」按钮
      setIsDir(!!r.isDir);
      if (!r.exists) {
        setLocalError(r.message || "这个路径不存在，请重新选择");
        setSpace(null);
        return;
      }
      // 库内路径不支持重定向：前端没有「绝对路径 → library 相对路径」的换算，
      // 放行会在复制分支里又复制出一份 (2) 副本（或把非复制卡存成绝对路径）。
      if (r.inLibrary) {
        setLocalError("新路径已经在程序目录里了，重定向不支持指向库内文件，请选择程序目录外的路径");
        setSpace(null);
        return;
      }
      // 只有「需要复制进 library」时才检查磁盘。
      // ⚠️ 目录目标**无论卡片现在是不是复制型都要复制**（见 HomePage.applyRedirect），
      //    所以这里用 r.isDir（后端探测结果）而不是可能还没更新的 state。
      const willCopy = !r.inLibrary && (copied || r.isDir);
      if (willCopy) {
        const need = r.bytes;
        const sp = await checkDiskSpace("", need);
        if (seq !== probeSeqRef.current) return;
        setSpace({ free: sp.free, need, enough: sp.enough, message: sp.message });
      } else {
        setSpace(null);
      }
      // 名字默认跟新路径走（用户没手动改过才覆盖）。
      // 用函数式 setState 读最新值：探测是异步的，闭包里的 name 可能是发起探测时的旧值，
      // 若用户在探测返回前手动填了显示名，用旧闭包判断会把它覆盖回文件名。
      const fallbackName = r.isDir ? r.name : r.name.replace(/\.[^.]+$/, "");
      setName((prev) => (prev.trim() ? prev : fallbackName));
    } finally {
      if (seq === probeSeqRef.current) setChecking(false);
    }
  };

  const chooseFile = async () => {
    if (picking) return;
    setPicking(true);
    setLocalError("");
    try {
      const r = await pickProgramFile("any");
      if (!r.ok) return;
      // 新路径还没探测完之前必须清掉旧路径的 info / space（并作废在途探测），
      // 否则 canNext 会用旧路径的探测结果放行未经验证的新路径
      probeSeqRef.current += 1;
      setSourcePath(r.path);
      setInfo(null);
      setSpace(null);
      setProbeUnverified(false);
      setIsDir(false);
      setDirExes([]);
      setName(r.name);
      await probe(r.path);
    } finally {
      setPicking(false);
    }
  };

  const chooseFolder = async () => {
    if (picking) return;
    setPicking(true);
    setLocalError("");
    try {
      const r = await pickFolder();
      if (!r.ok) return;
      probeSeqRef.current += 1;
      setSourcePath(r.path);
      setInfo(null);
      setSpace(null);
      setProbeUnverified(false);
      setIsDir(true);
      setName(r.name);
      await probe(r.path);
      // 目录里的 exe 由后端 copy_folder_to_library 扫描；这里先不清空，
      // 真正挑主程序放在上层的 FolderProgramModal 里做（避免两个弹窗叠一起）
      setDirExes([]);
    } finally {
      setPicking(false);
    }
  };

  /**
   * 能不能点「下一步」。
   * 探测成功 → 必须确认路径真的存在；
   * 探测失败（后端不可用）→ 放行，让执行阶段给出真实错误，别把用户卡在弹窗里。
   */
  const canNext =
    !checking &&
    !!sourcePath.trim() &&
    (probeUnverified || (!!info?.ok && info.exists)) &&
    !localError;
  // space 只在「需要复制（复制型卡片或目录目标）」时才会被 probe 设值
  const blockedBySpace = !!space && !space.enough;

  const submit = () => {
    if (!canNext || busy) return;
    if (blockedBySpace) {
      setLocalError(space?.message || "磁盘空间不足");
      return;
    }
    onConfirm({
      sourcePath: sourcePath.trim(),
      isDir,
      name: name.trim(),
      dirExes,
    });
  };

  /**
   * 手动输入的路径自动探测（防抖 600ms）。
   *
   * 以前只挂在 onBlur 上：用户粘完路径直接点「下一步」不会触发 blur，
   * 按钮一直灰着；而且用键盘 Tab 过去也不行。改成输入即探测更符合直觉。
   */
  const probeTimer = useRef(0);
  useEffect(() => {
    const p = sourcePath.trim();
    if (!p || picking) return;
    // 看起来不像完整路径就不打扰（正在打字时）
    if (!/[\\/]/.test(p) || p.length < 4) return;
    window.clearTimeout(probeTimer.current);
    probeTimer.current = window.setTimeout(() => {
      void probe(p);
    }, 600);
    return () => window.clearTimeout(probeTimer.current);
    // probe 用的是闭包里的 copied/name，这里只在路径变化时重跑就够了
  }, [sourcePath]);

  return (
    <Modal isOpen={isOpen} onClose={onClose} isCentered size="lg" motionPreset="scale">
      <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
      <ModalContent {...panelProps} mx={4}>
        <ModalHeader fontSize="16px" fontWeight="bold">
          重定向到新路径
          <Text as="span" fontSize="12px" fontWeight="normal" color={TEXT_SUB} ml={2}>
            「{item?.name ?? ""}」
          </Text>
        </ModalHeader>
        <ModalCloseButton
          color={TEXT_SUB}
          bg="transparent"
          borderRadius="full"
          _hover={{ bg: "var(--z-field-bg-hover)", color: TEXT_MAIN }}
          _focus={{ boxShadow: "none" }}
          isDisabled={busy}
        />

        <ModalBody pb={2}>
          <VStack align="stretch" spacing={4}>
            {/* 当前路径 → 新路径 的对照 */}
            <Box
              borderRadius="14px"
              border="1px solid var(--z-field-border)"
              bg="var(--z-field-bg)"
              px={3}
              py={2.5}
            >
              <VStack align="stretch" spacing={1.5}>
                <HStack spacing={2} align="flex-start">
                  <Text fontSize="11px" color={TEXT_SUB} flexShrink={0} w="52px">
                    当前
                  </Text>
                  <Text fontSize="11.5px" color={TEXT_MAIN} wordBreak="break-all" lineHeight="tall">
                    {item?.path ?? ""}
                  </Text>
                </HStack>
                <HStack spacing={2} align="center">
                  <Box w="52px" flexShrink={0} />
                  <ArrowRight size={12} color="var(--z-accent)" />
                  <Text fontSize="11px" color="var(--z-accent)">
                    {copied ? "会重新复制进程序目录" : "直接改成新路径"}
                  </Text>
                </HStack>
                <HStack spacing={2} align="flex-start">
                  <Text fontSize="11px" color={TEXT_SUB} flexShrink={0} w="52px">
                    新路径
                  </Text>
                  <Text
                    fontSize="11.5px"
                    color={sourcePath ? "#B9F0D0" : "rgba(214,226,245,0.42)"}
                    wordBreak="break-all"
                    lineHeight="tall"
                  >
                    {sourcePath || "还没选"}
                  </Text>
                </HStack>
              </VStack>
            </Box>

            <HStack spacing={2}>
              <Input
                {...fieldProps}
                value={sourcePath}
                onChange={(e) => {
                  probeSeqRef.current += 1;
                  setSourcePath(e.target.value);
                  setInfo(null);
                  setSpace(null);
                  setIsDir(false);
                  setChecking(false);
                  setLocalError("");
                }}
                onBlur={() => {
                  // 手动粘贴路径时也要能探测（很多人是复制路径过来）
                  if (sourcePath.trim()) void probe(sourcePath.trim());
                }}
                placeholder="C:\\Program Files\\App\\App.exe  或  D:\\Games\\MyGame"
                fontSize="12.5px"
                spellCheck={false}
              />
              <Button
                size="sm"
                flexShrink={0}
                h="40px"
                px={3}
                borderRadius="12px"
                bg="var(--z-field-bg)"
                color={TEXT_MAIN}
                border="1px solid"
                borderColor="var(--z-field-border)"
                leftIcon={picking ? <Spinner size="xs" /> : <FileSearch size={13} />}
                _hover={{ bg: "var(--z-field-bg-hover)" }}
                onClick={() => void chooseFile()}
                isDisabled={picking || busy}
              >
                选文件
              </Button>
              <Button
                size="sm"
                flexShrink={0}
                h="40px"
                px={3}
                borderRadius="12px"
                bg="var(--z-field-bg)"
                color={TEXT_MAIN}
                border="1px solid"
                borderColor="var(--z-field-border)"
                leftIcon={picking ? <Spinner size="xs" /> : <FolderOpen size={13} />}
                _hover={{ bg: "var(--z-field-bg-hover)" }}
                onClick={() => void chooseFolder()}
                isDisabled={picking || busy}
              >
                选目录
              </Button>
            </HStack>

            {/* 探测结果：大小 / 是否已在 library / 磁盘空间 */}
            {checking && (
              <HStack spacing={1.5} color={TEXT_SUB} fontSize="11.5px">
                <Spinner size="xs" />
                <Text>正在检查这个路径…</Text>
              </HStack>
            )}
            {!checking && info?.ok && info.exists && (
              <VStack align="stretch" spacing={1.5}>
                <Text fontSize="11.5px" color={TEXT_SUB}>
                  新路径：{info.isDir ? "目录" : "文件"} · {human(info.bytes)}
                  {info.inLibrary ? " · 已在程序目录里" : ""}
                </Text>
                {space && (
                  <HStack spacing={1.5} color={space.enough ? "rgba(160,235,190,0.9)" : "#FFB0B0"} fontSize="11.5px">
                    {space.enough ? <Check size={12} /> : <AlertTriangle size={12} />}
                    <Text>
                      {space.enough
                        ? `磁盘够用：需要 ${human(space.need)}，可用 ${human(space.free)}`
                        : space.message ||
                          `磁盘空间不足：需要 ${human(space.need)}，可用 ${human(space.free)}`}
                    </Text>
                  </HStack>
                )}
              </VStack>
            )}
            {/* 后端不可用：说明白"没法帮你确认"，而不是假装路径有问题 */}
            {!checking && probeUnverified && (
              <HStack spacing={1.5} color="rgba(255,206,138,0.9)" fontSize="11.5px" align="flex-start">
                <Box flexShrink={0} mt="1px">
                  <AlertTriangle size={12} />
                </Box>
                <Text lineHeight="tall">
                  当前没法帮你确认这个路径存不存在（不在桌面环境或后端没起来）。
                  你可以继续，真正执行时会再校验一次。
                </Text>
              </HStack>
            )}

            <Box>
              <Text fontSize="12px" color={TEXT_SUB} mb={1.5}>
                显示名称
              </Text>
              <Input
                {...fieldProps}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="留空则用新路径的文件名"
                fontSize="13px"
                isDisabled={busy}
              />
            </Box>

            {/* 两条支路的说明：复制型 = 要删旧副本；快捷方式 = 直接换 */}
            <Box
              borderRadius="14px"
              border="1px solid"
              borderColor={copied ? "rgba(255,196,120,0.34)" : "rgba(140,200,255,0.26)"}
              bg={copied ? "rgba(255,170,60,0.10)" : "rgba(90,160,255,0.10)"}
              px={3}
              py={2.5}
            >
              <HStack spacing={2} align="flex-start">
                {copied ? (
                  <Box color="#FFCE8A" flexShrink={0} mt="1px">
                    <Copy size={13} />
                  </Box>
                ) : shortcut ? (
                  <Box color="#9BD0FF" flexShrink={0} mt="1px">
                    <ArrowRight size={13} />
                  </Box>
                ) : (
                  <Box color="#9BD0FF" flexShrink={0} mt="1px">
                    <ArrowRight size={13} />
                  </Box>
                )}
                <Text fontSize="11.5px" color="rgba(235,242,255,0.86)" lineHeight="tall">
                  {copied
                    ? "这张卡当初是用「复制到程序目录」添加的：程序里还存着一份副本。下一步会先跟你确认「删掉旧副本、重新复制新路径的内容」，你点了确定才动手。"
                    : shortcut
                      ? "这是快捷方式，卡里的路径就是那个 .lnk。选好新路径后直接替换 —— 启动时程序会自动展开快捷方式、启动它真正指向的目标。"
                      : "这张卡指向程序目录外的内容。选好新路径后：文件直接替换，不复制、不删任何东西；如果选的是目录，会复制进程序目录并作为文件夹卡。"}
                </Text>
              </HStack>
            </Box>

            {(error || localError) && (
              <Text fontSize="12px" color="#FF8F8F">
                {localError || error}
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
            _hover={{ bg: "var(--z-field-bg-hover)", color: TEXT_MAIN }}
            onClick={onClose}
            isDisabled={busy}
          >
            取消
          </Button>
          <Button
            size="sm"
            px={5}
            borderRadius="full"
            leftIcon={busy ? <Spinner size="xs" /> : <ArrowRight size={14} />}
            bg={`linear-gradient(135deg, ${ACCENT} 0%, var(--z-accent-2) 100%)`}
            color="var(--z-on-accent)"
            boxShadow="0 8px 22px -10px var(--z-accent-soft)"
            _hover={{ filter: "brightness(1.08)" }}
            _active={{ transform: "scale(0.97)" }}
            onClick={submit}
            isDisabled={!canNext || busy || blockedBySpace}
          >
            {busy ? "正在处理…" : "下一步"}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/*              复制型卡片的二次确认（用户要求的小弹窗）                   */
/* ------------------------------------------------------------------ */

interface RedirectConfirmProps {
  isOpen: boolean;
  item: LauncherItem | null;
  /** 新路径（给用户看一眼） */
  newPath: string;
  busy?: boolean;
  /**
   * 失败原因。
   *
   * ⚠️ 必须有这个 prop：这个弹窗是**后挂载的、盖在 RedirectModal 上面**的。
   *    以前复制失败时，HomePage 只往下面的 RedirectModal 写 `redirectError`，
   *    用户在当前这层看到的只是"点了没反应"（busy 转完就恢复，弹窗原样停着），
   *    会反复点「确定，替换」。错误必须显示在用户真正看着的那一层。
   */
  error?: string;
  onClose: () => void;
  onConfirm: () => void;
}

export function RedirectConfirmDialog({
  isOpen,
  item,
  newPath,
  busy,
  error,
  onClose,
  onConfirm,
}: RedirectConfirmProps) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} isCentered size="md" motionPreset="scale">
      <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
      <ModalContent {...panelProps} mx={4}>
        <ModalHeader fontSize="15px">确认替换程序内部的副本？</ModalHeader>
        <ModalCloseButton
          color={TEXT_SUB}
          bg="transparent"
          borderRadius="full"
          _hover={{ bg: "var(--z-field-bg-hover)", color: TEXT_MAIN }}
          _focus={{ boxShadow: "none" }}
          isDisabled={busy}
        />
        <ModalBody pb={2}>
          <VStack align="stretch" spacing={3}>
            <Box
              borderRadius="14px"
              border="1px solid rgba(255,196,120,0.34)"
              bg="rgba(255,170,60,0.10)"
              px={3}
              py={2.5}
            >
              <HStack spacing={2} align="flex-start">
                <Box color="#FFCE8A" flexShrink={0} mt="1px">
                  <AlertTriangle size={14} />
                </Box>
                <Text fontSize="12.5px" lineHeight="tall" color="rgba(240,246,255,0.92)">
                  你当时添加这张卡片时，选的是「复制到程序目录」。
                  现在程序内部存着一份副本，重定向会
                  <Text as="span" fontWeight="bold" color="#FFD9A0">
                    {" "}删掉程序内部的这份原文件{" "}
                  </Text>
                  ，再把新路径的内容复制进来。
                </Text>
              </HStack>
            </Box>

            <VStack align="stretch" spacing={1}>
              <Text fontSize="11px" color={TEXT_SUB}>
                程序内部的旧副本
              </Text>
              <Text fontSize="11.5px" color="rgba(255,200,200,0.86)" wordBreak="break-all" lineHeight="tall">
                {item?.path ?? ""}
              </Text>
              <Text fontSize="11px" color={TEXT_SUB} mt={1.5}>
                新的内容来自
              </Text>
              <Text fontSize="11.5px" color="#B9F0D0" wordBreak="break-all" lineHeight="tall">
                {newPath}
              </Text>
            </VStack>

            <Text fontSize="11.5px" color="rgba(214,226,245,0.72)" lineHeight="tall">
              你电脑上新路径的原文件
              <Text as="span" color="#B9F0D0" fontWeight="semibold">
                不会被改动
              </Text>
              。旧副本会被移到程序的 backups/ 目录，之后可以在「设置 → 高级 → 备份」里还原。
            </Text>

            {/* 失败原因必须显示在**这一层**（用户当前看到的弹窗），
                否则错误只写进下面被遮住的 RedirectModal，表现为"点了没反应" */}
            {error ? (
              <Box
                borderRadius="12px"
                border="1px solid rgba(255,140,140,0.5)"
                bg="rgba(120,32,32,0.34)"
                px={3}
                py={2.5}
              >
                <HStack spacing={2} align="flex-start">
                  <Box color="#FFD1D1" flexShrink={0} mt="1px">
                    <AlertTriangle size={14} />
                  </Box>
                  <Text fontSize="12px" lineHeight="tall" color="#FFE3E3" wordBreak="break-word">
                    替换失败：{error}
                    <Text as="span" color="rgba(255,226,226,0.75)">
                      （原来那张卡片和程序内部的副本都没有被改动）
                    </Text>
                  </Text>
                </HStack>
              </Box>
            ) : null}
          </VStack>
        </ModalBody>
        <ModalFooter pt={3}>
          <Button
            size="sm"
            variant="ghost"
            mr={2}
            color={TEXT_SUB}
            _hover={{ bg: "var(--z-field-bg-hover)", color: TEXT_MAIN }}
            onClick={onClose}
            isDisabled={busy}
          >
            取消
          </Button>
          <Button
            size="sm"
            px={5}
            borderRadius="full"
            leftIcon={busy ? <Spinner size="xs" /> : <Check size={14} />}
            bg="linear-gradient(135deg, #FF9F43 0%, #E07B1F 100%)"
            color="#1A1205"
            fontWeight="semibold"
            boxShadow="0 8px 22px -10px rgba(224,123,31,0.95)"
            _hover={{ filter: "brightness(1.06)" }}
            _active={{ transform: "scale(0.97)" }}
            onClick={onConfirm}
            isDisabled={busy}
          >
            {busy ? "正在替换…" : "确定，替换"}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
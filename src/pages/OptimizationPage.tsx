"use client";

/**
 * 设置 → 优化
 * -----------
 * 1. 性能优化（全部为可选项，默认关闭 = 恢复未加入优化页之前的原方式）：
 *    · 滚动流畅模式、壁纸缩略图懒加载、分页按需加载，每个开关都写明优点 / 缺点
 *    · 显示当前 GPU 硬件加速状态（切换入口在 设置 → 高级，重启生效）
 * 2. 背景视频压缩（手动触发工具）：
 *    · 扫描程序内背景视频（动态背景 / 时间变换 / 已下载工坊壁纸副本）
 *    · 目标 1080P 上限（长边 ≤1920 等比缩小、不放大），帧率可选 15 / 30 / 45 / 60
 *    · 逐个压缩 / 一键按顺序压缩全部；进度、取消、失败提示；完成后自动刷新列表与播放
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Box, HStack, Text, VStack, Divider, Button, useColorModeValue, Badge } from "@chakra-ui/react";
import { LuGauge, LuRefreshCw, LuX, LuCheck, LuDownload } from "react-icons/lu";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { ThemeSwitch } from "@/components/special/theme-switch";
import { CustomSelect } from "@/components/special/custom-select";
import { useDynamicIsland } from "@/components/ui/dynamic-island";
import { useOptimizationFlag } from "@/lib/optimization-settings";
import {
  scanCompressibleVideos,
  startVideoCompress,
  getVideoCompressProgress,
  cancelVideoCompress,
  type CompressibleVideoItem,
} from "@/lib/native-bridge";

const FPS_OPTIONS = [15, 30, 45, 60] as const;

type ItemUiStatus = {
  state: "idle" | "working" | "done" | "error";
  percent: number;
  message: string;
  oldSize?: number;
  newSize?: number;
};

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0 MB";
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "";
  const s = Math.round(sec);
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}分${s % 60}秒` : `${s}秒`;
}

function resolutionLabel(it: CompressibleVideoItem): string {
  if (!it.width || !it.height) return "分辨率未知";
  const fps = it.fps > 0 ? ` · ${it.fps}fps` : "";
  return `${it.width}×${it.height}${fps}`;
}

interface OptionToggleCardProps {
  testId: string;
  title: string;
  summary: string;
  pros: string;
  cons: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}

function OptionToggleCard({ testId, title, summary, pros, cons, checked, onChange }: OptionToggleCardProps) {
  const labelColor = useColorModeValue("gray.700", "#ffffff");
  const subLabelColor = useColorModeValue("gray.500", "#ffffff");
  const cardBorder = useColorModeValue("gray.200", "#333333");
  const itemBg = useColorModeValue("rgba(0,0,0,0.03)", "rgba(255,255,255,0.04)");
  const okColor = useColorModeValue("#15803D", "#4ADE80");
  const warnColor = useColorModeValue("#B45309", "#FFD9A0");
  return (
    <Box
      data-opt-card={testId}
      px={3}
      py={3}
      borderRadius="lg"
      bg={itemBg}
      border="1px solid"
      borderColor={cardBorder}
    >
      <HStack justify="space-between" spacing={3} align="flex-start">
        <Box flex={1} minW={0}>
          <HStack spacing={2} flexWrap="wrap">
            <Text fontSize="sm" color={labelColor} fontWeight="medium">
              {title}
            </Text>
            <Badge fontSize="9px" px={1.5} borderRadius="full" colorScheme={checked ? "green" : "gray"}>
              {checked ? "已开启" : "默认关闭"}
            </Badge>
          </HStack>
          <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
            {summary}
          </Text>
        </Box>
        <Box flexShrink={0} data-opt-switch={testId}>
          <ThemeSwitch size="md" isChecked={checked} onChange={() => onChange(!checked)} />
        </Box>
      </HStack>
      <VStack spacing={1} mt={2} align="stretch">
        <HStack spacing={1.5} align="flex-start">
          <Box color={okColor} mt="3px" flexShrink={0}>
            <LuCheck size={11} />
          </Box>
          <Text fontSize="xs" color={subLabelColor} lineHeight="tall">
            <Text as="span" color={okColor} fontWeight="semibold">
              优点：
            </Text>
            {pros}
          </Text>
        </HStack>
        <HStack spacing={1.5} align="flex-start">
          <Box color={warnColor} mt="3px" flexShrink={0}>
            <LuX size={11} />
          </Box>
          <Text fontSize="xs" color={subLabelColor} lineHeight="tall">
            <Text as="span" color={warnColor} fontWeight="semibold">
              缺点：
            </Text>
            {cons}
          </Text>
        </HStack>
      </VStack>
    </Box>
  );
}

export default function OptimizationPage() {
  const toast = useDynamicIsland("settings");
  const labelColor = useColorModeValue("gray.700", "#ffffff");
  const subLabelColor = useColorModeValue("gray.500", "#ffffff");
  const titleColor = useColorModeValue("gray.800", "#ffffff");
  const cardBorder = useColorModeValue("gray.200", "#333333");
  const itemBg = useColorModeValue("rgba(0,0,0,0.03)", "rgba(255,255,255,0.04)");
  const warnBg = useColorModeValue("rgba(255,184,77,0.12)", "rgba(255,184,77,0.12)");
  const warnColor = useColorModeValue("#B45309", "#FFD9A0");
  const errColor = useColorModeValue("#DC2626", "#FF9B9B");
  const okColor = useColorModeValue("#15803D", "#4ADE80");
  const trackBg = useColorModeValue("rgba(0,0,0,0.08)", "rgba(255,255,255,0.14)");

  /* ── 滚动流畅模式 ── */
  const [scrollSmooth, setScrollSmooth] = useOptimizationFlag("scroll-smooth-mode");
  const [wallpaperThumbLazy, setWallpaperThumbLazy] = useOptimizationFlag("wallpaper-thumb-lazy");
  const [lazyPages, setLazyPages] = useOptimizationFlag("optimization-lazy-pages");
  const [gpuOn, setGpuOn] = useState(false);
  useEffect(() => {
    try {
      setGpuOn(localStorage.getItem("gpu-acceleration-enabled") === "true");
    } catch {
      setGpuOn(false);
    }
  }, []);

  /* ── 背景视频压缩 ── */
  const [scanning, setScanning] = useState(false);
  const [ffmpegOk, setFfmpegOk] = useState(true);
  const [items, setItems] = useState<CompressibleVideoItem[]>([]);
  const [scanMessage, setScanMessage] = useState("");
  const [fps, setFps] = useState<number>(30);
  const [statusMap, setStatusMap] = useState<Record<string, ItemUiStatus>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const activeJobRef = useRef<{ jobId: string; item: CompressibleVideoItem } | null>(null);
  /** 同步锁：从点下压缩到 activeJobRef 赋值之间（有 180ms 等待 + IPC）防止连点并发启动 */
  const startingRef = useRef(false);
  const queueRef = useRef<string[]>([]);
  const itemsRef = useRef<CompressibleVideoItem[]>([]);
  const fpsRef = useRef(fps);
  const unmountedRef = useRef(false);
  fpsRef.current = fps;

  const patchStatus = useCallback((id: string, patch: Partial<ItemUiStatus>) => {
    setStatusMap((prev) => ({
      ...prev,
      [id]: { state: "idle", percent: 0, message: "", ...(prev[id] || {}), ...patch },
    }));
  }, []);

  const stopPoll = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const scan = useCallback(async (silent = false) => {
    if (!silent) setScanning(true);
    try {
      const r = await scanCompressibleVideos();
      if (unmountedRef.current) return;
      if (!r.ok) {
        setScanMessage(r.message || "扫描失败");
        if (!silent) {
          toast({
            title: "扫描失败",
            description: r.message || "无法读取可压缩视频列表",
            status: "error",
            duration: 4000,
            isClosable: true,
          });
        }
        return;
      }
      setFfmpegOk(r.ffmpeg);
      setItems(r.items);
      itemsRef.current = r.items;
      setScanMessage("");
    } finally {
      if (!unmountedRef.current) setScanning(false);
    }
  }, [toast]);

  useEffect(() => {
    unmountedRef.current = false;
    void scan();
    return () => {
      unmountedRef.current = true;
      stopPoll();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 跑队列里的下一个（一键压缩全部时逐个执行） */
  const runNextInQueue = useCallback(() => {
    if (activeJobRef.current || startingRef.current || unmountedRef.current) return;
    const nextId = queueRef.current.shift();
    if (!nextId) return;
    const item = itemsRef.current.find((it) => it.id === nextId);
    if (!item || !item.compressible) {
      runNextInQueue();
      return;
    }
    void runItem(item);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finishJob = useCallback(async () => {
    stopPoll();
    const active = activeJobRef.current;
    activeJobRef.current = null;
    if (unmountedRef.current) return;
    // 压完让主布局按当前背景重新加载视频（路径不变，服务端 no-store，会读到新文件）
    try {
      window.dispatchEvent(new CustomEvent("bg-video-restore"));
    } catch {
      /* 忽略 */
    }
    await scan(true);
    if (unmountedRef.current) return;
    setActiveId(null);
    // 队列里还有就继续下一个
    if (queueRef.current.length > 0) {
      window.setTimeout(() => runNextInQueue(), 260);
    }
  }, [runNextInQueue, scan, stopPoll]);

  const pollOnce = useCallback(async () => {
    const active = activeJobRef.current;
    if (!active) {
      stopPoll();
      return;
    }
    const p = await getVideoCompressProgress(active.jobId);
    if (unmountedRef.current || !activeJobRef.current || activeJobRef.current.jobId !== active.jobId) return;
    const id = active.item.id;
    if (p.state === "running") {
      patchStatus(id, { state: "working", percent: p.percent });
      return;
    }
    if (p.state === "done") {
      patchStatus(id, {
        state: "done",
        percent: 100,
        oldSize: p.old_size || active.item.size,
        newSize: p.new_size,
        message: "",
      });
      toast({
        title: "视频压缩完成",
        description: `${p.name || active.item.name}：${formatBytes(p.old_size || active.item.size)} → ${formatBytes(p.new_size)}（1080P / ${p.fps || fpsRef.current}fps）`,
        status: "success",
        duration: 4200,
        isClosable: true,
      });
      await finishJob();
      return;
    }
    if (p.state === "cancelled") {
      patchStatus(id, { state: "idle", percent: 0, message: "" });
      toast({ title: "已取消压缩", description: active.item.name, status: "info", duration: 2600, isClosable: true });
      queueRef.current = [];
      await finishJob();
      return;
    }
    // error / missing
    const msg = p.message || (p.state === "missing" ? "压缩任务丢失（程序可能已重启）" : "压缩失败");
    patchStatus(id, { state: "error", percent: 0, message: msg });
    toast({
      title: "视频压缩失败",
      description: `${active.item.name}：${msg}`,
      status: "error",
      duration: 6000,
      isClosable: true,
    });
    await finishJob();
  }, [finishJob, patchStatus, stopPoll, toast]);

  const startPolling = useCallback(() => {
    stopPoll();
    pollTimerRef.current = window.setInterval(() => void pollOnce(), 450);
  }, [pollOnce, stopPoll]);

  const runItem = useCallback(
    async (item: CompressibleVideoItem) => {
      if (activeJobRef.current || startingRef.current) return;
      if (!item.compressible) {
        toast({ title: "无法压缩", description: item.reason || "该视频不支持压缩", status: "warning", duration: 3200, isClosable: true });
        return;
      }
      startingRef.current = true;
      patchStatus(item.id, { state: "working", percent: 0, message: "" });
      setActiveId(item.id);
      try {
        // 先让主布局卸载正在播放 / 隐藏缓存着这个视频的 <video>，释放 Windows 文件句柄
        try {
          window.dispatchEvent(new CustomEvent("bg-video-release", { detail: { key: item.playingKey } }));
        } catch {
          /* 忽略 */
        }
        await new Promise<void>((r) => window.setTimeout(r, 180));
        if (unmountedRef.current) return;
        const r = await startVideoCompress(item.kind, item.target, fpsRef.current);
        if (unmountedRef.current) return;
        if (!r.ok) {
          patchStatus(item.id, { state: "error", percent: 0, message: r.message || "无法开始压缩" });
          setActiveId(null);
          toast({
            title: "无法开始压缩",
            description: r.message || "请稍后重试",
            status: "error",
            duration: 4500,
            isClosable: true,
          });
          // 「一键压缩全部」时这一项没启动成功，队列后面还有项就继续，不能整队停住
          if (queueRef.current.length > 0) {
            window.setTimeout(() => runNextInQueue(), 260);
          }
          return;
        }
        activeJobRef.current = { jobId: r.job_id, item };
        startPolling();
      } finally {
        startingRef.current = false;
      }
    },
    [patchStatus, runNextInQueue, startPolling, toast]
  );

  const cancelCurrent = useCallback(async () => {
    const active = activeJobRef.current;
    if (!active) return;
    queueRef.current = [];
    const r = await cancelVideoCompress(active.jobId);
    if (!r.ok) {
      toast({ title: "取消失败", description: r.message || "无法取消压缩任务", status: "warning", duration: 3000, isClosable: true });
    }
  }, [toast]);

  const compressAll = useCallback(() => {
    if (activeJobRef.current || startingRef.current) return;
    const ids = itemsRef.current.filter((it) => it.compressible && statusMap[it.id]?.state !== "done").map((it) => it.id);
    if (ids.length === 0) {
      toast({ title: "没有需要压缩的视频", description: "可压缩项都已处理或列表为空", status: "info", duration: 2600, isClosable: true });
      return;
    }
    queueRef.current = ids;
    runNextInQueue();
  }, [runNextInQueue, statusMap, toast]);

  const compressibleCount = useMemo(() => items.filter((it) => it.compressible).length, [items]);
  const totalBytes = useMemo(() => items.reduce((sum, it) => sum + (it.size || 0), 0), [items]);

  return (
    <Box>
      <Text fontSize="lg" fontWeight="bold" mb={6} color={titleColor}>
        优化
      </Text>

      {/* ── 1. 性能优化（全部可选，默认关闭 = 恢复优化前行为） ── */}
      <Box mb={6}>
        <Text fontSize="xs" fontWeight="semibold" color={subLabelColor} mb={3} textTransform="uppercase" letterSpacing="0.05em">
          性能优化（可选项，默认全部关闭）
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm" minW={0}>
          <VStack spacing={3} align="stretch">
            <Text fontSize="xs" color={subLabelColor} lineHeight="tall">
              以下开关默认全部关闭，程序完全按加入优化页之前的方式运行；需要时再按各自的优缺点开启，
              切换立刻生效并保存到 设置.json（重启保留）。
            </Text>

            <OptionToggleCard
              testId="scroll-smooth"
              title="滚动流畅模式"
              summary="滚动时临时关闭玻璃卡片模糊 / 液态玻璃折射 / 大阴影 / 果冻过渡，停手约 0.14 秒后恢复；静止时的观感不变。"
              pros="减少滚动过程中每帧重算背景模糊与折射的开销，滑动更跟手；只在滚动瞬间生效，不改变常态主题皮肤。"
              cons="滚动过程中液态玻璃 / 毛玻璃卡片的模糊质感会暂时消失，视觉上会有一次切换感；关闭时保持原样，不做任何降级。"
              checked={scrollSmooth}
              onChange={setScrollSmooth}
            />

            <OptionToggleCard
              testId="wallpaper-thumb"
              title="壁纸缩略图懒加载"
              summary="工坊 / 已下载壁纸卡片默认只显示首帧缩略图，鼠标悬停到哪张才加载哪张的预览视频，移出即销毁。"
              pros="外观页不再同时挂着几十个视频解码器，进入该分页与滚动更轻，内存 / 显存占用更低。"
              cons="首次悬停某张卡片时要等缩略图生成或视频缓冲后才显示动态预览；少数编码特殊的视频缩略图可能失败而显示占位；关闭即恢复每张卡片直接挂视频。"
              checked={wallpaperThumbLazy}
              onChange={setWallpaperThumbLazy}
            />

            <OptionToggleCard
              testId="lazy-pages"
              title="分页按需加载"
              summary="高级 / 批量 / 优化分页拆成独立代码块，进入对应分页时才加载。"
              pros="程序启动与首次打开设置时少加载一些代码，首屏负担更轻（低配设备更明显）。"
              cons="首次点进某个分页可能出现短暂的「加载中…」等待；关闭时进入设置页就预取全部分页，切换无等待（等同优化前）。"
              checked={lazyPages}
              onChange={setLazyPages}
            />

            <Divider borderColor={cardBorder} />
            <Box>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                当前 GPU 硬件加速：
                <Text as="span" color={gpuOn ? okColor : subLabelColor} fontWeight="semibold">
                  {gpuOn ? "已开启（重启后生效）" : "已关闭（稳定模式，优化前默认）"}
                </Text>
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={1} lineHeight="tall">
                由 设置 → 高级 → 「GPU 硬件加速（实验）」控制，默认关闭，重启程序后生效；
                若开启后黑屏打不开，请把 设置.json 里的 gpu-acceleration-enabled 改为 false。
              </Text>
            </Box>
          </VStack>
        </LiquidGlassCard>
      </Box>

      {/* ── 2. 背景视频压缩 ── */}
      <Box mb={6}>
        <Text fontSize="xs" fontWeight="semibold" color={subLabelColor} mb={3} textTransform="uppercase" letterSpacing="0.05em">
          背景视频压缩
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm" minW={0}>
          <VStack spacing={3} align="stretch">
            <Text fontSize="xs" color={subLabelColor} lineHeight="tall">
              把程序内的背景视频重新编码为 <b>1080P 上限</b>（长边不超过 1920、保持比例、不放大）和指定帧率（15 / 30 / 45 / 60），
              体积更小、解码更省资源。只处理程序目录里的副本（动态背景视频、时间变换视频、已下载的工坊壁纸）；
              Steam 工坊原文件只读，不会被动。
            </Text>
            <Text fontSize="xs" color={subLabelColor} lineHeight="tall">
              这是手动触发的工具（不是自动优化），不点就不会动任何视频。
            </Text>
            <Box px={3} py={2} borderRadius="lg" bg={warnBg} border="1px solid rgba(255,184,77,0.38)">
              <VStack spacing={1} align="stretch">
                <Text fontSize="xs" color={warnColor} lineHeight="tall">
                  <b>优点：</b>体积更小、解码更省资源，背景视频切换与滚动更轻；按 1080P 上限等比缩小、不放大，保留音频（转 AAC）。
                </Text>
                <Text fontSize="xs" color={warnColor} lineHeight="tall">
                  <b>缺点：</b>有损重编码，画质略降；会<b>原地替换原视频且不保留原片</b>（需要原片请先备份程序目录）；
                  4K 视频可能需要几分钟并占满 CPU；仅支持 MP4（WebM 不支持），未安装 ffmpeg 时不可用。
                </Text>
                <Text fontSize="xs" color={warnColor} lineHeight="tall">
                  正在播放的视频会先自动切走释放占用，压缩完成后自动恢复播放。
                </Text>
              </VStack>
            </Box>

            {!ffmpegOk && (
              <Text fontSize="xs" color={errColor} fontWeight="medium">
                未检测到 ffmpeg，无法压缩视频。请安装 ffmpeg 并加入 PATH 或放到常见目录后重启程序。
              </Text>
            )}

            <HStack justify="space-between" spacing={3} flexWrap="wrap">
              <HStack spacing={2}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  目标帧率
                </Text>
                <CustomSelect
                  value={String(fps)}
                  onChange={(v) => setFps(Number(v) === 15 || Number(v) === 45 || Number(v) === 60 ? Number(v) : 30)}
                  options={FPS_OPTIONS.map((n) => ({ value: String(n), label: `${n} fps` }))}
                  width="108px"
                />
                <Text fontSize="xs" color={subLabelColor}>
                  默认 30；15 最省资源、45 / 60 更顺滑
                </Text>
              </HStack>
              <HStack spacing={2}>
                <Button
                  size="xs"
                  h="28px"
                  px={3}
                  borderRadius="full"
                  variant="outline"
                  borderColor={cardBorder}
                  color={labelColor}
                  leftIcon={<LuRefreshCw size={12} />}
                  isLoading={scanning}
                  loadingText="扫描中"
                  onClick={() => void scan()}
                  data-opt-refresh="1"
                >
                  刷新列表
                </Button>
                <Button
                  size="xs"
                  h="28px"
                  px={3}
                  borderRadius="full"
                  bg="var(--z-accent)"
                  color="var(--z-on-accent)"
                  leftIcon={<LuGauge size={12} />}
                  isDisabled={!ffmpegOk || !!activeId || compressibleCount === 0}
                  onClick={compressAll}
                  data-opt-compress-all="1"
                >
                  压缩全部可压缩项（{compressibleCount}）
                </Button>
              </HStack>
            </HStack>

            <Text fontSize="xs" color={subLabelColor}>
              共 {items.length} 个视频，合计 {formatBytes(totalBytes)}；其中 {compressibleCount} 个支持压缩。
              {scanMessage ? ` ${scanMessage}` : ""}
            </Text>

            {items.length === 0 && !scanning ? (
              <Text fontSize="xs" color={subLabelColor} fontStyle="italic">
                没有找到程序内的背景视频（动态背景 / 时间变换 / 已下载工坊壁纸）。
              </Text>
            ) : (
              <VStack spacing={1.5} align="stretch" data-opt-list="1">
                {items.map((it) => {
                  const st = statusMap[it.id] || { state: "idle" as const, percent: 0, message: "" };
                  const working = st.state === "working";
                  const isActive = activeId === it.id;
                  return (
                    <Box
                      key={it.id}
                      data-compress-item={it.id}
                      px={2.5}
                      py={2}
                      borderRadius="lg"
                      bg={itemBg}
                      border="1px solid"
                      borderColor={working ? "var(--z-accent-border)" : cardBorder}
                      transition="border-color 0.2s ease"
                    >
                      <HStack justify="space-between" spacing={3} align="center">
                        <Box flex={1} minW={0}>
                          <HStack spacing={1.5} minW={0}>
                            <Badge fontSize="9px" px={1.5} borderRadius="full" colorScheme={it.kind === "wallpaper" ? "purple" : "blue"}>
                              {it.kind === "wallpaper" ? "已下载壁纸" : "背景视频"}
                            </Badge>
                            <Text fontSize="xs" color={labelColor} fontWeight="medium" noOfLines={1} title={it.name}>
                              {it.name}
                            </Text>
                          </HStack>
                          <Text fontSize="10px" color={subLabelColor} mt={0.5} noOfLines={1}>
                            {formatBytes(it.size)} · {resolutionLabel(it)}
                            {it.duration > 0 ? ` · 时长 ${formatDuration(it.duration)}` : ""}
                            {!it.compressible && it.reason ? ` · ${it.reason}` : ""}
                          </Text>
                          {working && (
                            <Box mt={1.5}>
                              <Box h="5px" borderRadius="999px" bg={trackBg} overflow="hidden">
                                <Box
                                  h="100%"
                                  borderRadius="999px"
                                  bg="var(--z-accent)"
                                  width={`${Math.max(0, Math.min(100, st.percent))}%`}
                                  transition="width 0.3s ease"
                                />
                              </Box>
                            </Box>
                          )}
                          {st.state === "done" && (
                            <Text fontSize="10px" color={okColor} mt={0.5}>
                              已压缩：{formatBytes(st.oldSize || it.size)} → {formatBytes(st.newSize || it.size)}
                            </Text>
                          )}
                          {st.state === "error" && st.message && (
                            <Text fontSize="10px" color={errColor} mt={0.5} wordBreak="break-all">
                              压缩失败：{st.message}
                            </Text>
                          )}
                        </Box>

                        {working ? (
                          <HStack spacing={2} flexShrink={0}>
                            <Text fontSize="xs" color={labelColor} fontWeight="bold" style={{ fontVariantNumeric: "tabular-nums" }} data-compress-percent={it.id}>
                              {Math.round(st.percent)}%
                            </Text>
                            <Button
                              size="xs"
                              h="24px"
                              px={2.5}
                              borderRadius="full"
                              variant="ghost"
                              color={errColor}
                              border="1px solid"
                              borderColor={cardBorder}
                              leftIcon={<LuX size={11} />}
                              isDisabled={!isActive}
                              onClick={() => void cancelCurrent()}
                              _hover={{ bg: "rgba(220,60,60,0.12)" }}
                              data-compress-cancel="1"
                            >
                              取消
                            </Button>
                          </HStack>
                        ) : (
                          <Button
                            size="xs"
                            h="24px"
                            px={2.5}
                            borderRadius="full"
                            variant="outline"
                            borderColor={cardBorder}
                            color={labelColor}
                            leftIcon={<LuDownload size={11} />}
                            isDisabled={!ffmpegOk || !it.compressible || !!activeId}
                            isLoading={false}
                            onClick={() => void runItem(it)}
                            data-compress-btn={it.id}
                          >
                            {st.state === "error" ? "重试" : st.state === "done" ? "再压一次" : "压缩"}
                          </Button>
                        )}
                      </HStack>
                    </Box>
                  );
                })}
              </VStack>
            )}
          </VStack>
        </LiquidGlassCard>
      </Box>
    </Box>
  );

}

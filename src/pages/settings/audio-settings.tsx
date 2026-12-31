import { Box, Flex, HStack, Text, Badge, VStack, Divider, useColorModeValue, Button, IconButton, Input, Slider, SliderTrack, SliderFilledTrack, SliderThumb, Tooltip, Textarea } from "@chakra-ui/react";
import { useDynamicIsland } from "@/components/ui/dynamic-island";
import {
  LuMonitor,
  LuInfo,
  LuSettings,
  LuCheck,
  LuUpload,
  LuDownload,
  LuX,
  LuPalette,
  LuSlidersHorizontal,
  LuPencil,
  LuPlus,
  LuRotateCcw,
  LuLayers,
  LuChevronDown,
  LuTrash2,
  LuMusic,
  LuGauge,
} from "react-icons/lu";
import { useState, useRef, useEffect, useMemo, lazy, Suspense } from "react";
import { useAudio, type AudioTrack } from "@/contexts/audio-context";
import { useThemeColor } from "@/contexts/theme-color-context";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { LiquidGlassButton } from "@/components/special/liquid-glass-button";
import { ThemeSwitch } from "@/components/special/theme-switch";
import { cmv } from "@/lib/cmv";
import {
  pickBackgroundFile,
  copyBackgroundAsset,
  deleteBackgroundAsset,
  backgroundAssetUrl,
  workshopWallpaperUrl,
  downloadedWallpaperUrl,
  scanWallpaperEngine,
  type DownloadedWallpaper,
  pickAndCopyAudioFile,
  pickAndCopyAudioFolder,
  deleteAudioAsset,
  getAppIcon,
  setAppIcon,
  resetAppIcon,
  getAutoStart,
  setAutoStart as applyAutoStart,
  openUrl,
  setAppDisplayName,
} from "@/lib/native-bridge";

export function AudioSettings() {
  const { getActiveColor } = useThemeColor();
  const toast = useDynamicIsland("settings");
  const labelColor = useColorModeValue("gray.700", "#ffffff");
  const subLabelColor = useColorModeValue("gray.500", "#ffffff");
  const cardBorder = useColorModeValue("gray.200", "#333333");
  const modeButtonActiveColor = useColorModeValue("gray.800", "white");
  const {
    tracks,
    currentIndex,
    isPlaying,
    playMode,
    loopSingle,
    volume,
    sourceMode,
    audioStopped,
    addTrack,
    addTracks,
    removeTrack,
    reorderTracks,
    setPlayMode,
    setLoopSingle,
    setVolume,
    setSourceMode,
    setAudioStopped,
    playTrackAt,
    togglePlay,
  } = useAudio();

  const [addingMode, setAddingMode] = useState<"file" | "folder" | null>(null);
  const adding = addingMode !== null;
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const tracksOrderRef = useRef<AudioTrack[]>(tracks);
  tracksOrderRef.current = tracks;
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const pressTimerRef = useRef<number | null>(null);
  const dragStateRef = useRef<{ id: string; startX: number; startY: number; active: boolean } | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    return () => {
      if (pressTimerRef.current !== null) {
        window.clearTimeout(pressTimerRef.current);
        pressTimerRef.current = null;
      }
    };
  }, []);

  // 长按进入拖拽后：在全局 pointermove 里按各行位置实时调整顺序
  useEffect(() => {
    if (!draggingId) return;
    const onMove = (ev: PointerEvent) => {
      const st = dragStateRef.current;
      if (!st || !st.active) return;
      const order = tracksOrderRef.current;
      const from = order.findIndex((t) => t.id === st.id);
      if (from < 0) return;
      const rects = Object.entries(rowRefs.current)
        .filter(([id, el]) => !!el && order.some((t) => t.id === id))
        .map(([id, el]) => ({ id, rect: el!.getBoundingClientRect() }))
        .sort((a, b) => a.rect.top - b.rect.top);
      if (!rects.length) return;
      let targetId = rects[rects.length - 1].id;
      for (const item of rects) {
        if (ev.clientY < item.rect.bottom) {
          targetId = item.id;
          break;
        }
      }
      const to = order.findIndex((t) => t.id === targetId);
      if (to >= 0 && to !== from) reorderTracks(from, to);
    };
    const finish = () => {
      const st = dragStateRef.current;
      if (st) st.active = false;
      dragStateRef.current = null;
      setDraggingId(null);
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 120);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
  }, [draggingId, reorderTracks]);

  const handleRowPointerDown = (e: React.PointerEvent, track: AudioTrack) => {
    if (audioStopped) return;
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target && target.closest("button")) return;
    suppressClickRef.current = false;
    dragStateRef.current = { id: track.id, startX: e.clientX, startY: e.clientY, active: false };
    if (pressTimerRef.current !== null) window.clearTimeout(pressTimerRef.current);
    pressTimerRef.current = window.setTimeout(() => {
      pressTimerRef.current = null;
      const st = dragStateRef.current;
      if (!st || st.id !== track.id) return;
      st.active = true;
      suppressClickRef.current = true;
      setDraggingId(track.id);
    }, 320);
  };

  const handleRowPointerMove = (e: React.PointerEvent) => {
    const st = dragStateRef.current;
    if (!st || st.active) return;
    if (Math.abs(e.clientX - st.startX) > 8 || Math.abs(e.clientY - st.startY) > 8) {
      if (pressTimerRef.current !== null) {
        window.clearTimeout(pressTimerRef.current);
        pressTimerRef.current = null;
      }
      dragStateRef.current = null;
    }
  };

  const handleRowPointerUp = () => {
    const st = dragStateRef.current;
    if (st && !st.active) {
      if (pressTimerRef.current !== null) {
        window.clearTimeout(pressTimerRef.current);
        pressTimerRef.current = null;
      }
      dragStateRef.current = null;
    }
  };

  const handleAddMusic = async () => {
    if (adding || audioStopped) return;
    setAddingMode("file");
    try {
      // 一步完成弹窗 + 复制（一次 IPC + 快速复制 + 已存在复用），比之前拆成两步快很多
      const res = await pickAndCopyAudioFile();
      if (!res.ok) {
        if (res.cancelled) return;
        if (res.code === "bad_name") {
          toast({
            title: "文件名过于离谱，请改名后再添加",
            description: `${res.name || "该文件"}：${res.message || "文件名不规范"}`,
            status: "warning",
            duration: 6500,
            isClosable: true,
          });
          return;
        }
        toast({
          title: "添加音乐失败",
          description: res.message || "无法复制到程序目录 audio/",
          status: "error",
          duration: 4500,
          isClosable: true,
        });
        return;
      }
      const file = res.file || "";
      if (!file) {
        toast({ title: "添加音乐失败", description: "后端没有返回文件名", status: "error", duration: 3500, isClosable: true });
        return;
      }
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const name = res.name || file;
      const added = addTrack({ id, name, file });
      if (!added) {
        toast({
          title: "这首音乐已经在候选列表里了",
          status: "warning",
          duration: 2500,
          isClosable: true,
        });
        return;
      }
      toast({
        title: "已添加候选音乐",
        description: `${name}（${((res.size || 0) / 1024 / 1024).toFixed(1)} MB，已保存到程序目录 audio/）`,
        status: "success",
        duration: 2400,
        isClosable: true,
      });
    } finally {
      setAddingMode(null);
    }
  };

  const handleAddMusicFolder = async () => {
    if (adding || audioStopped) return;
    setAddingMode("folder");
    try {
      // 一次 IPC 完成整个文件夹（含子文件夹）的扫描 + 批量复制，最后灵动岛汇报统计
      const res = await pickAndCopyAudioFolder();
      if (!res.ok) {
        if (res.cancelled) return;
        toast({
          title: "批量添加音乐失败",
          description: res.message || "无法批量复制音乐",
          status: "error",
          duration: 4500,
          isClosable: true,
        });
        return;
      }
      const now = Date.now();
      const incoming: AudioTrack[] = (res.items || []).map((it, i) => ({
        id: `${now}_${i}_${Math.random().toString(36).slice(2, 8)}`,
        name: it.name || it.file,
        file: it.file,
      }));
      const { added, duplicates } = addTracks(incoming);
      const parts: string[] = [];
      parts.push(`成功添加 ${added} 首`);
      parts.push(
        res.skipped_non_mp3 > 0
          ? `有 ${res.skipped_non_mp3} 个不是 MP3，没添加`
          : "没有非 MP3 文件被跳过"
      );
      if (duplicates > 0) parts.push(`${duplicates} 首已在候选列表里`);
      if (res.failed?.length) parts.push(`${res.failed.length} 首复制失败`);
      if (res.skipped_bad_name?.length) {
        const names = res.skipped_bad_name
          .slice(0, 3)
          .map((x) => `${x.name}（${x.reason}）`)
          .join("、");
        parts.push(
          `${res.skipped_bad_name.length} 个文件名过于离谱未添加，请改名后再试：${names}${
            res.skipped_bad_name.length > 3 ? " 等" : ""
          }`
        );
      }
      const hasIssue = !!(res.skipped_bad_name?.length || res.failed?.length);
      toast({
        title: `批量添加完成：成功 ${added} 首`,
        description: parts.join("；"),
        status: hasIssue ? "warning" : "success",
        duration: 7500,
        isClosable: true,
      });
    } finally {
      setAddingMode(null);
    }
  };

  const handleRemoveTrack = async (index: number) => {
    if (audioStopped) return;
    const target = tracks[index];
    if (!target) return;
    // 先确认后端真的把 audio/ 文件删掉了再动列表：以前先 removeTrack 再忽略删除结果，
    // 只读或占用导致后端删除失败时列表已没、文件却永久残留在磁盘上。
    if (target.file) {
      const r = await deleteAudioAsset(target.file).catch(() => ({ ok: false, message: "删除请求失败" }));
      if (!r.ok && r.message !== "当前不在桌面环境") {
        toast({
          title: "音乐文件删除失败，已保留在列表中",
          description: r.message || "文件可能正被播放或权限不足，可停止播放后重试",
          status: "error",
          duration: 4200,
          isClosable: true,
        });
        return;
      }
    }
    removeTrack(index);
  };

  const sourceCapsule = (
    value: "music" | "video",
    label: string
  ) => {
    const active = sourceMode === value;
    return (
      <LiquidGlassCard
        flex={1}
        px={4}
        py={2}
        borderRadius="full"
        cursor={audioStopped ? "not-allowed" : "pointer"}
        aria-disabled={audioStopped}
        onClick={() => {
          if (audioStopped) return;
          if (value === "video") {
            setSourceMode("video");
            return;
          }
          // 选候选音乐：如果已经有候选音乐就直接自动播放当前曲目（之前需要再点一次列表才行）
          if (tracks.length === 0) {
            setSourceMode("music");
            return;
          }
          if (sourceMode !== "music") {
            playTrackAt(currentIndex);
          } else if (!isPlaying) {
            togglePlay();
          }
        }}
        border="1px solid"
        borderColor={active ? getActiveColor() : "transparent"}
        bg={active ? `${getActiveColor()}15` : "transparent"}
        textAlign="center"
      >
        <Text
          fontSize="sm"
          color={active ? modeButtonActiveColor : labelColor}
          fontWeight="medium"
        >
          {label}
        </Text>
      </LiquidGlassCard>
    );
  };

  const modeCapsule = (value: "sequential" | "random", label: string) => {
    const active = playMode === value;
    return (
      <LiquidGlassCard
        px={3}
        py={1.5}
        borderRadius="full"
        cursor={audioStopped ? "not-allowed" : "pointer"}
        aria-disabled={audioStopped}
        onClick={() => {
          if (audioStopped) return;
          setPlayMode(value);
        }}
        border="1px solid"
        borderColor={active ? getActiveColor() : cardBorder}
        bg={active ? `${getActiveColor()}15` : "transparent"}
      >
        <Text
          fontSize="xs"
          color={active ? modeButtonActiveColor : labelColor}
          fontWeight="medium"
        >
          {label}
        </Text>
      </LiquidGlassCard>
    );
  };

  return (
    <Box>
      {/* 总开关：停止播放音乐 → 下方全部变灰且真正不可点击，必须先取消这里才能操作 */}
      <Box mb={6}>
        <LiquidGlassCard
          px={4}
          py={3}
          borderRadius="full"
          boxShadow="sm"
          minW={0}
          border="1px solid"
          borderColor={audioStopped ? "red.400" : "transparent"}
        >
          <HStack justify="space-between" spacing={3}>
            <Box flex={1} minW={0}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                停止播放音乐
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                勾选后立即停止全部声音，并锁定下方所有音频设置（全部置灰、不可点击）；必须先取消勾选才能继续操作
              </Text>
            </Box>
            <ThemeSwitch
              size="md"
              flexShrink={0}
              isChecked={audioStopped}
              onChange={() => setAudioStopped(!audioStopped)}
            />
          </HStack>
        </LiquidGlassCard>
      </Box>

      <Box
        opacity={audioStopped ? 0.45 : 1}
        filter={audioStopped ? "grayscale(1)" : undefined}
        pointerEvents={audioStopped ? "none" : "auto"}
        userSelect={audioStopped ? "none" : undefined}
        aria-disabled={audioStopped}
        transition="opacity 0.2s, filter 0.2s"
      >
      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          音频来源
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm" minW={0}>
          <VStack spacing={3} align="stretch">
            <HStack spacing={2}>
              {sourceCapsule("music", "候选音乐")}
              {sourceCapsule("video", "MP4 自带音乐")}
            </HStack>
            <Text fontSize="xs" color={subLabelColor}>
              两个只能选一个：选候选音乐会自动关闭壁纸自带音乐，反之亦然，不会同时出声。MP4 自带音乐仅对动态视频 / 工坊视频 / 时间变换这类视频背景生效。
            </Text>

            <Divider borderColor={cardBorder} />

            <HStack justify="space-between" spacing={3}>
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  播放模式
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  {playMode === "random"
                    ? "随机挑下一首（不会连续重复当前这首）"
                    : "按列表顺序依次播放，播完回到第一首"}
                </Text>
              </Box>
              <HStack spacing={2} flexShrink={0}>
                {modeCapsule("sequential", "顺序播放")}
                {modeCapsule("random", "随机播放")}
              </HStack>
            </HStack>

            <HStack justify="space-between" spacing={3}>
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  无限循环当前这一首
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  开启后只重复播放当前曲目，不再切到下一首
                </Text>
              </Box>
              <ThemeSwitch
                size="md"
                isChecked={loopSingle}
                isDisabled={audioStopped}
                onChange={() => {
                  if (audioStopped) return;
                  const next = !loopSingle;
                  setLoopSingle(next);
                  if (next) {
                    toast({
                      title: "选择了无限循环",
                      status: "info",
                      duration: 2500,
                      isClosable: true,
                    });
                  }
                }}
              />
            </HStack>
          </VStack>
        </LiquidGlassCard>
      </Box>

      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          候选音乐
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm" minW={0}>
          <VStack spacing={3} align="stretch">
            <HStack justify="space-between" spacing={3}>
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  候选音乐列表（{tracks.length}）
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  添加 MP3 会自动复制到程序根目录 audio/，换电脑也能用；点击卡片播放，长按卡片上下拖动调整播放顺序；「添加文件夹」会批量导入整个文件夹（含子文件夹）里的 MP3，文件名过于离谱的会提示改名
                </Text>
              </Box>
              <HStack spacing={2} flexShrink={0}>
                <LiquidGlassButton
                  size="xs"
                  borderRadius="full"
                  leftIcon={<LuPlus size={12} />}
                  isLoading={addingMode === "file"}
                  loadingText="添加中"
                  isDisabled={audioStopped || adding}
                  onClick={() => void handleAddMusic()}
                  flexShrink={0}
                >
                  添加音乐
                </LiquidGlassButton>
                <LiquidGlassButton
                  size="xs"
                  variant="outline"
                  borderRadius="full"
                  isLoading={addingMode === "folder"}
                  loadingText="批量添加中"
                  isDisabled={audioStopped || adding}
                  onClick={() => void handleAddMusicFolder()}
                  flexShrink={0}
                >
                  添加文件夹
                </LiquidGlassButton>
              </HStack>
            </HStack>

            {tracks.length === 0 ? (
              <Text fontSize="xs" color={subLabelColor}>
                还没有候选音乐，点击右上角「添加音乐」选择一个 MP3。
              </Text>
            ) : (
              <VStack spacing={2} align="stretch">
                {tracks.map((track, index) => {
                  const active = index === currentIndex && sourceMode === "music";
                  const isDragging = draggingId === track.id;
                  return (
                    <Box
                      key={track.id}
                      ref={(el: HTMLDivElement | null) => {
                        rowRefs.current[track.id] = el;
                      }}
                      display="flex"
                      alignItems="center"
                      gap={2}
                      px={3}
                      py={2}
                      borderRadius="xl"
                      border="1px solid"
                      borderColor={active ? getActiveColor() : cardBorder}
                      bg={active ? `${getActiveColor()}15` : "transparent"}
                      cursor={audioStopped ? "not-allowed" : isDragging ? "grabbing" : "grab"}
                      opacity={isDragging ? 0.7 : 1}
                      userSelect="none"
                      transition={draggingId ? "none" : "all 0.15s"}
                      aria-disabled={audioStopped}
                      title="点击播放；长按拖动调整顺序"
                      onPointerDown={(e) => handleRowPointerDown(e, track)}
                      onPointerMove={handleRowPointerMove}
                      onPointerUp={handleRowPointerUp}
                      onPointerCancel={handleRowPointerUp}
                      onClick={() => {
                        if (audioStopped) return;
                        if (suppressClickRef.current) {
                          suppressClickRef.current = false;
                          return;
                        }
                        playTrackAt(index);
                      }}
                    >
                      <Text fontSize="xs" color={subLabelColor} letterSpacing="-2px" flexShrink={0}>
                        ⋮⋮
                      </Text>
                      <Text fontSize="xs" color={subLabelColor} w="18px" textAlign="right" flexShrink={0}>
                        {index + 1}
                      </Text>
                      <Text fontSize="sm" color={labelColor} flex={1} minW={0} noOfLines={1}>
                        {track.name}
                      </Text>
                      {active && (
                        <Text fontSize="10px" color={getActiveColor()} flexShrink={0}>
                          {isPlaying ? "播放中" : "已暂停"}
                        </Text>
                      )}
                      <IconButton
                        aria-label="删除音乐"
                        icon={<LuTrash2 size={13} />}
                        size="xs"
                        variant="ghost"
                        color={subLabelColor}
                        flexShrink={0}
                        isDisabled={audioStopped}
                        _hover={{ color: "red.400" }}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (audioStopped) return;
                          void handleRemoveTrack(index);
                        }}
                      />
                    </Box>
                  );
                })}
              </VStack>
            )}
          </VStack>
        </LiquidGlassCard>
      </Box>

      <Box mb={6}>
        <LiquidGlassCard px={5} py={4} boxShadow="sm" borderRadius="full" minW={0}>
          <HStack justify="space-between" mb={2}>
            <Text fontSize="sm" color={labelColor} fontWeight="medium">
              全局音乐音量
            </Text>
            <Text fontSize="sm" color={getActiveColor()} fontWeight="bold">
              {volume}%
            </Text>
          </HStack>
          <Slider
            value={volume}
            min={0}
            max={200}
            step={1}
            isDisabled={audioStopped}
            onChange={(val) => {
              if (audioStopped) return;
              setVolume(val);
            }}
          >
            <SliderTrack bg={cmv("gray.200", "gray.700")}>
              <SliderFilledTrack bg={getActiveColor()} />
            </SliderTrack>
            <SliderThumb />
          </Slider>
          <Text fontSize="xs" color={subLabelColor} mt={2}>
            对「候选音乐」和「MP4 自带音乐」同时生效；拉到 200% 为两倍音量，超过 100% 可能出现音频失真。
          </Text>
        </LiquidGlassCard>
      </Box>
      </Box>
    </Box>
  );
}

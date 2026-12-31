// 从 src/pages/settings/appearance-settings.tsx 的 AppearanceSettings 拆分：本机 Wallpaper Engine 壁纸与下载管理卡片
import { Box, Flex, HStack, Text, Badge, VStack, Divider, useColorModeValue, Button, IconButton, Input, Slider, SliderTrack, SliderFilledTrack, SliderThumb, Tooltip, Textarea } from "@chakra-ui/react";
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
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { LiquidGlassButton } from "@/components/special/liquid-glass-button";
import { ThemeSwitch } from "@/components/special/theme-switch";
import { WallpaperThumb } from "@/components/ui/wallpaper-thumb";
import { CustomSelect } from "@/components/special/custom-select";
import {
  useWallpaperDownloads,
  beginWallpaperDownload,
  cancelWallpaperDownloadTask,
} from "@/lib/wallpaper-downloads";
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

import { useState } from "react";
import { useBackground, maxRotationSeconds, type WallpaperSource } from "@/contexts/background-context";

export function WallpaperRotationControls({ source }: { source: WallpaperSource }) {
  const { rotations, updateRotation } = useBackground();
  const { enabled, order, trigger, seconds } = rotations[source];
  const [draft, setDraft] = useState<string | null>(null);
  const label = source === "dynamic" ? "动态背景" : source === "engine" ? "本机" : "便携";
  const valid = draft === null || (/^\d+$/.test(draft) && +draft > 0 && +draft <= maxRotationSeconds);
  const color = useColorModeValue("gray.500", "whiteAlpha.800");
  return (
    <VStack align="stretch" w="full" spacing={3} mt={source === "dynamic" ? 0 : 3} fontSize="sm">
      <HStack justify="space-between">
        <Box>
          <Text fontWeight="medium">自动轮播</Text>
          <Text fontSize="xs" color={color}>至少两段视频时生效。可用卡片上的左右箭头调整顺序。</Text>
        </Box>
        <ThemeSwitch aria-label={label + "自动轮播"} isChecked={enabled}
          onChange={() => updateRotation(source, { enabled: !enabled })} />
      </HStack>
      <HStack justify="space-between">
        <Text>轮换规则</Text>
        <CustomSelect value={order} width="156px" options={[
          { value: "sequential", label: "顺序轮换" }, { value: "random", label: "随机轮换" },
        ]} onChange={(value) => updateRotation(source, { order: value === "random" ? "random" : "sequential" })} />
      </HStack>
      <HStack justify="space-between">
        <Box>
          <Text>切换时机</Text>
          <Text fontSize="xs" color={color}>{trigger === "ended"
            ? "当前视频播放完一次后切换。" : "短视频循环播放，达到设定秒数后切换。"}</Text>
        </Box>
        <CustomSelect value={trigger} width="156px" options={[
          { value: "seconds", label: "自定义秒数" }, { value: "ended", label: "播完切换" },
        ]} onChange={(value) => updateRotation(source, { trigger: value === "ended" ? "ended" : "seconds" })} />
      </HStack>
      {trigger === "seconds" && (
        <HStack justify="space-between">
          <Text>{valid ? "轮播间隔（秒）" : `请输入 1 至 ${maxRotationSeconds} 的整数`}</Text>
          <Input size="sm" w="156px" borderRadius="md" type="number" min={1} max={maxRotationSeconds}
            aria-label={label + "轮播间隔（秒）"} value={draft ?? seconds} isInvalid={!valid}
            onChange={(event) => {
              const value = event.target.value;
              setDraft(value);
              if (/^\d+$/.test(value) && +value > 0 && +value <= maxRotationSeconds) {
                updateRotation(source, { seconds: +value });
              }
            }} onBlur={() => setDraft(null)}
            onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />
        </HStack>
      )}
    </VStack>
  );
}

export function WallpaperOrderButtons({ source, index, count }: {
  source: WallpaperSource; index: number; count: number;
}) {
  const { moveWallpaper } = useBackground();
  if (count < 2) return null;
  return (
    <HStack position="absolute" left="50%" top="50%" transform="translate(-50%, -50%)"
      opacity={0} _groupHover={{ opacity: 1 }} _focusWithin={{ opacity: 1 }} spacing={1}
      onClick={(e) => e.stopPropagation()}>
      {[-1, 1].map((step) => (
        <Button key={step} size="xs" bg="blackAlpha.800" color="white" _hover={{ bg: "black" }}
          aria-label={`第 ${index + 1} 项${step < 0 ? "前移" : "后移"}`}
          isDisabled={index + step < 0 || index + step >= count}
          onClick={() => moveWallpaper(source, index, step)}>{step < 0 ? "←" : "→"}</Button>
      ))}
    </HStack>
  );
}

export function WallpaperEngineSection(props: Record<string, any>) {
  const { activeSlotBorder, activeWallpaperEngineIndex, backgroundMode, cardBorder, downloadedBySource, handleScanWallpaperEngine, labelColor, setActiveWallpaperEngineIndex, setWallpaperEngineEnabled, subLabelColor, wallpaperDownloads, wallpaperEngineEnabled, wallpaperEngineInstalled, wallpaperEngineItems, wallpaperScanError, wallpaperScanMessage, wallpaperScanning, wallpaperUsesDownloaded } = props;
  return (
    <>
<Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          本机 Wallpaper Engine 壁纸
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm" minW={0}>
          <VStack spacing={0} align="stretch" minW={0} w="full">
            {!wallpaperEngineInstalled && (
              <Text fontSize="xs" color="red.400" fontWeight="medium" mb={2}>
                没有安装 local_wallpapers，请运行 安装依赖.py
              </Text>
            )}
            <HStack justify="space-between" spacing={3}>
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  启用本机 Wallpaper Engine 壁纸
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  勾选后直接开始播放工坊壁纸（没选过默认播第 1 个；关闭自动轮播时单视频无限循环，开启后按下方规则轮换）；与上方自定义背景互斥，启用其中一个会自动取消勾选另一个
                </Text>
              </Box>
              <ThemeSwitch
                size="md"
                flexShrink={0}
                isChecked={wallpaperEngineEnabled}
                isDisabled={!wallpaperEngineInstalled}
                opacity={wallpaperEngineInstalled ? 1 : 0.35}
                filter={wallpaperEngineInstalled ? undefined : "grayscale(1)"}
                title={
                  wallpaperEngineInstalled
                    ? undefined
                    : "没有安装 local_wallpapers，请运行 安装依赖.py"
                }
                onChange={() => {
                  if (!wallpaperEngineInstalled) return;
                  setWallpaperEngineEnabled(!wallpaperEngineEnabled);
                }}
              />
            </HStack>

            <Divider my={3} borderColor={cardBorder} />
                <HStack justify="space-between" spacing={3} align="flex-start">
                  <Box flex={1} minW={0}>
                    <Text fontSize="xs" color={subLabelColor}>
                      由作者自发布库 local-wallpapers 扫描；只读取工坊原文件不复制。未安装 Steam /
                      Wallpaper Engine 或库时会给出提示。
                    </Text>
                    {wallpaperScanMessage && (
                      <Text
                        fontSize="xs"
                        color={wallpaperScanError ? "orange.300" : subLabelColor}
                        mt={1}
                      >
                        {wallpaperScanMessage}
                      </Text>
                    )}
                  </Box>
                  <LiquidGlassButton
                    size="xs"
                    variant="outline"
                    borderRadius="md"
                    leftIcon={<LuRotateCcw size={12} />}
                    isLoading={wallpaperScanning}
                    loadingText="扫描中"
                    isDisabled={!wallpaperEngineInstalled}
                    _disabled={{
                      opacity: 0.4,
                      cursor: "not-allowed",
                      filter: "grayscale(1)",
                    }}
                    onClick={() => void handleScanWallpaperEngine()}
                    flexShrink={0}
                  >
                    扫描本机壁纸
                  </LiquidGlassButton>
                </HStack>

                {wallpaperEngineItems.length === 0 && !wallpaperScanMessage && (
                  <Text fontSize="xs" color={subLabelColor} mt={2}>
                    点击「扫描本机壁纸」查找 Wallpaper Engine 工坊里的视频壁纸。
                  </Text>
                )}

                {wallpaperEngineItems.length > 0 && (
                  <>
                    <WallpaperRotationControls source="engine" />

                    <Text fontSize="xs" color={subLabelColor} mt={3}>
                      已扫描到 {wallpaperEngineItems.length} 个视频壁纸；点击卡片设为当前背景（会停用自动轮播），
                      鼠标悬停可预览；把鼠标移到卡片上，点右上角下载小按钮可下载到程序内部（已下载的在最下方胶囊里管理）。
                    </Text>
                    <HStack
                      spacing={2}
                      mt={2}
                      pb={1}
                      align="flex-start"
                      w="full"
                      maxW="full"
                      minW={0}
                      overflowX="auto"
                      overflowY="hidden"
                    >
                      {wallpaperEngineItems.map((item, index) => {
                        const isActive =
                          backgroundMode === "wallpaper" &&
                          !wallpaperUsesDownloaded &&
                          index === activeWallpaperEngineIndex;
                        const url = workshopWallpaperUrl(item.path);
                        const task = wallpaperDownloads[item.path];
                        const downloadedItem = downloadedBySource.get(item.path.toLowerCase());
                        const isDownloaded = !!downloadedItem || (task?.state === "done" && !!task.file);
                        const isDownloading = !isDownloaded && task?.state === "downloading";
                        const isFailed = !isDownloaded && task?.state === "error";
                        const dlTitle = isDownloaded
                          ? "已下载到程序内部（在下方「已下载的工坊壁纸」里管理）"
                          : isDownloading
                            ? task?.stage === "converting"
                              ? "正在转码为 H.264… 点击取消下载"
                              : `正在下载 ${Math.round(task?.percent ?? 0)}%… 点击取消下载`
                            : isFailed
                              ? `下载失败：${task?.message || "未知错误"}（点击重试）`
                              : "下载到程序内部（wallpapers/）";
                        return (
                          <Box
                            key={item.path}
                            role="group"
                            position="relative"
                            w="160px"
                            h="90px"
                            flexShrink={0}
                            borderRadius="lg"
                            overflow="hidden"
                            border="2px solid"
                            borderColor={isActive ? activeSlotBorder : cardBorder}
                            cursor="pointer"
                            onClick={() => setActiveWallpaperEngineIndex(index)}
                            transition="all 0.2s"
                            _hover={{ borderColor: activeSlotBorder, transform: "scale(1.02)" }}
                            title={item.name}
                          >
                            <WallpaperThumb thumbPath={item.path} videoUrl={url} />
                            <Box
                              position="absolute"
                              bottom={0}
                              left={0}
                              right={0}
                              px={1.5}
                              py={1}
                              bg="rgba(0,0,0,0.55)"
                              pointerEvents="none"
                            >
                              <Text fontSize="10px" color="white" noOfLines={1}>
                                {item.name}
                              </Text>
                            </Box>
                            <WallpaperOrderButtons source="engine" index={index} count={wallpaperEngineItems.length} />
                            {isActive && (
                              <Box
                                position="absolute"
                                top={1}
                                left={1}
                                bg="blue.500"
                                borderRadius="full"
                                px={1.5}
                                py={0.5}
                                pointerEvents="none"
                              >
                                <LuCheck size={10} color="white" />
                              </Box>
                            )}
                            {/* 下载小按钮：只在鼠标移到卡片上时出现（下载中 / 失败态常显，方便看进度与重试） */}
                            <Box
                              position="absolute"
                              top={1}
                              right={1}
                              role="button"
                              aria-label={dlTitle}
                              title={dlTitle}
                              minW="22px"
                              h="22px"
                              px={isDownloading ? "5px" : 0}
                              display="flex"
                              alignItems="center"
                              justifyContent="center"
                              borderRadius="full"
                              bg={
                                isFailed
                                  ? "rgba(180,90,10,0.86)"
                                  : isDownloaded
                                    ? "rgba(22,120,70,0.86)"
                                    : "rgba(0,0,0,0.64)"
                              }
                              color="white"
                              fontSize="8.5px"
                              fontWeight="bold"
                              style={{ fontVariantNumeric: "tabular-nums" }}
                              lineHeight={1}
                              opacity={isDownloading || isFailed ? 1 : 0}
                              transition="opacity 0.18s ease, transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1), background 0.18s ease"
                              _groupHover={{ opacity: 1 }}
                              _hover={{ transform: "scale(1.12)", bg: "rgba(0,0,0,0.82)" }}
                              _active={{ transform: "scale(0.9)" }}
                              cursor={isDownloaded ? "default" : "pointer"}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (isDownloaded) return;
                                if (isDownloading) {
                                  void cancelWallpaperDownloadTask(item.path);
                                  return;
                                }
                                void beginWallpaperDownload({
                                  name: item.name,
                                  path: item.path,
                                  size: item.size,
                                });
                              }}
                            >
                              {isDownloading ? (
                                task?.stage === "converting" ? "转…" : `${Math.round(task?.percent ?? 0)}%`
                              ) : isDownloaded ? (
                                <LuCheck size={11} color="white" />
                              ) : isFailed ? (
                                <LuRotateCcw size={11} color="white" />
                              ) : (
                                <LuDownload size={12} color="white" />
                              )}
                            </Box>
                          </Box>
                        );
                      })}
                    </HStack>
                  </>
                )}
          </VStack>
        </LiquidGlassCard>
      </Box>
    </>
  );
}

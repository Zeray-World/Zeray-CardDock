import { WallpaperRotationControls, WallpaperOrderButtons } from "./wallpaper-engine-section";
// 从 src/pages/settings/appearance-settings.tsx 的 AppearanceSettings 拆分：已下载工坊壁纸管理卡片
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
import { ThemeSwitch } from "@/components/special/theme-switch";
import { WallpaperThumb } from "@/components/ui/wallpaper-thumb";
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

export function DownloadedWallpapersSection(props: Record<string, any>) {
  const { activeDownloadedIndex, activeSlotBorder, cardBorder, deletingDownloaded, downloadedWallpaperEnabled, downloadedWallpapers, handleDeleteDownloadedWallpaper, labelColor, setActiveDownloadedIndex, setDownloadedWallpaperEnabled, subLabelColor, toast, wallpaperUsesDownloaded } = props;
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
          已下载的工坊壁纸
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm" minW={0}>
          <VStack spacing={0} align="stretch" minW={0} w="full">
            <HStack justify="space-between" spacing={3}>
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  使用离线版 Wallpaper 壁纸（便携）
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  勾选后直接播放已下载到程序里的工坊壁纸：会自动联动勾选上方的「启用本机 Wallpaper Engine 壁纸」，
                  上方「启用自定义背景」按互斥规则自动停止（并记住上次自定义模式）；下方单独设置轮播、顺序和切换时机。
                </Text>
              </Box>
              <ThemeSwitch
                size="md"
                flexShrink={0}
                isChecked={downloadedWallpaperEnabled}
                isDisabled={downloadedWallpapers.length === 0}
                opacity={downloadedWallpapers.length === 0 ? 0.35 : 1}
                filter={downloadedWallpapers.length === 0 ? "grayscale(1)" : undefined}
                title={
                  downloadedWallpapers.length === 0
                    ? "还没有已下载的壁纸：把鼠标移到上方工坊壁纸卡片上，点右上角下载按钮"
                    : "勾选后直接播放已下载的工坊壁纸"
                }
                onChange={() => {
                  if (downloadedWallpapers.length === 0) {
                    toast({
                      title: "还没有已下载的壁纸",
                      description: "把鼠标移到上方工坊壁纸卡片上，点右上角下载小按钮即可下载到程序内部",
                      status: "warning",
                      duration: 3200,
                      isClosable: true,
                    });
                    return;
                  }
                  setDownloadedWallpaperEnabled(!downloadedWallpaperEnabled);
                }}
              />
            </HStack>

            {downloadedWallpapers.length === 0 ? (
              <Text fontSize="xs" color={subLabelColor} mt={3}>
                还没有已下载的壁纸。把鼠标移到上方「本机 Wallpaper Engine 壁纸」的卡片上，
                点右上角的下载小按钮，就能把工坊壁纸复制进程序目录 wallpapers/（之后不依赖 Steam 原文件，重启 / 换机器仍在）。
              </Text>
            ) : (
              <>
                <WallpaperRotationControls source="downloaded" />
                <Divider my={3} borderColor={cardBorder} />
                <Text fontSize="xs" color={subLabelColor}>
                  已下载 {downloadedWallpapers.length} 张；点击卡片设为当前背景（会停用自动轮播），
                  鼠标悬停可预览，点卡片右上角 × 即删除（同时删掉程序里的文件）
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
                  {downloadedWallpapers.map((item, index) => {
                    const isActive = wallpaperUsesDownloaded && index === activeDownloadedIndex;
                    const url = downloadedWallpaperUrl(item.file);
                    const deleting = !!deletingDownloaded[item.file];
                    return (
                      <Box
                        key={item.file}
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
                        opacity={deleting ? 0.55 : 1}
                        onClick={() => {
                          if (!deleting) setActiveDownloadedIndex(index);
                        }}
                        transition="all 0.2s"
                        _hover={{ borderColor: activeSlotBorder, transform: "scale(1.02)" }}
                        title={item.name}
                      >
                        <WallpaperThumb thumbPath={`wallpapers/${item.file}`} videoUrl={url} />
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
                        <WallpaperOrderButtons source="downloaded" index={index} count={downloadedWallpapers.length} />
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
                        {/* 删除框：壁纸右上角，点击即删（正在播放的会先切走再删，失败自动回滚） */}
                        <Box
                          position="absolute"
                          top={1}
                          right={1}
                          role="button"
                          aria-label="删除已下载壁纸"
                          title={deleting ? "正在删除…" : "删除（同时删掉程序里的文件）"}
                          w="22px"
                          h="22px"
                          display="flex"
                          alignItems="center"
                          justifyContent="center"
                          borderRadius="6px"
                          bg="rgba(0,0,0,0.62)"
                          color="white"
                          border="1px solid rgba(255,255,255,0.28)"
                          cursor={deleting ? "wait" : "pointer"}
                          transition="all 0.18s ease"
                          opacity={deleting ? 0.6 : 1}
                          _hover={{ bg: "rgba(220,60,60,0.92)", borderColor: "rgba(255,255,255,0.55)" }}
                          _active={{ transform: "scale(0.9)" }}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDeleteDownloadedWallpaper(item);
                          }}
                        >
                          <LuX size={12} color="white" />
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

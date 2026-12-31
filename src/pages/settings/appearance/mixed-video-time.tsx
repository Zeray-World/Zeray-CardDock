import { WallpaperOrderButtons } from "./wallpaper-engine-section";
// 从 src/pages/settings/appearance-settings.tsx 的 AppearanceSettings 拆分：动态视频与时间变换分组混合区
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
import { useBackground, MAX_BG_IMAGES, MAX_BG_VIDEOS } from "@/contexts/background-context";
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

export function BgMixedVideoTime(props: Record<string, any>) {
  const { activeDynamicVideoIndex, activeSlotBorder, backgroundMode, cardBorder, dynamicBgVideos, emptySlotBg, emptySlotBorder, handleVideoAddClick, removeDynamicBgVideo, setActiveDynamicVideoIndex, subLabelColor, t, timeBgGroups, toast } = props;
  return (
    <>
{backgroundMode === "dynamic" && (
                  <>
                    <HStack spacing={2} justify="flex-end">
                      {Array.from({ length: MAX_BG_VIDEOS }, (_, i) => i).map((index) => {
                        const videoPath = dynamicBgVideos[index];
                        const videoUrl = videoPath ? backgroundAssetUrl(videoPath) : null;
                        const isActive = index === activeDynamicVideoIndex;
                        return (
                          <Box
                            key={videoPath ?? index}
                            role="group"
                            position="relative"
                            w="160px"
                            h="90px"
                            borderRadius="lg"
                            overflow="hidden"
                            border="2px solid"
                            borderColor={
                              videoPath
                                ? isActive
                                  ? activeSlotBorder
                                  : cardBorder
                                : emptySlotBorder
                            }
                            cursor={videoPath ? "pointer" : "default"}
                            onClick={() => {
                              if (videoPath) setActiveDynamicVideoIndex(index);
                            }}
                            transition="all 0.2s"
                            _hover={videoPath ? { borderColor: activeSlotBorder, transform: "scale(1.02)" } : {}}
                          >
                            {videoPath && videoUrl ? (
                              <>
                                <video
                                  src={videoUrl}
                                  style={{
                                    width: "100%",
                                    height: "100%",
                                    objectFit: "cover",
                                    display: "block",
                                  }}
                                  muted
                                  loop
                                  playsInline
                                  preload="metadata"
                                  onMouseEnter={(e) => {
                                    void e.currentTarget.play().catch(() => {});
                                  }}
                                  onMouseLeave={(e) => {
                                    e.currentTarget.pause();
                                  }}
                                />
                                <WallpaperOrderButtons source="dynamic" index={index} count={dynamicBgVideos.length} />
                                <Box
                                  position="absolute"
                                  top={1}
                                  right={1}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const removedPath = dynamicBgVideos[index];
                                    removeDynamicBgVideo(index);
                                    // 程序目录里的副本一起删（和图片背景一致）；
                                    // ⚠️ 但同一个文件可能还被时间变换分组 / 其它槽位引用：
                                    //    同一源文件复制出来的路径完全相同（按内容哈希命名），
                                    //    直接删会把别处还在用的壁纸一起弄丢，必须确认没人引用再删。
                                    if (removedPath && /^[A-Za-z]:[\\/]/.test(removedPath)) {
                                      const usedByTimeGroup = timeBgGroups.some((g) =>
                                        Object.values(g.videos).includes(removedPath)
                                      );
                                      const stillInList = dynamicBgVideos.some(
                                        (p, i) => i !== index && p === removedPath
                                      );
                                      if (!usedByTimeGroup && !stillInList) {
                                        void deleteBackgroundAsset(removedPath).then((r) => {
                                          if (r && r.ok === false) {
                                            toast({
                                              title: "背景文件未能完全删除",
                                              description: r.message || "文件仍被占用，可在 backgrounds 文件夹中手动清理",
                                              status: "warning",
                                              duration: 4200,
                                              isClosable: true,
                                            });
                                          }
                                        });
                                      }
                                    }
                                  }}
                                  bg="blackAlpha.600"
                                  borderRadius="full"
                                  p={0.5}
                                  cursor="pointer"
                                  _hover={{ bg: "blackAlpha.800" }}
                                  transition="all 0.2s"
                                >
                                  <LuX size={12} color="white" />
                                </Box>
                                {isActive && (
                                  <Box
                                    position="absolute"
                                    bottom={1}
                                    left="50%"
                                    transform="translateX(-50%)"
                                    bg="blue.500"
                                    borderRadius="full"
                                    px={1.5}
                                    py={0.5}
                                  >
                                    <LuCheck size={10} color="white" />
                                  </Box>
                                )}
                              </>
                            ) : (
                              <Flex
                                w="100%"
                                h="100%"
                                bg={emptySlotBg}
                                align="center"
                                justify="center"
                                cursor="pointer"
                                onClick={handleVideoAddClick}
                                _hover={{ bg: cmv("gray.200", "#222222") }}
                                transition="all 0.2s"
                                flexDirection="column"
                                gap={1}
                              >
                                <LuUpload size={18} color={subLabelColor} />
                                <Text fontSize="xs" color={subLabelColor}>
                                  {t("settings.appearanceSettings.uploadVideo")}
                                </Text>
                              </Flex>
                            )}
                          </Box>
                        );
                      })}
                    </HStack>
                    <Text fontSize="xs" color={subLabelColor} textAlign="right">
                      最多 {MAX_BG_VIDEOS} 个视频；点击某个视频设为当前并停用自动轮播，点右上角 × 移除。
                    </Text>
                  </>
                )}
    </>
  );
}

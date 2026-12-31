// 从 src/pages/settings/appearance-settings.tsx 的 AppearanceSettings 拆分：动态视频壁纸列表与上传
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
import { WallpaperRotationControls } from "./wallpaper-engine-section";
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

export function BgDynamicVideo(props: Record<string, any>) {
  const { activeBgIndex, activeSlotBorder, backgroundMode, cardBorder, customBgImages, emptySlotBg, emptySlotBorder, handleAddClick, handleImageUpload, labelColor, removeCustomBgImage, setActiveBgIndex, subLabelColor } = props;
  return (
    <>
      {backgroundMode === "dynamic" && <WallpaperRotationControls source="dynamic" />}

                {backgroundMode === "image" && (
                  <HStack spacing={2} justify="flex-end">
                    {Array.from({ length: MAX_BG_IMAGES }, (_, i) => i).map((index) => (
                      <Box
                        key={index}
                        position="relative"
                        w="160px"
                        h="90px"
                        borderRadius="lg"
                        overflow="hidden"
                        border="2px solid"
                        borderColor={
                          customBgImages[index]
                            ? index === activeBgIndex
                              ? activeSlotBorder
                              : cardBorder
                            : emptySlotBorder
                        }
                        cursor={customBgImages[index] ? "pointer" : "default"}
                        onClick={() => {
                          if (customBgImages[index]) {
                            setActiveBgIndex(index);
                          }
                        }}
                        transition="all 0.2s"
                        _hover={
                          customBgImages[index]
                            ? { borderColor: activeSlotBorder, transform: "scale(1.02)" }
                            : {}
                        }
                      >
                        {customBgImages[index] ? (
                          <>
                            <img
                              src={backgroundAssetUrl(customBgImages[index]) ?? ""}
                              alt={`Background ${index + 1}`}
                              style={{
                                width: "100%",
                                height: "100%",
                                objectFit: "cover",
                              }}
                            />
                            <Box
                              position="absolute"
                              top={1}
                              right={1}
                              onClick={(e) => {
                                e.stopPropagation();
                                // 记住要删的路径：移除后自定义列表里就找不到它了
                                const removedPath = customBgImages[index];
                                removeCustomBgImage(index);
                                // 程序目录里的副本也一起删，别留垃圾
                                // （旧版 base64 数据不是文件，跳过）
                                if (
                                  removedPath &&
                                  !removedPath.startsWith("data:") &&
                                  /^[A-Za-z]:[\\/]/.test(removedPath) &&
                                  // 同一张图片可以加进多个槽位（内容哈希同名）：
                                  // 还有别的槽位指向它时不能删文件，否则剩下的那张直接破图
                                  !customBgImages.some((p, i) => i !== index && p === removedPath)
                                ) {
                                  void deleteBackgroundAsset(removedPath);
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
                            {index === activeBgIndex && (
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
                            onClick={handleAddClick}
                            _hover={{ bg: cmv("gray.200", "#222222") }}
                            transition="all 0.2s"
                          >
                            <LuUpload size={18} color={subLabelColor} />
                          </Flex>
                        )}
                      </Box>
                    ))}
                    <input
                      id="bg-upload-new"
                      type="file"
                      accept="image/*"
                      style={{ display: "none" }}
                      onChange={handleImageUpload}
                    />
                  </HStack>
                )}
    </>
  );
}

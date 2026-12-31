// 从 src/pages/settings/appearance-settings.tsx 的 AppearanceSettings 拆分：时间变换分组壁纸设置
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
import {
  TIME_PERIODS,
  getTimePeriodKey,
  getTimePeriodRangeLabel,
  isTimeBgGroupComplete,
  msUntilNextTimePeriodChange,
  pickActiveTimeBgGroup,
  type TimeBgGroup,
  type TimePeriodKey,
} from "@/lib/time-background";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { LiquidGlassButton } from "@/components/special/liquid-glass-button";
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

export function BgTimeBackground(props: Record<string, any>) {
  const { activeTimeGroup, backgroundMode, cardBorder, deleteTimeBgGroup, emptySlotBg, emptySlotBorder, getActiveColor, handleActivateTimeGroup, handleAddTimeGroup, handleTimeGroupVideoAdd, inputColorScheme, labelColor, newTimeGroupId, removeTimeBgGroupVideo, renameTimeBgGroup, setTimeBgBoundary, subLabelColor, t, timeBgBoundaries, timeBgGroups, timeBgNow, toast } = props;
  return (
    <>
{backgroundMode === "time" && (
                  <VStack spacing={3} align="stretch">
                    <LiquidGlassCard px={4} py={3}>
                      <VStack spacing={3} align="stretch">
                        <HStack justify="space-between" align="flex-start" spacing={3}>
                          <Box flex={1}>
                            <Text fontSize="sm" color={labelColor} fontWeight="medium">
                              {t("settings.appearanceSettings.timeBackground")}
                            </Text>
                            <Text fontSize="xs" color={subLabelColor} mt={1}>
                              按当前时间自动切换视频壁纸。每个分组必须填写名称，并至少上传「早晨」和「晚上」两个视频（中午、下午可选，未上传时沿用前一个时间段的视频）。
                            </Text>
                          </Box>
                          <HStack spacing={2} flexShrink={0}>
                            <LiquidGlassButton
                              size="xs"
                              variant="outline"
                              borderRadius="md"
                              leftIcon={<LuPlus size={12} />}
                              onClick={handleAddTimeGroup}
                              flexShrink={0}
                            >
                              添加分组
                            </LiquidGlassButton>
                          </HStack>
                        </HStack>

                        <Divider borderColor={cardBorder} />

                        <Box>
                          <HStack justify="space-between" mb={2} spacing={2}>
                            <Text fontSize="xs" color={labelColor} fontWeight="medium">
                              时间段划分（可微调开始时间）
                            </Text>
                            <Text fontSize="10px" color={subLabelColor}>
                              顺序需满足 早晨 &lt; 中午 &lt; 下午 &lt; 晚上
                            </Text>
                          </HStack>
                          <HStack spacing={2} align="flex-start">
                            {TIME_PERIODS.map((period) => (
                              <Box key={period.key} flex={1} minW={0}>
                                <Text fontSize="xs" color={labelColor} mb={1} fontWeight="medium">
                                  {period.label}
                                  {period.required && (
                                    <Text as="span" fontSize="10px" color="orange.400" ml={1}>
                                      必填
                                    </Text>
                                  )}
                                </Text>
                                <Input
                                  type="time"
                                  size="sm"
                                  value={timeBgBoundaries[period.key]}
                                  onChange={(e) => {
                                    const v = e.target.value;
                                    if (!v) return; // 输入未完成时忽略
                                    const ok = setTimeBgBoundary(period.key, v);
                                    if (!ok) {
                                      toast({
                                        title: "时间顺序不正确",
                                        description: "需满足：早晨 < 中午 < 下午 < 晚上（晚上到次日早晨）",
                                        status: "warning",
                                        duration: 3000,
                                        isClosable: true,
                                      });
                                    }
                                  }}
                                  bg={emptySlotBg}
                                  borderColor={cardBorder}
                                  color={labelColor}
                                  borderRadius="md"
                                  sx={{ colorScheme: inputColorScheme }}
                                />
                                <Text fontSize="10px" color={subLabelColor} mt={1}>
                                  {getTimePeriodRangeLabel(period.key, timeBgBoundaries)}
                                </Text>
                              </Box>
                            ))}
                          </HStack>
                        </Box>

                        {timeBgGroups.length > 0 && (
                          <Text fontSize="xs" color={activeTimeGroup ? subLabelColor : "orange.400"}>
                            {activeTimeGroup
                              ? `当前生效：${activeTimeGroup.name.trim()}（${TIME_PERIODS.find((p) => p.key === getTimePeriodKey(timeBgNow, timeBgBoundaries))?.label}时段）`
                              : "还没有可用的分组：请补全分组名称，并至少上传早晨和晚上两个视频"}
                          </Text>
                        )}
                      </VStack>
                    </LiquidGlassCard>

                    {timeBgGroups.length === 0 ? (
                      <Flex
                        direction="column"
                        align="center"
                        justify="center"
                        py={8}
                        gap={1}
                        border="1px dashed"
                        borderColor={cardBorder}
                        borderRadius="lg"
                      >
                        <Text fontSize="sm" color={subLabelColor}>还没有任何分组</Text>
                        <Text fontSize="xs" color={subLabelColor}>点击「添加分组」创建第一组时间变换壁纸</Text>
                      </Flex>
                    ) : (
                      timeBgGroups.map((group) => {
                        const complete = isTimeBgGroupComplete(group);
                        const inUse = activeTimeGroup?.id === group.id;
                        const missingParts = [
                          !group.name.trim() ? "填写分组名称" : "",
                          !group.videos.morning ? "上传早晨视频" : "",
                          !group.videos.evening ? "上传晚上视频" : "",
                        ].filter(Boolean);
                        return (
                          <LiquidGlassCard key={group.id} px={4} py={3}>
                            <VStack spacing={3} align="stretch">
                              <HStack spacing={2}>
                                <Input
                                  value={group.name}
                                  onChange={(e) => renameTimeBgGroup(group.id, e.target.value)}
                                  placeholder="给分组起个名字（必填）"
                                  maxLength={32}
                                  size="sm"
                                  autoFocus={group.id === newTimeGroupId}
                                  bg="transparent"
                                  borderColor={group.name.trim() ? cardBorder : "orange.400"}
                                  color={labelColor}
                                  _placeholder={{ color: subLabelColor }}
                                  _focus={{ borderColor: getActiveColor(), boxShadow: `0 0 0 1px ${getActiveColor()}` }}
                                  borderRadius="md"
                                  flex={1}
                                />
                                {inUse ? (
                                  <Badge
                                    colorScheme="green"
                                    variant="subtle"
                                    borderRadius="full"
                                    px={2}
                                    py={0.5}
                                    display="inline-flex"
                                    alignItems="center"
                                    gap={1}
                                    flexShrink={0}
                                  >
                                    <LuCheck size={11} /> 使用中
                                  </Badge>
                                ) : (
                                  <Button
                                    size="xs"
                                    variant="outline"
                                    borderRadius="md"
                                    borderColor={complete ? getActiveColor() : cardBorder}
                                    color={labelColor}
                                    flexShrink={0}
                                    onClick={() => handleActivateTimeGroup(group)}
                                  >
                                    设为当前
                                  </Button>
                                )}
                                <IconButton
                                  aria-label="删除分组"
                                  icon={<LuTrash2 size={14} />}
                                  size="xs"
                                  variant="ghost"
                                  color={subLabelColor}
                                  flexShrink={0}
                                  onClick={() => deleteTimeBgGroup(group.id)}
                                  _hover={{ color: "red.400" }}
                                />
                              </HStack>

                              <HStack spacing={2} align="stretch">
                                {TIME_PERIODS.map((period) => {
                                  const videoPath = group.videos[period.key];
                                  const videoUrl = backgroundAssetUrl(videoPath);
                                  return (
                                    <Box key={period.key} flex={1} minW={0}>
                                      <HStack justify="space-between" mb={1} spacing={1}>
                                        <HStack spacing={1}>
                                          <Text fontSize="xs" fontWeight="medium" color={labelColor}>
                                            {period.label}
                                          </Text>
                                          {period.required && (
                                            <Text fontSize="10px" color="orange.400">必填</Text>
                                          )}
                                        </HStack>
                                        <Text fontSize="10px" color={subLabelColor} noOfLines={1}>
                                          {getTimePeriodRangeLabel(period.key, timeBgBoundaries)}
                                        </Text>
                                      </HStack>
                                      <Box
                                        position="relative"
                                        aspectRatio="16 / 9"
                                        borderRadius="lg"
                                        overflow="hidden"
                                        border="1px solid"
                                        borderColor={videoPath ? cardBorder : emptySlotBorder}
                                        bg={emptySlotBg}
                                      >
                                        {videoPath && videoUrl ? (
                                          <>
                                            <video
                                              src={videoUrl}
                                              style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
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
                                            <Box
                                              position="absolute"
                                              top={1}
                                              right={1}
                                              onClick={() => removeTimeBgGroupVideo(group.id, period.key)}
                                              bg="blackAlpha.600"
                                              borderRadius="full"
                                              p={0.5}
                                              cursor="pointer"
                                              _hover={{ bg: "blackAlpha.800" }}
                                              transition="all 0.2s"
                                            >
                                              <LuX size={11} color="white" />
                                            </Box>
                                          </>
                                        ) : (
                                          <Flex
                                            w="100%"
                                            h="100%"
                                            align="center"
                                            justify="center"
                                            flexDirection="column"
                                            gap={1}
                                            cursor="pointer"
                                            onClick={() => void handleTimeGroupVideoAdd(group.id, period.key, period.label)}
                                            _hover={{ bg: cmv("gray.200", "#222222") }}
                                            transition="all 0.2s"
                                          >
                                            <LuUpload size={16} color={subLabelColor} />
                                            <Text fontSize="10px" color={subLabelColor}>上传视频</Text>
                                          </Flex>
                                        )}
                                      </Box>
                                    </Box>
                                  );
                                })}
                              </HStack>

                              {!complete && (
                                <Text fontSize="xs" color="orange.400">
                                  分组未完成：{missingParts.join("、")}
                                </Text>
                              )}
                            </VStack>
                          </LiquidGlassCard>
                        );
                      })
                    )}
                  </VStack>
                )}
    </>
  );
}

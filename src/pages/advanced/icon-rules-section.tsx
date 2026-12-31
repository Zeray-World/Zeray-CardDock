// 从 src/pages/AdvancedPage.tsx 的 AdvancedPage 拆分：按后缀绑定自定义图标与缩略图缓存卡片
import {
  Box,
  Divider,
  HStack,
  VStack,
  Text,
  Badge,
  Button,
  Input,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalOverlay,
  Spinner,
  useColorModeValue,
} from "@chakra-ui/react";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import {
  setAlwaysOnTop,
  getAlwaysOnTop,
  listBackups,
  restoreBackup,
  deleteBackups,
  openFolder,
  extractProgramIcon,
  pickBackgroundFile,
  saveLauncherIcon,
  getThumbnailCacheInfo,
  clearThumbnailCache,
  getArchiveTools,
  installArchiveBackend,
  setGlobalHotkeys,
  setHotkeySuspended,
  readMainLog,
  clearMainLog,
  openMainLogFolder,
  openMainLogFile,
  type BackupItem,
  type ArchiveToolsStatus,
  type GlobalHotkeyResult,
} from "@/lib/native-bridge";
import { clearThumbnailMemo } from "@/hooks/use-thumbnail";
import { RefreshCw, RotateCcw, Plus, X } from "lucide-react";

export function IconRulesSection(props: Record<string, any>) {
  const { cardBorder, dangerHoverColor, dangerStrong, dangerText, dividerColor, handlePickIconForExt, handleRemoveIconRule, iconBusy, iconExtDraft, inputBg, labelColor, prefs, setIconExtDraft, setThumbCache, stripThumbnailUrlsFromLaunchers, subLabelColor, thumbCache, toast } = props;
  return (
    <>
<LiquidGlassCard mb={4} px={4} py={5} boxShadow="sm">
        <VStack align="stretch" spacing={4}>
          <Box>
            <Text fontSize="sm" color={labelColor} fontWeight="medium">
              图标管理（按后缀名）
            </Text>
            <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
              给某一类文件指定统一的图标。比如给 <b>dll</b> 配一张图，以后新加的 dll 卡片
              用的就是你的图；没配的后缀仍然用系统默认图标（dll 是齿轮、txt 是文档图标，
              和资源管理器里一致）。
            </Text>
            <Text fontSize="xs" color="var(--z-accent)" mt={1} lineHeight="tall">
              注意：如果你在卡片上单独改过某一 张卡的图标，那张卡不会受影响，刷新也不会覆盖。
            </Text>
          </Box>

          {/* 已配置的规则 */}
          {prefs.iconRules.length === 0 ? (
            <Box
              border="1px dashed var(--z-field-border)"
              borderRadius="12px"
              px={4}
              py={4}
              textAlign="center"
            >
              <Text fontSize="xs" color={subLabelColor}>
                还没有配置任何后缀。所有文件都用系统默认图标。
              </Text>
            </Box>
          ) : (
            <VStack align="stretch" spacing={2} data-icon-rules="1">
              {prefs.iconRules.map((rule) => {
                return (
                  <HStack
                    key={rule.ext}
                    px={3}
                    py={2}
                    borderRadius="10px"
                    bg="var(--z-field-bg)"
                    border="1px solid var(--z-field-border)"
                    spacing={3}
                  >
                    <Box
                      w="26px"
                      h="26px"
                      borderRadius="7px"
                      overflow="hidden"
                      bg="var(--z-field-bg)"
                      flexShrink={0}
                      display="grid"
                      placeItems="center"
                    >
                      <img
                        src={rule.icon}
                        alt={rule.ext}
                        style={{ width: "22px", height: "22px", objectFit: "contain" }}
                      />
                    </Box>
                    <Text fontSize="13px" color={labelColor} fontWeight="medium" minW="70px">
                      {rule.ext}
                    </Text>
                    <Text fontSize="11px" color={subLabelColor} flex={1} noOfLines={1}>
                      {rule.icon}
                    </Text>
                    <Button
                      size="xs"
                      h="24px"
                      px={2.5}
                      borderRadius="full"
                      variant="ghost"
                      color={dangerText}
                      leftIcon={<X size={11} />}
                      _hover={{ bg: "rgba(255,90,90,0.18)", color: dangerHoverColor }}
                      onClick={() => handleRemoveIconRule(rule.ext)}
                    >
                      移除
                    </Button>
                  </HStack>
                );
              })}
            </VStack>
          )}

          {/* 新增一条规则 */}
          <HStack spacing={2}>
            <Input
              size="sm"
              w="110px"
              placeholder="如 dll"
              value={iconExtDraft}
              onChange={(e) => setIconExtDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && iconExtDraft.trim()) {
                  void handlePickIconForExt(iconExtDraft);
                }
              }}
              bg={inputBg}
              borderColor={cardBorder}
              color={labelColor}
              borderRadius="lg"
            />
            <Button
              size="sm"
              h="32px"
              px={3.5}
              borderRadius="full"
              leftIcon={<Plus size={13} />}
              bg="rgba(var(--z-accent-rgb), 0.24)"
              color={labelColor}
              border="1px solid var(--z-accent-border)"
              fontSize="12px"
              fontWeight="normal"
              isLoading={iconBusy}
              _hover={{ bg: "rgba(var(--z-accent-rgb), 0.38)" }}
              onClick={() => void handlePickIconForExt(iconExtDraft)}
              data-icon-rule-add="1"
            >
              选图片并添加
            </Button>
            <Text fontSize="xs" color={subLabelColor}>
              填后缀名（不用点），然后选一张图片
            </Text>
          </HStack>

          <Divider borderColor={dividerColor} />

          {/* 缩略图缓存 */}
          <HStack justify="space-between" align="flex-start" spacing={4}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                缩略图缓存
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                图片预览、视频首帧、dll 齿轮图标这些都缓存在 <b>程序根\thumbnails\</b>。
                删掉不影响功能，下次用到会自动重新生成。
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={1} data-thumb-cache="1">
                当前占用：{thumbCache.count} 张 / {Math.round(thumbCache.bytes / 1024)} KB
              </Text>
            </Box>
            <HStack spacing={2} flexShrink={0}>
              <Button
                size="sm"
                h="30px"
                px={3}
                borderRadius="full"
                bg="var(--z-field-bg)"
                color={labelColor}
                border="1px solid var(--z-field-border)"
                fontSize="12px"
                fontWeight="normal"
                _hover={{ bg: "var(--z-field-bg-hover)" }}
                onClick={() => {
                  void (async () => {
                    const info = await getThumbnailCacheInfo();
                    setThumbCache(info);
                  })();
                }}
              >
                刷新统计
              </Button>
              <Button
                size="sm"
                h="30px"
                px={3}
                borderRadius="full"
                bg="rgba(255,120,120,0.16)"
                color={dangerStrong}
                border="1px solid rgba(255,140,140,0.34)"
                fontSize="12px"
                fontWeight="normal"
                _hover={{ bg: "rgba(255,90,90,0.24)" }}
                onClick={() => {
                  void (async () => {
                    const r = await clearThumbnailCache();
                    if (r.ok) {
                      // ⚠️ 三步都要做，只清磁盘会留下大量破图：
                      //   1) 清磁盘缓存（上面 clearThumbnailCache 已做）
                      //   2) 清前端内存缓存 —— 不清的话 <img> 还指向已删的文件
                      //   3) 把卡片数据里存的 /user-thumbs/ URL 清掉
                      //      否则 useThumbnail 看到 item.icon 有值就不会重新生成，
                      //      sync-engine 的「只补没图标的」逻辑也跳过它们。
                      //      结果是卡片整片破图且永远不自愈（实测过）。
                      clearThumbnailMemo();
                      const strip = await stripThumbnailUrlsFromLaunchers();
                      if (!strip.ok) {
                        toast({
                          title: "缓存已清理，但卡片图标没清掉",
                          description:
                            `删掉 ${r.removed} 张，释放 ${Math.round(r.freed / 1024)} KB。` +
                            strip.message,
                          status: "warning",
                          duration: 6000,
                          isClosable: true,
                        });
                      } else {
                        toast({
                          title: "缩略图缓存已清理",
                          description:
                            `删掉 ${r.removed} 张，释放 ${Math.round(r.freed / 1024)} KB` +
                            (strip.cleaned > 0
                              ? `。${strip.cleaned} 张卡片的图标会在下次显示时自动重建`
                              : ""),
                          status: "success",
                          duration: 3600,
                          isClosable: true,
                        });
                      }
                      setThumbCache({ dir: "", count: 0, bytes: 0 });
                    } else {
                      toast({
                        title: "清理失败",
                        description: r.message || "未知原因",
                        status: "error",
                        duration: 3600,
                        isClosable: true,
                      });
                    }
                  })();
                }}
              >
                清理缓存
              </Button>
            </HStack>
          </HStack>
        </VStack>
      </LiquidGlassCard>
    </>
  );
}

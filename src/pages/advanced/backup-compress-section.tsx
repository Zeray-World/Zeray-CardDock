// 从 src/pages/AdvancedPage.tsx 的 AdvancedPage 拆分：删除重定向备份开关与压缩格式卡片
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
import { ThemeSwitch } from "@/components/special/theme-switch";
import { CustomSelect } from "@/components/special/custom-select";
import {
  loadPrefs,
  readPrefsSync,
  savePrefs,
  loadLaunchers,
  saveLaunchers,
  normalizeExt,
  normalizeIconRules,
  normalizeBackupFormat,
  normalizeRefreshInterval,
  LAUNCHER_PATHS_CHANGED,
  REFRESH_INTERVAL_OPTIONS,
  type FileOpenMode,
  type LauncherPrefs,
} from "@/lib/launchers";
import { RefreshCw, RotateCcw, Plus, X } from "lucide-react";

export function BackupCompressSection(props: Record<string, any>) {
  const { amberText, archiveStatusLoading, backups, currentFormatAvailable, currentFormatDetail, dividerColor, handleInstallArchive, installingArchive, labelColor, patchPrefs, prefs, reloadBackups, setBackupsOpen, seven7zAvailable, seven7zStatus, subLabelColor } = props;
  return (
    <>
<LiquidGlassCard mb={4} px={4} py={5} boxShadow="sm">
        <VStack align="stretch" spacing={5}>
          <HStack justify="space-between" align="flex-start" spacing={4}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                删除 / 重定向时自动备份
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                开启后，删掉或重定向「复制进程序目录」的卡片时，程序内部的原文件会先移到
                程序根\backups\（不是真删），之后可以在这里还原。
                「复制目录」进来的卡片会连整个项目目录一起备份，不会只剩一个入口 exe。
                关掉的话就是直接删除，删了就找不回来了。
              </Text>
            </Box>
            <ThemeSwitch
              size="md"
              isChecked={prefs.autoBackup}
              onChange={() => patchPrefs({ autoBackup: !prefs.autoBackup })}
            />
          </HStack>

          <Divider borderColor={dividerColor} />

          {/* ── 备份压缩 ──
              用户要求：开启后每次备份都按指定格式（zip / 7z）压缩，
              程序先在系统里找 7-Zip / Bandizip，找不到就明确提示并给出安装按钮。 */}
          <HStack justify="space-between" align="flex-start" spacing={4}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                备份压缩
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                开启后，每次备份会先按下面选的格式打包，压缩成功才删除 library 里的原副本。
                适合硬盘空间紧张的时候；关掉就是原来的「直接移动到 backups/」，同盘瞬间完成。
                大目录（几 GB 的游戏）压缩要等一会儿，期间界面可能看起来没反应。
              </Text>
            </Box>
            <ThemeSwitch
              size="md"
              isChecked={prefs.backupCompress}
              onChange={() => patchPrefs({ backupCompress: !prefs.backupCompress })}
            />
          </HStack>

          {prefs.backupCompress && (
            <>
              <HStack justify="space-between" align="flex-start" spacing={4}>
                <Box flex={1}>
                  <Text fontSize="sm" color={labelColor} fontWeight="medium">
                    压缩格式
                  </Text>
                  <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                    7z 压缩率更高；zip 用程序内置能力，不需要装任何东西。
                  </Text>
                </Box>
                <CustomSelect
                  value={prefs.backupFormat}
                  onChange={(v) =>
                    patchPrefs({ backupFormat: normalizeBackupFormat(v) })
                  }
                  options={[
                    { value: "zip", label: "zip（内置，免安装）" },
                    {
                      value: "7z",
                      label: seven7zAvailable
                        ? `7z（${seven7zStatus?.label || "已找到工具"}）`
                        : "7z（需要压缩工具）",
                    },
                  ]}
                  width="210px"
                />
              </HStack>

              <Box
                px={3}
                py={2.5}
                borderRadius="10px"
                bg={
                  currentFormatAvailable
                    ? "rgba(56,161,105,0.14)"
                    : "rgba(255,184,77,0.12)"
                }
                border="1px solid"
                borderColor={
                  currentFormatAvailable
                    ? "rgba(56,161,105,0.32)"
                    : "rgba(255,184,77,0.35)"
                }
              >
                <HStack spacing={2} align="flex-start">
                  <Box flex={1} minW={0}>
                    <Text fontSize="xs" color={labelColor} lineHeight="tall">
                      {archiveStatusLoading
                        ? "正在检测系统里的压缩工具…"
                        : currentFormatAvailable
                          ? currentFormatDetail
                          : "没有找到可用的压缩工具：系统里没有 7-Zip / Bandizip，也没有安装第三方库 py7zr。可以点右边的按钮自动安装。"
                      }
                    </Text>
                    {!archiveStatusLoading && !currentFormatAvailable && (
                      <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                        安装完如果还是提示不可用，可以手动装 7-Zip 或 Bandizip，程序会自动识别它们。
                      </Text>
                    )}
                  </Box>
                  {!archiveStatusLoading && !currentFormatAvailable && (
                    <Button
                      size="sm"
                      h="30px"
                      px={3}
                      flexShrink={0}
                      borderRadius="full"
                      leftIcon={
                        installingArchive ? <Spinner size="xs" /> : <Plus size={13} />
                      }
                      bg="rgba(255,184,77,0.20)"
                      color={amberText}
                      border="1px solid rgba(255,184,77,0.45)"
                      fontSize="12px"
                      fontWeight="normal"
                      _hover={{ bg: "rgba(255,184,77,0.32)" }}
                      isDisabled={installingArchive}
                      onClick={() => void handleInstallArchive()}
                    >
                      {installingArchive ? "安装中…" : "安装第三方库"}
                    </Button>
                  )}
                </HStack>
              </Box>
            </>
          )}

          <Divider borderColor={dividerColor} />

          <HStack justify="space-between" align="center" spacing={4}>
            <Box flex={1}>
              <HStack spacing={2}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  备份
                </Text>
                <Badge
                  fontSize="0.6rem"
                  bg="rgba(var(--z-accent-rgb), 0.18)"
                  color="var(--z-accent)"
                  variant="subtle"
                  px={2}
                  py={0.5}
                  borderRadius="full"
                >
                  {backups.length} 份
                </Badge>
              </HStack>
              <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                每份备份的名字就是时间。可以点右边的文件夹图标直接打开看里面是什么，再决定删不删。
              </Text>
            </Box>
            <HStack spacing={2} flexShrink={0}>
              <Button
                size="sm"
                h="30px"
                px={3.5}
                borderRadius="full"
                leftIcon={<RotateCcw size={13} />}
                bg="var(--z-field-bg)"
                color={labelColor}
                border="1px solid var(--z-field-border)"
                fontSize="12px"
                fontWeight="normal"
                _hover={{ bg: "var(--z-field-bg-hover)" }}
                onClick={() => {
                  void reloadBackups();
                  setBackupsOpen(true);
                }}
              >
                管理备份
              </Button>
            </HStack>
          </HStack>
        </VStack>
      </LiquidGlassCard>
    </>
  );
}

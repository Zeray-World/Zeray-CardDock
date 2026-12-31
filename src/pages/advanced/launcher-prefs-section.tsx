// 从 src/pages/AdvancedPage.tsx 的 AdvancedPage 拆分：程序启动器与卡片密度偏好卡片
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

export function LauncherPrefsSection(props: Record<string, any>) {
  const { bigHardDraft, bigWarnDraft, cardBorder, dividerColor, handleFillIcons, iconFilling, iconNeedCount, iconProgress, inputBg, labelColor, patchPrefs, prefs, setBigHardDraft, setBigWarnDraft, subLabelColor } = props;
  return (
    <>
<LiquidGlassCard mb={4} px={4} py={5} boxShadow="sm">
        <VStack align="stretch" spacing={5}>
          <HStack justify="space-between" align="flex-start" spacing={4}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                打开非程序文件的方式
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                首页里勾了「这不是可启动程序」的图片 / 视频 / 文档，点开时走这里选的方式。
                「程序内置查看器」只对已经复制进程序目录（library/）的文件有效。
              </Text>
            </Box>
            <CustomSelect
              value={prefs.fileOpenMode}
              onChange={(v) =>
                patchPrefs({
                  fileOpenMode: (v === "internal" ? "internal" : "system") as FileOpenMode,
                })
              }
              options={[
                { value: "system", label: "系统默认程序" },
                { value: "internal", label: "程序内置查看器" },
              ]}
              width="168px"
            />
          </HStack>

          <Divider borderColor={dividerColor} />

          <HStack justify="space-between" align="flex-start" spacing={4}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                添加时复制到程序目录
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                开启后，新添加的程序 / 文件会复制一份到 程序根\library\，卡片指向副本：
                原文件可以删，整个文件夹拷到别的电脑也能用。快捷方式（.lnk）会先展开成
                它真正指向的程序，再复制那个程序。
              </Text>
            </Box>
            <ThemeSwitch
              size="md"
              isChecked={prefs.copyOnAdd}
              onChange={() => patchPrefs({ copyOnAdd: !prefs.copyOnAdd })}
            />
          </HStack>

          <Divider borderColor={dividerColor} />

          {/* ── 自动刷新 ──
              用户要求：默认 5 分钟刷新一次，可以改成「从不刷新」（纯手动）。 */}
          <HStack justify="space-between" align="flex-start" spacing={4}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                目录自动刷新间隔
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                绑定了源目录的分页，会按这个间隔去对比目录现状：目录里多了图片就补一张图片卡片，
                多了子目录就补一张文件夹卡片。选「从不刷新」就只在点分页右上角「刷新」按钮时同步。
              </Text>
              {prefs.refreshIntervalMin === 0 && (
                <Text fontSize="xs" color="rgba(255,184,77,0.9)" mt={1}>
                  当前为手动模式：不会自动刷新，需要你自己点分页右上角的刷新按钮。
                </Text>
              )}
            </Box>
            <CustomSelect
              value={String(prefs.refreshIntervalMin)}
              onChange={(v) =>
                patchPrefs({ refreshIntervalMin: normalizeRefreshInterval(Number(v)) })
              }
              options={REFRESH_INTERVAL_OPTIONS.map((o) => ({
                value: String(o.value),
                label: o.label,
              }))}
              width="176px"
            />
          </HStack>

          <Divider borderColor={dividerColor} />

          {/* ── 导入数量保护阈值 ──
              目录套目录（10 个 × 每个几百个）是真实场景，必须能提醒用户。 */}
          <VStack align="stretch" spacing={3}>
            <Box>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                导入目录时的卡片数量提醒
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                导入目录前会先扫描并告诉你「会生成多少张卡片」。超过下面的数量会给出警告，
                避免一下子加进上万个卡片把界面拖慢。
              </Text>
            </Box>
            <HStack spacing={6} pl={0}>
              <HStack spacing={2}>
                <Text fontSize="xs" color={subLabelColor} minW="76px">
                  黄色警告
                </Text>
                <Input
                  size="xs"
                  w="82px"
                  type="number"
                  min={10}
                  max={5000}
                  value={bigWarnDraft}
                  onChange={(e) => setBigWarnDraft(e.target.value)}
                  onBlur={() => {
                    // ⚠️ 空输入不能当成 0 处理：Number("") === 0，
                    // 而 0 经 Math.max(10, 0) 会变成 10 —— 用户只是清空准备重输，
                    // 结果阈值被悄悄写成 10（之后导 11 张就弹黄警告，很莫名其妙）。
                    // 空值 / 非数字 → 回退到当前保存值，不写入。
                    const raw = bigWarnDraft.trim();
                    const n = Number(raw);
                    if (!raw || !Number.isFinite(n)) {
                      setBigWarnDraft(String(prefs.bigDirWarnThreshold));
                      return;
                    }
                    const safe = Math.min(5000, Math.max(10, Math.round(n)));
                    setBigWarnDraft(String(safe));
                    patchPrefs({ bigDirWarnThreshold: safe });
                  }}
                  bg={inputBg}
                  borderColor={cardBorder}
                  color={labelColor}
                  borderRadius="lg"
                />
                <Text fontSize="xs" color={subLabelColor}>
                  张
                </Text>
              </HStack>
              <HStack spacing={2}>
                <Text fontSize="xs" color={subLabelColor} minW="76px">
                  红色警告
                </Text>
                <Input
                  size="xs"
                  w="82px"
                  type="number"
                  min={50}
                  max={20000}
                  value={bigHardDraft}
                  onChange={(e) => setBigHardDraft(e.target.value)}
                  onBlur={() => {
                    // 同黄色阈值：空输入不能落成 0 再被夹到最小值
                    const raw = bigHardDraft.trim();
                    const n = Number(raw);
                    if (!raw || !Number.isFinite(n)) {
                      setBigHardDraft(String(prefs.bigDirHardThreshold));
                      return;
                    }
                    const safe = Math.min(20000, Math.max(50, Math.round(n)));
                    setBigHardDraft(String(safe));
                    patchPrefs({ bigDirHardThreshold: safe });
                  }}
                  bg={inputBg}
                  borderColor={cardBorder}
                  color={labelColor}
                  borderRadius="lg"
                />
                <Text fontSize="xs" color={subLabelColor}>
                  张（超过需二次确认）
                </Text>
              </HStack>
            </HStack>
          </VStack>

          <Divider borderColor={dividerColor} />

          {/* 卡片密度：按大分页各自判断（A 页 300 张变紧凑，B 页 3 张不变） */}
          <HStack justify="space-between" align="flex-start" spacing={4}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                卡片超过多少张时自动变紧凑
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                每个大分页
                <Text as="span" fontWeight="semibold" color={labelColor}>
                  各自判断
                </Text>
                ：A 分页里总共超过这个数就切成紧凑，B 分页没超过就不变。
                现在是 {prefs.compactThreshold} 张。
              </Text>
            </Box>
            <HStack spacing={2} flexShrink={0}>
              <Input
                type="number"
                size="sm"
                w="86px"
                h="30px"
                value={prefs.compactThreshold}
                min={10}
                max={2000}
                borderRadius="10px"
                textAlign="center"
                data-compact-threshold-input="1"
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n) && n > 0) {
                    // 输入过程中不夹紧（否则打 "1" 就被顶成 10，很难打）。
                    // ⚠️ 同时**自动打开自动紧凑开关**：用户特意来改这个数字，
                    // 说明他就是想用这个功能；只改数字而开关还关着，等于白改（实测踩过）。
                    patchPrefs({ compactThreshold: n, autoCompact: true });
                  }
                }}
                onBlur={(e) => {
                  // 失焦时收敛到合法区间。
                  // ⚠️ 空值/非数字**不能**写成默认值：用户清空输入框是准备重输，
                  // 这时把 350 悄悄改成 100（并写盘）属于静默篡改用户设置。
                  // 同页面的「黄色/红色警告」两个输入框就是这么处理的，这里必须一致。
                  const raw = e.target.value.trim();
                  const n = Number(raw);
                  if (!raw || !Number.isFinite(n) || n <= 0) {
                    // 回退到当前已保存的值，不写入
                    return;
                  }
                  patchPrefs({ compactThreshold: Math.min(2000, Math.max(10, Math.round(n))) });
                }}
              />
              <ThemeSwitch
                size="md"
                isChecked={prefs.autoCompact}
                onChange={() => patchPrefs({ autoCompact: !prefs.autoCompact })}
                // 自动化测试用：页面上开关很多，按文字祖先找会点错（踩过）
                data-auto-compact-switch="1"
              />
            </HStack>
          </HStack>

          <Divider borderColor={dividerColor} />

          {/* 一键补图标 */}
          <HStack justify="space-between" align="flex-start" spacing={4}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                一键补全所有图标
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                给所有「指向 exe 但没有图标」的卡片补抽程序图标。
                每张约 1~3 秒（要起 PowerShell），卡片多时请耐心等。
                {iconNeedCount > 0 ? ` 当前有 ${iconNeedCount} 张需要补。` : " 目前都齐了。"}
              </Text>
            </Box>
            <Button
              size="sm"
              h="30px"
              px={3.5}
              borderRadius="full"
              flexShrink={0}
              leftIcon={
                iconFilling ? <Spinner size="xs" /> : <RefreshCw size={13} />
              }
              bg="rgba(var(--z-accent-rgb), 0.20)"
              color="var(--z-text)"
              border="1px solid var(--z-accent-border)"
              fontSize="12px"
              fontWeight="normal"
              _hover={{ bg: "rgba(var(--z-accent-rgb), 0.34)" }}
              isDisabled={iconFilling}
              onClick={() => void handleFillIcons()}
            >
              {iconFilling
                ? `补图中 ${iconProgress.done}/${iconProgress.total}`
                : "开始补"}
            </Button>
          </HStack>
        </VStack>
      </LiquidGlassCard>
    </>
  );
}

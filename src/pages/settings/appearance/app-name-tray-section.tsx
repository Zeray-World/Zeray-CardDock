// 从 src/pages/settings/appearance-settings.tsx 的 AppearanceSettings 拆分：程序显示名与托盘右键菜单卡片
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
import { PRESET_COLORS, hexToRgba } from "@/lib/color-utils";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { LiquidGlassButton } from "@/components/special/liquid-glass-button";
import { ThemeSwitch } from "@/components/special/theme-switch";
import { cmv } from "@/lib/cmv";
import {
  useTrayMenuConfig,
  hydrateTrayMenuConfig,
  getTrayMenuConfigSnapshot,
  TRAY_MENU_CUSTOM_LIMIT,
  TRAY_MENU_GROUP_LIMIT,
} from "@/lib/tray-menu-config";

export function AppNameTraySection(props: Record<string, any>) {
  const { appDisplayNameCurrent, appDisplayNameDraft, appDisplayNameSaving, cardBorder, customMenuSelectedCount, exitLabelDraft, getActiveColor, handleSaveAppDisplayName, labelColor, menuPickItems, openLabelDraft, setAppDisplayNameDraft, setExitLabelDraft, setExitLabelFocused, setOpenLabelDraft, setOpenLabelFocused, setTrayMenuCfg, subLabelColor, toggleCustomMenuId, trayMenuCfg } = props;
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
          程序名
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm">
          <VStack spacing={2.5} align="stretch">
            <Box>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                自定义程序名
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                任务栏（窗口标题）与托盘图标提示显示的名字；留空保存或点「恢复默认」即显示 Zeray-CardDock。当前：
                <Text as="span" color={labelColor} fontWeight="semibold">
                  {appDisplayNameCurrent || "Zeray-CardDock"}
                </Text>
              </Text>
            </Box>
            <HStack spacing={2}>
              <Input
                size="sm"
                value={appDisplayNameDraft}
                maxLength={40}
                onChange={(e) => setAppDisplayNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleSaveAppDisplayName(appDisplayNameDraft);
                  }
                }}
                placeholder="留空 = 默认 Zeray-CardDock"
                borderRadius="lg"
                fontSize="sm"
                bg={cmv("white", "#1a1a1a")}
                borderColor={cardBorder}
              />
              <LiquidGlassButton
                size="xs"
                variant="outline"
                borderRadius="md"
                isLoading={appDisplayNameSaving}
                loadingText="保存中"
                onClick={() => void handleSaveAppDisplayName(appDisplayNameDraft)}
                flexShrink={0}
              >
                保存
              </LiquidGlassButton>
              <LiquidGlassButton
                size="xs"
                variant="outline"
                borderRadius="md"
                isDisabled={appDisplayNameSaving || (!appDisplayNameCurrent && !appDisplayNameDraft)}
                onClick={() => {
                  setAppDisplayNameDraft("");
                  void handleSaveAppDisplayName("");
                }}
                flexShrink={0}
              >
                恢复默认
              </LiquidGlassButton>
            </HStack>
          </VStack>
        </LiquidGlassCard>
      </Box>

      {/* ── 自定义程序右键菜单（托盘图标右键菜单）── */}
      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          自定义程序右键菜单
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm" minW={0}>
          <VStack spacing={3} align="stretch">
            <Text fontSize="xs" color={subLabelColor}>
              右键点击托盘里的程序图标时弹出的菜单。勾选要显示的内容；「打开主界面」「退出」默认必须显示，可改显示名字。
            </Text>

            {/* 打开主界面（默认必选，可改名） */}
            <HStack spacing={2.5} align="center">
              <ThemeSwitch size="sm" isChecked isDisabled flexShrink={0} />
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  打开主界面
                  <Text as="span" fontSize="10px" color={subLabelColor} fontWeight="normal" ml={1}>
                    （默认必选）
                  </Text>
                </Text>
              </Box>
              <Input
                size="xs"
                w="136px"
                maxLength={24}
                value={openLabelDraft}
                onFocus={() => setOpenLabelFocused(true)}
                onChange={(e) => setOpenLabelDraft(e.target.value)}
                onBlur={(e) => {
                  setOpenLabelFocused(false);
                  const v = e.target.value.replace(/\s+/g, " ").trim().slice(0, 24) || "打开主界面";
                  setOpenLabelDraft(v);
                  if (v !== trayMenuCfg.openLabel) setTrayMenuCfg({ openLabel: v });
                }}
                borderRadius="md"
                fontSize="xs"
                bg={cmv("white", "#1a1a1a")}
                borderColor={cardBorder}
                placeholder="打开主界面"
                flexShrink={0}
              />
            </HStack>

            {/* 退出（默认必选，可改名） */}
            <HStack spacing={2.5} align="center">
              <ThemeSwitch size="sm" isChecked isDisabled flexShrink={0} />
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  退出
                  <Text as="span" fontSize="10px" color={subLabelColor} fontWeight="normal" ml={1}>
                    （默认必选）
                  </Text>
                </Text>
              </Box>
              <Input
                size="xs"
                w="136px"
                maxLength={24}
                value={exitLabelDraft}
                onFocus={() => setExitLabelFocused(true)}
                onChange={(e) => setExitLabelDraft(e.target.value)}
                onBlur={(e) => {
                  setExitLabelFocused(false);
                  const v = e.target.value.replace(/\s+/g, " ").trim().slice(0, 24) || "退出";
                  setExitLabelDraft(v);
                  if (v !== trayMenuCfg.exitLabel) setTrayMenuCfg({ exitLabel: v });
                }}
                borderRadius="md"
                fontSize="xs"
                bg={cmv("white", "#1a1a1a")}
                borderColor={cardBorder}
                placeholder="退出"
                flexShrink={0}
              />
            </HStack>

            <Divider borderColor={cardBorder} />

            {/* 展示收藏内容 */}
            <HStack justify="space-between" spacing={3}>
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  展示收藏内容
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  只展示收藏的前 {TRAY_MENU_GROUP_LIMIT} 个（按程序列表默认顺序）
                </Text>
              </Box>
              <ThemeSwitch
                size="md"
                flexShrink={0}
                isChecked={trayMenuCfg.showFavorites}
                onChange={() => setTrayMenuCfg({ showFavorites: !trayMenuCfg.showFavorites })}
              />
            </HStack>

            {/* 展示最近使用 */}
            <HStack justify="space-between" spacing={3}>
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  展示最近使用
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  只展示最近使用的前 {TRAY_MENU_GROUP_LIMIT} 个程序
                </Text>
              </Box>
              <ThemeSwitch
                size="md"
                flexShrink={0}
                isChecked={trayMenuCfg.showRecent}
                onChange={() => setTrayMenuCfg({ showRecent: !trayMenuCfg.showRecent })}
              />
            </HStack>

            {/* 自定义程序入口 */}
            <HStack justify="space-between" spacing={3}>
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  自定义程序入口
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  从已经添加的程序里最多选 {TRAY_MENU_CUSTOM_LIMIT} 个，右键菜单里点一下直接打开；已选{" "}
                  {customMenuSelectedCount}/{TRAY_MENU_CUSTOM_LIMIT}
                </Text>
              </Box>
              <ThemeSwitch
                size="md"
                flexShrink={0}
                isChecked={trayMenuCfg.showCustom}
                onChange={() => setTrayMenuCfg({ showCustom: !trayMenuCfg.showCustom })}
              />
            </HStack>

            {trayMenuCfg.showCustom &&
              (menuPickItems.length === 0 ? (
                <Text fontSize="xs" color={subLabelColor}>
                  还没有添加过任何程序卡片：先去首页添加程序，再回来勾选。
                </Text>
              ) : (
                <VStack spacing={1.5} align="stretch" maxH="220px" overflowY="auto" pr={1}>
                  {menuPickItems.map((it) => {
                    const selectedIdx = trayMenuCfg.customItemIds.indexOf(it.id);
                    const checked = selectedIdx >= 0;
                    const full = !checked && customMenuSelectedCount >= TRAY_MENU_CUSTOM_LIMIT;
                    return (
                      <Box
                        key={it.id}
                        role="checkbox"
                        aria-checked={checked}
                        data-menu-pick-id={it.id}
                        display="flex"
                        alignItems="center"
                        gap={2}
                        px={2.5}
                        py={1.5}
                        borderRadius="md"
                        border="1px solid"
                        borderColor={checked ? getActiveColor() : cardBorder}
                        bg={
                          checked
                            ? hexToRgba(getActiveColor(), 0.10)
                            : cmv("rgba(0,0,0,0.03)", "rgba(255,255,255,0.04)")
                        }
                        cursor={full ? "not-allowed" : "pointer"}
                        opacity={full ? 0.5 : 1}
                        transition="all 0.18s ease"
                        _hover={full ? undefined : { borderColor: getActiveColor() }}
                        onClick={() => {
                          if (full) return;
                          toggleCustomMenuId(it.id);
                        }}
                      >
                        <Box
                          w="16px"
                          h="16px"
                          borderRadius="4px"
                          border="2px solid"
                          borderColor={checked ? getActiveColor() : subLabelColor}
                          bg={checked ? getActiveColor() : "transparent"}
                          display="flex"
                          alignItems="center"
                          justifyContent="center"
                          flexShrink={0}
                          transition="all 0.18s ease"
                        >
                          {checked && <LuCheck size={11} color="var(--z-on-accent)" />}
                        </Box>
                        <Box flex={1} minW={0}>
                          <Text fontSize="xs" color={labelColor} fontWeight="medium" noOfLines={1}>
                            {it.name}
                          </Text>
                          <Text fontSize="10px" color={subLabelColor} noOfLines={1}>
                            {it.pageName} / {it.tabName} · {it.path}
                          </Text>
                        </Box>
                        {checked && (
                          <Text fontSize="10px" color={getActiveColor()} fontWeight="bold" flexShrink={0}>
                            #{selectedIdx + 1}
                          </Text>
                        )}
                      </Box>
                    );
                  })}
                </VStack>
              ))}
          </VStack>
        </LiquidGlassCard>
      </Box>
    </>
  );
}

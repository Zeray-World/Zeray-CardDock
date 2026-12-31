import { homeControlStyle } from "@/hooks/use-theme-surface";
// 从 src/pages/HomePage.tsx 的 HomePage 拆分：首页小分页标签栏
import {
  Box,
  Text,
  HStack,
  VStack,
  Input,
  IconButton,
  Button,
  Tooltip,
  Flex,
  Spinner,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalHeader,
  ModalOverlay,
  useColorModeValue,
} from "@chakra-ui/react";
import { CheckCheck, ChevronRight, Heart, LayoutGrid, Plus, FolderPlus, Search, Sparkles, Stethoscope, Trash2, X, RefreshCw, ArrowUpDown, AlertTriangle, Grid2X2, Rows3, Play, Pause, SkipBack, SkipForward } from "lucide-react";
import {
  DEFAULT_TAB_ID,
  HOME_PAGE_ID,
  LAUNCHER_PREFS_CHANGED,
  LAUNCHER_DATA_RELOAD,
  LAUNCHER_PATHS_CHANGED,
  addIgnored,
  autoPageName,
  collectFavorites,
  createId,
  describeResourceKind,
  fileOpenModeLabel,
  findDuplicateItem,
  findItemOwner,
  isCompactPage,
  isCopiedItem,
  isExecutablePath,
  isLibraryPath,
  libraryPathsOfTabs,
  libraryPathsUsedElsewhere,
  loadLaunchers,
  loadPrefs,
  normalizeStoredPath,
  nextSort,
  patchItemAt,
  pushRecent,
  readPrefsSync,
  readRecentSync,
  removeRecentByIds,
  saveLaunchers,
  savePrefs,
  sortItems,
  humanAgo,
  viewerKindOf,
  type FavoriteEntry,
  type ItemOwner,
  type LauncherData,
  type LauncherItem,
  type LauncherPage,
  type LauncherPrefs,
  type LauncherTab,
  type RecentEntry,
  type TabSource,
} from "@/lib/launchers";
import { SortMenu } from "@/components/home/sort-menu";
import { LauncherIconView } from "@/components/home/launcher-icons";

export function HomeTabsBarSection(props: Record<string, any>) {
  const { activePage, activeTab, dragging, draggingTabId, dropOnTab, handleRefreshTab, handleSwitchTab, items, lastSync, patchTab, persist, refreshingTabId, reorderTabs, setDraggingTabId, setPageModal, setSortMenuOpen, sortMenuOpen, studio, t, tabs } = props;
  return (
    <>
<Box mt={5} flexShrink={0} overflow="hidden">
        <HStack
          spacing={2}
          overflowX="auto"
          pb={1}
          sx={{
            "&::-webkit-scrollbar": { height: "0px" },
            scrollbarWidth: "none",
          }}
        >
          {tabs.map((tab) => {
            const active = tab.id === activeTab?.id;
            return (
              <HStack
                key={tab.id}
                as="button"
                onClick={() => handleSwitchTab(tab.id)}
                onDoubleClick={() =>
                  activePage && setPageModal({ mode: "edit", scope: "small", page: activePage, tab })
                }
                // 拖着卡片放到这个标签上 = 搬到这个分页
                // 拖着标签放到这个标签上 = 换个顺序
                // ---- 标签自身拖拽排序（拖的不是卡片时才生效）----
                draggable={!dragging}
                data-drag-allowed="1"
                onDragStart={(e) => {
                  if (dragging) return;
                  setDraggingTabId(tab.id);
                  // Firefox 需要 setData 才会真的开始拖
                  try {
                    e.dataTransfer?.setData("text/plain", tab.id);
                  } catch {
                    /* 某些环境不给设，不影响 Chrome/WebView2 */
                  }
                }}
                onDragEnd={() => setDraggingTabId(null)}
                onDragOver={(e) => {
                  if (!draggingTabId) {
                    if (dragging) e.preventDefault();
                    return;
                  }
                  e.preventDefault();
                }}
                onDrop={(e) => {
                  if (draggingTabId && activePage) {
                    e.preventDefault();
                    e.stopPropagation();
                    const targetIndex = activePage.tabs.findIndex((t) => t.id === tab.id);
                    reorderTabs(draggingTabId, targetIndex);
                    setDraggingTabId(null);
                    return;
                  }
                  if (!dragging || !activePage) return;
                  e.preventDefault();
                  e.stopPropagation();
                  dropOnTab(activePage.id, tab.id);
                }}
                spacing={2}
                h="32px"
                pl={3}
                pr={active ? 2.5 : 3.5}
                flexShrink={0}
                borderRadius="full"
                {...homeControlStyle(t)}
                aria-current={active ? "page" : undefined}
                boxShadow="none"
                transition="all 0.22s ease"
                _focusVisible={{ outline: `2px solid ${t.accentBorder}`, outlineOffset: "2px" }}
                title={`${tab.name} · ${tab.items.length} 个 · 双击编辑分页`}
              >
                <LauncherIconView icon={tab.icon} size={14} />
                <Text fontSize="12.5px" fontWeight="medium" noOfLines={1} maxW="140px">
                  {tab.name}
                </Text>
                {active && (
                  <Text
                    as="span"
                    fontSize="10.5px"
                    px={1.5}
                    py="1px"
                    borderRadius="full"
                    bg={t.controlBgHover}
                    color={t.controlText}
                  >
                    {tab.items.length}
                  </Text>
                )}
              </HStack>
            );
          })}
        </HStack>

        {/* ---- 当前小分页的操作：刷新 / 排序 ----
            放在标签栏这一行的右端（用户要求「每一个分页的右上角也有刷新按钮」）。
            排序按钮也是同一个位置，理由一样：它是「当前这一页怎么显示」的设置。 */}
        <HStack spacing={1.5} justify="flex-end" mt={2} flexShrink={0}>
          {items.length>0&&<Button size="xs" h="26px" borderRadius="full" className="ds-action" variant="unstyled" onClick={()=>studio.show("plan",undefined,"page")} title="选择本页成员，配置启动顺序">组合启动</Button>}
          {activeTab?.source?.dir && (
            <Text fontSize="10.5px" color={t.cardTextMuted} mr={1} noOfLines={1}>
              {lastSync?.tabId === activeTab.id
                ? lastSync.text
                : humanAgo(activeTab.source.lastSyncAt)}
            </Text>
          )}
          <Button
            size="xs"
            h="26px"
            px={2.5}
            borderRadius="full"
            leftIcon={
              refreshingTabId === activeTab?.id ? (
                <Spinner size="xs" />
              ) : (
                <RefreshCw size={12} />
              )
            }
            bg={t.controlBg}
            color={t.controlText}
            fontSize="11.5px"
            fontWeight="normal"
            border="1px solid"
            borderColor={t.controlBorder}
            backdropFilter={t.backdropFilter}
            _hover={{ bg: t.controlBgHover, color: t.controlTextHover }}
            isDisabled={!activeTab || refreshingTabId === activeTab.id}
            onClick={() => {
              if (activeTab) void handleRefreshTab(activeTab);
            }}
            title={
              activeTab?.source?.dir
                ? `刷新「${activeTab.name}」：和目录 ${activeTab.source.dir} 对齐`
                : "刷新这个分页：检查失效路径、补图标、更新体积（没绑定目录时只做这些）"
            }
            data-refresh-btn="1"
          >
            刷新
          </Button>

          {/* 排序：一个按钮 + 弹出菜单（工具栏已经够挤了） */}
          <Box position="relative">
            <Button
              size="xs"
              h="26px"
              px={2.5}
              borderRadius="full"
              leftIcon={<ArrowUpDown size={12} />}
              bg={activeTab?.sort ? t.activeBg : t.controlBg}
              color={activeTab?.sort ? t.activeText : t.controlText}
              fontSize="11.5px"
              fontWeight="normal"
              border="1px solid"
              borderColor={activeTab?.sort ? t.activeBorder : t.controlBorder}
              backdropFilter={t.backdropFilter}
              _hover={{ bg: t.controlBgHover, color: t.controlTextHover }}
              isDisabled={!activeTab}
              onClick={() => setSortMenuOpen((v) => !v)}
              title="排序：按名字 / 大小 / 目录与文件"
              data-sort-btn="1"
            >
              排序
            </Button>

            {sortMenuOpen && activeTab && (
              <SortMenu
                current={activeTab.sort}
                onPick={(mode) => {
                  const nextSortValue = nextSort(activeTab.sort, mode);
                  setSortMenuOpen(false);
                  const next = patchTab(activeTab.id, (t) => ({
                    ...t,
                    sort: nextSortValue.mode === "default" ? undefined : nextSortValue,
                  }));
                  if (next) void persist(next);
                }}
                onClose={() => setSortMenuOpen(false)}
              />
            )}
          </Box>
        </HStack>
      </Box>
    </>
  );
}

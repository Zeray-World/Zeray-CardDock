// 从 src/pages/HomePage.tsx 的 HomePage 拆分：批量收藏或取消收藏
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

export function BulkFavoriteLogic(deps: Record<string, any>, arg0: any) {
  const { activePage, activeTab, data, persist, selectedIds, setSelectedIds, toast } = deps;
  const next = arg0;
if (!data || !activePage || !activeTab || !selectedIds.size) return;
    const ids = selectedIds;
    const nextData: LauncherData = {
      ...data,
      pages: data.pages.map((p) =>
        p.id !== activePage.id
          ? p
          : {
              ...p,
              tabs: p.tabs.map((t) =>
                t.id !== activeTab.id
                  ? t
                  : {
                      ...t,
                      items: t.items.map((it) =>
                        ids.has(it.id) ? { ...it, favorite: next ? true : undefined } : it
                      ),
                    }
              ),
            }
      ),
    };
    void persist(nextData);
    toast({
      title: next ? `已收藏 ${ids.size} 个` : `已取消收藏 ${ids.size} 个`,
      description: next ? "它们会出现在主页收藏区，原分页的卡片位置不变" : undefined,
      status: next ? "success" : "info",
      duration: 2400,
      isClosable: true,
    });
    setSelectedIds(new Set());
  
}

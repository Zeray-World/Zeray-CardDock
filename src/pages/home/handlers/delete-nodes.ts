// 从 src/pages/HomePage.tsx 的 HomePage 拆分：分页删除节点集合计算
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

export function DeleteNodesLogic(deps: Record<string, any>, ) {
  const { data, libraryCountOfPage, libraryCountOfTab } = deps;
if (!data) return [];
    return data.pages.map((p) => {
      const isHome = p.id === HOME_PAGE_ID;
      return {
        pageId: p.id,
        name: p.name,
        icon: p.icon,
        itemCount: p.tabs.reduce((n, t) => n + t.items.length, 0),
        libraryCount: libraryCountOfPage(p),
        deletable: !isHome,
        reason: isHome ? "主页不能删" : undefined,
        tabs: p.tabs.map((t) => ({
          tabId: t.id,
          name: t.name,
          icon: t.icon,
          itemCount: t.items.length,
          libraryCount: libraryCountOfTab(p, t),
          // 一个分页里至少留一个小分页，否则那页会变成没有标签的空壳
          deletable: p.tabs.length > 1,
          reason: p.tabs.length > 1 ? undefined : "最后一个",
        })),
      };
    });
  
}

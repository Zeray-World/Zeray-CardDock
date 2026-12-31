// 从 src/pages/HomePage.tsx 的 HomePage 拆分：体检异常项清理应用
import {virtual,caption,allCards,launchKey} from "../../../studio/model";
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
import {
  describeSync,
  hasSyncChanges,
  refreshTab,
  rememberDeletions,
  type SyncStats,
} from "@/lib/sync-engine";

export function ApplyHealthCleanupLogic(deps: Record<string, any>, arg0: any) {
  const { data, dataRef, persist, setData, setHealthOpen, setRecent, toast } = deps;
  const itemIds = arg0;
// ⚠️ 必须用最新数据（dataRef）而不是闭包里的 data：体检是慢操作（全量跑
    //    paths_exist），期间自动刷新可能已经把新卡片 / 删除记忆写进数据；
    //    拿旧快照展开会把那次刷新结果整体覆盖掉（和 refresh / patchTab 同一个坑）。
    const live = dataRef.current ?? data;
    if (!live || !itemIds.length) return;
    const idSet = new Set(itemIds);
    if(!window.confirm("仅移除 "+idSet.size+" 张卡片记录？文件、目录和图标都会保留，可从工作台的操作历史恢复。"))return;
    if(allCards(live).some(i=>idSet.has(i.id)&&i.locked)){toast({title:"包含锁定卡片，请先解锁",status:"warning"});return}
    const beforeHealthCleanup = live;
    const next: LauncherData = {
      ...live,
      pages: live.pages.map((p) => ({
        ...p,
        tabs: p.tabs.map((t) => {
          const keptItems = t.items.filter((it) => !idSet.has(it.id));
          if (keptItems.length === t.items.length) return { ...t, items: keptItems };
          // 体检删掉的自动卡片也要记「删除记忆」：不记的话下次刷新
          // 会把它们当「目录里有、卡片里没有」全部加回来（体检删完刷新又复活）。
          const deletedHere = t.items.filter((it) => idSet.has(it.id));
          return {
            ...t,
            items: keptItems,
            source: rememberDeletions(t.source, deletedHere),
          };
        }),
      })),
    };
    void persist(next).then((saved) => {
      setHealthOpen(false);
      if (!saved.ok) {
        // 写盘失败回滚内存，避免卡片已从界面消失却提示「删除没有完成」
        setData(beforeHealthCleanup);
        dataRef.current = beforeHealthCleanup;
        toast({
          title: "删除没有完成",
          description:
            `程序列表.json 写入失败（${saved.message || "原因未知"}），` +
            "为避免「卡片还在、文件已删」，本次没有动 library 里的副本。",
          status: "error",
          duration: 6000,
          isClosable: true,
        });
        return;
      }
      setRecent(removeRecentByIds(itemIds));
    });
  
}

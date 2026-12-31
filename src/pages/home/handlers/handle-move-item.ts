// 从 src/pages/HomePage.tsx 的 HomePage 拆分：移动卡片到指定分页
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
import { GREETING_STORE_KEY, LAUNCH_DEDUPE_MS, backupArchiveOf, getItemAtSafe, getTabItemsSafe, isDirectoryItem, planLibraryRemoval, rememberTabDeletion, replaceTabItems, splitEmojiBlock } from "../home-utils";

export function handleMoveItem(deps: Record<string, any>, arg0: any) {
  const { data, dataRef, moveTarget, persist, rememberSourceAfterMove, setMoveTarget, toast } = deps;
  const target = arg0;
if (!data || !moveTarget) return;
    // 移动弹窗开着期间自动刷新可能删卡/移位；按 itemId 重新定位，
    // 否则会把相邻的卡搬走（原卡不动）→ 出现重复/错位。
    const latest = dataRef.current ?? data;
    const freshOwner = findItemOwner(latest, moveTarget.item.id);
    if (!freshOwner) {
      setMoveTarget(null);
      toast({
        title: "卡片已经不在了",
        description: "这张卡片在移动前被删除或移动了，本次没有改动。",
        status: "warning",
        duration: 3600,
        isClosable: true,
      });
      return;
    }
    const item = getItemAtSafe(latest, freshOwner);
    if (!item) {
      setMoveTarget(null);
      return;
    }

    // 先在目标小分页里加一份，再把原位置那份删掉（同一个 patch 里做完，避免中途落盘出两张卡）
    const moved: LauncherItem = { ...item };
    const withoutItem = patchItemAt(latest, freshOwner, () => null);
    const withItem: LauncherData = {
      ...withoutItem,
      pages: withoutItem.pages.map((p) =>
        p.id !== target.pageId
          ? p
          : {
              ...p,
              tabs: p.tabs.map((t) =>
                t.id !== target.tabId ? t : { ...t, items: [...t.items, moved] }
              ),
            }
      ),
    };

    // ⚠️ 搬走的是自动卡片时，要给**原分页**记「删除记忆」。
    // 不记的话，原分页下次刷新会发现「目录里还有这个文件、但卡片里没有」
    // → 重新建一张加回来 → 同一文件出现两张卡，每次刷新继续积累。
    const finalData = rememberSourceAfterMove(withItem, freshOwner, item);

    void persist(finalData);
    setMoveTarget(null);
    toast({
      title: "已移动",
      description: `「${item.name}」已移到「${target.pageName} / ${target.tabName}」`,
      status: "success",
      duration: 2400,
      isClosable: true,
    });
  
}

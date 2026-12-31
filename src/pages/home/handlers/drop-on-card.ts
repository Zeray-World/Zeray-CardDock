// 从 src/pages/HomePage.tsx 的 HomePage 拆分：拖拽卡片到目标卡片排序与移动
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

export function DropOnCardLogic(deps: Record<string, any>, arg0: any) {
  const { activePage, activeTab, data, dragging, persist, rememberSourceAfterMove, setDragging, toast } = deps;
  const targetIndex = arg0;
if (!data || !dragging || !activePage || !activeTab) return;
    if (activeTab.sort && activeTab.sort.mode !== "default") {
      // 排序模式下画面由 sortItems 决定，拖拽原数组只会改写底层顺序而画面不动
      setDragging(null);
      toast({
        title: "当前排序下不能拖拽调序",
        description: "已开启按名字 / 大小 / 类型排序；切回「默认」排序后可手动拖拽调整顺序",
        status: "info",
        duration: 3200,
        isClosable: true,
      });
      return;
    }
    const from = dragging.owner;
    const sameTab = from.pageId === activePage.id && from.tabId === activeTab.id;

    if (sameTab && from.index === targetIndex) {
      setDragging(null);
      return;
    }

    const item = getItemAtSafe(data, from);
    if (!item) {
      setDragging(null);
      return;
    }

    // 先算出「去掉原卡片之后」的数组，再按目标下标插入
    // （否则同标签内向后拖动时下标会差一位）
    const sourceItems = getTabItemsSafe(data, from);
    const withoutSource = sourceItems.filter((_, i) => i !== from.index);

    let nextData: LauncherData;
    if (sameTab) {
      // ⚠️ 同标签内拖动时，目标下标要按「去掉自己之后」的数组修正：
      //   原数组 [A,B,C,D]，把 A(index 0) 拖到 C(index 2) 上
      //   去掉 A 后是 [B,C,D]，用户说的"C 的位置"在这个新数组里是 index 1
      //   （因为 C 从 2 变成了 1）。
      //   漏了这个 -1 就会「拖到 C 上却落在 C 后面」，手感明显不对。
      //   向后拖（from.index < targetIndex）时才需要减 1；向前拖不用。
      //   —— 本文件 reorderTabs() 里就是这么写的，卡片拖拽这条路径曾漏改。
      const corrected = from.index < targetIndex ? targetIndex - 1 : targetIndex;
      const insertAt = Math.max(0, Math.min(withoutSource.length, corrected));
      const reordered = [...withoutSource];
      reordered.splice(insertAt, 0, item);
      nextData = replaceTabItems(data, activePage.id, activeTab.id, reordered);
    } else {
      // 跨标签：原标签删掉一张，目标标签插入一张
      nextData = replaceTabItems(data, from.pageId, from.tabId, withoutSource);
      const destItems = getTabItemsSafe(nextData, {
        pageId: activePage.id,
        tabId: activeTab.id,
        index: 0,
      });
      const insertAt = Math.max(0, Math.min(destItems.length, targetIndex));
      const inserted = [...destItems];
      inserted.splice(insertAt, 0, item);
      nextData = replaceTabItems(nextData, activePage.id, activeTab.id, inserted);
      // 跨标签搬家：给原标签记删除记忆，否则刷新会把它加回原标签造成重复卡
      nextData = rememberSourceAfterMove(nextData, from, item);
    }

    void persist(nextData);
    setDragging(null);
  
}

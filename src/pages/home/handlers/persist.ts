// 从 src/pages/HomePage.tsx 的 HomePage 拆分：首页数据持久化写入与回滚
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

export function PersistLogic(deps: Record<string, any>, arg0: any) {
  const { dataHealthyRef, dataRef, setData, toast, writeChainRef } = deps;
  const next = arg0;
// 内存立刻更新：界面必须马上响应，不能等磁盘
      const previous=dataRef.current;
      dataRef.current=next;
      setData(next);

      if (!dataHealthyRef.current) {
        return Promise.resolve({
          ok: false,
          message: "程序列表.json 当前处于保护模式（文件损坏），本次改动只在内存里",
        });
      }

      // 排进写盘链：保证落盘顺序 == 调用顺序，后一次永远基于更完整的数据
      const task = writeChainRef.current
        .catch(() => undefined) // 前一次失败不能阻断后面所有写盘
        .then(async () => {
          const r = await saveLaunchers(next);
          if(r.ok && previous && previous.pages!==next.pages)window.dispatchEvent(new CustomEvent("studio-saved",{detail:{previous,next}}));
          if (!r.ok) {
            toast({
              title: "没能保存到文件",
              description:
                r.message || "程序列表.json 写入失败，改动只在本次运行有效",
              status: "warning",
              duration: 5000,
              isClosable: true,
            });
          }
          return r;
        });
      writeChainRef.current = task;
      return task;
    
}

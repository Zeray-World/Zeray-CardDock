// 从 src/pages/HomePage.tsx 的 HomePage 拆分：添加文件夹链接卡片
import {
  copyFolderToLibrary,
  copyProgramToLibrary,
  deleteLibraryPaths,
  extractProgramIcon,
  getPathInfo,
  isAdmin,
  launchProgram,
  libraryUrl,
  listEntryCandidates,
  openFolder,
  pickFolder,
  pickProgramFile,
  restartAsAdmin,
  revealInFolder,
  backupPath,
  checkPathsExist,
  getSystemUsername,
  type EntryCandidate,
} from "@/lib/native-bridge";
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

export async function HandleAddFolderLinkLogic(deps: Record<string, any>, ) {
  const { addBusyRef, addItem, addProgress, copying, data, toast } = deps;
if (!data || copying || addBusyRef.current) return;
    addBusyRef.current = true;
    try {
      const picked = await pickFolder();
      if (!picked.ok) return;
      if (!addProgress.start()) {
        toast({ title: "已有添加 / 导入任务正在进行", description: "请等当前任务完成或在灵动岛取消后再试", status: "info", duration: 3000, isClosable: true });
        return;
      }
      addItem(
        {
          id: createId("item"),
          name: picked.name || "文件夹",
          path: picked.path,
          kind: "file",
          isDir: true,
          icon: "preset:folder",
        },
        `「${picked.name}」已添加（引用原位置，不占空间；原文件夹挪走就失效了）`
      );
      addProgress.update(100, picked.name || "文件夹");
      addProgress.finish(true);
    } finally {
      addBusyRef.current = false;
    }
  
}

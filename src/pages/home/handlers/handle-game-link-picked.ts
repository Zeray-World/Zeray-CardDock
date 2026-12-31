// 从 src/pages/HomePage.tsx 的 HomePage 拆分：游戏入口候选选定后建卡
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

export async function HandleGameLinkPickedLogic(deps: Record<string, any>, arg0: any) {
  const { addGameLinkCard, addItem, addProgress, gameLink, setGameLink, toast } = deps;
  const result = arg0;
const g = gameLink;
    setGameLink(null);
    if (!result || !g) return;

    if (result.kind === "folder") {
      // 「整个目录」：和「一整个文件夹 + 引用」一样，建文件夹卡
      if (!addProgress.start()) {
        toast({ title: "已有添加 / 导入任务正在进行", description: "请等当前任务完成或在灵动岛取消后再试", status: "info", duration: 3000, isClosable: true });
        return;
      }
      addItem(
        {
          id: createId("item"),
          name: g.name || "文件夹",
          path: g.dir,
          kind: "file",
          isDir: true,
          icon: "preset:folder",
        },
        `「${g.name}」已添加（引用原位置，不占空间；原文件夹挪走就失效了）`
      );
      addProgress.update(100, g.name || "文件夹");
      addProgress.finish(true);
      return;
    }

    if (result.kind === "manual") {
      const picked = await pickProgramFile("any");
      if (!picked.ok) return;
      await addGameLinkCard(picked.path, picked.name);
      return;
    }

    // 列表里挑中的入口脚本
    await addGameLinkCard(result.entry.path, result.entry.name);
  
}

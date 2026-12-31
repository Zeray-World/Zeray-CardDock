// 从 src/pages/HomePage.tsx 的 HomePage 拆分：复制程序卡片或程序文件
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

export async function HandleCopyProgramLogic(deps: Record<string, any>, ) {
  const { addBusyRef, addItem, addProgress, copying, data, prefs, setCopying, toast } = deps;
if (!data || copying || addBusyRef.current) return;
    addBusyRef.current = true;
    setCopying(true);
    try {
      const picked = await pickProgramFile("program");
      if (!picked.ok) return;
      if (!addProgress.start()) {
        toast({ title: "已有添加 / 导入任务正在进行", description: "请等当前任务完成或在灵动岛取消后再试", status: "info", duration: 3000, isClosable: true });
        return;
      }
      const copied = await copyProgramToLibrary(picked.path);
      if (!copied.ok) {
        addProgress.finish(false, copied.message || "复制失败");
        toast({
          title: "复制失败",
          description: copied.message,
          status: "error",
          duration: 4200,
          isClosable: true,
        });
        return;
      }

      const isProgram = isExecutablePath(picked.path);
      const relPath = copied.rel || copied.path;

      // 大图标：程序从 exe 里抽；图片可以直接拿副本自己当图标
      let icon: string | undefined;
      if (isProgram) {
        const ic = await extractProgramIcon(copied.path);
        icon = ic.ok ? ic.url : undefined;
      } else if (viewerKindOf(picked.path) === "image") {
        const u = await libraryUrl(relPath);
        if (u.ok) icon = u.url;
      }

      // 复制进来的本来是快捷方式时，后端已经把它展开成真身再复制了 ——
      // 必须在提示里说清楚，否则用户会以为"我复制的是一张快捷方式，怎么变成 exe 了"。
      const expandedNote = copied.expandedFrom
        ? `（原「${copied.expandedFrom.split(/[\\/]/).pop()}」是快捷方式，已展开成真正指向的程序「${copied.name}」）`
        : "";

      addItem(
        {
          id: createId("item"),
          name: picked.name,
          // 相对路径：整个文件夹拷到别的电脑也还能打开
          path: relPath,
          icon,
          kind: isProgram ? "program" : "file",
          copied: true,
          originalPath: picked.path,
        },
        isProgram
          ? `「${picked.name}」已复制进程序目录${expandedNote}，原文件可以删了`
          : `「${picked.name}」是${describeResourceKind(picked.path)}，已复制进程序目录${expandedNote}。` +
            `点开时用「${fileOpenModeLabel(prefs.fileOpenMode)}」打开` +
            `（可在 设置 → 高级 → 程序启动器 里切换成系统默认 / 内置查看器）`
      );
      addProgress.finish(true);
    } finally {
      setCopying(false);
      addBusyRef.current = false;
    }
  
}

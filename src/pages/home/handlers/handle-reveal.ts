// 从 src/pages/HomePage.tsx 的 HomePage 拆分：在资源管理器中定位卡片文件
import {virtual,caption,allCards,launchKey} from "../../../studio/model";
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
import { flog, flogAsync } from "@/lib/debug-log";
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

export async function handleReveal(deps: Record<string, any>, arg0: any) {
  const { lastRevealRef, studio, toast } = deps;
  const item = arg0;
if(virtual(item)){studio.show("edit",item);return}
    // 双击去重：和卡片主体同一个道理 —— 双击路径行会开两个资源管理器窗口。
    // 用独立的 ref，避免「点卡片启动」和「点路径定位」互相误拦（两个不同动作）。
    const now = Date.now();
    const revealKey = normalizeStoredPath(item.containerPath || item.path);
    if (
      lastRevealRef.current.key === revealKey &&
      now - lastRevealRef.current.at < LAUNCH_DEDUPE_MS
    ) {
      flog("card:reveal-deduped", {
        name: item.name,
        target: revealKey,
        sinceMs: now - lastRevealRef.current.at,
      });
      return;
    }
    lastRevealRef.current = { key: revealKey, at: now };

    // ⭐ 复制目录 + 选了入口的卡片：点路径行要打开**副本根目录**，不是入口所在子目录。
    //    用户原话：「下面的路径点击之后就会打开，副本复制的那一整个目录里面的根目录」。
    //    例：path=library\游戏A\bin\game.exe，containerPath=library\游戏A
    if (item.containerPath && isLibraryPath(item.containerPath)) {
      flog("card:reveal", {
        name: item.name,
        target: item.containerPath,
        reason: "containerPath（副本根目录）",
      });
      const r = await openFolder(item.containerPath);
      if (!r.ok) {
        toast({
          title: "打不开这个目录",
          description: r.message,
          status: "error",
          duration: 3500,
          isClosable: true,
        });
      } else if (r.degraded) {
        toast({
          title: "这个目录已经不存在了",
          description: r.message,
          status: "warning",
          duration: 4800,
          isClosable: true,
        });
      }
      return;
    }

    flog("card:reveal", {
      name: item.name,
      target: item.path,
      reason: isDirectoryItem(item) ? "目录卡 → openFolder" : "文件卡 → revealInFolder",
    });

    // 目录卡：用户要的是"进去"，不是"在父目录里选中它"
    if (isDirectoryItem(item)) {
      const r = await openFolder(item.path);
      if (!r.ok) {
        toast({
          title: "打不开这个目录",
          description: r.message,
          status: "error",
          duration: 3500,
          isClosable: true,
        });
      } else if (r.degraded) {
        toast({
          title: "这个目录已经不存在了",
          description: r.message,
          status: "warning",
          duration: 4800,
          isClosable: true,
        });
      }
      return;
    }

    // 文件 / 程序卡：停在所在目录并选中它（这才是 reveal 的正确语义）
    const r = await revealInFolder(item.path);
    if (!r.ok) {
      toast({
        title: "打不开文件夹",
        description: r.message,
        status: "error",
        duration: 3500,
        isClosable: true,
      });
    } else if (r.degraded) {
      toast({
        title: "这个文件已经不存在了",
        description: r.message,
        status: "warning",
        duration: 4800,
        isClosable: true,
      });
    }
  
}

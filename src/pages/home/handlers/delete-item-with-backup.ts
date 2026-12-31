// 从 src/pages/HomePage.tsx 的 HomePage 拆分：带备份与同步删除记录的单卡删除
import {quiet,studioCall,collectMeta,options,record,runPlan,cancelPlan,openOne} from "../../../studio/runtime";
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
import { GREETING_STORE_KEY, LAUNCH_DEDUPE_MS, backupArchiveOf, getItemAtSafe, getTabItemsSafe, isDirectoryItem, planLibraryRemoval, rememberTabDeletion, replaceTabItems, splitEmojiBlock } from "../home-utils";

export async function deleteItemWithBackup(deps: Record<string, any>, arg0: any, arg1: any) {
  const { data, dataRef, persist, prefs, setData, setPendingDelete, setRecent, toast } = deps;
  const item = arg0;
  const owner = arg1;
if(item.locked)return;
    if (!data) return;

    // ── 1) 先落盘，确认列表真的改成了，再动磁盘 ──
    //
    // ⚠️⚠️ 顺序不能反（这是本文件第 4 处踩同一个坑）：
    //    以前是「先 backupPath 把副本移走 → 再 persist，且不看 ok」。
    //    于是两种情况下都会留下不可恢复的错位：
    //      · 写盘失败（磁盘满 / 文件被占用）：卡片还在 JSON 里，副本已经进 backups，
    //        重启后这张卡指向一个空路径；而且只读保护模式下 persist 是**必定失败**的，
    //        等于「承诺了不保存，却把用户文件搬走了」。
    //      · 保护模式（程序列表.json 损坏）：横幅明写「本次改动不会保存」，
    //        结果用户的副本还是被移走 —— 直接违反只读语义。
    //    删分页（handleDeletePage）、批量删（handleDeleteSelected）、体检清理
    //    三处都已经是「先落盘再动磁盘」，只有这里漏了。
    //
    // 两步都不能少，别为了省事合并掉：
    //   a) patchItemAt(..., () => null) —— **真的把这张卡从 items 里删掉**
    //   b) rememberTabDeletion —— 把路径记进 source.ignored，否则刷新会加回来
    //
    // 曾经在加「删除记忆」时把 a) 换成只做 b)，结果：点删除后提示「已删除」、
    // 卡片却还在列表里，而且因为记了 ignored，刷新也不会再清理它 ——
    // 用户表现为"删除功能坏了，卡永远删不掉"（两个独立测试都复现到）。
    // 用最新数据做基底：等待落盘的间隙里自动刷新可能已改过数据，闭包里的 data 是旧快照
    const beforeDelete = dataRef.current ?? data;
    const withoutItem = patchItemAt(beforeDelete, owner, () => null);
    const nextWithMemory = rememberTabDeletion(withoutItem, owner, [item]);
    const saved = await persist(nextWithMemory);
    if (!saved.ok) {
      // persist 已先更新内存；写盘失败要回滚，否则卡片从界面消失但提示「没有删除」
      setData(beforeDelete);
      dataRef.current = beforeDelete;
      setPendingDelete(null);
      toast({
        title: "卡片没有删除",
        description:
          `程序列表.json 写入失败（${saved.message || "原因未知"}）。` +
          "为避免「卡片还在、文件已被移走」，本次没有动 library 里的副本。",
        status: "error",
        duration: 6000,
        isClosable: true,
      });
      return;
    }

    // 保留自定义图标，供回收站和备份恢复。
    // 删掉的卡片也要从「最近使用」缓存里清掉，别留死链
    setRecent(removeRecentByIds([item.id]));

    // ── 2) 列表已经落盘，这才处理磁盘上的副本 ──
    let backupNote = "";
    if (isLibraryPath(item.path)) {
      // ⚠️ 用**删除后**的数据判断引用，并且处理「整份副本」而不是入口文件：
      //    「复制目录」的卡片 path 是 library\游戏\bin\game.exe，
      //    只备份这个 exe 会把 dll / 素材留在 library，还原等于没还原。
      const target = planLibraryRemoval(nextWithMemory, item);
      if (!target) {
        backupNote = "，副本仍被别的卡片使用，已保留";
      } else if (prefs.autoBackup) {
        const b = await backupPath(target, "delete", item.name, {
          cards:collectMeta(beforeDelete,target),
          archive: backupArchiveOf(prefs),
        });
        const packed = b.archive ? `压缩为 ${b.archiveFormat} 后` : "";
        if (b.ok) backupNote = `，副本已${packed}移到备份（${b.name}，可在 设置 → 高级 → 备份 还原）`;
        else if (b.message) backupNote = `，副本没备份成功：${b.message}`;
      } else {
        // 关掉自动备份 = 用户明确要求直接删，不能又把副本静默留在 library
        // （以前这里只提示"需要手动清理"，实际上没有任何界面能清，等于攒垃圾）
        const r = await deleteLibraryPaths([target]);
        backupNote = r.ok ? "，副本已永久删除" : `，副本没删掉：${r.message}`;
      }
    }

    setPendingDelete(null);
    toast({
      title: "已删除",
      description: `「${item.name}」${backupNote}`,
      duration: 3200,
      isClosable: true,
    });
  
}

// 从 src/pages/HomePage.tsx 的 HomePage 拆分：批量删除勾选卡片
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
import {
  describeSync,
  hasSyncChanges,
  refreshTab,
  rememberDeletions,
  type SyncStats,
} from "@/lib/sync-engine";
import { GREETING_STORE_KEY, LAUNCH_DEDUPE_MS, backupArchiveOf, getItemAtSafe, getTabItemsSafe, isDirectoryItem, planLibraryRemoval, rememberTabDeletion, replaceTabItems, splitEmojiBlock } from "../home-utils";

export function handleDeleteSelected(deps: Record<string, any>, ) {
  const { activeTab, data, dataRef, patchTab, persist, prefs, selectedIds, selectedItems, setBulkConfirm, setData, setPendingDelete, setRecent, setSelectedIds, toast } = deps;
if(selectedItems.some(i=>i.locked)){setBulkConfirm(false);toast({title:"包含锁定卡片，请先解锁",status:"warning"});return}
    // ⚠️ 早退也要关弹窗：切分页会清空 selectedIds（见上面那个 useEffect），
    //    此时用户再点确认框里的「删除选中」，以前会直接 return 而不关弹窗 ——
    //    标题变成「删除选中的 0 个？」，点确认毫无反应，看起来像程序卡死。
    if (!data || !activeTab || !selectedIds.size) {
      setBulkConfirm(false);
      setPendingDelete(null);
      toast({
        title: "选择已失效",
        description: "切换过页面或标签，之前勾选的卡片已取消。请重新勾选后再删除。",
        status: "info",
        duration: 3200,
        isClosable: true,
      });
      return;
    }
    const count = selectedItems.length;
    const removed = selectedItems;
    const beforeBulkDelete = dataRef.current ?? data;
    const next = patchTab(activeTab.id, (tab) => ({
      ...tab,
      items: tab.items.filter((it) => !selectedIds.has(it.id)),
      // 批量删的「删除记忆」：否则下次刷新它们会从源目录里被加回来
      source: rememberDeletions(
        tab.source,
        tab.items.filter((it) => selectedIds.has(it.id))
      ),
    }));
    setSelectedIds(new Set());
    // ⚠️ 必须关的是 `bulkConfirm`（批量确认框的状态），不是 `pendingDelete`。
    //    这里曾经写成 `setPendingDelete(null)`（单张删除对话框的状态）——
    //    批量删完数据是对的，但确认框**不关闭**，标题从「删除选中的 2 个？」
    //    变成「删除选中的 0 个？」继续盖在界面上；它是一层模态遮罩，
    //    用户点不到下面任何卡片，看起来像「程序卡死」。
    setBulkConfirm(false);
    setPendingDelete(null);

    // 批量删也要处理 library 副本：以前只删记录，副本永远留在 library 里当孤儿
    // （既没人引用，界面也看不到，只能手动翻目录找）—— 和单张删除的行为对不上。
    void (async () => {
      if (!next) return;
      // 先确认列表真的写进去了，再动磁盘。写盘失败时删副本会造成
      // 「卡片还在、文件没了」，是最坏的一种不一致。
      const saved = await persist(next);
      if (!saved.ok) {
        // 写盘失败回滚内存：不能界面卡片已经消失、提示却说「删除没有完成」
        setData(beforeBulkDelete);
        dataRef.current = beforeBulkDelete;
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

      // 删掉的卡片也要从「最近使用」缓存里清掉，别留死链
      setRecent(removeRecentByIds(removed.map((it) => it.id)));

      let backedUp = 0;
      let removedCopies = 0;
      let kept = 0;
      // 同一份副本（整个项目目录）只处理一次：同批删了项目里的多张卡时，
      // 第一次已经把它整体备份/删掉了，后面的卡不能再报"备份失败"。
      const handled: string[] = [];
      // ⚠️ 判断「还有没有别的卡在用」必须基于**删除之后**的数据。
      //    以前用删除前的 `data`：同批被删的另一张卡仍被算作"还在使用"，
      //    于是副本既不备份也不删，还提示用户"仍被别的卡片使用，已保留"——
      //    而那张"别的卡片"刚刚也被删了，用户回头找不到任何引用者。
      for (const it of removed) {
        if (!isLibraryPath(it.path)) continue;
        // 删除后还找得到 → 说明这张卡其实没被删掉，跳过
        if (findItemOwner(next, it.id)) continue;
        // 处理整份副本（复制目录进来的卡片只删入口会留下半套文件）
        const target = planLibraryRemoval(next, it);
        if (!target) {
          kept += 1;
          continue;
        }
        const key = normalizeStoredPath(target);
        if (
          handled.some(
            (h) => key === h || key.startsWith(`${h}/`) || h.startsWith(`${key}/`)
          )
        ) {
          continue;
        }
        if (prefs.autoBackup) {
          const b = await backupPath(target, "delete", it.name, {
            cards:collectMeta(beforeBulkDelete,target),
          archive: backupArchiveOf(prefs),
          });
          if (b.ok) {
            backedUp += 1;
            handled.push(key);
          }
        } else {
          const r = await deleteLibraryPaths([target]);
          if (r.ok) {
            removedCopies += 1;
            handled.push(key);
          }
        }
      }
      const bits: string[] = [];
      if (backedUp > 0) bits.push(`${backedUp} 个副本已移到备份（可还原）`);
      if (removedCopies > 0) bits.push(`${removedCopies} 个副本已永久删除`);
      if (kept > 0) bits.push(`${kept} 个副本仍被别的卡片使用，已保留`);
      toast({
        title: `已删除 ${count} 个`,
        description: `列表记录已移除${bits.length ? "，" + bits.join("，") : ""}`,
        duration: bits.length ? 4200 : 3200,
        isClosable: true,
      });
    })();
  
}

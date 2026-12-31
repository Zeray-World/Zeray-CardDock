// 从 src/pages/HomePage.tsx 的 HomePage 拆分：消费批量队列与待入库卡片队列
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
  MAX_BATCH_TASKS,
  MAX_QUEUE_SIZE,
  PENDING_CARDS_READY,
  loadBatchQueue,
  loadPendingCards,
  pendingCardKey,
  removePendingCards,
  makeBatchTask,
  saveBatchQueue,
} from "@/lib/batch-queue";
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

export async function consumePendingCards(deps: Record<string, any>, ) {
  const { activePage, activeTab, consumingRef, data, dataRef, patchTab, persist, toast } = deps;
if (!data || !activePage || !activeTab) return;
    if (consumingRef.current) return;
    consumingRef.current = true;
    try {
      const targetTabId = activeTab.id;
      const targetPageId = activePage.id;
      // 已处理过的 key：防止「移除写回失败」等场景把同一批无限重试；
      // 消费期间新 push 进来的其它批次 key 不在其中，会在后续轮次继续消费、绝不丢批次。
      const handledKeys = new Set<string>();
      const builtNames: string[] = [];
      let totalBuilt = 0;

      for (let round = 0; round < 20; round++) {
        const pending = (await loadPendingCards()).filter(
          (p) => !handledKeys.has(pendingCardKey(p))
        );
        if (!pending.length) break;

        flog("card:consume-pending", { count: pending.length });

        // 用最新的 data 做去重判断（不能用闭包里那份，可能是旧的）
        const latest = dataRef.current ?? data;

        // 逐张准备（抽图标是异步的，不能放 map 里）
        const built: LauncherItem[] = [];
        for (const p of pending) {
          handledKeys.add(pendingCardKey(p));
          // 去重：同一个副本路径已经有卡了就不再建（重复执行 / 用户手动加过）
          const exists = latest.pages.some((pg) =>
            pg.tabs.some((tb) =>
              tb.items.some(
                (it) =>
                  normalizeStoredPath(it.path) === normalizeStoredPath(p.path) &&
                  normalizeStoredPath(it.originalPath ?? "") ===
                    normalizeStoredPath(p.originalPath)
              )
            )
          );
          if (exists) continue;

          let icon: string | undefined;
          if (p.isDir) {
            icon = "preset:folder";
          } else if (p.entryAbsPath) {
            const ic = await extractProgramIcon(p.entryAbsPath);
            icon = ic.ok ? ic.url : undefined;
          }

          built.push({
            id: createId("item"),
            name: p.name,
            path: p.path,
            icon,
            kind: p.isDir ? "file" : isExecutablePath(p.path) ? "program" : "file",
            isDir: p.isDir ? true : undefined,
            copied: true,
            originalPath: p.originalPath,
            containerPath: p.containerRel,
          });
        }

        if (built.length) {
          const next = patchTab(
            targetTabId,
            (tab) => ({
              ...tab,
              items: [...tab.items, ...built],
            }),
            targetPageId
          );
          if (!next) {
            toast({
              title: "卡片没能建出来",
              description:
                "批量复制期间的当前分页已经变了，找不到该往哪个分页放卡片。" +
                "待建清单已保留，回首页后再试一次就会补上。",
              status: "warning",
              duration: 6000,
              isClosable: true,
            });
            break; // ← 失败保留本批待建清单，不执行按批移除
          }
          const saved = await persist(next);
          if (!saved.ok) {
            // 写盘失败：**绝不能**移除待建清单，否则副本已经在 library 里、卡片却没了
            toast({
              title: "卡片没能存进程序列表",
              description:
                `批量复制的 ${built.length} 张卡没写入成功（${saved.message || "原因未知"}）。` +
                "待建清单已保留，下次启动或再次复制时会重试。",
              status: "error",
              duration: 6000,
              isClosable: true,
            });
            break;
          }
          totalBuilt += built.length;
          builtNames.push(...built.map((b) => `「${b.name}」`));
        }
        // 只按 key 移除本批已消费的项（含原本已存在而跳过的项），绝不清空整库抹掉新批次
        await removePendingCards(pending);
      }

      if (totalBuilt > 0) {
        toast({
          title: `批量添加了 ${totalBuilt} 张卡片`,
          description: builtNames.join("、").slice(0, 80),
          status: "success",
          duration: 4600,
          isClosable: true,
        });
      }
    } catch (e) {
      flog("card:consume-pending-error", { error: String(e) });
    } finally {
      consumingRef.current = false;
    }
  
}

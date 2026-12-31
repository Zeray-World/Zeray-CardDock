// 从 src/pages/HomePage.tsx 的 HomePage 拆分：刷新当前分页同步状态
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
import {
  describeSync,
  hasSyncChanges,
  refreshTab,
  rememberDeletions,
  type SyncStats,
} from "@/lib/sync-engine";

export async function handleRefreshTab(deps: Record<string, any>, arg0: any, arg1: any) {
  const { activePage, data, dataRef, persist, prefs, refreshingRef, setLastSync, setRefreshingTabId, toast } = deps;
  const tab = arg0;
  const opts = arg1;
if (!data || refreshingRef.current.has(tab.id)) return;

      refreshingRef.current.add(tab.id);
      setRefreshingTabId(tab.id);
      /**
       * 刷新发起时所在的分页 id。
       *
       * ⚠️ 必须在这里锁一份，不能在 await 之后读 `activePage?.id`：
       *    刷新要扫几千个文件，几秒到几十秒；这期间用户完全可能用侧边栏切到
       *    别的分页。之后再读 activePage 拿到的就是**另一个分页**的 id，
       *    写盘时会把 A 的 items 搬到 B 上去。
       */
      const ownerPageId = activePage?.id ?? HOME_PAGE_ID;
      try {
        const stats: SyncStats = await refreshTab(tab, {
          iconRules: prefs.iconRules,
          // 不传 thumbSize：让 sync-engine 按当前 DPI 自动决定（高缩放下更清晰）
        });

        // 出错（源目录没了）要明确告诉用户，别装作刷新成功
        if (stats.error) {
          if (!opts.silent) {
            toast({
              title: "刷新失败",
              description: stats.error,
              status: "warning",
              duration: 4600,
              isClosable: true,
            });
          }
          setLastSync({ tabId: tab.id, text: stats.error, at: Date.now() });
          return;
        }

        // 没有变化就不写盘（减少磁盘写入，也避免无意义的数据变更事件）
        //
        // ⚠️ 以前这里还要求 `stats.source.lastSyncAt === tab.source.lastSyncAt`，
        //    但 syncTabWithSource 每次返回的 lastSyncAt 都是**当前时间**，
        //    这个条件恒为假 → 短路永远失效 → 绑定源目录的分页每 5 分钟
        //    （默认间隔）就把整份 程序列表.json 重写一遍，同时还 dispatch 事件
        //    让侧边栏整体重画。几千张卡时是持续的磁盘写 + 无谓重渲染，
        //    并且正好放大了「写到一半掉电」的窗口。
        //    只按「有没有实际变化」判断才是对的。
        //
        // ⚠️ 但**不能连时间戳一起不写**（这是上一版矫枉过正引入的回归）：
        //    「上次刷新：x 分钟前」这个显示读的就是 source.lastSyncAt，
        //    如果内容没变化就整段 return，磁盘上的时间戳会永远停在导入那一刻，
        //    界面长期显示「很久没刷新 / 从未刷新」，而自动同步其实一直在跑 ——
        //    用户会误判同步坏了，去关掉重开自动刷新。
        //    所以这里仍然写盘，但只更新 source.lastSyncAt，items 一个字节不动。
        if (!hasSyncChanges(stats)) {
          const latest = dataRef.current ?? data;
          const stamp = Date.now();
          const touched: LauncherData = {
            ...latest,
            pages: latest.pages.map((p) =>
              p.id !== ownerPageId
                ? p
                : {
                    ...p,
                    tabs: p.tabs.map((t) =>
                      t.id === tab.id && t.source
                        ? { ...t, source: { ...t.source, lastSyncAt: stamp } }
                        : t
                    ),
                  }
            ),
          };
          await persist(touched);
          setLastSync({ tabId: tab.id, text: "没有变化", at: stamp });
          return;
        }

        // 写盘
        //
        // ⚠️ 必须基于**最新**的 data 重建，不能用闭包里那份（踩过的真 Bug）：
        //    refreshTab 是个慢操作（扫几千个文件 + 补几百张缩略图，实测几秒到几十秒）。
        //    await 期间用户在别的分页收藏/改名/删卡，persist 已经把 data 换成新对象；
        //    但在飞的这次调用手里还是**发起刷新那一刻**的旧快照，
        //    这里如果用 patchTab（内部从闭包 data 展开）→ 把用户这几秒的改动作废，
        //    界面和 程序列表.json 一起回到刷新前，还没有任何提示。
        //
        //    修法：用 dataRef.current（实时镜像）当基底。
        //    但注意 stats.items 是**按刷新开始时的快照**算出来的，
        //    如果这期间同一个小分页被用户改过，还是要以用户的新改动为准 ——
        //    所以再加一层：只在「这个小分页的 items 引用没变过」时才套用 stats.items。
        //
        //    分页 id 必须用上面锁下来的 ownerPageId，不能重新读 activePage?.id ——
        //    用户可能已经切走了，那样会把 A 的 items 写到 B 上去。
        const latest = dataRef.current ?? data;
        const latestTab = latest.pages
          .find((p) => p.id === ownerPageId)
          ?.tabs.find((t) => t.id === tab.id);
        const tabChangedDuringRefresh = latestTab ? latestTab !== tab : false;

        const next: LauncherData = {
          ...latest,
          pages: latest.pages.map((p) =>
            p.id !== ownerPageId
              ? p
              : {
                  ...p,
                  tabs: p.tabs.map((t) => {
                    if (t.id !== tab.id) return t;
                    if (tabChangedDuringRefresh) {
                      // 刷新期间这个分页被改过：items 保留用户改后的版本，source 也不能用
                      // 刷新开始时的旧快照覆盖（否则期间写进 ignored 的删除记忆 / 换源会被回滚）；
                      // 只把 lastSyncAt 更新成这次刷新时间。
                      if (!stats.source) return t;
                      if (!t.source) return { ...t, source: stats.source };
                      return {
                        ...t,
                        source: {
                          ...t.source,
                          lastSyncAt: stats.source.lastSyncAt ?? t.source.lastSyncAt,
                        },
                      };
                    }
                    return {
                      ...t,
                      items: stats.items,
                      source: stats.source ?? t.source,
                    };
                  }),
                }
          ),
        };
        if (tabChangedDuringRefresh) {
          flog("refresh:skipped-items", {
            tab: tab.id,
            reason: "刷新期间用户改过这个分页，保留用户改动",
          });
        }
        await persist(next);

        const text = describeSync(stats);
        setLastSync({ tabId: tab.id, text, at: Date.now() });

        // 自动刷新（silent）时只有真的加了/删了东西才提示，否则太吵
        const worthTelling =
          !opts.silent ||
          (!tabChangedDuringRefresh &&
            (stats.added > 0 || stats.removed > 0 || stats.updated > 0));
        if (worthTelling) {
          // ⚠️ 刷新期间用户改过这个分页时，stats.items 被丢弃了（这是对的），
          //    但描述文案仍按 stats 说「新增 3 · 移除 1」—— 用户看着界面
          //    一张新卡都没有，会直接判定「刷新坏了」。这里换成诚实的话术。
          toast({
            title: opts.silent ? "已自动刷新" : "已刷新",
            description: tabChangedDuringRefresh
              ? `「${tab.name}」刚被你改过，本次刷新没有套用扫描结果（只更新了同步时间）`
              : `「${tab.name}」${text}`,
            status: "success",
            duration: tabChangedDuringRefresh ? 3200 : 2400,
            isClosable: true,
          });
        }
      } catch (e) {
        if (!opts.silent) {
          toast({
            title: "刷新出错",
            description: String(e),
            status: "error",
            duration: 4600,
            isClosable: true,
          });
        }
      } finally {
        refreshingRef.current.delete(tab.id);
        setRefreshingTabId("");
      }
    
}

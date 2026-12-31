// 从 src/pages/HomePage.tsx 的 HomePage 拆分：复制外部程序到文件库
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

export async function handleCopyIntoLibrary(deps: Record<string, any>, arg0: any) {
  const { data, dataRef, menuState, persist, setCopying, setData, setMenuState, toast } = deps;
  const item = arg0;
if (!data || !menuState) return;
    setMenuState(null);

    if (item.copied) {
      toast({
        title: "已经在程序目录里了",
        description: `「${item.name}」指向的就是副本，不用再复制`,
        status: "info",
        duration: 2600,
        isClosable: true,
      });
      return;
    }

    const srcPath = item.path;
    if (!srcPath) {
      toast({ title: "这张卡没有路径", status: "error", duration: 3000, isClosable: true });
      return;
    }

    setCopying(true);
    try {
      // 目录卡整目录拷，文件卡拷单文件
      let newRel = "";
      if (item.isDir) {
        const r = await copyFolderToLibrary(srcPath);
        if (!r.ok || !r.rel) {
          toast({
            title: "复制失败",
            description: r.message || "没能把这个文件夹复制进程序目录",
            status: "error",
            duration: 4600,
            isClosable: true,
          });
          return;
        }
        newRel = r.rel;
      } else {
        const r = await copyProgramToLibrary(srcPath);
        if (!r.ok || !r.rel) {
          toast({
            title: "复制失败",
            description: r.message || "没能把这个文件复制进程序目录",
            status: "error",
            duration: 4600,
            isClosable: true,
          });
          return;
        }
        newRel = r.rel;
      }

      // 改卡片：path 指向副本，保留其它所有字段
      //
      // ⚠️ 必须**一次性**改完「卡片 path + source.ignored」，不能分两步
      //    （踩过的真 Bug，弹了成功提示但实际什么都没改）：
      //      const next = patchItemAt(data, owner, ...)      // 带着新 path
      //      const withIgnored = patchTab(owner.tabId, ...)  // ← 从 data 重新展开！
      //      finalData = withIgnored                          // ← 把 next 整个丢掉
      //    因为 patchTab 内部是 `{...data, pages: data.pages.map(...)}`，
      //    起点永远是**调用方闭包里的旧 data**，不可组合。第二步会把第一步
      //    改的 path 覆盖回去 —— 用户按提示删掉原文件，卡片立刻失效，
      //    而副本白拷一份躺在 library 里没人引用。
      //
      //    现在改成在 patchTab 内部同时做两件事，保证改的是同一份新对象。
      // ⚠️ 复制可能等几十秒，期间自动刷新可能删掉/移走这张卡。
      //    必须用最新数据按 item.id 重新定位：owner 是打开菜单时算的下标，
      //    过期后 patchTab 仍然会返回一份「看似成功」的新数据（它找不到目标
      //    只是原样返回，并不返回 null），以前这里 `if (!patched) return` 拦不住，
      //    结果弹「已复制进程序目录」但卡片实际没改，副本变成没人引用的孤儿。
      const latest = dataRef.current ?? data;
      const freshOwner = findItemOwner(latest, item.id);
      if (!freshOwner) {
        toast({
          title: "卡片已经不在了",
          description:
            `「${item.name}」在复制期间被删除或移动了，副本已复制进程序目录但没有卡片引用它。` +
            "可以重新添加一次，或到 library 里手动清理。",
          status: "warning",
          duration: 5200,
          isClosable: true,
        });
        return;
      }
      const patched = patchItemAt(latest, freshOwner, (it) => ({
        ...it,
        path: newRel,
        copied: true,
        originalPath: it.originalPath || srcPath,
      }));
      // 若这个分页绑了源目录，把原路径记进 ignored（否则下次刷新按旧路径再补一张）
      const pageOfPatched = patched.pages.find((p) => p.id === freshOwner.pageId);
      const tabOfPatched = pageOfPatched?.tabs.find((t) => t.id === freshOwner.tabId);
      const sourceForTab = tabOfPatched?.source;
      const finalData: LauncherData = sourceForTab?.dir
        ? {
            ...patched,
            pages: patched.pages.map((p) =>
              p.id !== freshOwner.pageId
                ? p
                : {
                    ...p,
                    tabs: p.tabs.map((t) =>
                      t.id !== freshOwner.tabId
                        ? t
                        : { ...t, source: addIgnored(sourceForTab, [srcPath]) }
                    ),
                  }
            ),
          }
        : patched;

      const saved = await persist(finalData);
      if (!saved.ok) {
        // 写盘失败回滚内存，卡片保持原样指向原位置
        setData(latest);
        dataRef.current = latest;
        toast({
          title: "复制结果没能保存",
          description:
            `「${item.name}」的副本已经复制进程序目录，但程序列表.json 写入失败` +
            `（${saved.message || "原因未知"}），卡片还指着原位置。请处理后再试。`,
          status: "error",
          duration: 6000,
          isClosable: true,
        });
        return;
      }
      toast({
        title: "已复制进程序目录",
        description:
          `「${item.name}」现在指向副本，原文件可以删了。` +
          `（刷新不会再改它 —— 它已经和原位置没关系了）`,
        status: "success",
        duration: 4200,
        isClosable: true,
      });
    } finally {
      setCopying(false);
    }
  
}

// 从 src/pages/HomePage.tsx 的 HomePage 拆分：打开程序卡片与启动去重处理
import {virtual,caption,allCards,launchKey} from "../../../studio/model";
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

export async function handleOpen(deps: Record<string, any>, arg0: any, arg1: any) {
  const { dataRef, lastLaunchRef, launchingId, missingPaths, prefs, runningPlan, setLaunchingId, setMissingPaths, setOpenFailure, setProgressName, setRecent, setViewerItem, studio, toast, virtualBusy } = deps;
  const item = arg0;
  const opts = arg1;
if(item.stack&&item.plan){studio.show("stack",item);return}
    /**
     * 双击去重（用户明确要求：「一秒内不管点击多少下只启动一遍」）。
     *
     * 用 ref 而不是 state：state 更新是异步的，两次点击落在同一批渲染之前时
     * 第二次读到的还是旧值，守卫等于没有（用户双击实测确实启动了两遍）。
     *
     * key 用「路径」而不是卡片 id：同一张卡双击要去重；
     * 但用户如果真去点另一张不同的卡，不该被误拦（那是两件不同的事）。
     * 目录卡和内置查看器也走这段 —— 双击打开两个资源管理器窗口同样是用户不想要的。
     *
     * ⚠️ 但有一个例外必须跳过（踩过的真 Bug）：
     *    「内置查看器 → 用系统程序打开」这条路，点图片卡时**已经记过一次时间戳**
     *    （打开查看器那一下），而查看器几乎瞬间弹出，用户紧接着点「用系统程序打开」
     *    间隔远小于 1 秒 → 被判定成双击重复 → 直接 return。
     *    界面上表现为：点了完全没反应（查看器还先被关掉了），
     *    只在调试日志里留一条 card:open-deduped。用户会判定"外部打开坏了"。
     */
    const now = Date.now();
    const dedupeKey = launchKey(item);
    if (!opts.skipDedupe) {
      if (
        lastLaunchRef.current.key === dedupeKey &&
        now - lastLaunchRef.current.at < LAUNCH_DEDUPE_MS
      ) {
        flog("card:open-deduped", {
          name: item.name,
          path: item.path,
          sinceMs: now - lastLaunchRef.current.at,
        });
        return;
      }
      lastLaunchRef.current = { key: dedupeKey, at: now };
    } else {
      // 跳过时也刷新时间戳，避免紧接着的第三次点击又被旧戳拦住
      lastLaunchRef.current = { key: dedupeKey, at: now };
    }

    if(virtual(item)){
      if(virtualBusy.current.has(item.id))return
      virtualBusy.current.add(item.id)
      try{
        if(item.plan){
          if(runningPlan.current)return
          runningPlan.current=true
          setProgressName(item.name)
          try{
            const details=await runPlan(item,()=>dataRef.current!,setProgressName)
            if(details.some(x=>x.startsWith("失败")))studio.show("result",item,details.join("\n"))
            else toast({title:item.name,description:details.join(" · ").slice(0,220),status:"info",duration:4200})
            if(!details.some(x=>x.startsWith("已启动")))return
          }finally{runningPlan.current=false;setProgressName("")}
        }else await openOne(item)
        if(!options.private)setRecent(pushRecent(item))
      }catch(e){toast({title:"启动失败",description:String(e),status:"error"})}
      finally{virtualBusy.current.delete(item.id)}
      return
    }
    // 同一个程序正在启动中（跨 1 秒窗口的慢启动）也不要重复发起
    if (launchingId === item.id) return;

    flog("card:open", {
      name: item.name,
      path: item.path,
      kind: item.kind,
      isDir: !!item.isDir,
      containerPath: item.containerPath ?? null,
      args: item.args ?? null,
      workDir: item.workDir ?? null,
      admin: !!item.admin,
    });

    // 路径失效：给一次明确的提示 + 直接的修复入口，不要点了没反应
    const pathKey = normalizeStoredPath(item.path);
    if (missingPaths.has(pathKey)) {
      // 失效集合是缓存：文件可能已被还原/放回原处（如从备份还原）。
      // 点击时再实测一次，确实恢复了就继续打开并同步消失描红。
      const recheck = await checkPathsExist([item.path]);
      const stillMissing =
        !recheck.ok ||
        !Array.isArray(recheck.missing) ||
        recheck.missing.some((p) => normalizeStoredPath(p) === pathKey);
      if (stillMissing) {
        toast({
          title: "这个路径已经失效了",
          description: `「${item.name}」指向的文件被移动或删除了。点卡片右上角 ⋮ →「重定向到新路径」重新指一下就行。`,
          status: "error",
          duration: 5200,
          isClosable: true,
        });
        return;
      }
      setMissingPaths((prev) => {
        if (!prev.has(pathKey)) return prev;
        const next = new Set(prev);
        next.delete(pathKey);
        return next;
      });
    }

    // 「整个目录」类型的卡片（path 没有扩展名、指向 library 里的目录）：
    // 目录不是文件，走启动/查看器都只会报"打不开"，正确行为是在资源管理器里打开它。
    //
    // ⚠️ 必须用 openFolder 而不是 revealInFolder：
    //   openFolder     → explorer <目录>       直接进入这个目录（这里要的）
    //   revealInFolder → explorer /select,     停在**父目录**并选中该目录（不是这里要的）
    // 用错的话会表现为「点 B 文件夹卡，打开的是 B 的父目录 A」——用户报过这个 bug。
    if (isDirectoryItem(item)) {
      setLaunchingId(item.id);
      try {
        const r = await openFolder(item.path);
        if (!r.ok) {
          toast({
            title: "打不开这个目录",
            description: r.message,
            status: "error",
            duration: 4000,
            isClosable: true,
          });
          return;
        }
        if (r.degraded) {
          // 目录已经不存在了，后端退化成了打开父目录。必须明确告诉用户，
          // 否则他只看到一个不相关的目录，完全不知道是卡片失效了。
          toast({
            title: "这个目录已经不存在了",
            description: r.message,
            status: "warning",
            duration: 4800,
            isClosable: true,
          });
          return;
        }
        record(item);if(!options.private)setRecent(pushRecent(item));
      } finally {
        setLaunchingId(null);
      }
      return;
    }

    if (item.kind === "file" && prefs.fileOpenMode === "internal") {
      // 只有 library 里的文件能被本地 HTTP 服务发出来；不在库里由查看器给出提示
      setViewerItem(item);
      record(item);if(!options.private)setRecent(pushRecent(item));
      return;
    }

    setLaunchingId(item.id);
    try {
      const r = await launchProgram(item.path, {
        args: item.args,
        workDir: item.workDir,
        admin: item.admin,
      });
      if (!r.ok) {
        // ⚠️ 打开失败**必须弹详情对话框**，不能只弹 toast。
        //
        // 真实场景（用户实测）：系统里 .jpg 的默认关联指向了一个已经不存在的
        // AppX 应用 → os.startfile 抛 `WinError 575 应用程序无法正常启动`。
        // 这种错误用户看不懂，需要**完整原文**发出去问人；toast 几秒就没、还截断。
        //
        // 所以这里弹 OpenFailureDialog：完整错误 + 复制按钮 + 「用内置查看器打开」补救。
        setOpenFailure({
          item,
          via:
            item.kind === "file"
              ? fileOpenModeLabel(prefs.fileOpenMode)
              : item.admin
                ? "管理员身份启动"
                : "系统默认方式",
          message: r.message || "（后端没有返回具体原因）",
        });
        return;
      }
      // 启动成功才记「最近使用」：失败了记进去，下次点还是失败，没有意义
      record(item);if(!options.private)setRecent(pushRecent(item));
    } finally {
      setLaunchingId(null);
    }
  
}

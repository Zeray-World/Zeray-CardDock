// 从 src/pages/HomePage.tsx 的 HomePage 拆分：多入口候选选择后入库或创建组合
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

export async function handleEntryPicked(deps: Record<string, any>, arg0: any) {
  const { addItem, addProgress, entryPicker, finishRedirect, pendingRedirectRef, setCopying, setEntryPicker, setRedirectBusy, toast } = deps;
  const result = arg0;
const picker = entryPicker;
    setEntryPicker(null);
    if (!result) return;

    const pending = pendingRedirectRef.current;

    /* ---------- ① 手动选其它文件 ----------
     *
     * ⚠️ 这里以前是「选完直接建卡、**不复制**」，是个严重的半成品：
     *    列表只扫一层，游戏主程序在 `bin\win64\Game.exe` 时列表里根本没有，
     *    用户只能点「手动选其它文件」→ 选完得到一张 `copied: false` 的引用卡
     *    （path 是源文件绝对路径），但界面提示「已添加」。
     *    用户以为"已经拷进程序里了"，实际一个字节都没复制；
     *    源目录一删改，这张卡立刻失效，而"拷走就能换机器用"这个卖点
     *    在这条路径上完全不成立（用户报的真问题）。
     *
     * 现在的规则：
     *   1. 选中的文件**落在源目录内** → 转成正常的 entry 流程（复制 + containerPath），
     *      等于替用户把「入口在子目录」这个场景补上了；
     *   2. 选中的文件**在源目录外** → 老实按引用卡处理，并且提示文案说清楚
     *      「这是引用，没复制」，不能再说"已添加"。
     */
    if (result.kind === "manual") {
      const picked = await pickProgramFile("any");
      if (!picked.ok) {
        // 重定向场景下要把 pending 清掉，否则下次会误进收尾分支
        pendingRedirectRef.current = null;
        return;
      }
      flog("entry:manual", { path: picked.path, sourceDir: picker?.dir });

      // 判断选中的文件是否在源目录里面（同目录 / 子目录都算）
      const srcDir = picker?.dir ?? "";
      const normSrc = normalizeStoredPath(srcDir).replace(/\/+$/, "");
      const normPicked = normalizeStoredPath(picked.path);
      const insideSource = !!normSrc && normPicked.startsWith(`${normSrc}/`);

      if (insideSource) {
        // 算它相对源目录的路径，转成正式入口流程
        const rel = picked.path.slice(srcDir.length).replace(/^[\\/]+/, "");
        flog("entry:manual-inside", { rel, sourceDir: srcDir });
        // 复用「entry + now/queue」逻辑：构造一个假候选走同一条路
        const fakeEntry: EntryCandidate = {
          name: picked.name,
          path: picked.path,
          rel,
          kind: isExecutablePath(picked.path) ? "program" : "other",
          ext: (picked.path.match(/\.[A-Za-z0-9]+$/)?.[0] ?? "").toLowerCase(),
          bytes: 0,
        };
        // 直接内联复制逻辑（不能递归调 handleEntryPicked，因为 entryPicker 已清空）
        setCopying(true);
        try {
          const copied = await flogAsync(
            "copy:folder",
            { dir: srcDir, entry: rel },
            () => copyFolderToLibrary(srcDir, rel)
          );
          if (!copied.ok) {
            if (pending) {
              pendingRedirectRef.current = null;
              // ⚠️ 不能只写 setRedirectError：进入「挑入口」分支时
              //    applyRedirect 已经 setRedirectTarget(null)，承载 redirectError
              //    的 RedirectModal 早已关闭 —— 写进去没有任何组件在渲染，
              //    用户点完「立即复制」界面就停在首页，连个提示都没有。
              //    这类收尾错误必须走 toast。
              toast({
                title: "重定向失败",
                description:
                  (copied.message || "没能把这个目录复制进程序目录") +
                  "。原来那张卡片没有被改动。",
                status: "error",
                duration: 6000,
                isClosable: true,
              });
              return;
            }
            toast({
              title: "复制目录失败",
              description: copied.message || "没能把这个目录复制进程序目录",
              status: "error",
              duration: 5200,
              isClosable: true,
            });
            return;
          }
          const containerRel = copied.containerRel || copied.rel;
          const entry = copied.entry;
          const finalRel = entry?.rel || containerRel;
          const finalName = entry?.name || fakeEntry.name || copied.name || "入口";
          const ic = await extractProgramIcon(entry?.path || finalRel);
          if (pending) {
            pendingRedirectRef.current = null;
            setRedirectBusy(true);
            try {
              await finishRedirect(
                pending.item,
                pending.owner,
                { ...pending.value, isDir: false },
                finalRel,
                pending.oldPath,
                containerRel
              );
            } finally {
              setRedirectBusy(false);
            }
            return;
          }
          addItem(
            {
              id: createId("item"),
              name: finalName,
              path: finalRel,
              icon: ic.ok ? ic.url : undefined,
              kind: isExecutablePath(finalRel) ? "program" : "file",
              copied: true,
              originalPath: srcDir,
              containerPath: containerRel,
            },
            `「${finalName}」已复制进程序目录，点一下启动；点路径行打开副本目录`
          );
        } finally {
          setCopying(false);
        }
        return;
      }

      // 源目录之外：只能当引用卡（不复制），文案必须诚实
      const ic = await extractProgramIcon(picked.path);
      if (pending) {
        await finishRedirect(
          pending.item,
          pending.owner,
          { ...pending.value, sourcePath: picked.path, isDir: false, name: picked.name },
          picked.path,
          pending.oldPath
        );
        pendingRedirectRef.current = null;
        return;
      }
      addItem(
        {
          id: createId("item"),
          name: picked.name,
          path: picked.path,
          icon: ic.ok ? ic.url : undefined,
          kind: isExecutablePath(picked.path) ? "program" : "file",
          copied: false,
        },
        // ⚠️ 不能说「已添加」就算了 —— 用户以为拷进来了，其实没有。
        //    必须明确写「引用，没复制」，否则源文件一删卡就废。
        `「${picked.name}」在源目录外面，只能当引用卡（**没有复制**）。要拷进来请改用「一整个文件夹 → 复制」`
      );
      return;
    }

    const sourceDir = picker?.dir ?? "";
    if (!sourceDir) return;

    /* ---------- ② 加入队列：不复制，只入队 ---------- */
    if (result.mode === "queue") {
      // 重定向不能进队列：它要改已有卡片，批量复制是建新卡片，语义不同
      if (pending) {
        pendingRedirectRef.current = null;
        toast({
          title: "重定向不能用批量",
          description: "重定向会改这张已有的卡，请点「立即复制」",
          status: "warning",
          duration: 3800,
          isClosable: true,
        });
        return;
      }
      const entry = result.kind === "entry" ? result.entry : null;
      const task = makeBatchTask(sourceDir, entry, picker?.bytes ?? 0);
      // ⚠️ 必须**当场从 store 读最新队列**，不能用首页挂载时缓存的那份。
      //    首页是常驻挂载的（切到设置只是 display:none），而队列会在
      //    「设置 → 批量」里被移除/清空/跑完一批后删项；用旧快照拼 `[...旧, task]`
      //    再整份 saveBatchQueue，会把已经删掉、甚至已经复制完成的任务全部写回来
      //    （再点开始复制就重复拷一遍大目录）。读-改-写走 loadBatchQueue → saveBatchQueue。
      const current = await loadBatchQueue();
      const next = [...current, task];
      if (next.length > MAX_QUEUE_SIZE) {
        toast({
          title: "队列满了",
          description: `最多攒 ${MAX_QUEUE_SIZE} 个，先去 设置 → 批量 开始复制吧（一次拷 ${MAX_BATCH_TASKS} 个）`,
          status: "warning",
          duration: 4200,
          isClosable: true,
        });
        return;
      }
      const saved = await saveBatchQueue(next);
      flog("batch:enqueue", {
        sourceDir,
        entry: entry?.rel ?? "(整个目录)",
        queueSize: saved.length,
      });
      toast({
        title: "已加入队列",
        description: `「${task.entryName}」排在第 ${saved.length} 个。攒齐了去 设置 → 批量 点开始复制`,
        status: "success",
        duration: 4200,
        isClosable: true,
      });
      return;
    }

    /* ---------- ③ 立即复制 ---------- */
    const entryRel = result.kind === "entry" ? result.entry.rel : "";
    const entryName = result.kind === "entry" ? result.entry.name : "";
    flog("entry:pick", {
      dir: sourceDir,
      entry: entryRel || "(整个目录)",
      name: entryName,
      redirect: !!pending,
    });

    if (!addProgress.start()) {
      toast({ title: "已有添加 / 导入任务正在进行", description: "请等当前任务完成或在灵动岛取消后再试", status: "info", duration: 3000, isClosable: true });
      return;
    }
    setCopying(true);
    try {
      const copied = await flogAsync("copy:folder", { dir: sourceDir, entry: entryRel }, () =>
        copyFolderToLibrary(sourceDir, entryRel)
      );

      if (!copied.ok) {
        addProgress.finish(false, copied.message || "复制目录失败");
        if (pending) {
          pendingRedirectRef.current = null;
          // 同上：弹窗已经关了，必须走 toast 才看得见
          toast({
            title: "重定向失败",
            description:
              (copied.message || "没能把这个目录复制进程序目录") +
              "。原来那张卡片没有被改动。",
            status: "error",
            duration: 6000,
            isClosable: true,
          });
          return;
        }
        toast({
          title: "复制目录失败",
          description: copied.message || "没能把这个目录复制进程序目录",
          status: "error",
          duration: 5200,
          isClosable: true,
        });
        return;
      }

      const containerRel = copied.containerRel || copied.rel;
      addProgress.finish(true);

      /* ---- 重定向收尾 ---- */
      if (pending) {
        pendingRedirectRef.current = null;
        setRedirectBusy(true);
        try {
          const targetRel =
            result.kind === "folder"
              ? containerRel
              : (copied.entry?.rel ?? containerRel);
          const finalIsDir = result.kind === "folder" && !copied.entry;
          await finishRedirect(
            pending.item,
            pending.owner,
            { ...pending.value, isDir: finalIsDir },
            targetRel,
            pending.oldPath,
            // 入口卡要带上新副本根目录（否则 containerPath 还指着旧副本）
            result.kind === "folder" ? undefined : containerRel
          );
        } finally {
          setRedirectBusy(false);
        }
        return;
      }

      /* ---- 新建卡片 ---- */
      if (result.kind === "folder") {
        // 整目录：点一下在资源管理器里打开
        addItem(
          {
            id: createId("item"),
            name: copied.name || picker?.name || "目录",
            path: containerRel,
            kind: "file",
            isDir: true,
            icon: "preset:folder",
            copied: true,
            originalPath: sourceDir,
            containerPath: containerRel,
          },
          `「${copied.name || picker?.name}」整个目录已添加，点一下在资源管理器里打开`
        );
        return;
      }

      // 选了入口：名字/图标取入口文件，**路径行打开副本根目录**（containerPath）
      const entry = copied.entry;

      // ⚠️ entry 为 null = 后端没认下这个入口（文件在扫描后被删/改名，或
      //    路径越界被拒）。这时候 `finalRel` 会退化成 containerRel（**一个目录**），
      //    但如果不打 isDir，卡片会被当成文件卡：
      //      点一下 → launchProgram(目录) → 系统默认方式打开资源管理器；
      //      切成「内置查看器」→ 查看器报「文件不存在」，而目录明明就在。
      //      toast 还写着「点一下启动」—— 用户唯一的线索是"点了不开"，
      //      报错文案还是误导的（实测的 Bug）。
      //    所以入口降级时必须和「整个目录」分支保持一致：kind=file + isDir=true。
      if (!entry) {
        const containerName = copied.name || picker?.name || "目录";
        addItem(
          {
            id: createId("item"),
            name: containerName,
            path: containerRel,
            kind: "file",
            isDir: true,
            icon: "preset:folder",
            copied: true,
            originalPath: sourceDir,
            containerPath: containerRel,
          },
          // 诚实告诉用户入口没找到，已经按整个目录加进来了
          `没找到「${entryName || "你说的入口"}」（可能刚被移走或改名），已按「整个目录」添加`
        );
        return;
      }

      const finalRel = entry.rel || containerRel;
      const finalName = entry.name || entryName || copied.name || "入口";
      // 从副本里的入口抽图标（原文件可能已经被用户删了）
      const ic = await extractProgramIcon(entry.path || finalRel);
      addItem(
        {
          id: createId("item"),
          name: finalName,
          path: finalRel,
          icon: ic.ok ? ic.url : undefined,
          kind: isExecutablePath(finalRel) ? "program" : "file",
          copied: true,
          originalPath: sourceDir,
          // ⭐ 这个字段让「点路径行」打开副本的**根目录**而不是入口所在子目录
          containerPath: containerRel,
        },
        `「${finalName}」已复制进程序目录，点一下启动；点路径行打开副本目录`
      );
    } finally {
      setCopying(false);
    }
  
}

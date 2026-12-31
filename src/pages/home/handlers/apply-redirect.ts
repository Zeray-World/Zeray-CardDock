// 从 src/pages/HomePage.tsx 的 HomePage 拆分：应用卡片路径重定向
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

export async function applyRedirect(deps: Record<string, any>, arg0: any, arg1: any, arg2: any) {
  const { data, dataRef, finishRedirect, pendingRedirectRef, persist, setCopying, setData, setEntryPicker, setRedirectBusy, setRedirectConfirm, setRedirectError, setRedirectTarget, toast } = deps;
  const item = arg0;
  const owner = arg1;
  const value = arg2;
if (!data) return;
    setRedirectBusy(true);
    setRedirectError("");

    const copied = isCopiedItem(item);
    const oldPath = item.path;
    const wantNew = value.sourcePath.trim();

    try {
      // ── 快捷方式 / 外部路径：默认直接换指向，不复制 ──
      //    但**目标是目录时必须复制**：不复制的话卡片存的是原始目录的绝对路径，
      //    换台电脑就废了，而且带不上 isDir 标记（点一下会去启动/预览）——确认过的 Bug。
      if (!copied && !value.isDir) {
        // ⚠️ 基底用 dataRef 的最新数据（不是闭包 data）：弹窗打开期间自动刷新
        //    或其它操作可能已经落盘，用旧快照展开会把它们整体回滚。
        // ⚠️ 目标形态必须按新路径重算：
        //    「一整个文件夹 → 引用」建的文件夹卡（isDir:true, copied 未设）也会走到
        //    这条分支。以前只改了 path/name，isDir 仍是 true、kind 仍是 file、图标还是
        //    文件夹图标 → 卡片指向一个 exe，点一下却走「打开所在文件夹」而不是启动程序。
        const nextKind: LauncherItem["kind"] = isExecutablePath(wantNew) ? "program" : "file";
        // 文件夹图标只对目录有意义，换成文件后清掉；目标是 exe 时顺手抽个图标
        let newIcon: string | undefined = item.isDir ? undefined : item.icon;
        if (/\.exe$/i.test(wantNew)) {
          const ic = await extractProgramIcon(wantNew);
          if (ic.ok && ic.url) newIcon = ic.url;
        }
        const latest = dataRef.current ?? data;
        const freshOwner = findItemOwner(latest, item.id);
        if (!freshOwner) {
          setRedirectTarget(null);
          setRedirectConfirm(null);
          toast({
            title: "卡片已经不在了",
            description: "这张卡片在重定向期间被删除或移动了，本次修改没有保存。",
            status: "warning",
            duration: 4200,
            isClosable: true,
          });
          return;
        }
        const next = patchItemAt(latest, freshOwner, (it) => ({
          ...it,
          path: wantNew,
          name: value.name || it.name,
          icon: newIcon,
          kind: nextKind,
          // 换了路径就不再是"程序目录里的副本"/目录卡
          copied: undefined,
          originalPath: undefined,
          isDir: undefined,
          containerPath: undefined,
        }));
        // ⚠️ 旧路径必须记进这个分页的删除记忆（和 finishRedirect 同一个道理）：
        //    分页绑了源目录时，被重定向掉的很可能是一张自动导入卡（引用卡就是
        //    copied 未置位的，正好走这条分支）。卡片 path 改走了，旧文件还在源目录里
        //    → 下次刷新发现「目录里有旧文件、卡片里没有」→ 又补一张旧文件的卡，
        //    用户看到改好的卡旁边凭空多出一张重复卡。这条短路分支以前漏了这步。
        const pageOfNext = next.pages.find((p) => p.id === freshOwner.pageId);
        const tabOfNext = pageOfNext?.tabs.find((t) => t.id === freshOwner.tabId);
        const sourceToForget = tabOfNext?.source;
        let finalData = next;
        if (
          sourceToForget?.dir &&
          normalizeStoredPath(oldPath) !== normalizeStoredPath(wantNew)
        ) {
          const forgotten = addIgnored(sourceToForget, [oldPath]);
          finalData = {
            ...next,
            pages: next.pages.map((p) =>
              p.id !== freshOwner.pageId
                ? p
                : {
                    ...p,
                    tabs: p.tabs.map((t) =>
                      t.id !== freshOwner.tabId ? t : { ...t, source: forgotten }
                    ),
                  }
            ),
          };
        }
        const saved = await persist(finalData);
        if (!saved.ok) {
          // 写盘失败绝不能提示「已重定向」：回滚内存并保留弹窗显示错误，卡片按原样保留
          setData(latest);
          dataRef.current = latest;
          setRedirectError(
            saved.message || "程序列表.json 写入失败，卡片没有被改动"
          );
          return;
        }
        setRedirectTarget(null);
        setRedirectConfirm(null);
        toast({
          title: "已重定向",
          description: `「${value.name || item.name}」现在指向新的路径`,
          status: "success",
          duration: 2600,
          isClosable: true,
        });
        return;
      }

      // ── 复制型：先把新内容复制进来 ──
      let newPath = "";

      if (value.isDir) {
        // 目录型重定向：先扫源目录列入口，让用户挑（和「+ 添加」走同一套弹窗），
        // 挑完在 handleEntryPicked 里带着 entryRel 再复制 + 收尾。
        pendingRedirectRef.current = {
          item,
          owner,
          value,
          copiedDirRel: "",
          oldPath,
        };
        setRedirectConfirm(null);
        setRedirectTarget(null);
        setCopying(true);
        try {
          const dirName = wantNew.split(/[\\/]/).filter(Boolean).pop() || "目录";
          setEntryPicker({
            dir: wantNew,
            name: dirName,
            scanning: true,
            candidates: [],
            total: 0,
            hidden: 0,
            error: "",
            bytes: 0,
          });
          const r = await listEntryCandidates(wantNew);
          let dirBytes = 0;
          let bytesPartial = false;
          try {
            const info = await getPathInfo(wantNew);
            if (info.ok && info.isDir) {
              dirBytes = info.bytes;
              bytesPartial = info.partial === true;
            }
          } catch {
            /* 体积算不出来不影响 */
          }
          setEntryPicker((cur) =>
            cur && cur.dir === wantNew
              ? {
                  ...cur,
                  scanning: false,
                  candidates: r.items,
                  total: r.total,
                  hidden: r.hidden,
                  bytes: dirBytes,
                  bytesPartial,
                  error: r.ok ? "" : r.message || "读不到这个目录",
                }
              : cur
          );
        } finally {
          setCopying(false);
        }
        setRedirectBusy(false);
        return;
      } else {
        const r = await copyProgramToLibrary(wantNew);
        if (!r.ok) {
          setRedirectError(r.message || "复制失败");
          return;
        }
        newPath = r.rel || r.path;
      }

      await finishRedirect(item, owner, value, newPath, oldPath);
    } catch (e) {
      setRedirectError(String(e));
    } finally {
      setRedirectBusy(false);
    }
  
}

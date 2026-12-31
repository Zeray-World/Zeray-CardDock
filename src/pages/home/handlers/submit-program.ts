// 从 src/pages/HomePage.tsx 的 HomePage 拆分：提交新增或编辑程序卡片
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

export async function submitProgram(deps: Record<string, any>, arg0: any) {
  const { activePage, activeTab, addItem, data, dataRef, persist, prefs, programModal, setData, setProgramModal, toast } = deps;
  const value = arg0;
if (!data || !activePage || !activeTab) return;

    if (programModal?.mode === "edit") {
      const target = programModal.item;
      // ⚠️ 弹窗开着期间自动刷新可能删掉/移走这张卡，或切了分页。
      //    以前按 activeTab + map(id) 改：找不到时 patchTab 仍然返回一份
      //    「没改任何东西」的新对象，`if (next)` 为真 → 弹「已保存」，
      //    实际卡片没变。改用最新数据按 id 重新定位，找不到就明确提示。
      const latest = dataRef.current ?? data;
      const freshOwner = findItemOwner(latest, target.id);
      if (!freshOwner) {
        setProgramModal(null);
        toast({
          title: "卡片已经不在了",
          description: "这张卡片在编辑期间被删除或移动了，本次修改没有保存。",
          status: "warning",
          duration: 4200,
          isClosable: true,
        });
        return;
      }
      // ⚠️ 「编辑」也可能把路径改到另一个文件/目录。改了路径就必须同步重算派生字段，
      //    以前只覆盖 path/name/kind，留下三处不一致（实测路径）：
      //      · 文件夹卡（isDir:true + preset:folder）改指向 exe → isDir 还是 true，
      //        isDirectoryItem() 判真，点一下走 openFolder 打开所在文件夹而不是启动程序；
      //      · 已复制卡（copied:true，path 在 library\）改指向库外文件 → copied 还是 true，
      //        菜单里「复制进程序目录」被隐藏、删卡时也不再清理旧副本（旧副本变孤儿）；
      //      · containerPath 还指着旧副本根目录，点路径行会打开无关目录。
      //    所以路径变化时按探测结果重算 isDir/kind/icon，并清掉 copied/originalPath/containerPath。
      const curSnapshot = getItemAtSafe(latest, freshOwner);
      const pathChanged =
        !!curSnapshot &&
        normalizeStoredPath(value.path) !== normalizeStoredPath(curSnapshot.path);
      const iconChangedBeforeProbe =
        !!curSnapshot && !!value.icon && value.icon !== curSnapshot.icon;
      let probedIsDir = false;
      let probedIcon: string | undefined;
      if (pathChanged) {
        try {
          const info = await getPathInfo(value.path);
          if (info.ok && info.exists) probedIsDir = info.isDir === true;
        } catch {
          probedIsDir = false;
        }
        // 换成另一个程序：没被用户自定义/锁定的旧图标不能留在新路径上，
        // 尝试从新 exe / lnk 抽图标；抽不到就清空，交给缩略图 / 首字母兜底。
        if (
          !probedIsDir &&
          !iconChangedBeforeProbe &&
          !curSnapshot?.iconLocked &&
          /\.(exe|lnk)$/i.test(value.path)
        ) {
          try {
            const ic = await extractProgramIcon(value.path);
            if (ic.ok && ic.url) probedIcon = ic.url;
          } catch {
            probedIcon = undefined;
          }
        }
      }
      // ⚠️ 上面有 await（目录探测最长 2 秒），期间自动刷新 / 其它写盘可能已更新数据；
      //    必须重新读最新快照再打补丁，不能拿 await 之前的旧对象整体覆盖。
      const latestNow = dataRef.current ?? data;
      const freshNow = findItemOwner(latestNow, target.id);
      if (!freshNow) {
        setProgramModal(null);
        toast({
          title: "卡片已经不在了",
          description: "这张卡片在编辑期间被删除或移动了，本次修改没有保存。",
          status: "warning",
          duration: 4200,
          isClosable: true,
        });
        return;
      }
      let next = patchItemAt(latestNow, freshNow, (it) => {
        const iconChangedByUser = !!value.icon && value.icon !== it.icon;
        if (!pathChanged) {
          return {
            ...it,
            name: value.name,
            path: value.path,
            icon: value.icon || undefined,
            badge: value.badge || undefined,
            kind: value.kind,
            // 编辑时只允许"从没复制 → 复制"，不回退：已经指向副本的卡片
            // 如果改回 copied=false，展示的 originalPath 就和实际 path 对不上了
            copied: it.copied || value.copied,
            originalPath: value.originalPath ?? it.originalPath,
            args: value.args,
            workDir: value.workDir,
            admin: value.admin,
            /**
             * 用户在这个弹窗里改了图标 → 打「图标锁定」标记。
             *
             * 用户原话：「假设用户把一个 Dll 文件的图标改成了一个他喜欢的，
             * 那么后面刷新的时候不要把这个刷掉了」「用户一般改的时候就只改一个文件」。
             *
             * 所以：只有**用户显式换过图**才锁。没换过（还是原图标）就不锁，
             * 这样刷新还能继续帮他在系统图标变化时更新。
             * 注意要和「设置→图标管理」区分开：那是按后缀管一类，
             * 这里的 iconLocked 只管这一张。
             */
            iconLocked: iconChangedByUser ? true : it.iconLocked,
          };
        }

        // 路径已变：按新路径的形态重算图标 / 类型 / 是否目录
        let nextIcon: string | undefined;
        if (probedIsDir) {
          // 指向目录：必须是文件夹卡（kind=file + isDir=true），默认用内置文件夹图标
          nextIcon =
            iconChangedByUser && value.icon && value.icon !== "preset:folder"
              ? value.icon
              : "preset:folder";
        } else if (iconChangedByUser) {
          // 用户在这个弹窗里亲手换的图标：保留
          nextIcon = value.icon || undefined;
        } else if (it.iconLocked && it.icon && it.icon !== "preset:folder") {
          // 以前用户锁定过的自定义图标：保留
          nextIcon = it.icon;
        } else {
          // 普通程序换路径 / 文件夹改成文件：旧图标（旧 exe 抽的、文件夹图标）
          // 不能留着，换成新 exe 抽到的图标；抽不到就清空交给缩略图接管。
          nextIcon = probedIcon;
        }
        return {
          ...it,
          name: value.name,
          path: value.path,
          icon: nextIcon,
          badge: value.badge || undefined,
          kind: probedIsDir ? "file" : value.kind,
          // 换了路径就不再是"程序目录里的副本"：清掉旧的副本标记与旧路径信息
          copied: undefined,
          originalPath: undefined,
          isDir: probedIsDir ? true : undefined,
          containerPath: undefined,
          args: value.args,
          workDir: value.workDir,
          admin: value.admin,
          iconLocked: iconChangedByUser
            ? true
            : nextIcon === undefined && it.isDir
              ? undefined
              : it.iconLocked,
        };
      });
      const oldPath = curSnapshot?.path ?? "";
      if (pathChanged && oldPath && normalizeStoredPath(oldPath) !== normalizeStoredPath(value.path)) {
        // ⚠️ 旧路径必须记进分页的删除记忆（和重定向分支同一口径）：
        //    否则绑定了源目录的分页下次刷新会把旧文件当成「目录里有、卡片里没有」
        //    再补一张重复卡。
        const pageOfNext = next.pages.find((p) => p.id === freshNow.pageId);
        const tabOfNext = pageOfNext?.tabs.find((t) => t.id === freshNow.tabId);
        const sourceToForget = tabOfNext?.source;
        if (sourceToForget?.dir) {
          const forgotten = addIgnored(sourceToForget, [oldPath]);
          next = {
            ...next,
            pages: next.pages.map((p) =>
              p.id !== freshNow.pageId
                ? p
                : {
                    ...p,
                    tabs: p.tabs.map((t) =>
                      t.id !== freshNow.tabId ? t : { ...t, source: forgotten }
                    ),
                  }
            ),
          };
        }
      }
      const saved = await persist(next);
      if (!saved.ok) {
        // persist 已经先 setData(next) 做了乐观更新；写盘失败必须回滚内存，
        // 否则界面上的卡片与提示「仍是修改前的内容」不一致，下次成功写盘还会把它带上去。
        setData(latestNow);
        dataRef.current = latestNow;
        toast({
          title: "修改没有保存",
          description: `程序列表.json 写入失败（${saved.message || "原因未知"}），卡片仍是修改前的内容。`,
          status: "error",
          duration: 5200,
          isClosable: true,
        });
        return;
      }
      if (pathChanged && curSnapshot?.copied) {
        // 原卡是复制卡、现在改走别的路径：旧 library 副本不再被这张卡引用，
        // 按「删除 / 重定向」同一套口径处理（整份副本或入口文件，仍被别的卡用就保留），
        // 移到备份区（可还原），不留孤儿文件。
        const removalTarget = planLibraryRemoval(next, curSnapshot);
        if (removalTarget) {
          void backupPath(removalTarget, "redirect", curSnapshot.name || target.name, {
            cards:collectMeta(latestNow,removalTarget),
          archive: backupArchiveOf(prefs),
          });
        }
      }
      setProgramModal(null);
      toast({ title: "已保存", status: "success", duration: 1800, isClosable: true });
      return;
    }

    addItem({
      id: createId("item"),
      name: value.name,
      path: value.path,
      icon: value.icon || undefined,
      badge: value.badge || undefined,
      kind: value.kind,
      copied: value.copied || undefined,
      originalPath: value.originalPath,
      args: value.args,
      workDir: value.workDir,
      admin: value.admin,
    });
    setProgramModal(null);
  
}

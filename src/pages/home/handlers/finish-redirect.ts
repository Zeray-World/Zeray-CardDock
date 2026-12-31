// 从 src/pages/HomePage.tsx 的 HomePage 拆分：完成批量重定向与路径替换收尾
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

export async function finishRedirect(deps: Record<string, any>, arg0: any, arg1: any, arg2: any, arg3: any, arg4: any, arg5: any) {
  const { activeTab, data, dataRef, persist, prefs, setData, setRedirectConfirm, setRedirectTarget, toast } = deps;
  const item = arg0;
  const owner = arg1;
  const value = arg2;
  const newPath = arg3;
  const oldPath = arg4;
  const newContainerPath = arg5;
if (!data) return;

    // 大图标：新路径是 exe 就重新抽一次（旧图标是旧程序的，留着会误导）
    let newIcon = item.icon;
    if (/\.exe$/i.test(newPath) || /\.exe$/i.test(value.sourcePath)) {
      const target = isLibraryPath(newPath) ? newPath : value.sourcePath;
      const ic = await extractProgramIcon(target);
      if (ic.ok && ic.url) newIcon = ic.url;
    }

    // ── 落盘：卡片指向新副本 ──
    //
    // ⚠️ 还要把**旧路径记进 source.ignored**（踩过的真 Bug）：
    //    分页绑了源目录时，重定向掉的是一张自动卡 —— 卡片 path 换成了新东西，
    //    但原文件还在磁盘上、而且不在任何卡片里了。下次刷新发现
    //    「目录里有 a.exe、卡片里没有」→ 补一张全新的 a.exe 卡 → 用户看到
    //    自己刚改好的卡旁边多出一张重复的旧卡（同一动作在 handleCopyIntoLibrary
    //    里是特意记了 ignored 的，重定向这条支路漏了对称处理）。
    //
    //    注意：如果旧路径本来就不在源目录里（手动卡/引用卡），记进去也无害 ——
    //    ignored 只影响「自动补卡」这一个判断。
    // isDir / kind 要跟着**最终指向的 newPath** 走（不是 value.sourcePath）：
    //   指向整个目录 → kind=file + isDir=true（点一下打开文件夹）
    //   指向目录里的某个 exe → kind=program，isDir 必须清掉
    // 以前用 value.sourcePath（可能是目录）判断，选目录里的 exe 会被错标成 file，
    // 点一下跑去找开文件夹而不是启动程序 —— 确认过的 Bug。
    //
    // value.isDir 只表示「用户选的是目录」，不表示「卡片最终指向目录」：
    // 选目录 → 再选里面的 exe 时，isDir 必须按 newPath 重新算。
    const nextIsDir = value.isDir === true && !isExecutablePath(newPath);
    const nextKind: LauncherItem["kind"] = nextIsDir
      ? "file"
      : isExecutablePath(newPath)
        ? "program"
        : "file";

    // ⚠️ containerPath 必须跟着一起更新（踩过的真 Bug）：
    //    复制目录 + 选了入口的卡片有 containerPath（点路径行打开副本根目录）。
    //    重定向换了新副本之后如果不同步，containerPath 还指着**旧**副本，
    //    而旧副本刚被移进 backups/ → 用户点路径行时 open_folder 发现目录不存在，
    //    退化成「打开父目录（library 根）」且返回 ok=True → **连报错都没有**，
    //    用户看到的是"点开了一个不相关的目录"，完全查不到原因。
    //
    //    重定向后如果是整目录 → containerPath = newPath 本身；
    //    如果是入口文件 → 用调用方给的新根目录；都没给就清空（退回老逻辑：
    //    打开入口文件所在目录，比指向一个不存在的旧副本强）。
    const nextContainerPath = nextIsDir ? newPath : newContainerPath;

    // ⚠️ 基底必须用 `dataRef.current`，不能用闭包里的 `data`。
    //    重定向链路里前面有 `await copyProgramToLibrary(...)` / `copyFolderToLibrary(...)`
    //    + `await extractProgramIcon(...)`，大目录复制几十秒很正常。
    //    这段时间用户在别处收藏/改名/删卡/拖拽都已经正常落盘了；
    //    这里若从发起时的旧 `data` 展开，会把那几十秒的改动全部回滚。
    //    这与 handleRefreshTab、consumePendingCards 用的是同一套写法 ——
    //    之前只改了那两处，把这条最长的异步链路漏掉了。
    const latest = dataRef.current ?? data;
    const freshOwner = findItemOwner(latest, item.id);
    if (!freshOwner) {
      setRedirectTarget(null);
      setRedirectConfirm(null);
      toast({
        title: "卡片已经不在了",
        description:
          `「${item.name}」在重定向期间被删除或移动了，卡片没有改动。` +
          "新复制进程序目录的副本已保留，可以在 library 里手动清理。",
        status: "warning",
        duration: 6000,
        isClosable: true,
      });
      return;
    }

    const next = patchItemAt(latest, freshOwner, (it) => ({
      ...it,
      path: newPath,
      name: value.name || it.name,
      icon: newIcon,
      kind: nextKind,
      copied: true,
      originalPath: value.sourcePath,
      isDir: nextIsDir ? true : undefined,
      // 整目录 → 新路径本身；入口卡 → 调用方给的新根目录
      containerPath: nextContainerPath,
    }));

    // 把「原来那个源路径」记进这个分页的删除记忆，防止刷新给它重新长出一张卡。
    // 注意要用 patchTab 而不是再 patchItemAt —— 卡片改动已经在上面的 next 里了，
    // 所以这里在 next 基础上改 source（patchTab 内部从**闭包 data** 展开，
    // 不能拿它改 items，只能用它改 source 之外的字段会有覆盖风险 →
    // 所以这里手写一次浅合并，避免踩 patchTab 不可组合的坑）。
    const pageOfNext = next.pages.find((p) => p.id === freshOwner.pageId);
    const tabOfNext = pageOfNext?.tabs.find((t) => t.id === freshOwner.tabId);
    const sourceToForget = tabOfNext?.source ?? activeTab?.source;
    let finalData = next;
    if (sourceToForget?.dir) {
      // 旧路径（重定向前的 path）要记住；value.sourcePath 是用户新选的原路径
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
    const savedRedirect = await persist(finalData);
    setRedirectTarget(null);
    setRedirectConfirm(null);

    // ⚠️ 写盘失败就**不能**再动旧副本：否则会变成「卡片还指着旧副本、
    //    旧副本已经被移进 backups」—— 点开就是失效卡，而用户只看到一句
    //    "已重定向"（以前这里完全不看 persist 的返回值）。
    if (!savedRedirect.ok) {
      // 写盘失败回滚内存，卡片继续指向旧路径
      setData(latest);
      dataRef.current = latest;
      toast({
        title: "重定向没有保存",
        description:
          `程序列表.json 写入失败（${savedRedirect.message || "原因未知"}）。` +
          "为避免「卡片还指着旧副本、旧副本已被移走」，本次没有动 library 里的文件。",
        status: "error",
        duration: 6000,
        isClosable: true,
      });
      return;
    }

    // ── 最后：旧副本移进备份 ──
    let note = "";
    if (isLibraryPath(oldPath) && normalizeStoredPath(oldPath) !== normalizeStoredPath(newPath)) {
      // 引用判断用**刚落盘的那份**（finalData），并复用和删除 / 体检一致的
      // planLibraryRemoval：它同时认「别的卡指向本路径」「别的卡指向目录里的
      // 文件」「别的卡把这个目录当 containerPath」。
      //
      // ⚠️ 以前这里只按路径全等判断，再自己拼 dirInUse；当 oldPath 本身就是
      //    整份副本目录（如整目录卡 library\\游戏A）且别的卡指向目录里的文件时：
      //      inUse 漏判 → 进入 else → dirInUse 为 true 却仍取 finalTarget=oldPath
      //      → backupPath(library\\游戏A) 把整个目录移走 → 那张卡直接失效。
      const removalTarget = planLibraryRemoval(finalData, item);
      if (!removalTarget) {
        note = "；旧副本仍被别的卡片使用，已保留";
      } else if (prefs.autoBackup) {
        const b = await backupPath(removalTarget, "redirect", item.name, {
          cards:collectMeta(latest,removalTarget),
          archive: backupArchiveOf(prefs),
        });
        if (b.ok) note = `；旧副本已移到备份（${b.name}）`;
        else if (b.message) note = `；旧副本没备份成功：${b.message}`;
      } else {
        const r = await deleteLibraryPaths([removalTarget]);
        note = r.ok ? "；旧副本已删除" : `；旧副本没删掉：${r.message}`;
      }
    }

    toast({
      title: "已重定向",
      description: `「${value.name || item.name}」已指向新内容${note}`,
      status: "success",
      duration: 3600,
      isClosable: true,
    });
  
}

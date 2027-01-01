// 从 src/pages/HomePage.tsx 的 HomePage 拆分：删除分页及勾选子页节点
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

export async function handleDeletePage(deps: Record<string, any>, arg0: any) {
  const { activePage, activeTab, activeTabId, data, navigate, persist, prefs, setActiveTabId, setData, setDeletePageOpen, setRecent, toast } = deps;
  const pick = arg0;
if (!data) return;
    setDeletePageOpen(false);

    // 1) 先算出「这次要删的副本」= 目标里的 library 路径 − 其它分页还在用的
    let removingTabs: LauncherTab[] = [];
    let nextData: LauncherData;

    if (pick.kind === "big") {
      const target = data.pages.find((p) => p.id === pick.pageId);
      if (!target) return;
      removingTabs = target.tabs;
      const remaining = data.pages.filter((p) => p.id !== target.id);
      const nextPage = remaining.find((p) => p.id === data.lastPageId) ?? remaining[0];
      // 删的是别的分页时，当前大分页和它记住的小分页都还在，不能改成目标页的第一个标签
      const keepTab =
        nextPage && nextPage.id !== target.id
          ? nextPage.tabs.find((t) => t.id === data.lastTabId) ??
            nextPage.tabs.find((t) => t.id === activeTabId)
          : undefined;
      nextData = {
        ...data,
        pages: remaining,
        lastPageId: nextPage?.id ?? HOME_PAGE_ID,
        lastTabId: keepTab?.id ?? nextPage?.tabs[0]?.id ?? DEFAULT_TAB_ID,
      };
    } else {
      const page = data.pages.find((p) => p.id === pick.pageId);
      const tab = page?.tabs.find((t) => t.id === pick.tabId);
      if (!page || !tab) return;
      removingTabs = [tab];
      const nextTabs = page.tabs.filter((t) => t.id !== tab.id);
      // 只有删的是当前小分页才换到第一个；删别的标签时保留当前停留的标签
      const currentSurvives =
        pick.tabId !== activeTab?.id
          ? nextTabs.find((t) => t.id === activeTabId) ?? nextTabs.find((t) => t.id === data.lastTabId)
          : undefined;
      nextData = {
        ...data,
        pages: data.pages.map((p) => (p.id === page.id ? { ...p, tabs: nextTabs } : p)),
        lastTabId: currentSurvives?.id ?? nextTabs[0]?.id ?? DEFAULT_TAB_ID,
      };
    }

    const usedElsewhere = libraryPathsUsedElsewhere(
      data,
      pick.kind === "big" ? { pageId: pick.pageId } : { pageId: pick.pageId, tabId: pick.tabId }
    );
    if(removingTabs.some(t=>t.items.some(i=>i.locked))){toast({title:"分页中有锁定卡片，请先解锁",status:"warning"});return}
    const usedPaths = [...usedElsewhere];
    const pendingPaths = libraryPathsOfTabs(removingTabs).filter(
      (p) => {
        const norm = normalizeStoredPath(p);
        // 候选路径本身或它下面的子文件仍被其它分页引用时，整份路径都不能清理：
        // 例如 A 页是目录卡 library/Game，B 页引用 library/Game/run.exe，删掉整个目录会把 B 卡弄坏。
        return !usedPaths.some(
          (u) => u === norm || u.startsWith(`${norm}/`)
        );
      }
    );

    // 「复制目录」带进来的条目，path 形如 library/<目录>/xxx.exe。
    // 只删那一个 exe 会把同目录的 dll / 配置 / 素材全留下 —— 用户以为整个目录
    // 跟着分页一起清掉了，实际在 library 里攒垃圾（实测删完还剩
    // library\MyGame\helper.exe、readme.txt）。
    // 所以这类路径收敛成它的顶层目录；只要还有别的分页在用这个目录里的
    // **任何**文件，就退回成只删那一个，绝不误删别人的东西。
    const toRemove: string[] = [];
    // ⚠️ 去重必须按 normalizeStoredPath 比较，不能按原字符串 includes：
    //    同一份副本在卡片里可能写成 `library\Game` 和 `library/Game`（或大小写不同），
    //    原字符串比较认不出来 → 同一个目录被加两次 → 第一次备份成功后第二次报
    //    「源不存在」，界面弹「有副本没能清理掉」，用户以为没删干净。
    const seenRemoval = new Set<string>();
    const pushRemoval = (p: string) => {
      const key = normalizeStoredPath(p);
      if (seenRemoval.has(key)) return;
      seenRemoval.add(key);
      toRemove.push(p);
    };
    for (const raw of pendingPaths) {
      const segs = normalizeStoredPath(raw).split("/").filter(Boolean);
      if (segs.length >= 3 && segs[0] === "library") {
        const dirKey = `${segs[0]}/${segs[1]}`;
        const dirInUse = [...usedElsewhere].some(
          (u) => u === dirKey || u.startsWith(`${dirKey}/`)
        );
        if (!dirInUse) {
          const dirPath = raw.split(/[\\/]/).slice(0, 2).join("\\");
          pushRemoval(dirPath);
          continue;
        }
      }
      pushRemoval(raw);
    }

    // 2) 先落盘（分页没了，卡片也不该再出现）
    //
    // ⚠️⚠️ 必须检查写盘结果再动磁盘！这是全项目唯一能把用户文件**真正删掉**
    //    且不可恢复的路径。以前这里不检查：写盘失败（磁盘满 / 文件被占用 /
    //    后端报错）时，分页和卡片其实还在 JSON 里，但 library 里的副本已经被
    //    物理删掉了 —— 重启后用户看到原分页 + 一堆失效卡，文件已经没了，
    //    而界面只弹过一句「没能保存到文件」，没人能把这两件事联系起来。
    //
    // ⚠️ 还要**回滚内存**：persist 内部第一步就是 setData(next)（为了界面立刻响应），
    //    写盘失败时界面上的分页已经消失了。如果不回滚，用户会看到
    //    「分页没了、toast 却说没有删除」，重启后分页又回来 —— 判定删除功能时好时坏。
    const beforeDelete = data;
    const saveResult = await persist(nextData);
    if (!saveResult.ok) {
      setData(beforeDelete);
      toast({
        title: "分页没有删除",
        description:
          `程序列表.json 写入失败（${saveResult.message || "原因未知"}）。` +
          "分页和卡片已恢复原样，library 里的副本一个都没动。请处理后重试。",
        status: "error",
        duration: 6000,
        isClosable: true,
      });
      return;
    }

    // 分页里的卡片没了，也要从「最近使用」缓存里清掉
    setRecent(
      removeRecentByIds(removingTabs.flatMap((t) => t.items.map((it) => it.id)))
    );

    // 3) 再处理磁盘上的副本
    //
    // 和「删除单张卡」保持同一套语义（以前这里是直接 deleteLibraryPaths 物理删，
    // 单卡删除却是 backupPath 进备份 —— 同一款产品两套恢复能力，用户会以为
    // 分页删除也能还原，实际不能）。
    //   autoBackup 开 → 逐个移进 backups/（可在「设置 → 高级 → 备份」还原）
    //   autoBackup 关 → 物理删除，并在提示里说清楚"已永久删除"
    let removedCount = 0;
    let backedUpCount = 0;
    const failedRemove: string[] = [];
    if (toRemove.length) {
      if (prefs.autoBackup) {
        for (const one of toRemove) {
          const b = await backupPath(one, "delete-page", pick.name, {
            cards:collectMeta(beforeDelete,one),
          archive: backupArchiveOf(prefs),
          });
          if (b.ok) backedUpCount += 1;
          else failedRemove.push(b.message || one);
        }
      } else {
        const r = await deleteLibraryPaths(toRemove);
        removedCount = r.removed?.length ?? 0;
        if (!r.ok && r.message) failedRemove.push(r.message);
      }
      if (failedRemove.length) {
        toast({
          title: "有副本没能清理掉",
          description: failedRemove.slice(0, 3).join("；"),
          status: "warning",
          duration: 4600,
          isClosable: true,
        });
      }
    }

    // 4) 删的是当前这一页 → 回主页，别停在一张已经不存在的页面
    if (pick.kind === "big" && pick.pageId === activePage?.id) navigate("/", { replace: true });
    if (pick.kind === "small" && pick.tabId === activeTab?.id) {
      setActiveTabId(nextData.lastTabId);
    }

    let detail = "";
    if (backedUpCount > 0) {
      detail = `，${backedUpCount} 个 library 副本已移到备份（可还原）`;
    } else if (removedCount > 0) {
      detail = `，${removedCount} 个 library 副本已永久删除`;
    }
    toast({
      title: pick.kind === "big" ? "大分页已删除" : "分页已删除",
      description: `「${pick.name}」${detail}`,
      duration: 3200,
      isClosable: true,
    });
  
}

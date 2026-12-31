// 从 src/pages/HomePage.tsx 的 HomePage 拆分：执行卡片路径健康体检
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
  HealthCheckModal,
  MoveToPageModal,
  SearchPalette,
  type HealthIssue,
  type MoveTarget,
  type SearchHit,
} from "@/components/home/launcher-tools";

export async function runHealthCheck(deps: Record<string, any>, ) {
  const { data, setHealthChecked, setHealthIssues, setHealthOpen, setHealthRunning, setMissingPaths, toast } = deps;
if (!data) return;
    setHealthOpen(true);
    setHealthRunning(true);
    setHealthIssues([]);
    try {
      const issues: HealthIssue[] = [];
      const all: Array<{ item: LauncherItem; pageName: string; tabName: string }> = [];
      for (const p of data.pages) {
        for (const t of p.tabs) {
          for (const it of t.items) {
            if (!virtual(it)) all.push({ item: it, pageName: p.name, tabName: t.name });
          }
        }
      }
      setHealthChecked(all.length);

      // 1) 失效路径
      const r = await checkPathsExist(all.map((x) => x.item.path));
      // 后端不可用（浏览器调试 / 老版本后端）时**不能报"一切正常"** ——
      // 那是在骗用户。明确告诉用户"这次没查成"，路径失效这类结论一个字都不能给。
      if (!r.ok) {
        setHealthIssues([]);
        toast({
          title: "体检没做成",
          description:
            "读不到磁盘（当前不在桌面环境，或后端没起来）。请用「启动.py」打开程序后再体检。",
          status: "warning",
          duration: 5200,
          isClosable: true,
        });
        setHealthChecked(-1);
        return;
      }

      // 同 refreshMissing：missing 不是数组时也不能崩（体检是辅助功能）
      const missingList = Array.isArray(r.missing) ? r.missing : [];
      const missingSet = new Set(missingList.map((p) => normalizeStoredPath(p)));
      for (const x of all) {
        if (missingSet.has(normalizeStoredPath(x.item.path))) {
          issues.push({
            kind: "missing",
            name: x.item.name,
            detail: x.item.path,
            itemId: x.item.id,
            pageName: x.pageName,
            tabName: x.tabName,
          });
        }
      }

      // 2) 路径和启动配置一致时，才建议移除多余记录。
      const seen = new Map<string, string>();
      const offline=new Set((r.offline||[]).map(normalizeStoredPath))
      for (const x of all) {
        if(offline.has(normalizeStoredPath(x.item.path)))continue
        const key = launchKey(x.item);
        const first = seen.get(key);
        if (first) {
          issues.push({
            kind: "duplicate",
            name: x.item.name,
            detail: `和「${first}」是同一个文件`,
            itemId: x.item.id,
            pageName: x.pageName,
            tabName: x.tabName,
          });
        } else {
          seen.set(key, x.item.name);
        }
      }

      for(const path of new Set(r.offline||[]))issues.push({kind:"outside",itemId:"disk:"+path,name:"设备离线",pageName:"已跳过",tabName:"重新连接后复查",detail:path})
      const orphan=await studioCall("orphans",all.flatMap(({item:i})=>[i.path,i.containerPath].filter(Boolean)))
      for(const name of orphan?.items||[])issues.push({kind:"outside",itemId:"file:"+name,name,pageName:"文件库",tabName:"未引用",detail:"仅供检查，文件已保留"})
      setHealthIssues(issues);
      setMissingPaths(missingSet);
    } finally {
      setHealthRunning(false);
    }
  
}

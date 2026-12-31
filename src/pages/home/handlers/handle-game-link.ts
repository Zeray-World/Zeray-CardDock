// 从 src/pages/HomePage.tsx 的 HomePage 拆分：游戏链接添加流程入口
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

export async function HandleGameLinkLogic(deps: Record<string, any>, ) {
  const { addBusyRef, data, setGameLink } = deps;
if (!data || addBusyRef.current) return;
    addBusyRef.current = true;
    try {
      const picked = await pickFolder();
      if (!picked.ok) return;
      setGameLink({
        dir: picked.path,
        name: picked.name || picked.path.split(/[\\/]/).filter(Boolean).pop() || "目录",
        scanning: true,
        candidates: [],
        total: 0,
        hidden: 0,
        error: "",
      });
      const r = await listEntryCandidates(picked.path);
      setGameLink((cur) =>
        cur && cur.dir === picked.path
          ? {
              ...cur,
              scanning: false,
              candidates: r.items,
              total: r.total,
              hidden: r.hidden,
              error: r.ok ? "" : r.message || "读不到这个目录",
            }
          : cur
      );
    } finally {
      // 入口弹窗已经打开、扫描也完成了，这条链路结束，放开闸门
      addBusyRef.current = false;
    }
  
}

// 从 src/pages/HomePage.tsx 的 HomePage 拆分：复制文件夹入库流程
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

export async function HandleCopyFolderLogic(deps: Record<string, any>, ) {
  const { addBusyRef, copying, data, setCopying, setEntryPicker } = deps;
if (!data || copying || addBusyRef.current) return;
    addBusyRef.current = true;
    setCopying(true);
    try {
      const picked = await pickFolder();
      if (!picked.ok) return;
      flog("entry:pick-dir", { dir: picked.path, name: picked.name });

      const dirName = picked.name || picked.path.split(/[\\/]/).filter(Boolean).pop() || "目录";
      // 先把弹窗打开（显示「正在读目录…」），避免点了没反应
      setEntryPicker({
        dir: picked.path,
        name: dirName,
        scanning: true,
        candidates: [],
        total: 0,
        hidden: 0,
        error: "",
        bytes: 0,
      });

      const r = await listEntryCandidates(picked.path);
      // 体积估算：整目录任务要显示「这一坨多大」，用户才好判断要不要现在拷。
      // 单个文件的体积候选里已经有了，目录总量单独问后端（只算一层 + 递归元数据）。
      let dirBytes = 0;
      let bytesPartial = false;
      try {
        const info = await getPathInfo(picked.path);
        if (info.ok && info.isDir) {
          dirBytes = info.bytes;
          // 后端数大目录有 2 秒上限，超时给的是下限值 —— 一路带到界面显示「≥」
          bytesPartial = info.partial === true;
        }
      } catch {
        /* 算不出来就显示「体积未知」，不影响流程 */
      }
      flog("entry:scan", {
        dir: picked.path,
        ok: r.ok,
        total: r.total,
        candidates: r.items.length,
        hidden: r.hidden,
        bytes: dirBytes,
        bytesPartial,
        message: r.message,
      });

      setEntryPicker((cur) =>
        cur && cur.dir === picked.path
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
      // 入口弹窗已经打开、扫描也完成了，这条链路结束，放开闸门
      addBusyRef.current = false;
    }
  
}

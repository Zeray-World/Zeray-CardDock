// 从 src/pages/HomePage.tsx 的 HomePage 拆分：首页基础编辑、导入与确认弹窗组
import { EntryPickerModal, type EntryPickResult } from "@/components/home/entry-picker-modal";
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
import { ImportFolderModal, type ImportChoice } from "@/components/home/import-folder-modal";
import { AddMenu, type AddChoice, type AddStorage } from "@/components/home/add-menu";
import { FileViewer } from "@/components/home/file-viewer";
import {
  OpenFailureDialog,
  type OpenFailure,
} from "@/components/home/open-failure-dialog";
import {
  ConfirmDialog,
  DeletePageModal,
  PageModal,
  ProgramModal,
  type DeletePageNode,
  type DeletePick,
  type PageFormValue,
  type ProgramFormValue,
} from "@/components/home/launcher-modals";

export function HomeBasicModalsSection(props: Record<string, any>) {
  const { activePage, activeTab, addMenuOpen, bulkConfirm, confirmDelete, copying, data, deleteNodes, deletePageOpen, entryPicker, gameLink, handleAddChoice, handleDeletePage, handleDeleteSelected, handleEntryPicked, handleGameLinkPicked, handleImportConfirm, handleOpen, importFolder, openFailure, pageModal, pendingDelete, pendingRedirectRef, prefs, programModal, selectedItems, setAddMenuOpen, setBulkConfirm, setDeletePageOpen, setEntryPicker, setGameLink, setImportFolder, setOpenFailure, setPageModal, setPendingDelete, setProgramModal, setViewerItem, submitPage, submitProgram, viewerItem } = props;
  return (
    <>
<ProgramModal
        isOpen={programModal !== null}
        mode={programModal?.mode ?? "create"}
        initial={programModal?.mode === "edit" ? programModal.item : null}
        pageName={activeTab?.name ?? ""}
        copyDefault={prefs.copyOnAdd}
        findDuplicate={(path,config) => {
          if (!data) return null;
          // 编辑时排除这张卡自己，否则一打开就报"重复"
          const exceptId = programModal?.mode === "edit" ? programModal.item.id : undefined;
          return findDuplicateItem(data, path, exceptId, config)?.item.name ?? null;
        }}
        onClose={() => setProgramModal(null)}
        onSubmit={submitProgram}
      />

      {/* 选入口：扫源目录列出**所有**文件（不限扩展名），选完才决定立即复制还是入队 */}
      <EntryPickerModal
        isOpen={entryPicker !== null}
        sourceDir={entryPicker?.dir ?? null}
        sourceName={entryPicker?.name ?? ""}
        scanning={entryPicker?.scanning ?? false}
        candidates={entryPicker?.candidates ?? []}
        total={entryPicker?.total ?? 0}
        hidden={entryPicker?.hidden ?? 0}
        error={entryPicker?.error ?? ""}
        dirBytes={entryPicker?.bytes ?? 0}
        dirBytesPartial={entryPicker?.bytesPartial === true}
        onClose={() => {
          // ⚠️ 关窗时必须清掉重定向上下文。
          //    `pendingRedirectRef` 只在 handleEntryPicked 内部被清空，
          //    用户直接 Esc / 点 × 关掉选入口窗口这条路径以前**完全没清** ——
          //    于是下一次正常「添加 → 一整个文件夹 → 复制」走到 handleEntryPicked 时
          //    pending 还是旧值，直接跳进重定向收尾：把**那张旧卡片**的 path
          //    改成刚复制的新目录，还提示「已重定向」。用户只想新建一张卡，
          //    结果旧卡被改且它的旧副本可能被移进 backups。
          pendingRedirectRef.current = null;
          setEntryPicker(null);
        }}
        onPick={(r) => void handleEntryPicked(r)}
      />

      {/* 「游戏或项目 + 引用」的挑入口弹窗：同一个组件，mode="link" 只建引用卡 */}
      <EntryPickerModal
        mode="link"
        isOpen={gameLink !== null}
        sourceDir={gameLink?.dir ?? null}
        sourceName={gameLink?.name ?? ""}
        scanning={gameLink?.scanning ?? false}
        candidates={gameLink?.candidates ?? []}
        total={gameLink?.total ?? 0}
        hidden={gameLink?.hidden ?? 0}
        error={gameLink?.error ?? ""}
        onClose={() => setGameLink(null)}
        onPick={(r) => void handleGameLinkPicked(r)}
      />

      {/* 「+ 添加」：先问"你要添加什么"，再走对应的流程 */}
      <AddMenu
        isOpen={addMenuOpen}
        onClose={() => setAddMenuOpen(false)}
        onPick={handleAddChoice}
        // 正在复制/导入时禁用面板里的按钮，防止连点触发多次文件选择
        busy={copying ? "file" : null}
      />

      {/* 导入目录：先扫描，再让用户决定「怎么加进来」 */}
      <ImportFolderModal
        isOpen={importFolder !== null}
        folderPath={importFolder?.path ?? null}
        // 复制模式：向导里不显示「记住这个目录」，改为说明副本已脱离源目录
        copyIntoLibrary={importFolder?.copyIntoLibrary === true}
        warnThreshold={prefs.bigDirWarnThreshold}
        hardThreshold={prefs.bigDirHardThreshold}
        onClose={() => setImportFolder(null)}
        onConfirm={(choice) => void handleImportConfirm(choice)}
      />

      {/* 内置查看器（图片 / 视频 / 音频） */}
      <FileViewer
        isOpen={viewerItem !== null}
        item={viewerItem}
        onClose={() => setViewerItem(null)}
        onOpenExternal={(item) => {
          setViewerItem(null);
          void handleOpen({ ...item, kind: "program" }, { skipDedupe: true });
        }}
      />

      {/* 打开失败详情：完整错误 + 复制 + 用内置查看器打开 */}
      <OpenFailureDialog
        failure={openFailure}
        onClose={() => setOpenFailure(null)}
        onOpenInternal={(item) => {
          // 系统默认程序打不开时，内置查看器往往还能用 —— 因为它自己解码，
          // 不依赖系统文件关联（这正是用户遇到的 .jpg 关联坏掉的情况）
          // ⚠️ 必须同时关掉失败详情：不关的话两个 Modal 会叠在一起，
          //    Esc 只关最上层，用户要按两次才回到界面，而底层的失败详情
          //    会在查看器关掉后重新露出来。
          setOpenFailure(null);
          setViewerItem(item);
        }}
      />

      <ConfirmDialog
        isOpen={bulkConfirm}
        title={`删除选中的 ${selectedItems.length} 个？`}
        description={
          // ⚠️ 文案必须和实际行为一致。以前固定写「不会删你电脑上的任何文件」，
          //    但批量删除在 autoBackup 开启（默认）时会把 library 里的副本
          //    移进 backups/ —— 文件位置确实变了，用户基于错误承诺点了确认。
          `只删「程序列表.json」里的记录，你电脑上原位置的文件不受影响。\n` +
          (prefs.autoBackup
            ? `复制进程序目录的整份副本（「复制目录」进来的会连整个项目目录一起）会先${
                prefs.backupCompress ? `压缩为 ${prefs.backupFormat} ` : ""
              }移到 backups/（可在「设置 → 高级 → 备份」还原）。`
            : "注意：自动备份已关闭，复制进程序目录的副本会被永久删除。") +
          "\n换电脑后原来的路径全失效时，用这个一次清掉再重新添加最省事。"
        }
        confirmText="删除选中"
        onClose={() => setBulkConfirm(false)}
        onConfirm={handleDeleteSelected}
      />

      {/* 删除分页：列表选一个 → 二次确认 → 连带删 library 副本 */}
      <DeletePageModal
        isOpen={deletePageOpen}
        nodes={deleteNodes}
        onClose={() => setDeletePageOpen(false)}
        onDelete={(pick) => void handleDeletePage(pick)}
      />

      <PageModal
        isOpen={pageModal !== null}
        mode={pageModal?.mode ?? "create"}
        initial={
          pageModal?.mode === "edit"
            ? pageModal.scope === "big"
              ? { name: pageModal.page.name, icon: pageModal.page.icon }
              : { name: pageModal.tab.name, icon: pageModal.tab.icon }
            : null
        }
        defaultScope="small"
        hostPageName={activePage?.name ?? ""}
        onClose={() => setPageModal(null)}
        onSubmit={submitPage}
      />

      <ConfirmDialog
        isOpen={pendingDelete !== null}
        title="删除这个程序？"
        description={`只会从列表里移除「${pendingDelete?.item.name ?? ""}」，你电脑上原位置的文件不受影响。${
          pendingDelete && isLibraryPath(pendingDelete.item.path)
            ? prefs.autoBackup
              ? `\n程序目录里的整份副本（复制目录进来的会连整个项目目录一起）会先${
                  prefs.backupCompress ? `压缩为 ${prefs.backupFormat} ` : ""
                }移到 backups/，之后能在「设置 → 高级 → 备份」里还原。`
              : "\n注意：自动备份已关闭，程序目录里的这份副本会被永久删除。"
            : ""
        }`}
        confirmText="删除"
        onClose={() => setPendingDelete(null)}
        onConfirm={confirmDelete}
      />
    </>
  );
}

/**
 * 桌面整理与拖入清单
 * ==================
 * 右下角小按钮打开「桌面清单」；也支持从资源管理器直接拖入文件 / 文件夹。
 * 列表支持搜索、移除撤销、逐项切换「按路径 / 复制到程序内」，也可一键全选，
 * 确认后统一通过后端的 scan_organizer / collect_organizer 处理。
 */

import {
  Modal,
  ModalBody,
  ModalContent,
  ModalOverlay,
  Portal,
} from "@chakra-ui/react";
import {
  AppWindow,
  ArrowRight,
  Check,
  Copy,
  File,
  Folder,
  FolderInput,
  Link2,
  Monitor,
  Search,
  TriangleAlert,
  Undo2,
  X,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useDynamicIsland } from "@/components/ui/dynamic-island";
import { useThemeSurface } from "@/hooks/use-theme-surface";
import { native } from "@/lib/native-bridge";
import {
  isExecutablePath,
  normalizeStoredPath,
  type LauncherItem,
  type LauncherTab,
} from "@/lib/launchers";

const ISLAND_ID = "desktop-organizer";
const ROW_HEIGHT = 62;

interface OrgRow {
  name: string;
  path: string;
  dir: boolean;
  size: number;
  copy?: boolean;
  entry?: string;
  error?: string;
}

interface OrgProgress {
  done: number;
  total?: number;
  bytes?: number;
  name?: string;
}

interface OrgScanResult {
  rows: OrgRow[];
  folder: string;
  warning?: string;
  error?: string;
}

interface OrgCollectResult {
  results: Array<{ index: number; path: string; container: string | null }>;
  errors: Array<{ index: number; message: string }>;
  error?: string;
}

function formatSize(bytes: number): string {
  if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + " MB";
  if (bytes >= 1024) return Math.ceil(bytes / 1024) + " KB";
  return bytes + " B";
}

function newOrganizerItemId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `item_${crypto.randomUUID()}`;
    }
  } catch {
    /* fall through */
  }
  return `item_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

function OrgList({
  rows,
  edit,
  add,
  remove,
}: {
  rows: OrgRow[];
  edit: (row: OrgRow) => void;
  add: (row: OrgRow) => void;
  remove: (row: OrgRow) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [startRow, setStartRow] = useState(0);
  const [visibleCount, setVisibleCount] = useState(18);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setVisibleCount(Math.ceil(el.clientHeight / ROW_HEIGHT) + 10);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const start = Math.min(startRow, Math.max(0, rows.length - visibleCount));

  return (
    <div
      ref={listRef}
      className="org-list"
      onScroll={(e) => setStartRow(Math.max(0, Math.floor(e.currentTarget.scrollTop / ROW_HEIGHT) - 5))}
    >
      {!rows.length && <div className="org-empty">没有符合条件的项目</div>}
      <div style={{ height: rows.length * ROW_HEIGHT, position: "relative" }}>
        {rows.slice(start, start + visibleCount).map((row, index) => {
          const exec = isExecutablePath(row.name);
          const RowIcon = row.dir ? Folder : exec ? AppWindow : File;
          return (
            <div
              key={row.path}
              className="org-row"
              style={{ top: (start + index) * ROW_HEIGHT, height: ROW_HEIGHT }}
            >
              <span
                className="org-mark"
                data-kind={row.dir ? "folder" : exec ? "program" : "file"}
              >
                <RowIcon size={18} />
              </span>
              <div className="org-name" title={row.error || row.path}>
                <strong>{row.name}</strong>
                <small className={row.error ? "org-error" : ""}>
                  {row.error || (row.dir ? "文件夹" : formatSize(row.size)) + " · " + row.path}
                </small>
              </div>
              <button
                type="button"
                className="org-mode"
                aria-pressed={!!row.copy}
                title={row.copy ? "改为按路径添加" : "改为直接复制到程序内"}
                onClick={() => edit({ ...row, copy: !row.copy, error: undefined })}
              >
                {row.copy ? (
                  <>
                    <Copy size={14} />
                    复制到程序内
                  </>
                ) : (
                  <>
                    <Link2 size={14} />
                    按路径添加
                  </>
                )}
              </button>
              <button
                type="button"
                className="org-add-one"
                title={(row.copy ? "复制到程序内并添加" : "按路径添加") + "（仅此项）"}
                aria-label={"添加 " + row.name}
                onClick={() => add(row)}
              >
                <Check size={16} strokeWidth={2.6} />
              </button>
              <button
                type="button"
                title="仅从清单移除"
                aria-label={"移除 " + row.name}
                onClick={() => remove(row)}
              >
                <X size={16} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function DesktopOrganizer({
  tab,
  blocked,
  save,
}: {
  tab: LauncherTab;
  blocked: boolean;
  save: (items: LauncherItem[]) => Promise<void>;
}) {
  const theme = useThemeSurface();
  const toast = useDynamicIsland();
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const [rows, setRows] = useState<OrgRow[]>([]);
  const [folderRow, setFolderRow] = useState<OrgRow | undefined>(undefined);
  const [wholeFolder, setWholeFolder] = useState(false);
  const [singleFileAsk, setSingleFileAsk] = useState(false);
  const [undoStack, setUndoStack] = useState<Array<{ row: OrgRow; position: number }>>([]);
  const [query, setQuery] = useState("");
  const [errorNote, setErrorNote] = useState("");
  const [busyText, setBusyText] = useState("");
  const [progressText, setProgressText] = useState("");
  const [pendingSave, setPendingSave] = useState<LauncherItem[]>([]);

  const pendingErrorsRef = useRef<OrgRow[]>([]);
  const busyRef = useRef(false);
  const targetRef = useRef<{ tab: LauncherTab; save: (items: LauncherItem[]) => Promise<void> }>({
    tab,
    save,
  });
  const dropTimestampRef = useRef(0);

  const themeStyle = theme.isLiquid ? "液态玻璃" : theme.isFrost ? "毛玻璃" : "纯色";

  const pushProgress = (label: string, progress: OrgProgress) => {
    const text = progress.total
      ? `${progress.done} / ${progress.total} 项${progress.bytes ? " · " + formatSize(progress.bytes) : ""}`
      : `已读取 ${progress.done} 项`;
    setProgressText(text);
    toast.update(ISLAND_ID, {
      title: label,
      description: text + (progress.name ? " · " + progress.name : ""),
      duration: null,
      status: "loading",
      elevated: true,
      progress: progress.total ? Math.floor((100 * progress.done) / progress.total) : undefined,
    });
  };

  async function runTask(label: string, work: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyText(label);
    setProgressText("正在准备…");
    toast.update(ISLAND_ID, {
      title: label,
      duration: null,
      status: "loading",
      elevated: true,
    });

    let polling = true;
    let inFlight = false;
    const timer = window.setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      const progress = await native.call<OrgProgress>("organizer_progress");
      if (polling && progress && typeof progress.done === "number") pushProgress(label, progress);
      inFlight = false;
    }, 210);

    try {
      await work();
    } catch (err) {
      setErrorNote(String(err instanceof Error ? err.message : err));
    } finally {
      polling = false;
      window.clearInterval(timer);
      busyRef.current = false;
      setBusyText("");
      toast.close(ISLAND_ID);
    }
  }

  function openOrganizer(paths: string[] | null) {
    if (open || busyRef.current || document.querySelector('[role="dialog"],dialog[open]')) return;
    if (blocked) {
      toast({
        title: "暂时无法整理",
        description: "请检查数据保护提示，或等待其他复制完成",
        status: "warning",
      });
      return;
    }
    targetRef.current = { tab, save };
    setSide(!paths);
    setOpen(true);
    setErrorNote("");
    setQuery("");
    setRows([]);
    setFolderRow(undefined);
    setWholeFolder(false);
    setPendingSave([]);
    pendingErrorsRef.current = [];
    setUndoStack([]);
    setSingleFileAsk(false);

    void runTask(paths ? "正在读取清单" : "正在梳理桌面", async () => {
      const [result] = await Promise.all([
        native.call<OrgScanResult>("scan_organizer", paths),
        new Promise<void>((resolve) => setTimeout(resolve, 440)),
      ]);
      if (!result || result.error) {
        throw new Error(result?.error || "请在桌面客户端使用此功能");
      }
      setRows(result.rows);
      setErrorNote(result.warning || "");
      if (result.folder) {
        setFolderRow({
          path: result.folder,
          dir: true,
          name: result.folder.split(/[\\/]/).pop() || result.folder,
          size: 0,
        });
      }
      setSingleFileAsk(
        paths?.length === 1 && !result.folder && result.rows.length === 1 && !result.rows[0].dir
      );
    });
  }

  const openRef = useRef(openOrganizer);
  openRef.current = openOrganizer;

  useEffect(() => {
    let warningTimer = 0;
    let dragDepth = 0;

    const isFileDrag = (e: DragEvent) => e.dataTransfer?.types.includes("Files");
    const onDragEnter = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      dragDepth += 1;
      setDropActive(true);
    };
    const onDragLeave = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      dragDepth -= 1;
      if (dragDepth <= 0) {
        dragDepth = 0;
        setDropActive(false);
      }
    };
    const onDragOver = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    let dropId=""
    const onDrop = (e: DragEvent) => {
      dropId=(e.target as HTMLElement)?.closest<HTMLElement>(".program-card")?.dataset.itemId||""
      if (!isFileDrag(e)) return;
      e.preventDefault();
      dragDepth = 0;
      setDropActive(false);
      window.clearTimeout(warningTimer);
      dropTimestampRef.current = Date.now();
      warningTimer = window.setTimeout(() => {
        if (dropTimestampRef.current) {
          toast({
            title: "未收到文件路径",
            description: "请更新 pywebview，或通过添加菜单选择文件",
            status: "warning",
            duration: 4500,
          });
        }
      }, 3200);
    };
    const onNativeDrop = (e: Event) => {
      const paths = (e as CustomEvent<string[]>).detail;
      if (paths != null && paths.length) {
        dropTimestampRef.current = 0;
        window.clearTimeout(warningTimer);
        const request=new CustomEvent("studio-drop",{detail:{id:dropId,paths},cancelable:true})
        dropId=""
        if(window.dispatchEvent(request))openRef.current(paths);
      }
    };

    window.addEventListener("dragenter", onDragEnter, true);
    window.addEventListener("dragleave", onDragLeave, true);
    window.addEventListener("dragover", onDragOver, true);
    window.addEventListener("drop", onDrop, true);
    window.addEventListener("carddock-drop", onNativeDrop);
    return () => {
      window.clearTimeout(warningTimer);
      window.removeEventListener("dragenter", onDragEnter, true);
      window.removeEventListener("dragleave", onDragLeave, true);
      window.removeEventListener("dragover", onDragOver, true);
      window.removeEventListener("drop", onDrop, true);
      window.removeEventListener("carddock-drop", onNativeDrop);
    };
  }, [toast]);

  const list = wholeFolder && folderRow ? [folderRow] : rows;
  const filteredRows = useMemo(
    () => rows.filter((row) => row.name.toLowerCase().includes(query.trim().toLowerCase())),
    [rows, query]
  );
  const copyCount = useMemo(() => list.filter((row) => row.copy).length, [list]);

  function setAllCopy(copy: boolean) {
    setRows((prev) => prev.map((row) => ({ ...row, copy, error: undefined })));
  }

  function addAll(forceCopy?: boolean, visibleOnly=false) {
    const target = targetRef.current;
    const selected = (visibleOnly?filteredRows:list).map((row) => ({ ...row, copy: forceCopy ?? !!row.copy }));

    void runTask("正在添加到分页", async () => {
      setErrorNote("");
      let items: LauncherItem[] = visibleOnly ? [] : pendingSave;
      let errors: OrgRow[] = pendingErrorsRef.current;
      let skipped = 0;

      if (!items.length) {
        const existing = new Set(target.tab.items.map((it) => normalizeStoredPath(it.path)));
        const tasks = selected.filter(
          (row) => row.copy || row.entry || !existing.has(normalizeStoredPath(row.path))
        );
        skipped = selected.length - tasks.length;
        if (tasks.length) {
          const result = await native.call<OrgCollectResult>("collect_organizer", tasks);
          if (!result || result.error) {
            throw new Error(result?.error || "无法添加，请检查桌面客户端");
          }
          errors = result.errors.map((err) => ({ ...tasks[err.index], error: err.message }));
          items = result.results.map((res) => {
            const task = tasks[res.index];
            const isFolder = task.dir && !task.entry;
            const item: LauncherItem = {
              id: newOrganizerItemId(),
              name: task.name,
              path: res.path,
              kind: !isFolder && isExecutablePath(res.path) ? "program" : "file",
              isDir: isFolder,
              copied: task.copy,
              originalPath: task.copy ? task.path : undefined,
              containerPath: res.container || undefined,
              icon: isFolder ? "preset:folder" : undefined,
              origin: "manual",
              addedAt: Date.now(),
            };
            return item;
          });
        }
      }

      if (items.length) {
        setPendingSave(items);
        try {
          await target.save(items);
        } catch (err) {
          pendingErrorsRef.current = errors;
          throw err;
        }
        pendingErrorsRef.current = [];
        setPendingSave([]);
      }

      const summary =
        "新增 " +
        items.length +
        " 项" +
        (skipped ? " · 跳过已有路径 " + skipped + " 项" : "");

      if(visibleOnly && filteredRows.length<rows.length){
        const remaining=rows.filter(r=>!selected.some(x=>x.path===r.path))
        setRows([...remaining,...errors]);setQuery("");setUndoStack([]);setErrorNote(summary+(errors.length?" · 部分失败":""));return
      }
      if (errors.length) {
        setErrorNote(summary + " · " + errors.length + " 项未添加 · " + errors[0].error);
        setRows(errors);
        setWholeFolder(false);
        setFolderRow(undefined);
        setSingleFileAsk(false);
        setUndoStack([]);
        setQuery("");
        return;
      }

      setOpen(false);
      toast({
        title: summary,
        description: "已保存到「" + target.tab.name + "」",
        status: "success",
        duration: 3200,
      });
    });
  }

  /** 单个添加：只处理这一行，成功后立刻从清单里移除 */
  function addOne(row: OrgRow) {
    if (busyRef.current || pendingSave.length) return;
    const target = targetRef.current;
    const task: OrgRow = { ...row, copy: !!row.copy, error: undefined };
    const removedIndex = rows.findIndex((r) => r.path === row.path);

    void runTask("正在添加到分页", async () => {
      setErrorNote("");
      const existing = new Set(target.tab.items.map((it) => normalizeStoredPath(it.path)));
      if (!task.copy && !task.entry && existing.has(normalizeStoredPath(task.path))) {
        const message = "当前分页已有这个路径";
        setRows((prev) =>
          prev.map((r) => (r.path === row.path ? { ...r, error: message } : r))
        );
        toast({
          title: "没有添加",
          description: `「${row.name}」${message}`,
          status: "warning",
          duration: 2600,
        });
        return;
      }

      const result = await native.call<OrgCollectResult>("collect_organizer", [task]);
      if (!result || result.error) {
        throw new Error(result?.error || "无法添加，请检查桌面客户端");
      }
      const failed = result.errors[0];
      const res = result.results[0];
      if (failed || !res) {
        const message = failed?.message || "添加失败";
        setRows((prev) =>
          prev.map((r) => (r.path === row.path ? { ...r, error: message } : r))
        );
        setErrorNote(`${row.name} 未添加 · ${message}`);
        return;
      }

      const isFolder = task.dir && !task.entry;
      const item: LauncherItem = {
        id: newOrganizerItemId(),
        name: task.name,
        path: res.path,
        kind: !isFolder && isExecutablePath(res.path) ? "program" : "file",
        isDir: isFolder,
        copied: task.copy,
        originalPath: task.copy ? task.path : undefined,
        containerPath: res.container || undefined,
        icon: isFolder ? "preset:folder" : undefined,
        origin: "manual",
        addedAt: Date.now(),
      };
      setPendingSave([item]);
      try {
        await target.save([item]);
      } catch (err) {
        setRows((prev) =>
          prev.map((r) =>
            r.path === row.path
              ? {
                  ...r,
                  error: task.copy
                    ? "已复制，但保存失败，请点底部重试保存"
                    : "保存失败，请点底部重试保存",
                }
              : r
          )
        );
        throw err;
      }
      setPendingSave([]);
      setRows((prev) => prev.filter((r) => r.path !== row.path));
      // 清单少了一项，后面记录的撤销位置要一起前移，否则「撤销移除」会插错位置
      setUndoStack((prev) =>
        prev
          .filter((entry) => entry.row.path !== row.path)
          .map((entry) =>
            removedIndex >= 0 && entry.position > removedIndex
              ? { ...entry, position: entry.position - 1 }
              : entry
          )
      );
      toast({
        title: `已添加「${row.name}」`,
        description: `已保存到「${target.tab.name}」`,
        status: "success",
        duration: 3000,
      });
    });
  }

  const isChoice = singleFileAsk || wholeFolder;
  const entryCandidates = useMemo(
    () => (wholeFolder ? rows.filter((row) => !row.dir && isExecutablePath(row.name)) : []),
    [rows, wholeFolder]
  );

  return (
    <Fragment>
      <Portal>
        <button
          className="org-fab"
          title="梳理桌面 · 也可以直接拖入文件或文件夹"
          aria-label="梳理桌面"
          onClick={() => openOrganizer(null)}
        >
          <FolderInput size={21} />
        </button>
        {dropActive && !open && (
          <div className="org-drop">
            <FolderInput size={30} />
            松开以添加到「{tab.name}」
          </div>
        )}
      </Portal>

      <Modal
        isOpen={open}
        onClose={() => {}}
        closeOnOverlayClick={false}
        closeOnEsc={false}
        motionPreset="none"
        blockScrollOnMount
        isCentered
      >
        <ModalOverlay bg={theme.overlayBg} backdropFilter="blur(9px)" />
        <ModalContent
          className={"org-panel " + (side ? "org-side" : "org-center")}
          maxW={side ? "min(520px, 96vw)" : "min(660px, 96vw)"}
          my={0}
          ml={side ? "auto" : undefined}
          mr={side ? "16px" : undefined}
          borderRadius="24px"
          color={theme.cardText}
          background={theme.modalBg}
          backdropFilter={theme.modalBackdropFilter}
          border={"1px solid " + theme.panelBorder}
          overflow="hidden"
          aria-label={side ? "梳理桌面" : "拖入清单"}
        >
          <ModalBody display="flex" flexDirection="column" p={0} minH={0}>
            <div className="org-head">
              <div className="org-line">
                <span className="org-mark">
                  {side ? <Monitor size={21} /> : <FolderInput size={21} />}
                </span>
                <div className="org-name">
                  <h2>
                    {side
                      ? themeStyle
                      : singleFileAsk
                        ? "如何添加这个文件？"
                        : folderRow?.name || "拖入清单"}
                  </h2>
                  <small>
                    {side ? "桌面清单" : themeStyle}　→　{targetRef.current.tab.name}
                  </small>
                </div>
                {folderRow && !busyText && !pendingSave.length && (
                  <button type="button" onClick={() => setWholeFolder(!wholeFolder)}>
                    {wholeFolder ? "返回清单" : "整个文件夹"}
                  </button>
                )}
              </div>
            </div>

            {errorNote && (
              <div role="alert" className="org-note" title={errorNote}>
                {errorNote}
              </div>
            )}

            {busyText ? (
              <div role="status" className="org-wait">
                <strong>{busyText}</strong>
                <span>{progressText}</span>
                <i />
              </div>
            ) : pendingSave.length ? (
              <div className="org-empty">
                {pendingSave.some((it) => it.copied)
                  ? "副本已保留，重试保存不会重复复制。"
                  : "还没保存成功，请点底部重试保存。"}
              </div>
            ) : isChoice ? (
              <div className="org-choice">
                <strong title={list[0]?.path}>{list[0]?.name}</strong>
                <small>{list[0]?.path}</small>
                {wholeFolder && folderRow && entryCandidates.length > 0 && (
                  <label>
                    打开方式
                    <select
                      value={folderRow.entry || ""}
                      onChange={(e) =>
                        setFolderRow({ ...folderRow, entry: e.target.value })
                      }
                    >
                      <option value="">打开文件夹</option>
                      {entryCandidates.map((row) => (
                        <option key={row.path} value={row.name}>
                          启动 {row.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <button type="button" onClick={() => addAll(false)}>
                  <Link2 size={19} />
                  存成快捷方式 <small>保留原路径</small>
                  <ArrowRight size={16} />
                </button>
                <button type="button" onClick={() => addAll(true)}>
                  <Copy size={19} />
                  直接复制到程序内 <small>{wholeFolder ? "含所有子目录" : "仅复制此文件"}</small>
                  <ArrowRight size={16} />
                </button>
                <small>
                  {wholeFolder
                    ? "整个文件夹会包含原清单的所有内容，包括从清单移除的项目。"
                    : "依赖其他文件的程序，请拖入整个安装目录。快捷方式会自动展开成它真正指向的文件再复制。"}
                </small>
              </div>
            ) : (
              <>
                <div className="org-tools">
                  <label>
                    <Search size={15} />
                    <input
                      placeholder="搜索清单"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    title="全部存成快捷方式，点击底部全部添加确认"
                    onClick={() => setAllCopy(false)}
                  >
                    <Link2 size={14} />
                    全部按路径
                  </button>
                  <button
                    type="button"
                    title="全部复制到程序内，点击底部全部添加确认"
                    onClick={() => setAllCopy(true)}
                  >
                    <Copy size={14} />
                    全部复制
                  </button>
                </div>
                <OrgList
                  rows={filteredRows}
                  edit={(row) =>
                    setRows((prev) => prev.map((r) => (r.path === row.path ? row : r)))
                  }
                  add={addOne}
                  remove={(row) => {
                    setUndoStack((prev) => [
                      ...prev,
                      { row, position: rows.indexOf(row) },
                    ]);
                    setRows((prev) => prev.filter((r) => r !== row));
                  }}
                />
                <div className="org-summary">
                  <span>
                    {rows.length} 项 · {rows.length - copyCount} 快捷方式 · {copyCount} 复制
                  </span>
                  {undoStack.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const { row, position } = undoStack[undoStack.length - 1];
                        const next = [...rows];
                        next.splice(position, 0, row);
                        setRows(next);
                        setUndoStack(undoStack.slice(0, -1));
                      }}
                    >
                      <Undo2 size={14} />
                      撤销移除
                    </button>
                  )}
                </div>
              </>
            )}

            <div className="org-foot">
              <small title="移除只影响本次清单。单独复制 .lnk 会复制其目标文件。">
                {busyText
                  ? "请保持窗口打开"
                  : query && !isChoice
                    ? "搜索仅筛选显示"
                    : copyCount && rows.some((row) => row.copy && /[.]lnk$/i.test(row.name))
                      ? "快捷方式将复制目标文件"
                      : "不移动或删除原件"}
              </small>
              <button
                type="button"
                disabled={!!busyText}
                onClick={() => setOpen(false)}
              >
                取消
              </button>
              {!busyText && !isChoice && query.trim() && !pendingSave.length && <button className="ds-filter-add" type="button" disabled={!filteredRows.length} onClick={()=>addAll(undefined,true)}>仅添加筛选结果 ({filteredRows.length})</button>}
          {!busyText && (!isChoice || !!pendingSave.length) && (
                <button
                  type="button"
                  className="org-primary"
                  disabled={!list.length && !pendingSave.length}
                  onClick={() => addAll()}
                >
                  <Check size={15} />
                  {pendingSave.length ? "重试保存" : `全部添加 (${list.length})`}
                </button>
              )}
            </div>
          </ModalBody>
        </ModalContent>
      </Modal>
    </Fragment>
  );
}

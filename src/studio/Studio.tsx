import {
  Modal,
  ModalContent,
  ModalOverlay,
} from "@chakra-ui/react";
import { useState, useRef, useEffect, useLayoutEffect, useMemo } from "react";
import { useStudioTheme } from "./theme";
import { createPortal } from "react-dom";
import {
  Layers,
  Library,
  TimerReset,
  ArrowLeftRight,
  FolderInput,
  BarChart3,
  SlidersHorizontal,
  HardDrive,
  Globe,
  Plus,
  X,
  Play,
  ChevronUp,
  ChevronDown,
  ArrowRight,
  ArrowLeft,
  Save,
  Check,
  Search,
} from "lucide-react";
import {
  createId,
  normalizeLauncherData,
  isLibraryPath,
  isExecutablePath,
  removeRecentByIds,
  readRecentSync,
  type LauncherData as Data,
  type LauncherItem as Card,
} from "../lib/launchers";
import { rememberDeletions } from "../lib/sync-engine";
import {
  native,
  pickFolder,
  checkPathsExist,
  revealInFolder,
} from "../lib/native-bridge";
import { store } from "../lib/store";
import {
  activity,
  clearStats,
  hydrate,
  options,
  saveOptions,
  studioCall,
  invoke,
  recover,
  quiet,
  today,
} from "./runtime";
import {
  caption,
  pathKey,
  spelling,
  allCards,
  indexHits,
  rankHits,
  virtual,
  editCards,
  validLink,
  matchRule,
  mappedPath,
  launchKey,
  type Step,
} from "./model";
import "./studio.css";
export type Panel =
  | "plan"
  | "link"
  | "edit"
  | "library"
  | "stack"
  | "history"
  | "repair"
  | "scan"
  | "stats"
  | "move"
  | "transfer"
  | "settings"
  | "result";
const sections = [
  ["library", "收藏库", Library],
  ["plan", "组合启动", Layers],
  ["link", "网址卡片", Globe],
  ["scan", "自动整理", FolderInput],
  ["repair", "路径修复", ArrowLeftRight],
  ["history", "操作历史", TimerReset],
  ["stats", "使用统计", BarChart3],
  ["transfer", "迁移与空间", HardDrive],
  ["settings", "偏好设置", SlidersHorizontal],
] as const;
const fmt = (n = 0) =>
  n > 1024 ** 3
    ? (n / 1024 ** 3).toFixed(2) + " GB"
    : n > 1024 ** 2
      ? (n / 1024 ** 2).toFixed(1) + " MB"
      : Math.ceil(n / 1024) + " KB";
type Props = {
  data: Data;
  page: any;
  tab: any;
  selected: Card[];
  save: (d: Data) => Promise<{ ok: boolean; message: string }>;
  launch: (it: Card) => void;
  reveal: (it: Card) => void;
  goto: (hit: any) => void;
  clear: () => void;
  missing: Set<string>;
  active: boolean;
  toast: any;
};
type Open = {
  page: Panel;
  item?: Card;
  text?: string;
  key: number;
  guide: boolean;
};
const recent: Data[] = [],
  redo: Data[] = [];
let moving = false;
export function useStudio(p: Props) {
  const live = useRef(p);
  live.current = p;
  const [panel, setPanel] = useState<Open | null>(null);
  const [rev, setRev] = useState(0);
  const [running, setRunning] = useState<any>({});
  const [conflicts, setConflicts] = useState("");
  const [ready, setReady] = useState(false);
  const [zoom, setZoom] = useState(0);
  const show = (page: Panel = "library", item?: Card, text?: string) =>
    setPanel((previous) => ({
      page,
      item,
      text,
      key: (previous?.key ?? 0) + 1,
      // Only an entry into the workbench starts a tour. Direct card commands
      // and navigating back to the library keep their original behavior.
      guide: !previous && page === "library",
    }));
  const close = () => setPanel(null);

  const notify = (s: string) =>
    p.toast({ title: s, status: "info", duration: 3000 });
  async function save(d: Data) {
    const old = live.current.data;
    if (p.data !== old) throw Error("卡片已变化，请重新操作");
    const r = await live.current.save(d);
    if (!r.ok) {
      throw new Error(r.message || "写入失败");
    }
    live.current.clear();
    close();
    return old;
  }
  async function travel(forward = false) {
    const source = forward ? redo : recent,
      target = forward ? recent : redo;
    if (moving || !source.length) return notify("没有更多记录");
    if (
      !confirm(
        "恢复这一步的卡片和分页？文件不会随之移动，已备份的文件需要从备份面板还原。",
      )
    )
      return;
    moving = true;
    try {
      const old = await save(source[source.length - 1]);
      source.pop();
      target.push(old);
    } catch (e) {
      notify(String(e));
    } finally {
      moving = false;
    }
  }
  useEffect(() => {
    let stop = false;
    hydrate()
      .catch(console.warn)
      .finally(() => {
        if (!stop) setReady(true);
      });
    const refresh = () => setRev((v) => v + 1);
    const history = (e: any) => {
      if (moving) return;
      recent.push(e.detail.previous);
      if (recent.length > 30) recent.shift();
      redo.splice(0);
    };
    const open = (e: any) => show(e.detail || "library");
    const fire = (e: any) => {
      const [id, mode] = e.detail,
        props = live.current;
      const hit = hitsOf(props.data).find((h) => h.item.id === id);
      if (!hit) return;
      if (mode === "goto") props.goto(hit);
      else if (mode === "folder") props.reveal(hit.item);
      else
        props.launch(
          mode === "admin" ? { ...hit.item, admin: true } : hit.item,
        );
    };
    const drop = (e: any) => {
      const { id, paths } = e.detail;
      const it = hitsOf(live.current.data).find((h) => h.item.id === id)?.item;
      if (
        !it ||
        !it.path.toLowerCase().endsWith(".exe") ||
        it.kind === "file" ||
        virtual(it)
      )
        return;
      e.preventDefault();
      if (
        !confirm(
          "用「" + it.name + "」打开拖入的 " + paths.length + " 个文件？",
        )
      )
        return;
      void invoke("drop", { item: it, paths }).catch((e) => notify(String(e)));
    };
    const events = {
      "studio-drop": drop,
      "studio-launch": fire,
      "studio-saved": history,
      "studio-open": open,
      "studio-changed": refresh,
    };
    for (const [k, v] of Object.entries(events)) window.addEventListener(k, v);
    (window as any).cardDockChoices = () =>
      hitsOf(live.current.data).map(({ item: i, pageName, tabName }) => ({
        id: i.id,
        name: i.name,
        label: pageName + " / " + tabName + " · " + caption(i),
        text: [
          i.name,
          spelling(i.name),
          i.tags,
          i.alias,
          pageName,
          tabName,
          caption(i),
        ]
          .join(" ")
          .toLowerCase(),
        score: (i.favorite ? 5 : 0) + Math.min(activity[i.id]?.count || 0, 5),
      }));
    (window as any).studioRestore = async (rows, from, to) => {
      try {
        await live.current.save(
          recover(live.current.data, rows, from, to),
        );
        return { ok: true };
      } catch (e) {
        return { ok: false, message: String(e) };
      }
    };
    return () => {
      stop = true;
      for (const [k, v] of Object.entries(events))
        window.removeEventListener(k, v);
    };
  }, []);
  const cards = useMemo(
    () => (p.data ? allCards(p.data) : []),
    [p.data?.pages],
  );
  const bind = JSON.stringify([
    ...(options.quick ? [[options.quick, "@quick"]] : []),
    ...cards.filter((i) => i.hotkey).map((i) => [i.hotkey, i.id]),
  ]);
  useEffect(() => {
    if (!ready || !p.data) return;
    let canceled = false;
    const ids = JSON.parse(bind);
    studioCall("bind", ids).then((r) => {
      if (canceled) return;
      const msgs =
        r?.studio?.filter((v) => !v.ok).map((v) => v.combo + " " + v.message) ||
        [];
      if (ids.length > 100) msgs.push("最多绑定 100 项");
      setConflicts(msgs.join("，"));
      if (msgs.length) notify(msgs.join("，"));
    });
    return () => {
      canceled = true;
    };
  }, [bind, ready, !!p.data]);
  useEffect(() => {
    if (!ready) return;
    let stopped = false,
      busy = false,
      edge = false;
    const poll = async () => {
      if (stopped || busy) return;
      busy = true;
      try {
        const r = options.running
          ? await studioCall(
              "status",
              cards.map((c) => c.path),
            )
          : await studioCall("screen");
        if (stopped || !r?.ok) return;
        setRunning((prev) =>
          JSON.stringify(prev) === JSON.stringify(r.items || {})
            ? prev
            : r.items || {},
        );
        quiet(!!options.game && r.full, "game");
        if (r.edge && !edge && options.edge && !r.full) void studioCall("show");
        edge = r.edge;
      } finally {
        busy = false;
      }
    };
    const sleep = () => quiet(!!options.sleep && document.hidden, "sleep");
    document.addEventListener("visibilitychange", sleep);
    sleep();
    if (options.running || options.game || options.edge) void poll();
    else {
      quiet(false, "game");
      setRunning({});
    }
    const timer = setInterval(
      () => {
        if (options.running || options.game || options.edge) void poll();
      },
      options.edge ? 1100 : 5000,
    );
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", sleep);
    };
  }, [ready, rev, cards]);
  useEffect(() => {
    if (!ready) return;
    if (options.monitor != null) void studioCall("monitor", options.monitor);
    if (options.updates)
      void studioCall("update").then((r) => {
        if (r?.version && r.version.replace(/^v/, "") !== "2.5.7")
          notify("上游版本 " + r.version + "，可在工作台查看");
      });
  }, [ready]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (
        !e.ctrlKey ||
        e.isComposing ||
        !p.active ||
        document.querySelector('[role="dialog"],dialog[open]') ||
        (e.target as HTMLElement)?.closest("input,textarea,[contenteditable]")
      )
        return;
      if (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "y") {
        e.preventDefault();
        void travel(e.key.toLowerCase() === "y" || e.shiftKey);
      }
    };
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey && p.active && !panel && !options.locked) {
        e.preventDefault();
        setZoom((n) =>
          Math.min(240, Math.max(-100, n + (e.deltaY > 0 ? -20 : 20))),
        );
      }
    };
    window.addEventListener("keydown", keys);
    window.addEventListener("wheel", wheel, { passive: false });
    return () => {
      window.removeEventListener("keydown", keys);
      window.removeEventListener("wheel", wheel);
    };
  }, [p.active, panel, p.data]);
  useEffect(() => {
    document.body.classList.toggle("studio-auto", !!options.hideBar);
  }, [ready, rev]);
  const style = options.styles?.[p.page?.id] || {};
  const theme = useStudioTheme();
  return {
    p,
    show,
    close,
    panel,
    save,
    travel,
    running,
    conflicts,
    zoom,
    theme,
    style,
    rev,
  };
}
function hitsOf(d: Data) {
  return (d?.pages || []).flatMap((p) =>
    p.tabs.flatMap((t) =>
      t.items.map((item) => ({
        item,
        pageId: p.id,
        pageName: p.name,
        tabId: t.id,
        tabName: t.name,
      })),
    ),
  );
}
type Controller = ReturnType<typeof useStudio>;
export function Studio({ s }: { s: Controller }) {
  if (!s.panel || !s.p.data) return null;
  return createPortal(<Workspace s={s} />, document.body);
}
const guideNotes: Record<(typeof sections)[number][0], string> = {
  library:
    "这里汇总了所有分页的卡片。输入名称或拼音查找，点「定位」就能跳回原分页。常用的筛选条件可以保存为动态分页。",
  plan: "想一键打开浏览器和编辑器？从左侧跨分页选取卡片，在右侧排好顺序、设置等待秒数。选好「保存到」，点「创建组合」就会生成一张新卡片。",
  link: "把常用网站放进启动器。填写名称和完整网址，选好保存位置，点「添加网址」。网址卡片也能加入组合。",
  scan: "点「扫描桌面」或「发现已安装软件」查看候选项。你可以用规则把不同类型的文件分到不同分页，核对后再添加。",
  repair:
    "换盘或移动文件夹后，填入旧目录和新目录，点「预览路径替换」。核对并勾选要修复的卡片，原文件不会被移动。",
  history:
    "误删卡片时，先在回收站找「恢复卡片」。如果文件也被移走，请到「设置 → 高级 → 管理备份」还原文件。",
  stats:
    "查看今天打开了多少次应用，找出最常用的卡片。开启「隐私模式」后，系统会停止记录最近使用和启动次数。",
  transfer:
    "换电脑前先「统计占用」，选好要带走的文件库、图标和背景，再点「导出所选」。外部路径引用的程序需要另外迁移。",
  settings:
    "在这里设置悬浮搜索热键、游戏模式和分页布局。改好后记得点「保存偏好设置」。现在点「完成」回到收藏库，试着创建第一个组合吧。",
};

function BrandInput() {
  const [val, setVal] = useState<string>(() => options.brandName || "Zeray-World");
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef(val);
  latest.current = val;

  const commit = (raw: string) => {
    const next = raw || "Zeray-World";
    options.brandName = next;
    void saveOptions().catch(() => {});
  };
  useEffect(
    () => () => {
      if (timer.current !== undefined) window.clearTimeout(timer.current);
      if (latest.current && options.brandName !== latest.current) {
        options.brandName = latest.current;
        void saveOptions().catch(() => {});
      }
    },
    [],
  );
  return (
    <input
      className="ds-brand-input"
      type="text"
      value={val}
      maxLength={32}
      spellCheck={false}
      aria-label="工作台名称"
      title="自定义工作台名称（自动保存）"
      placeholder="Zeray-World"
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => {
        const next = e.target.value;
        setVal(next);
        latest.current = next;
        options.brandName = next;
        if (timer.current !== undefined) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
          timer.current = undefined;
          if (next) commit(next);
        }, 400);
      }}
      onBlur={() => {
        if (timer.current !== undefined) {
          window.clearTimeout(timer.current);
          timer.current = undefined;
        }
        const trimmed = latest.current.trim() || "Zeray-World";
        setVal(trimmed);
        latest.current = trimmed;
        commit(trimmed);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
      }}
    />
  );
}

function Workspace({ s }: { s: Controller }) {
  const {
    panel,
    close,
    show,
    p: { page: big, tab },
  } = s;
  const [step, setStep] = useState<number | null>(panel.guide ? 0 : null);
  const [busy, setBusy] = useState(false);
  const next = useRef<HTMLButtonElement>(null);
  const current = step === null ? null : sections[step];
  const page = current?.[0] ?? panel.page;
  const last = step === sections.length - 1;
  const finish = () => setStep(null);

  useLayoutEffect(() => {
    const root = document.querySelector(".dock-studio");
    const selected =
      root?.querySelector<HTMLButtonElement>("aside .chosen");
    selected?.scrollIntoView({ block: "nearest" });
    if (current) next.current?.focus({ preventScroll: true });
    else if (panel.guide) selected?.focus({ preventScroll: true });
  }, [current, panel.guide]);

  const handleClose = () => {
    if (current) finish();
    else if (!busy) close();
  };
  return (
    <Modal
      isOpen
      onClose={handleClose}
      isCentered
      motionPreset="scale"
      blockScrollOnMount={false}
    >
      <ModalOverlay bg="var(--ds-overlay)" backdropFilter="var(--ds-filter)" />
      <ModalContent
        className="dock-studio"
        aria-label={current ? "工作台引导" : "工作台"}
        style={s.theme.vars as React.CSSProperties}
        mx={4}
        my={0}
        maxW="min(1040px, 95vw)"
        w="min(1040px, 95vw)"
        h="min(765px, 92vh)"
        display="flex"
        flexDirection="row"
        bg="var(--ds-bg)"
        border="1px solid var(--ds-border)"
        borderRadius="22px"
        boxShadow="var(--ds-shadow)"
        p={0}
        overflow="hidden"
      >
      <aside>
        <strong>
          <Layers size={19} />
          CardDock
        </strong>
        <small>STUDIO　/　工作台</small>
        {sections.map(([id, title, Icon]) => (
          <button
            key={id}
            disabled={busy}
            aria-current={id === page ? (current ? "step" : "page") : undefined}
            className={id === page ? "chosen" : ""}
            onClick={() => {
              finish();
              show(id);
            }}
          >
            <Icon size={16} />
            {title}
          </button>
        ))}
        <div className="ds-grow" />
        <BrandInput />
      </aside>
      <article>
        <header className={current ? "ds-tour" : undefined}>
          {current ? (
            <>
              <div className="ds-tour-top">
                <strong>
                  工作台引导　{step + 1} / {sections.length}
                </strong>
                <div className="ds-tour-progress" aria-hidden="true">
                  {sections.map(([id], i) => (
                    <span key={id} data-filled={i <= step} />
                  ))}
                </div>
                <button className="ds-skip" onClick={finish}>
                  跳过引导
                </button>
                <button
                  title="关闭工作台"
                  aria-label="关闭工作台"
                  onClick={close}
                >
                  <X size={18} />
                </button>
              </div>
              <div aria-live="polite" aria-atomic="true">
                <h2>{current[1]}</h2>
                <p id="ds-tour-description">{guideNotes[current[0]]}</p>
              </div>
              <div className="ds-tour-actions">
                <small className="ds-grow">
                  下方为只读预览，点左侧菜单可直接使用。
                </small>
                <button disabled={step === 0} onClick={() => setStep(step - 1)}>
                  <ArrowLeft size={15} />
                  上一步
                </button>
                <button
                  className="main"
                  ref={next}
                  aria-describedby="ds-tour-description"
                  onClick={() => (last ? finish() : setStep(step + 1))}
                >
                  {last ? "完成" : "下一步"}
                  {last ? <Check size={15} /> : <ArrowRight size={15} />}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="ds-grow">
                <small>
                  {big.name}　/　{tab.name}
                </small>
                <h2>
                  {sections.find(([k]) => k === page)?.[1] ||
                    {
                      move: "批量移动",
                      edit: "卡片工具",
                      stack: panel.item?.name,
                      result: "详情",
                    }[page]}
                </h2>
              </div>
              <button
                title="关闭工作台"
                aria-label="关闭工作台"
                disabled={busy}
                onClick={close}
              >
                <X size={18} />
              </button>
            </>
          )}
        </header>
        <WorkspaceContent
          key={s.panel.key}
          s={s}
          page={page}
          preview={!!current}
          busy={busy}
          setBusy={setBusy}
        />
      </article>
      </ModalContent>
    </Modal>
  );
}

function WorkspaceContent({
  s,
  page,
  preview,
  busy,
  setBusy,
}: {
  s: Controller;
  page: Panel;
  preview: boolean;
  busy: boolean;
  setBusy: (value: boolean) => void;
}) {
  const {
    show,
    close,
    panel: { item, text },
    p: { data, page: big, tab, selected, launch, goto, missing },
    save,
    travel,
    running,
  } = s;
  const [message, msg] = useState(""),
    [q, query] = useState("");
  const [cfg, config] = useState(() => structuredClone(options));
  const [mode, filter] = useState("全部");
  const [rows, setRows] = useState<any[]>([]),
    [picked, pick] = useState<string[]>([]);
  const [extra, setExtra] = useState<any>({});
  const [recycled, recycle] = useState<any[]>([]);
  const hits = useMemo(() => hitsOf(data), [data]);
  const index = useMemo(
    () =>
      page === "library" || page === "plan" || page === "edit"
        ? indexHits(hits)
        : [],
    [hits, page],
  );
  const found = useMemo(() => rankHits(index, q, activity), [index, q]);
  const byId = useMemo(() => new Map(hits.map((h) => [h.item.id, h])), [hits]);
  const targets = data.pages.flatMap((p) =>
    p.tabs.map((t) => ({
      key: p.id + "|" + t.id,
      name: p.name + " / " + t.name,
      p,
      t,
    })),
  );
  const here = big.id + "|" + tab.id;
  const [dest, target] = useState(here);
  const [draft, setDraft] = useState<Card>(() => {
    if (item) return structuredClone(item);
    const id = createId("dock");
    return {
      id,
      name: "",
      kind: "program",
      addedAt: Date.now(),
      origin: "manual",
      icon: page === "link" ? "preset:browser" : "preset:layers",
      iconLocked: true,
      path: "carddock://launch/" + id,
      ...(page === "plan"
        ? {
            plan: {
              steps: (text === "page" ? tab.items : selected)
                .filter((i) => !i.plan)
                .map((i) => ({ id: i.id, delay: 0, enabled: true })),
              skip: true,
            },
          }
        : { url: "" }),
    };
  });
  const set = (k: string, v: any) => setDraft((x) => ({ ...x, [k]: v }));
  const patch = (x: any) => config((c) => ({ ...c, ...x }));
  const update = async (delta: any) => {
    Object.assign(options, delta);
    await saveOptions();
    msg("已保存");
    patch(delta);
  };
  const run = async (f: () => any) => {
    if (busy) return;
    setBusy(true);
    msg("");
    try {
      await f();
    } catch (e) {
      msg("操作未完成 · " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (preview) return;
    if (page === "history")
      void studioCall("history", options.retention ?? 30).then((r) => {
        setRows(r?.items || []);
        recycle(r?.deleted || []);
      });
    if (page === "settings")
      void studioCall("monitor").then((r) => setRows(r?.items || []));
  }, [page, preview]);
  const choose = (k: string) =>
    pick((a) => (a.includes(k) ? a.filter((x) => x !== k) : [...a, k]));
  const search = (hint = "名称、拼音、标签或路径") => (
    <div className="ds-line">
      <Search size={16} />
      <input
        placeholder={hint}
        value={q}
        onChange={(e) => query(e.target.value)}
      />
    </div>
  );
  const check = (label: string, on: boolean, fn: (v: boolean) => void) => (
    <label className="ds-check">
      <input
        type="checkbox"
        checked={!!on}
        onChange={(e) => fn(e.target.checked)}
      />
      {label}
    </label>
  );
  const select = (v: string, fn: (v: string) => void) => (
    <select value={v} onChange={(e) => fn(e.target.value)}>
      {targets.map((t) => (
        <option key={t.key} value={t.key}>
          {t.name}
        </option>
      ))}
    </select>
  );
  const btn = (
    name: string,
    cb: () => any,
    primary = false,
    disabled = false,
  ) => (
    <button
      className={primary ? "main" : ""}
      disabled={busy || disabled}
      onClick={() => run(cb)}
    >
      {name}
    </button>
  );
  const field = (name: string, key: string, hint = "") => (
    <label>
      {name}
      <input
        value={String(draft[key] ?? "")}
        placeholder={hint}
        onChange={(e) => set(key, e.target.value)}
      />
    </label>
  );
  const line = (c: Card, controls: any, sub?: string) => (
    <div className="ds-row" key={c.id}>
      <div className="ds-letter">
        {c.plan ? (
          <Layers size={17} />
        ) : c.url ? (
          <Globe size={17} />
        ) : (
          c.name[0]
        )}
      </div>
      <div className="ds-grow">
        <b>
          {c.name} {c.locked ? " · 已锁定" : ""}
        </b>
        <small title={caption(c)}>{sub || caption(c)}</small>
      </div>
      {controls}
    </div>
  );
  const add = async (items: Card[], key = dest, base = data) => {
    const next = structuredClone(base);
    const t = next.pages.flatMap((p) =>
      p.tabs.filter((t) => p.id + "|" + t.id === key),
    )[0];
    if (!t) throw Error("目标分页已变更");
    t.items.push(...items);
    await save(next);
  };
  const submit = async () => {
    if (!draft.name.trim()) throw Error("请填写名称");
    if (
      draft.plan &&
      !draft.plan.steps.some((x) => x.enabled && byId.has(x.id))
    )
      throw Error("请添加有效成员");
    if (
      (draft.url !== undefined || page === "link") &&
      !validLink(draft.url || "")
    )
      throw Error("请输入 http、https 或 steam://run/数字");
    if (
      draft.hotkey &&
      hits.some(
        (h) =>
          h.item.id !== draft.id &&
          h.item.hotkey?.toLowerCase() === draft.hotkey.toLowerCase(),
      )
    )
      throw Error("快捷键已分配");
    if (item) {
      if (!byId.has(item.id)) throw Error("卡片已移除");
      await save(
        editCards(data, (c) => (c.id === item.id ? { ...c, ...draft } : c)),
      );
    } else await add([draft]);
  };
  const plan = draft.plan,
    steps = plan?.steps || [];
  const change = (steps: Step[]) => set("plan", { ...plan, steps });
  const shift = (i: number, d: number) => {
    const a = [...steps];
    a.splice(i + d, 0, ...a.splice(i, 1));
    change(a);
  };
  const planUI = plan && (
    <>
      <div className="ds-line wrap">
        {check("卡片夹（点击展开）", draft.stack, (v) => set("stack", v))}
        {!draft.stack &&
          [
            ["parallel", "同时启动"],
            ["skip", "跳过已运行的 EXE"],
            ["stop", "失败即停止"],
            ["hide", "完成后隐藏"],
            ["quiet", "暂停媒体"],
          ].map(([key, label]) =>
            key === "stop" && plan.parallel ? null : (
              <span key={key}>
                {check(label, plan[key], (v) =>
                  set("plan", { ...plan, [key]: v }),
                )}
              </span>
            ),
          )}
      </div>
      <div className="ds-cols">
        <div>
          <h4>跨分页选取</h4>
          {search()}
          <div className="ds-scroll">
            {found
              .filter((h) => !h.item.plan)
              .map((h) => (
                <button
                  key={h.item.id}
                  className="ds-member"
                  disabled={steps.some((a) => a.id === h.item.id)}
                  onClick={() =>
                    change([
                      ...steps,
                      { id: h.item.id, delay: 0, enabled: true },
                    ])
                  }
                >
                  <Plus size={15} />
                  <div>
                    {h.item.name}
                    <small>
                      {h.pageName} / {h.tabName}
                    </small>
                  </div>
                </button>
              ))}
          </div>
        </div>
        <div>
          <h4>已选 {steps.length} 项 · 启动前等待（秒）</h4>
          <div className="ds-scroll tall">
            {!steps.length && (
              <p>从左侧选择卡片，或在首页勾选后点击「创建组合」。</p>
            )}
            {steps.map((step, i) => (
              <div
                key={step.id}
                className="ds-line step"
                draggable
                onDragStart={(e) =>
                  e.dataTransfer.setData("application/x-step", String(i))
                }
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  const n = e.dataTransfer.getData("application/x-step");
                  if (n) shift(+n, i - Number(n));
                }}
              >
                {check(
                  byId.get(step.id)?.item.name || "卡片已移除",
                  step.enabled,
                  (v) =>
                    change(
                      steps.map((a, j) => (j === i ? { ...a, enabled: v } : a)),
                    ),
                )}
                {!draft.stack && (
                  <input
                    type="number"
                    min={0}
                    max={600}
                    value={step.delay}
                    onChange={(e) =>
                      change(
                        steps.map((a, j) =>
                          j === i
                            ? {
                                ...a,
                                delay: Math.min(
                                  600,
                                  Math.max(0, +e.target.value),
                                ),
                              }
                            : a,
                        ),
                      )
                    }
                  />
                )}
                <button title="上移" disabled={!i} onClick={() => shift(i, -1)}>
                  <ChevronUp size={14} />
                </button>
                <button
                  title="下移"
                  disabled={i === steps.length - 1}
                  onClick={() => shift(i, 1)}
                >
                  <ChevronDown size={14} />
                </button>
                <button
                  title="移除"
                  onClick={() => change(steps.filter((_, j) => j !== i))}
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
      <small>
        顺序模式逐项等待，同时模式从点击时分别计时。带参数的程序保留多配置启动。暂停媒体后可在首页恢复。
      </small>
    </>
  );
  const summary = () =>
    hits.filter((h) => selected.some((i) => i.id === h.item.id));
  const browse = async (key: string) => {
    const r = await pickFolder();
    if (r?.path) setExtra({ ...extra, [key]: r.path });
  };
  let body: any;
  if (["edit", "plan", "link"].includes(page)) {
    const proc = running[draft.path];
    body = (
      <>
        <div className="ds-line">
          {field("名称", "name", plan ? "例如 开发工作区" : "卡片名称")}
          {!item ? (
            <label>保存到{select(dest, target)}</label>
          ) : (
            field("自定义别名", "alias", "多个词用空格分隔")
          )}
        </div>
        {(draft.url !== undefined || page === "link") &&
          field("目标地址", "url", "https://… 或 steam://run/…")}
        {planUI}
        <div className="ds-line">
          {field("标签", "tags", "工作 开发")}
          {field("全局快捷键", "hotkey", "Ctrl+Alt+1")}
          {field("悬停备注", "note")}
        </div>
        <div className="ds-line wrap">
          {check("锁定卡片", draft.locked, (v) => set("locked", v))}
          <label className="ds-inline">
            尺寸
            <select
              value={draft.span || 1}
              onChange={(e) => set("span", +e.target.value)}
            >
              <option value={1}>1 × 1</option>
              <option value={2}>2 × 1</option>
              <option value={3}>2 × 2</option>
            </select>
          </label>
          {virtual(draft) && (
            <select
              aria-label="图标"
              value={draft.icon}
              onChange={(e) => set("icon", e.target.value)}
            >
              {[
                "layers",
                "browser",
                "folder",
                "game",
                "work",
                "code",
                "music",
                "grid",
              ].map((n) => (
                <option key={n} value={"preset:" + n}>
                  {
                    {
                      layers: "叠层",
                      browser: "浏览器",
                      folder: "文件夹",
                      game: "游戏",
                      work: "工作",
                      code: "开发",
                      music: "音乐",
                      grid: "网格",
                    }[n]
                  }
                </option>
              ))}
            </select>
          )}
          {item &&
            btn("复制为新卡片", () => {
              const id = createId("item");
              return add([
                {
                  ...draft,
                  id,
                  path: virtual(draft) ? "carddock://launch/" + id : draft.path,
                  hotkey: "",
                  name: draft.name + " 副本",
                  origin: "manual",
                  addedAt: Date.now(),
                },
              ]);
            })}
          {item &&
            !plan &&
            btn("复制路径", async () => {
              await navigator.clipboard.writeText(item.url || item.path);
              msg("已复制");
            })}
          {item &&
            !virtual(item) &&
            btn("创建桌面快捷方式", async () => {
              await invoke("shortcut", item);
              msg("已在桌面创建");
            })}
        </div>
        {proc && (
          <div className="ds-line">
            <small>
              运行 {Math.floor((Date.now() / 1000 - proc.since) / 60)} 分钟 ·
              内存 {fmt(proc.memory)} · CPU 累计 {proc.cpu}s
            </small>
            {btn("切换窗口", () => invoke("focus", draft.path))}
            {btn("新实例", () => launch(draft))}
            {btn(
              "请求关闭",
              () =>
                confirm("请求程序正常关闭窗口？") &&
                invoke("close", draft.path),
            )}
          </div>
        )}
        <footer>
          {btn("取消", close)}
          {btn(
            item ? "保存更改" : plan ? "创建组合" : "添加网址",
            submit,
            true,
          )}
        </footer>
      </>
    );
  } else if (page === "result") body = <pre>{text}</pre>;
  else if (page === "stack")
    body = (
      <>
        {steps
          .filter((x) => x.enabled)
          .map((x) => byId.get(x.id)?.item)
          .filter(Boolean)
          .map((c) =>
            line(
              c,
              btn("打开", () => {
                close();
                launch(c);
              }),
            ),
          )}
        {btn("编辑卡片夹", () => show("edit", item))}
      </>
    );
  else if (page === "move")
    body = (
      <>
        <p>移动 {selected.length} 张卡片至</p>
        {select(dest, target)}
        {btn(
          "确认移动",
          () => {
            if (selected.some((i) => i.locked)) throw Error("请先解锁");
            const next = structuredClone(data);
            for (const p of next.pages)
              for (const t of p.tabs)
                if (p.id + "|" + t.id === here) {
                  t.items = t.items.filter(
                    (i) => !selected.some((a) => a.id === i.id),
                  );
                  t.source = rememberDeletions(t.source, selected);
                }
            return add(selected, dest, next);
          },
          true,
          dest === here || !summary().length,
        )}
      </>
    );
  else if (page === "library") {
    const now = Date.now(),
      filtered = found.filter(({ item: i }) => {
        const last = activity[i.id]?.last || 0;
        switch (mode) {
          case "组合":
            return i.plan;
          case "未分类":
            return !i.tags;
          case "已失效":
            return missing.has(pathKey(i.path));
          case "近 7 天":
            return now - last < 604800000;
          case "90 天未用":
            return now - (last || i.addedAt || 0) > 7776000000;
          case "新添加":
            return now - i.addedAt < 604800000;
          case "大文件":
            return i.size > 5 * 1024 ** 3;
          case "管理员":
            return i.admin;
          case "正在运行":
            return running[i.path];
          default:
            return true;
        }
      });
    body = (
      <>
        <div className="ds-line">
          {btn("＋ 新建组合", () => show("plan"), true)}
          {btn("本页生成组合", () => show("plan", undefined, "page"))}
          {btn("＋ 添加网址", () => show("link"))}
          {btn("关联库内文件", async () => {
            const r = await invoke("associate");
            if (!r.cancel)
              await add([
                {
                  ...r.card,
                  id: createId(),
                  copied: true,
                  addedAt: Date.now(),
                  origin: "manual",
                },
              ]);
          })}
        </div>
        {search()}
        <div className="ds-line wrap">
          {[
            "全部",
            "组合",
            "近 7 天",
            "新添加",
            "90 天未用",
            "未分类",
            "已失效",
            "大文件",
            "管理员",
            "正在运行",
          ].map((v) => (
            <button
              key={v}
              className={mode === v ? "chosen" : ""}
              onClick={() => filter(v)}
            >
              {v}
            </button>
          ))}
        </div>
        <div className="ds-line wrap">
          {btn("保存为动态分页", () => {
            const name = prompt("分页名称", q || mode);
            if (name)
              return update({ views: [...cfg.views, { name, q, mode }] });
          })}
          {cfg.views.map((v, i) => (
            <span key={i}>
              <button
                onClick={() => {
                  filter(v.mode);
                  query(v.q);
                }}
              >
                {v.name}
              </button>
              <button
                title="移除分页"
                onClick={() =>
                  update({ views: cfg.views.filter((_, j) => j !== i) })
                }
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <h4>匹配 {filtered.length} 张卡片</h4>
        {filtered.slice(0, extra.limit || 80).map((h) =>
          line(
            h.item,
            <>
              {btn("定位", () => {
                close();
                goto(h);
              })}
              {btn("编辑", () => show("edit", h.item))}
              {btn(
                "启动",
                () => {
                  close();
                  launch(h.item);
                },
                true,
              )}
            </>,
            h.pageName +
              " / " +
              h.tabName +
              " · " +
              (h.item.tags || caption(h.item)),
          ),
        )}
        {filtered.length > (extra.limit || 80) &&
          btn("加载更多", () => setExtra({ limit: (extra.limit || 80) + 80 }))}
      </>
    );
  } else if (page === "repair") {
    const old = extra.old || "",
      root = extra.root || "";
    const refs = hits
      .map((h) => h.item)
      .filter((c) => !virtual(c) && !isLibraryPath(c.path) && !c.locked);
    async function preview(fuzzy = false) {
      const list = refs.filter((c) =>
        fuzzy
          ? missing.has(pathKey(c.path))
          : mappedPath(c.path, old, root) !== c.path,
      );
      if (!list.length)
        throw Error("没有匹配的引用卡片。请确认旧目录，或先运行体检。");
      let matches: any = {};
      if (fuzzy)
        matches = (
          await invoke("candidates", {
            root,
            requests: list.map(({ id, path, size }) => ({ id, path, size })),
          })
        ).items;
      else {
        const paths = list.map((c) => mappedPath(c.path, old, root));
        const r = await checkPathsExist(paths);
        if (!r.ok) throw Error(r.message);
        const bad = new Set([...r.missing, ...(r.offline || [])].map(pathKey));
        list.forEach(
          (c, i) =>
            (matches[c.id] = bad.has(pathKey(paths[i])) ? [] : [paths[i]]),
        );
      }
      const opts = list.map((c) => ({
        c,
        matches: matches[c.id] || [],
        value: matches[c.id]?.[0] || "",
      }));
      setRows(opts);
      pick(fuzzy ? [] : opts.filter((a) => a.value).map((a) => a.c.id));
      msg(
        "找到 " +
          opts.filter((x) => x.value).length +
          " / " +
          list.length +
          " 项。按文件名查找时需要手动勾选。",
      );
    }
    body = (
      <>
        <p>
          仅处理外部引用。先预览，再勾选确认。按名称扫描时优先列出大小相符的文件。
        </p>
        {["old", "root"].map((k, i) => (
          <div className="ds-line" key={k}>
            <input
              value={extra[k] || ""}
              placeholder={i ? "新目录，如 E:\\Tools" : "旧目录，如 D:\\Tools"}
              onChange={(e) => {
                setExtra({ ...extra, [k]: e.target.value });
                setRows([]);
                pick([]);
              }}
            />
            {i === 1 &&
              btn("浏览", async () => {
                setRows([]);
                pick([]);
                await browse(k);
              })}
          </div>
        ))}
        <div className="ds-line">
          {btn("预览路径替换", () => preview(), true, !old || !root)}
          {btn("按文件名找回失效卡片", () => preview(true), false, !root)}
        </div>
        {btn("识别盘符变化", async () => {
          const r = await invoke(
            "drives",
            refs.map((i) => i.path),
          );
          setExtra({ ...extra, drives: r.items });
          msg(
            r.items.length
              ? "根据路径存在性推荐，点击后先预览。"
              : "未检测到可替换盘符",
          );
        })}
        {extra.drives?.map((x) => (
          <button
            key={x.old + x.root}
            onClick={() => {
              setRows([]);
              pick([]);
              setExtra({ ...extra, ...x });
            }}
          >
            {x.old} → {x.root} {x.label} · {x.count} 项
          </button>
        ))}
        {check(
          "同步修复工作目录、绑定目录和忽略列表（以设置的旧目录为准）",
          extra.sync,
          (v) => setExtra({ ...extra, sync: v }),
        )}
        {rows.map((r, i) => (
          <div className="ds-row" key={r.c.id}>
            {r.value &&
              check("", picked.includes(r.c.id), () => choose(r.c.id))}
            <div className="ds-grow">
              <b>{r.c.name}</b>
              <small>{r.c.path}</small>
              {r.matches.length ? (
                <select
                  value={r.value}
                  onChange={(e) =>
                    setRows(
                      rows.map((x, j) =>
                        j === i ? { ...x, value: e.target.value } : x,
                      ),
                    )
                  }
                >
                  {r.matches.map((y) => (
                    <option key={y}>{y}</option>
                  ))}
                </select>
              ) : (
                <small>没有找到</small>
              )}
            </div>
          </div>
        ))}
        {!!rows.length && (
          <footer>
            {btn(
              "应用修改 · " + picked.length,
              async () => {
                const chosen = rows.filter(
                  (r) => picked.includes(r.c.id) && r.value,
                );
                if (
                  !chosen.length ||
                  !confirm(
                    "修改 " +
                      chosen.length +
                      " 张卡片" +
                      (extra.sync ? "，并更新所有匹配的源目录" : "") +
                      "？",
                  )
                )
                  return;
                const r = await checkPathsExist(chosen.map((x) => x.value));
                if (!r.ok || r.missing.length || r.offline?.length)
                  throw Error("文件状态已变化，请重新预览");
                const next = editCards(data, (c) => {
                  const x = chosen.find((y) => y.c.id === c.id);
                  if (!x) return c;
                  if (x.c.path !== c.path || c.locked)
                    throw Error("卡片已变更");
                  return {
                    ...c,
                    path: x.value,
                    workDir:
                      extra.sync && c.workDir
                        ? mappedPath(c.workDir, old, root)
                        : c.workDir,
                  };
                });
                if (extra.sync && old)
                  for (const p of next.pages)
                    for (const t of p.tabs)
                      if (t.source)
                        t.source = {
                          ...t.source,
                          dir: mappedPath(t.source.dir, old, root),
                          ignored: t.source.ignored?.map((y) =>
                            pathKey(mappedPath(y, old, root)),
                          ),
                        };
                await save(next);
              },
              true,
              !picked.length,
            )}
          </footer>
        )}
      </>
    );
  } else if (page === "scan") {
    async function scan(which: string) {
      const list = (await invoke("scan", which)).items;
      const existing = new Set(hits.map((h) => pathKey(h.item.path)));
      const results = list
        .filter((x) => !existing.has(pathKey(x.path)))
        .map((x) => ({
          ...x,
          dest: cfg.rules.find((r) => matchRule(x.path, r.match))?.dest || dest,
        }));
      setRows(results);
      pick([]);
      msg("扫描到 " + results.length + " 项新内容。按路径添加，原件不动。");
    }
    const shown = rows.filter((x) =>
      x.path.toLowerCase().includes(q.toLowerCase()),
    );
    body = (
      <>
        <h4>分类规则 · 从上到下匹配，第一条生效</h4>
        <p>
          填写扩展名、文件名片段或路径片段，用逗号分隔。未匹配项使用默认分页。
        </p>
        {cfg.rules.map((r, i) => (
          <div className="ds-line" key={i}>
            <input
              placeholder=".exe, .lnk"
              value={r.match}
              onChange={(e) =>
                patch({
                  rules: cfg.rules.map((x, j) =>
                    j === i ? { ...x, match: e.target.value } : x,
                  ),
                })
              }
            />
            {select(r.dest, (v) =>
              patch({
                rules: cfg.rules.map((x, j) =>
                  j === i ? { ...x, dest: v } : x,
                ),
              }),
            )}
            {btn("移除", () =>
              patch({ rules: cfg.rules.filter((_, j) => j !== i) }),
            )}
          </div>
        ))}
        <div className="ds-line">
          {btn("＋ 规则", () =>
            patch({ rules: [...cfg.rules, { match: "", dest }] }),
          )}
          {btn("保存规则", () => update({ rules: cfg.rules }))}
        </div>
        <div className="ds-line">
          默认分页{select(dest, target)}
          {btn("扫描桌面", () => scan("desktop"), true)}
          {btn("发现已安装软件", () => scan("apps"))}
        </div>
        {!!rows.length && (
          <>
            {search("筛选名称或路径")}
            <div className="ds-line">
              {btn("选择筛选结果", () => pick(shown.map((r) => r.path)))}
              {btn("清空选择", () => pick([]))}
              {btn(
                "添加 " + picked.length + " 项",
                () => {
                  const next = structuredClone(data);
                  for (const row of rows.filter((r) =>
                    picked.includes(r.path),
                  )) {
                    const t = next.pages.flatMap((p) =>
                      p.tabs.filter((t) => p.id + "|" + t.id === row.dest),
                    )[0];
                    if (!t) throw Error("规则指向的分页已删除，请重新选择");
                    if (
                      !t.items.some(
                        (c) => pathKey(c.path) === pathKey(row.path),
                      )
                    )
                      t.items.push({
                        id: createId("item"),
                        name: row.name,
                        path: row.path,
                        isDir: row.isDir,
                        kind: isExecutablePath(row.path) ? "program" : "file",
                        origin: "manual",
                        addedAt: Date.now(),
                      });
                  }
                  return save(next);
                },
                true,
                !picked.length,
              )}
            </div>
            {shown.map((r) => (
              <div key={r.path} className="ds-row">
                {check(r.name, picked.includes(r.path), () => choose(r.path))}
                {select(r.dest, (v) =>
                  setRows(rows.map((y) => (y === r ? { ...r, dest: v } : y))),
                )}
              </div>
            ))}
          </>
        )}
      </>
    );
  } else if (page === "history") {
    const deleted = new Map<string, any>();
    for (const h of recycled)
      if (h?.item?.id && !byId.has(h.item.id) && !deleted.has(h.item.id))
        deleted.set(h.item.id, h);
    for (const snap of recent.slice().reverse())
      for (const h of hitsOf(snap))
        if (!byId.has(h.item.id) && !deleted.has(h.item.id))
          deleted.set(h.item.id, h);
    body = (
      <>
        <div className="ds-line">
          {btn("撤销 Ctrl Z", () => travel(), true, !recent.length)}
          {btn("重做 Ctrl Y", () => travel(true), false, !redo.length)}
        </div>
        <p>
          历史恢复卡片、配置和分页。已移走的文件请在「设置 → 高级 →
          管理备份」还原。永久删除的文件无法找回。
        </p>
        <h4>回收站 · {deleted.size} 张</h4>
        {[...deleted.values()].map((h) =>
          line(
            h.item,
            btn("恢复卡片", () =>
              add(
                [h.item],
                targets.some((t) => t.key === h.pageId + "|" + h.tabId)
                  ? h.pageId + "|" + h.tabId
                  : here,
              ),
            ),
            h.pageName + " / " + h.tabName,
          ),
        )}
        <h4>磁盘快照 · 每类最近 30 份</h4>
        {rows.map((r) => (
          <div className="ds-row" key={r.name}>
            <span className="ds-grow">
              {r.name}
              <small>{fmt(r.size)}</small>
            </span>
            {btn("预览", async () => {
              const d = (await invoke("read_history", r.name)).data;
              if (r.name.startsWith("设置")) {
                if (
                  confirm(
                    "用这份快照替换设置并重新加载？共 " +
                      Object.keys(d).length +
                      " 个键。",
                  )
                ) {
                  await store.clear();
                  for (const k of Object.keys(d)) await store.set(k, d[k]);
                  await store.save();
                  location.reload();
                }
              } else {
                const next = normalizeLauncherData(d);
                if (
                  confirm(
                    "用这份快照替换当前列表？共 " +
                      next.pages.length +
                      " 个分页、" +
                      allCards(next).length +
                      " 张卡片。",
                  )
                )
                  await save(next);
              }
            })}
          </div>
        ))}
      </>
    );
  } else if (page === "stats") {
    const stats = hits
      .filter((h) => activity[h.item.id])
      .sort((a, b) => activity[b.item.id].count - activity[a.item.id].count);
    const sum = (day = false) =>
      stats.reduce(
        (n, h) =>
          n +
          (day
            ? activity[h.item.id].days[today()] || 0
            : activity[h.item.id].count),
        0,
      );
    body = (
      <>
        <div className="ds-line">
          {[
            ["今日启动", sum(true)],
            ["累计启动", sum()],
            ["运行中", Object.keys(running).length],
            ["全部卡片", hits.length],
          ].map(([k, v]) => (
            <div className="ds-stat" key={k}>
              <small>{k}</small>
              <strong>{v}</strong>
            </div>
          ))}
        </div>
        <div className="ds-line">
          {check("隐私模式 · 不再记录最近使用和次数", options.private, (v) =>
            update({ private: v }),
          )}
          {btn("清空记录", async () => {
            if (confirm("清空使用次数和最近使用？")) {
              removeRecentByIds(readRecentSync().map((x) => x.id));
              await clearStats();
              await store.save();
              window.dispatchEvent(new Event("studio-cleared"));
              msg("已清空");
            }
          })}
        </div>
        <h4>启动次数排行</h4>
        {stats.map(({ item: i }) =>
          line(
            i,
            <b>{activity[i.id].count} 次</b>,
            new Date(activity[i.id].last).toLocaleString(),
          ),
        )}
      </>
    );
  } else if (page === "transfer") {
    const folders = [
      "icons",
      "library",
      "backgrounds",
      "wallpapers",
      "audio",
      "backups",
    ];
    const selectedFolders = extra.folders || ["icons"];
    body = (
      <>
        <h4>导出 ZIP</h4>
        <p>
          包含程序列表和设置。分享分页只导出当前大分页的记录，可能包含个人路径及参数。
        </p>
        <div className="ds-line wrap">
          {folders.map((k) => (
            <span key={k}>
              {check(
                k + " " + (extra.items ? fmt(extra.items[k]) : ""),
                selectedFolders.includes(k),
                (v) =>
                  setExtra({
                    ...extra,
                    folders: v
                      ? [...selectedFolders, k]
                      : selectedFolders.filter((y) => y !== k),
                  }),
              )}
            </span>
          ))}
        </div>
        <div className="ds-line wrap">
          {btn("统计占用", async () =>
            setExtra({ ...extra, ...(await invoke("space")) }),
          )}
          {btn("轻量", () => setExtra({ ...extra, folders: ["icons"] }))}
          {btn("完整", () => setExtra({ ...extra, folders }))}
          {[false, true].map((one) => (
            <span key={String(one)}>
              {btn(
                one ? "分享当前分页" : "导出所选",
                async () => {
                  const r = await invoke("export", {
                    folders: one ? [] : selectedFolders,
                    page: one ? { ...data, pages: [big] } : null,
                  });
                  if (!r.cancel) msg(r.path + " · " + fmt(r.bytes));
                },
                !one,
              )}
            </span>
          ))}
        </div>
        {extra.items && (
          <small>
            已选资源约{" "}
            {fmt(selectedFolders.reduce((n, k) => n + extra.items[k], 0))} ·
            缩略图 {fmt(extra.items.thumbnails)}
          </small>
        )}
        <h4>导入 · 仅使用可信来源</h4>
        <div className="ds-line">
          {btn("选择 ZIP 并预览", async () => {
            const r = await invoke("inspect");
            if (!r.cancel)
              setExtra({
                ...extra,
                pack: normalizeLauncherData(r.data),
                bytes: r.bytes,
              });
          })}
        </div>
        {extra.pack && (
          <>
            <p>
              {extra.pack.pages.map((p) => p.name).join(" / ")} ·{" "}
              {allCards(extra.pack).length} 张 · 解包 {fmt(extra.bytes)}
              。合并只导入卡片，保留现有分页，移除导入的快捷键和自动同步。
            </p>
            <div className="ds-line">
              {btn("解包至独立目录", async () => {
                if (confirm("解压到新的迁移目录？不会覆盖当前文件。"))
                  msg((await invoke("unpack")).path);
              })}
              {btn(
                "合并为新分页",
                async () => {
                  if (
                    !confirm(
                      "确认信任这些卡片和启动参数？相同名称会附加「导入」，不会自动启动。",
                    )
                  )
                    return;
                  const d: Data = structuredClone(extra.pack),
                    ids = new Map(
                      allCards(d).map((c) => [c.id, createId("import")]),
                    );
                  for (const p of d.pages) {
                    p.id = createId("page");
                    p.name += " · 导入";
                    for (const t of p.tabs) {
                      delete t.source;
                      t.id = createId("tab");
                      for (const i of t.items) {
                        i.id = ids.get(i.id);
                        delete i.hotkey;
                        if (i.plan || i.url)
                          i.path = "carddock://launch/" + i.id;
                        if (i.plan)
                          i.plan.steps = i.plan.steps.map((x) => ({
                            ...x,
                            id: ids.get(x.id) || "missing",
                          }));
                      }
                    }
                  }
                  await save({ ...data, pages: [...data.pages, ...d.pages] });
                },
                true,
              )}
            </div>
          </>
        )}
        {extra.library?.length > 0 && (
          <>
            <h4>文件库占用 · 前 30 项</h4>
            {extra.library.map(([name, n]) => (
              <div key={name} className="ds-row">
                <span className="ds-grow">{name}</span>
                {fmt(n)}
              </div>
            ))}
          </>
        )}
      </>
    );
  } else if (page === "settings") {
    const style = cfg.styles[big.id] || {};
    const styleSet = (k, v) =>
      config((c) => ({
        ...c,
        styles: {
          ...c.styles,
          [big.id]: { ...(c.styles[big.id] || {}), [k]: v },
        },
      }));
    body = (
      <>
        <h4>系统与启动</h4>
        <div className="ds-line">
          <label>
            悬浮搜索热键
            <input
              placeholder="Alt+Space，留空停用"
              value={cfg.quick}
              onChange={(e) => patch({ quick: e.target.value })}
            />
          </label>
          <label>
            显示器
            <select
              value={cfg.monitor ?? ""}
              onChange={(e) =>
                patch({
                  monitor: e.target.value === "" ? null : +e.target.value,
                })
              }
            >
              <option value="">保持当前位置</option>
              {rows.map((n, i) => (
                <option key={i} value={i}>
                  {i + 1} · {n}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="ds-line wrap">
          {[
            ["running", "显示程序运行状态"],
            ["watch", "每 6 秒检查当前页源目录变化"],
            ["sleep", "窗口隐藏时暂停媒体"],
            ["game", "全屏游戏时暂停媒体与扫描"],
            ["edge", "鼠标靠左边缘唤出"],
            ["locked", "锁定布局"],
            ["updates", "启动时检查上游版本"],
            ["hideBar", "自动隐藏侧栏"],
          ].map(([k, l]) => (
            <span key={k}>{check(l, cfg[k], (v) => patch({ [k]: v }))}</span>
          ))}
        </div>
        <h4>「{big.name}」独立布局</h4>
        <div className="ds-line">
          <label>
            每行卡片数
            <select
              value={style.cols || 0}
              onChange={(e) => styleSet("cols", +e.target.value)}
            >
              {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                <option value={n} key={n}>
                  {n || "自动"}
                </option>
              ))}
            </select>
          </label>
          <label>
            {style.color ? "本页强调色" : "强调色 · 跟随主题"}
            <input
              type="color"
              value={style.color || s.theme.primary}
              onChange={(e) => styleSet("color", e.target.value)}
            />
          </label>
          {style.color && btn("跟随主题色", () => styleSet("color", ""))}
          <label>
            分页背景
            <input
              type="file"
              accept="image/*"
              onChange={(e) => {
                const f = e.target.files[0];
                if (f) {
                  const a = new Image();
                  a.onload = () => {
                    const canvas = document.createElement("canvas"),
                      z = Math.min(1, 1440 / a.width);
                    canvas.width = a.width * z;
                    canvas.height = a.height * z;
                    canvas
                      .getContext("2d")
                      .drawImage(a, 0, 0, canvas.width, canvas.height);
                    styleSet("image", canvas.toDataURL("image/jpeg", 0.77));
                    URL.revokeObjectURL(a.src);
                  };
                  a.src = URL.createObjectURL(f);
                }
              }}
            />
          </label>
          {btn("重置本页", () =>
            patch({ styles: { ...cfg.styles, [big.id]: {} } }),
          )}
        </div>
        <div className="ds-line wrap">
          {btn("另存布局", () => {
            const n = prompt("布局名称，例如 工作、娱乐");
            if (n) patch({ profiles: { ...cfg.profiles, [n]: cfg.styles } });
          })}
          {Object.keys(cfg.profiles).map((n) => (
            <span key={n}>
              {btn(n, () => patch({ styles: cfg.profiles[n] }))}
              {btn("×", () =>
                patch({
                  profiles: Object.fromEntries(
                    Object.entries(cfg.profiles).filter(([k]) => k !== n),
                  ),
                }),
              )}
            </span>
          ))}
        </div>
        <div className="ds-line">
          <label>
            删除记录保留时间
            <select
              value={cfg.retention ?? 30}
              onChange={(e) => patch({ retention: +e.target.value })}
            >
              <option value={7}>7 天</option>
              <option value={30}>30 天</option>
              <option value={0}>一直保留</option>
            </select>
          </label>
          <small>只管理回收站的卡片记录。不会删掉文件备份。</small>
        </div>
        <h4>搜索扩展</h4>
        <p>使用网址模板添加自定义搜索服务。仅在手动提交时打开网站。</p>
        {cfg.plugins.map((v, i) => (
          <div className="ds-line" key={i}>
            <input
              placeholder="名称"
              value={v.name}
              onChange={(e) =>
                patch({
                  plugins: cfg.plugins.map((x, j) =>
                    j === i ? { ...x, name: e.target.value } : x,
                  ),
                })
              }
            />
            <input
              value={v.url}
              placeholder="https://…?q={q}"
              onChange={(e) =>
                patch({
                  plugins: cfg.plugins.map((x, j) =>
                    j === i ? { ...x, url: e.target.value } : x,
                  ),
                })
              }
            />
            {btn("移除", () =>
              patch({ plugins: cfg.plugins.filter((_, j) => j !== i) }),
            )}
          </div>
        ))}
        <div className="ds-line">
          {btn("＋ 搜索插件", () =>
            patch({ plugins: [...cfg.plugins, { name: "", url: "" }] }),
          )}
          {btn("查看上游版本", async () => {
            const r = await invoke("update");
            show("result", undefined, r.version + "\\n" + r.notes);
          })}
        </div>
        <footer>
          {btn(
            "保存偏好设置",
            async () => {
              if (
                cfg.plugins.some(
                  (x) =>
                    !x.name ||
                    !x.url.startsWith("https://") ||
                    !x.url.includes("{q}"),
                )
              )
                throw Error("请填写名称与包含 {q} 的 HTTPS 地址");
              await update({ ...cfg, brandName: options.brandName });
              if (cfg.monitor != null) await invoke("monitor", cfg.monitor);
            },
            true,
          )}
        </footer>
      </>
    );
  }
  return (
    <>
      {!preview && (s.conflicts || busy || message) && (
        <div className="ds-msg">
          {busy ? "正在处理…" : message || s.conflicts}
        </div>
      )}
      <main inert={preview} className={preview ? "ds-tour-preview" : undefined}>
        {body}
      </main>
    </>
  );
}

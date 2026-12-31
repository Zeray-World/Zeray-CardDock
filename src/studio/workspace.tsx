// 从 src/studio/Studio.tsx 拆分：工作台工作区容器与面板调度
import {
  Modal,
  ModalContent,
  ModalOverlay,
} from "@chakra-ui/react";
import { useState, useRef, useEffect, useLayoutEffect, useMemo } from "react";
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
import {
  native,
  pickFolder,
  checkPathsExist,
  revealInFolder,
} from "../lib/native-bridge";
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
import { EditPlanLinkPanel } from "./panels/edit-plan-link-panel";
import { ResultPanel } from "./panels/result-panel";
import { StackPanel } from "./panels/stack-panel";
import { MovePanel } from "./panels/move-panel";
import { LibraryPanel } from "./panels/library-panel";
import { RepairPanel } from "./panels/repair-panel";
import { ScanPanel } from "./panels/scan-panel";
import { HistoryPanel } from "./panels/history-panel";
import { StatsPanel } from "./panels/stats-panel";
import { TransferPanel } from "./panels/transfer-panel";
import { StudioSettingsPanel } from "./panels/studio-settings-panel";
import { PlanStepsPanel } from "./panels/plan-steps-panel";
import { Panel, fmt, hitsOf, recent, redo, sections } from "./studio-shared";
import { useStudio } from "./use-studio";
import { BrandInput } from "./brand-input";

export type Controller = ReturnType<typeof useStudio>;

export const guideNotes: Record<(typeof sections)[number][0], string> = {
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

export function Workspace({ s }: { s: Controller }) {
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

export function WorkspaceContent({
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
  const planUI = <PlanStepsPanel
  byId={byId}
  change={change}
  check={check}
  draft={draft}
  found={found}
  plan={plan}
  search={search}
  set={set}
  shift={shift}
  steps={steps}
/>;
  const summary = () =>
    hits.filter((h) => selected.some((i) => i.id === h.item.id));
  const browse = async (key: string) => {
    const r = await pickFolder();
    if (r?.path) setExtra({ ...extra, [key]: r.path });
  };
  let body: any;
  if (["edit", "plan", "link"].includes(page)) {
    const proc = running[draft.path];
    body = <EditPlanLinkPanel
  add={add}
  btn={btn}
  check={check}
  close={close}
  dest={dest}
  draft={draft}
  field={field}
  fmt={fmt}
  item={item}
  launch={launch}
  msg={msg}
  page={page}
  plan={plan}
  planUI={planUI}
  proc={proc}
  select={select}
  set={set}
  submit={submit}
  target={target}
/>;
  } else if (page === "result") body = <ResultPanel
  text={text}
/>;
  else if (page === "stack")
    body = <StackPanel
  btn={btn}
  byId={byId}
  close={close}
  item={item}
  launch={launch}
  line={line}
  show={show}
  steps={steps}
/>;
  else if (page === "move")
    body = <MovePanel
  add={add}
  btn={btn}
  data={data}
  dest={dest}
  here={here}
  select={select}
  selected={selected}
  summary={summary}
  target={target}
/>;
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
    body = <LibraryPanel
  add={add}
  btn={btn}
  cfg={cfg}
  close={close}
  extra={extra}
  filter={filter}
  filtered={filtered}
  goto={goto}
  launch={launch}
  line={line}
  mode={mode}
  q={q}
  query={query}
  search={search}
  setExtra={setExtra}
  show={show}
  update={update}
/>;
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
    body = <RepairPanel
  browse={browse}
  btn={btn}
  check={check}
  choose={choose}
  data={data}
  extra={extra}
  msg={msg}
  old={old}
  pick={pick}
  picked={picked}
  preview={preview}
  refs={refs}
  root={root}
  rows={rows}
  save={save}
  setExtra={setExtra}
  setRows={setRows}
/>;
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
    body = <ScanPanel
  btn={btn}
  cfg={cfg}
  check={check}
  choose={choose}
  data={data}
  dest={dest}
  patch={patch}
  pick={pick}
  picked={picked}
  rows={rows}
  save={save}
  scan={scan}
  search={search}
  select={select}
  setRows={setRows}
  shown={shown}
  target={target}
  update={update}
/>;
  } else if (page === "history") {
    const deleted = new Map<string, any>();
    for (const h of recycled)
      if (h?.item?.id && !byId.has(h.item.id) && !deleted.has(h.item.id))
        deleted.set(h.item.id, h);
    for (const snap of recent.slice().reverse())
      for (const h of hitsOf(snap))
        if (!byId.has(h.item.id) && !deleted.has(h.item.id))
          deleted.set(h.item.id, h);
    body = <HistoryPanel
  add={add}
  btn={btn}
  deleted={deleted}
  fmt={fmt}
  here={here}
  line={line}
  recent={recent}
  redo={redo}
  rows={rows}
  save={save}
  targets={targets}
  travel={travel}
/>;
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
    body = <StatsPanel
  btn={btn}
  check={check}
  hits={hits}
  line={line}
  msg={msg}
  running={running}
  stats={stats}
  sum={sum}
  update={update}
/>;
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
    body = <TransferPanel
  big={big}
  btn={btn}
  check={check}
  data={data}
  extra={extra}
  fmt={fmt}
  folders={folders}
  msg={msg}
  save={save}
  selectedFolders={selectedFolders}
  setExtra={setExtra}
/>;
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
    body = <StudioSettingsPanel
  big={big}
  btn={btn}
  cfg={cfg}
  check={check}
  patch={patch}
  rows={rows}
  s={s}
  show={show}
  style={style}
  styleSet={styleSet}
  update={update}
/>;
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

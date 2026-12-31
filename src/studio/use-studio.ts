// 从 src/studio/Studio.tsx 拆分：工作台状态机 useStudio
import { useState, useRef, useEffect, useLayoutEffect, useMemo } from "react";
import { useStudioTheme } from "./theme";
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
import { Open, Panel, Props, hitsOf, recent, redo } from "./studio-shared";

export let moving = false;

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

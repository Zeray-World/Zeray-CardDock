import { native, openFolder, launchProgram } from "../lib/native-bridge";
import { store } from "../lib/store";
import {
  allCards,
  executePlan,
  pathKey,
  mappedPath,
  validLink,
  type Activity,
} from "./model";
import {
  createId,
  normalizeLauncherData,
  type LauncherItem as Card,
  type LauncherData,
} from "../lib/launchers";
export const studioCall = (action: string, arg: any = null) =>
  native.call<any>("studio_action", action, arg);
export async function invoke(action: string, arg: any = null) {
  const r = await studioCall(action, arg);
  if (!r?.ok) throw new Error(r?.message || "此操作需要 Windows 桌面客户端");
  return r;
}
export const activity: Activity = Object.create(null);
export const options: any = {
  quick: "",
  running: true,
  profiles: {},
  styles: {},
  rules: [],
  views: [],
  plugins: [],
};
export async function hydrate() {
  const cfg = await store.get<any>("studio.v1");
  if (cfg && typeof cfg === "object") Object.assign(options, cfg);
  const stats = await store.get<any>("studio.stats");
  if (stats && typeof stats === "object") Object.assign(activity, stats);
}
let saveChain: Promise<void> = Promise.resolve();
export function saveOptions() {
  const snapshot = { ...options };
  const task = saveChain.catch(() => {}).then(async () => {
    await store.set("studio.v1", snapshot);
    await store.save();
    window.dispatchEvent(new Event("studio-changed"));
  });
  saveChain = task;
  return task;
}
export function today(now = new Date()) {
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].join("-");
}
export function record(i: Card) {
  if (options.private) return;
  const a = (activity[i.id] ??= { count: 0, last: 0, days: {} });
  a.count++;
  a.last = Date.now();
  a.days[today()] = (a.days[today()] || 0) + 1;
  for (const key of Object.keys(a.days))
    if (Date.parse(key) < Date.now() - 86400000 * 100) delete a.days[key];
  void store.set("studio.stats", { ...activity });
}
export function clearStats() {
  for (const key of Object.keys(activity)) delete activity[key];
  return store.set("studio.stats", {});
}
export function collectMeta(data: LauncherData, target: string) {
  const root = pathKey(target);
  return data.pages.flatMap((p) =>
    p.tabs.flatMap((t) =>
      t.items.flatMap((item, index) => {
        const path = pathKey(item.path);
        return path === root || path.startsWith(root + "/")
          ? [
              {
                pageId: p.id,
                page: p.name,
                tabId: t.id,
                tab: t.name,
                index,
                item,
              },
            ]
          : [];
      }),
    ),
  );
}
export function recover(
  data: LauncherData,
  records: any[],
  from: string,
  to: string,
) {
  if (
    !pathKey(to).startsWith("library/") ||
    !pathKey(from).startsWith("library/")
  )
    throw new Error("还原位置无效");
  const next = structuredClone(data);
  const idMap = new Map<string, string>(),
    addedIds = new Set<string>();
  for (const row of records) {
    if (!row?.item?.path) continue;
    const src = pathKey(row.item.path),
      prefix = pathKey(from);
    if (src !== prefix && !src.startsWith(prefix + "/")) continue;
    let page = next.pages.find((p) => p.id === row.pageId);
    if (!page) {
      page = {
        id: row.pageId || createId("page"),
        name: row.page || "已还原",
        icon: "preset:folder",
        tabs: [],
      };
      next.pages.push(page);
    }
    let tab = page.tabs.find((t) => t.id === row.tabId);
    if (!tab) {
      tab = {
        id: row.tabId || createId("tab"),
        name: row.tab || "已还原",
        icon: "preset:folder",
        items: [],
      };
      page.tabs.push(tab);
    }
    const item = {
      ...row.item,
      path: mappedPath(row.item.path, from, to),
      containerPath: row.item.containerPath
        ? mappedPath(row.item.containerPath, from, to)
        : undefined,
    };
    const old = allCards(next).find((i) => i.id === item.id);
    if (old && pathKey(old.path) === pathKey(item.path)) continue;
    if (old) {
      const prevId = String(item.id);
      item.id = createId("restored");
      idMap.set(prevId, item.id);
      item.name += " · 已还原";
      delete item.hotkey;
    }
    addedIds.add(String(item.id));
    tab.items.splice(
      Math.min(row.index ?? tab.items.length, tab.items.length),
      0,
      item,
    );
  }
  if (idMap.size)
    for (const page of next.pages)
      for (const t of page.tabs)
        for (const c of t.items) {
          if (!c.plan || !addedIds.has(String(c.id))) continue;
          const steps = c.plan.steps.map((s) => {
            const target = idMap.get(String(s.id));
            return target ? { ...s, id: target } : s;
          });
          c.plan = { ...c.plan, steps };
        }
  return normalizeLauncherData(next);
}
export async function openOne(c: Card) {
  if (c.plan) throw new Error("组合不能嵌套");
  if (c.url) {
    if (!validLink(c.url)) throw new Error("链接无效");
    await invoke("link", c.url);
  } else {
    const r = c.isDir
      ? await openFolder(c.path)
      : await launchProgram(c.path, c);
    if (!r.ok || ("degraded" in r && r.degraded))
      throw new Error(r.message || "目标不存在");
  }
  record(c);
}
let controller: AbortController | undefined;
export function cancelPlan() {
  controller?.abort();
}
export async function runPlan(
  c: Card,
  read: () => LauncherData,
  progress: (s: string) => void,
) {
  if (controller) throw new Error("已有组合正在运行");
  const plan = c.plan!;
  if (!plan.steps.some((s) => s.enabled))
    throw new Error("请先选择要启动的项目");
  controller = new AbortController();
  const signal = controller.signal;
  try {
    if (plan.quiet) quiet(true, "manual");
    const results = await executePlan(
      plan,
      async (id) => {
        const it = allCards(read()).find((x) => x.id === id);
        if (!it) throw new Error("成员卡片已移除，请编辑组合");
        progress(it.name);
        if (plan.skip && /\.exe$/i.test(it.path) && !it.args) {
          const r = await studioCall("status", [it.path]);
          if (r?.items?.[it.path]) return "已跳过 · " + it.name;
        }
        try {
          await openOne(it);
          return "已启动 · " + it.name;
        } catch (e) {
          throw new Error(it.name + " · " + String(e));
        }
      },
      signal,
    );
    if (!signal.aborted && results.some((s) => s.startsWith("已启动")))
      record(c);
    if (
      !signal.aborted &&
      plan.hide &&
      !results.some((s) => s.startsWith("失败"))
    )
      await native.call("minimize_to_tray");
    return (signal.aborted ? ["已停止后续步骤"] : []).concat(results);
  } finally {
    controller = undefined;
  }
}
const paused = new Set<HTMLMediaElement>(),
  causes = new Set<string>();
export function quiet(on: boolean, source: string) {
  if (!on && !causes.has(source)) return;
  if (on) causes.add(source);
  else causes.delete(source);
  const enabled = causes.size > 0;
  if (document.body.classList.contains("studio-quiet") !== enabled)
    void studioCall("compression", enabled);
  document.body.classList.toggle("studio-quiet", enabled);
  document.body.classList.toggle("studio-manual", causes.has("manual"));
  if (enabled) {
    for (const m of document.querySelectorAll<HTMLMediaElement>("video,audio"))
      if (!m.paused) {
        paused.add(m);
        m.pause();
      }
  } else {
    for (const m of paused) if (m.isConnected) void m.play().catch(() => {});
    paused.clear();
  }
}

import { pinyin } from "pinyin-pro";
import type { LauncherItem as Card, LauncherData } from "../lib/launchers";
export type Step = { id: string; delay: number; enabled: boolean };
export type Plan = {
  steps: Step[];
  parallel?: boolean;
  skip?: boolean;
  stop?: boolean;
  hide?: boolean;
  quiet?: boolean;
};
export type Extra = {
  plan?: Plan;
  url?: string;
  tags?: string;
  alias?: string;
  note?: string;
  hotkey?: string;
  locked?: boolean;
  span?: number;
  stack?: boolean;
};
export type Activity = Record<
  string,
  { count: number; last: number; days: Record<string, number> }
>;
export function extras(o: any): Extra {
  const x: Extra = {};
  for (const key of ["url", "tags", "alias", "note", "hotkey"] as const)
    if (typeof o[key] === "string" && o[key]) x[key] = o[key];
  if (o.locked === true) x.locked = true;
  if (o.stack === true) x.stack = true;
  if ([1, 2, 3].includes(o.span)) x.span = o.span;
  if (Array.isArray(o.plan?.steps)) {
    const p = o.plan;
    x.plan = {
      steps: p.steps
        .filter((s: any) => typeof s?.id === "string")
        .map((s: any) => ({
          id: s.id,
          delay: Math.min(600, Math.max(0, Number(s.delay) || 0)),
          enabled: s.enabled !== false,
        })),
      parallel: !!p.parallel,
      skip: !!p.skip,
      stop: !!p.stop,
      hide: !!p.hide,
      quiet: !!p.quiet,
    };
  }
  return x;
}
export function validLink(s: string) {
  try {
    const u = new URL(s);
    return (
      (!u.username &&
        !u.password &&
        ["https:", "http:"].includes(u.protocol) &&
        !!u.host) ||
      /^steam:\/\/(run|rungameid|store)\/\d+\/?$/i.test(s)
    );
  } catch {
    return false;
  }
}
export const virtual = (it: Extra) => !!(it.plan || it.url);
export const pathKey = (s: string) =>
  s
    .trim()
    .replace(/\\/g, "/")
    .replace(/([^:])\/+$/, "$1")
    .toLowerCase();
export function launchKey(it: Partial<Card>) {
  return JSON.stringify([
    it.url || pathKey(it.path || ""),
    it.kind || "program",
    it.args?.trim() || "",
    pathKey(it.workDir || ""),
    !!it.admin,
    !!it.isDir,
  ]);
}
export function caption(it: Card) {
  return (
    it.url ||
    (it.plan
      ? (it.stack ? "卡片夹" : "组合启动") +
        " · " +
        it.plan.steps.filter((s) => s.enabled).length +
        " 项 · " +
        (it.stack ? "展开" : it.plan.parallel ? "同时" : "顺序")
      : it.path)
  );
}
export function allCards(data: LauncherData) {
  return data.pages.flatMap((p) => p.tabs.flatMap((t) => t.items));
}
const phonetics = new Map<string, string>();
export function spelling(name: string) {
  if (phonetics.has(name)) return phonetics.get(name);
  const a = pinyin(name, {
    toneType: "none",
    type: "array",
    nonZh: "consecutive",
  }).map((s) => s.toLowerCase());
  const value = [a.join(""), a.map((s) => s[0]).join("")].join(" ");
  if (phonetics.size > 30000) phonetics.clear();
  phonetics.set(name, value);
  return value;
}
type Hit = { item: Card; pageName: string; tabName: string };
export function indexHits<T extends Hit>(hits: T[]) {
  return hits.map((h) => {
    const i = h.item,
      name = i.name.toLowerCase(),
      alias = (i.alias || "").toLowerCase();
    return {
      h,
      name,
      alias,
      spell: spelling(name),
      body: [name, alias, i.tags, i.note, caption(i), h.pageName, h.tabName]
        .join(" ")
        .toLowerCase(),
    };
  });
}
export function rankHits<T extends Hit>(
  list: ReturnType<typeof indexHits<T>>,
  q: string,
  activity: Activity = {},
): T[] {
  const k = q.toLowerCase().trim(),
    terms = k.split(/\s+/);
  return list
    .flatMap(({ h, name, alias, spell, body }) => {
      if (!terms.every((t) => body.includes(t) || spell.includes(t))) return [];
      const base = !k
        ? 0
        : name === k
          ? 100
          : alias === k
            ? 90
            : name.startsWith(k)
              ? 80
              : name.includes(k)
                ? 70
                : spell.includes(k)
                  ? 60
                  : 40;
      const a = activity[h.item.id];
      return [
        {
          h,
          score:
            base +
            (h.item.favorite ? 4 : 0) +
            Math.min(4, Math.log2(1 + (a?.count || 0))) +
            (a?.last || 0) / 1e13,
        },
      ];
    })
    .sort((a, b) => b.score - a.score)
    .map((x) => x.h);
}
export function mappedPath(path: string, oldRoot: string, newRoot: string) {
  const from = oldRoot.trim().replace(/[\\/]+$/, ""),
    to = newRoot.trim().replace(/[\\/]+$/, "");
  const key = pathKey(path),
    prefix = pathKey(from);
  if (
    !from ||
    !to ||
    !path ||
    !(key === prefix || key.startsWith(prefix + "/"))
  )
    return path;
  return to + path.slice(from.length);
}
export function editCards(
  data: LauncherData,
  edit: (c: Card) => Card,
): LauncherData {
  return {
    ...data,
    pages: data.pages.map((p) => ({
      ...p,
      tabs: p.tabs.map((t) => ({ ...t, items: t.items.map(edit) })),
    })),
  };
}
export function matchRule(path: string, pattern: string) {
  return pattern
    .toLowerCase()
    .split(/[,，]/)
    .some((raw) => {
      const s = raw.trim(),
        p = path.toLowerCase();
      return !!s && (s.startsWith(".") ? p.endsWith(s) : p.includes(s));
    });
}
export async function executePlan(
  plan: Plan,
  run: (id: string) => Promise<string>,
  signal: AbortSignal,
) {
  const results: string[] = [];
  async function step(s: Step) {
    if (signal.aborted || !s.enabled) return true;
    if (s.delay)
      await new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(timer);
          signal.removeEventListener("abort", finish);
          resolve();
        };
        const timer = setTimeout(finish, s.delay * 1000);
        signal.addEventListener("abort", finish, { once: true });
      });
    if (signal.aborted) return false;
    try {
      results.push(await run(s.id));
      return true;
    } catch (e) {
      results.push("失败 · " + (e instanceof Error ? e.message : String(e)));
      return false;
    }
  }
  if (plan.parallel) await Promise.all(plan.steps.map(step));
  else for (const s of plan.steps) if (!(await step(s)) && plan.stop) break;
  return results;
}

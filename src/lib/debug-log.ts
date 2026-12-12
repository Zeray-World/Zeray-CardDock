/**
 * 前端调试日志
 * ============
 *
 * 为什么需要它
 * ------------
 * 前端跑在 pywebview 的 WebView 里：
 *   - `console.log` 用户看不到（没有开发者工具）
 *   - 出问题时用户最多回一句「点了没反应」，拿不到任何现场
 *
 * 后端 `main.py` 早就有 `[文件库]` / `[启动器]` / `[备份]` 这些落文件日志，
 * 但**前端做了什么**在 `main.log` 里完全空白。于是加了这个通道：
 * 前端在关键节点调 `flog(...)`，经 `log_client` 落到同一个
 * `%LOCALAPPDATA%\ZerayUI\main.log`，前缀 `[前端]`。
 *
 * 效果
 * ----
 * 一个日志文件按时间顺序就能看到完整链路：
 *
 *     [前端] add:pick        {"choice":"folder","storage":"copy"}
 *     [前端] entry:scan      {"dir":"D:\\游戏","candidates":42}
 *     [前端] entry:picked    {"name":"start","rel":"start.exe","mode":"queue"}
 *     [前端] batch:start     {"tasks":3}
 *     [文件库] 已复制目录 D:\游戏1 -> ...\library\游戏1（找到 1 个 exe）
 *     [前端] batch:task-done {"name":"游戏1","ok":true}
 *     [前端] card:create     {"name":"start","path":"library\\游戏1\\start.exe",...}
 *
 * 设计约束
 * --------
 * 1. **绝不抛异常**：日志失败不能影响用户操作，全部 try/catch 吞掉。
 * 2. **异步、不 await**：调用点写 `flog(...)` 就行，不阻塞 UI。
 * 3. **浏览器调试环境会静默失败**：没有桌面后端时 `native.call` 会 reject，
 *    这里吞掉即可（浏览器里本来也不需要落文件）。
 * 4. **敏感路径照常记**：这是本地 debug 日志，不是上传，用户自己看。
 */

import { native } from "@/lib/native-bridge";

/** 单条 detail 最多这么长，超过就截断（和后端 4000 的限制对齐） */
const MAX_DETAIL = 4000;

/** 是否开启。生产环境也开着 —— 用户报 Bug 时这是唯一现场 */
const enabled = true;

/**
 * 记一条前端日志。**不要 await**，它是 fire-and-forget 的。
 *
 * @param event  事件名，用 `域:动作` 的形式（`add:pick` / `batch:start`）
 * @param detail 任意可序列化对象；字符串原样传
 *
 * @example
 *   flog("add:pick", { choice, storage });
 *   flog("card:create", { name: item.name, path: item.path, kind: item.kind });
 */
export function flog(event: string, detail?: unknown): void {
  if (!enabled) return;
  try {
    const ev = String(event ?? "").trim();
    if (!ev) return;

    let body = "";
    if (detail !== undefined && detail !== null) {
      if (typeof detail === "string") {
        body = detail;
      } else {
        try {
          body = JSON.stringify(detail);
        } catch {
          // 循环引用 / BigInt 之类：退化成 String()，总比丢掉这条日志好
          body = String(detail);
        }
      }
      if (body.length > MAX_DETAIL) {
        body = `${body.slice(0, MAX_DETAIL)}…（截断，原长 ${body.length}）`;
      }
    }

    // fire-and-forget：故意不 await，也不 .catch 后再抛
    void native
      .call("log_client", ev, body)
      .catch(() => {
        /* 浏览器调试环境 / 后端没起来：静默忽略 */
      });
  } catch {
    /* 日志本身绝不能炸 */
  }
}

/**
 * 包一个 async 函数，自动记「开始 / 成功 / 失败」三条日志。
 *
 * 用在复制目录这类耗时操作上，能看出是卡在哪一步失败的。
 *
 * @example
 *   const r = await flogAsync("copy:folder", { src }, () => copyFolderToLibrary(src));
 */
export async function flogAsync<T>(
  event: string,
  detail: unknown,
  fn: () => Promise<T>
): Promise<T> {
  flog(`${event}:start`, detail);
  const t0 = Date.now();
  try {
    const r = await fn();
    flog(`${event}:done`, { ms: Date.now() - t0, result: summarize(r) });
    return r;
  } catch (e) {
    flog(`${event}:error`, { ms: Date.now() - t0, error: String(e) });
    throw e;
  }
}

/**
 * 把返回值压成适合写日志的简短形状。
 *
 * 后端返回的 `items` 数组可能有几千条，原样写进日志会把 main.log 撑爆，
 * 所以只留计数和前两条样本。
 */
function summarize(v: unknown): unknown {
  if (v === null || v === undefined) return v;
  if (typeof v !== "object") return v;
  const o = v as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(o)) {
    if (Array.isArray(val)) {
      out[k] = val.length <= 3 ? val : `[${val.length} 项] ${JSON.stringify(val.slice(0, 2))}…`;
    } else if (typeof val === "string" && val.length > 300) {
      out[k] = `${val.slice(0, 300)}…`;
    } else {
      out[k] = val;
    }
  }
  return out;
}

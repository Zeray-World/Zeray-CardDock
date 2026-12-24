/**
 * 批量任务队列
 * ============
 *
 * 为什么要有它（用户原话）
 * ------------------------
 * 「我要复制三个大游戏，每一个都要间隔十几分钟的复制时间太慢了，
 *   它就是模拟的直接添加，只不过变成当你全部添加完了之后才开始复制」
 *
 * 也就是说：**先把三个目录的配置全做完，最后一次性开拷**。
 *
 * 原来的痛点
 * ----------
 * 「复制目录」选完目录就立刻 `shutil.copytree`，十几分钟里界面只能干等；
 * 想加第二个得等第一个拷完。三个 20GB 的游戏 = 一小时纯等待，中间啥也干不了。
 *
 * 现在的流程
 * ----------
 *   选目录 → 扫源目录列候选（几百毫秒，纯读）
 *          → 选入口
 *          → 进队列（**不复制**）
 *   重复上面三次
 *          → 在「设置 → 批量」点「开始复制」
 *          → 一次性按顺序拷，Modal 挡着
 *
 * 关键设计
 * --------
 * 1. **扫候选不用等复制**：列入口只是读目录一层，和复制完全解耦。
 * 2. **队列要存盘**：用户配了三个任务，中途关程序不能白配。
 * 3. **失败跳过不中断**：拷 5 个坏 1 个不该从头再来，标记失败继续下一个，
 *    最后汇总。磁盘满这种系统性错误也一样处理（用户选了这一项）。
 * 4. **建卡片统一在最后做**：如果边拷边写 `程序列表.json`，
 *    几十次落盘会把磁盘 IO 拖慢一倍；拷完一次性写。
 */

import { store } from "@/lib/store";
import { flog } from "@/lib/debug-log";
import { normalizeStoredPath } from "@/lib/launchers";

/** 队列里的一项 */
export interface BatchTask {
  id: string;
  /** 源目录绝对路径（用户选的那个文件夹） */
  sourceDir: string;
  /** 源目录名（显示用，不参与逻辑） */
  sourceName: string;
  /**
   * 入口文件在源目录里的**文件名**（相对 sourceDir）。
   * 空串 = 整张卡指向整个目录（资源目录走这条）。
   */
  entryRel: string;
  /** 入口文件相对源目录的完整相对路径（可能含子目录）。空串 = 整目录 */
  entryPath: string;
  /** 显示名（入口文件名去扩展名；整目录时是目录名） */
  entryName: string;
  /** 卡片最终形态 */
  kind: "folder" | "entry";
  /** 估算体积（字节）。0 = 未知 */
  bytes: number;
  /** 失败时记原因 */
  message?: string;
}

const TASKS_STORE = "launcher_batch_queue";
const TASKS_LS_KEY = "zerayui_launcher_batch_queue";

/**
 * 一次「开始复制」最多处理多少个。
 *
 * ⚠️ 必须和后端 `main.py` 的 `batch_copy_folders` 里 `cap = 100` 保持一致。
 * 以前这里是 200、后端是 100，用户攒到 101 个时：后端只拷前 100 个，
 * 前端把第 101~200 个标成「失败：没有返回结果」→ 用户以为后 100 个拷坏了
 * 要去排查，实际是**从来没开始拷**（实测的 Bug）。
 *
 * 定 100 而不是 200 的理由：一次拷太多，中途出问题（磁盘满、断电）的损失面太大。
 * 分成几批反而更好收尾 —— 队列本身仍然能攒更多，只是分批执行。
 */
export const MAX_BATCH_TASKS = 100;

/**
 * 队列里最多能攒多少项（≠ 一次能拷多少，见 MAX_BATCH_TASKS）。
 * 攒的上限比一次拷的上限大，允许用户先配好一大批再分批执行。
 */
export const MAX_QUEUE_SIZE = 200;
function newId(): string {
  try {
    const c = globalThis.crypto;
    if (c && typeof c.randomUUID === "function") {
      return `bt_${c.randomUUID().replace(/-/g, "").slice(0, 8)}`;
    }
  } catch {
    /* 老环境没有 crypto */
  }
  return `bt_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** 收敛一项：脏数据直接丢弃（返回 null） */
function normalizeTask(raw: unknown): BatchTask | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const sourceDir = typeof o.sourceDir === "string" ? o.sourceDir.trim() : "";
  if (!sourceDir) return null;

  const entryRel = typeof o.entryRel === "string" ? o.entryRel.trim() : "";
  const entryPath = typeof o.entryPath === "string" ? o.entryPath.trim() : "";
  const kind = o.kind === "folder" ? "folder" : "entry";
  const nameRaw = typeof o.entryName === "string" ? o.entryName.trim() : "";
  const sourceName =
    (typeof o.sourceName === "string" ? o.sourceName.trim() : "") ||
    sourceDir.split(/[\\/]/).filter(Boolean).pop() ||
    "目录";

  return {
    id: typeof o.id === "string" && o.id.trim() ? o.id.trim() : newId(),
    sourceDir,
    sourceName,
    // 整目录任务两个都清空，避免出现「kind=folder 但带 entryRel」的矛盾状态
    entryRel: kind === "folder" ? "" : entryRel,
    entryPath: kind === "folder" ? "" : entryPath || entryRel,
    entryName: nameRaw || (kind === "folder" ? sourceName : entryRel || "入口"),
    kind,
    bytes: typeof o.bytes === "number" && Number.isFinite(o.bytes) ? Math.max(0, Math.round(o.bytes)) : 0,
  };
}

/** 收敛整个队列 */
export function normalizeBatchQueue(v: unknown): BatchTask[] {
  if (!Array.isArray(v)) return [];
  const out: BatchTask[] = [];
  const seen = new Set<string>();
  for (const raw of v) {
    const t = normalizeTask(raw);
    if (!t) continue;
    // 同一个源目录 + 同一个入口 = 重复任务，只留第一个
    //
    // ⚠️ 键必须做路径归一化：`D:\Games\A` 和 `D:/Games/A`、带与不带尾斜杠，
    //    以前会被当成两个不同任务 → 同一个 20GB 目录复制两遍（第二遍再占一份磁盘）。
    //    项目里已经有 normalizeStoredPath 做这件事，这里直接用。
    const key = `${normalizeStoredPath(t.sourceDir)}|${normalizeStoredPath(t.entryPath)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= MAX_QUEUE_SIZE) break;
  }
  return out;
}

/** 同步读（首帧用；store 不可用时也能拿到镜像） */
export function readBatchQueueSync(): BatchTask[] {
  try {
    const raw = localStorage.getItem(TASKS_LS_KEY);
    if (!raw) return [];
    return normalizeBatchQueue(JSON.parse(raw) as unknown);
  } catch {
    return [];
  }
}

/** 以 store 为准读一次 */
export async function loadBatchQueue(): Promise<BatchTask[]> {
  const mirror = readBatchQueueSync();
  try {
    const v = await store.get<unknown>(TASKS_STORE);
    return Array.isArray(v) ? normalizeBatchQueue(v) : mirror;
  } catch {
    return mirror;
  }
}

/** 存盘：store 权威 + localStorage 镜像 */
export async function saveBatchQueue(tasks: BatchTask[]): Promise<BatchTask[]> {
  const safe = normalizeBatchQueue(tasks);
  try {
    await store.set(TASKS_STORE, safe);
    await store.save();
  } catch (e) {
    console.warn("[批量] 队列写入 store 失败，已回退本地镜像：", e);
  }
  try {
    localStorage.setItem(TASKS_LS_KEY, JSON.stringify(safe));
  } catch {
    /* 配额满/隐私模式：至少 store 里已经有了 */
  }
  flog("batch:queue-saved", { count: safe.length });
  return safe;
}

/** 队列里所有任务加起来多大（用于提前检查磁盘） */
export function totalBytesOf(tasks: BatchTask[]): number {
  return tasks.reduce((n, t) => n + (t.bytes > 0 ? t.bytes : 0), 0);
}

/** 「1.2 GB」这种人话体积 */
export function humanBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "未知";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

/**
 * 从「入口候选」造一个队列任务。
 *
 * @param sourceDir 源目录绝对路径
 * @param entry     null = 整张卡指向整个目录
 * @param bytes     估算体积（整目录时传目录总大小）
 */
export function makeBatchTask(
  sourceDir: string,
  entry: { name: string; path: string; rel: string } | null,
  bytes = 0
): BatchTask {
  const sourceName =
    sourceDir.split(/[\\/]/).filter(Boolean).pop() || "目录";
  if (!entry) {
    return {
      id: newId(),
      sourceDir,
      sourceName,
      entryRel: "",
      entryPath: "",
      entryName: sourceName,
      kind: "folder",
      bytes,
    };
  }
  return {
    id: newId(),
    sourceDir,
    sourceName,
    entryRel: entry.rel,
    entryPath: entry.rel,
    entryName: entry.name,
    kind: "entry",
    bytes,
  };
}

/* ======================================================================== */
/*                    待建卡片（复制完成后交给首页建卡）                       */
/* ======================================================================== */

/**
 * 为什么需要这个中转
 * ------------------
 * 「设置 → 批量」页面负责复制，但它**不拥有** `程序列表.json` ——
 * 那份数据归 HomePage 的 `data` state 管（含分页、排序、收藏…）。
 * 让设置页直接改首页数据会引出两个 owner 同时写文件的问题。
 *
 * 所以：批量复制成功后，把「该建什么卡片」写进这个待办列表；
 * HomePage 挂载 / 聚焦时读一次，建完卡就清掉。
 *
 * 这样职责很干净：
 *   复制（谁拷的谁负责） → 待建清单 → 建卡（首页负责）
 */
export interface PendingCard {
  /** 副本根目录相对路径（`library\\游戏名`） */
  containerRel: string;
  /** 卡片指向的路径：入口文件副本，或整目录 */
  path: string;
  /** 显示名（入口名 / 目录名） */
  name: string;
  /** 源目录绝对路径（存进 originalPath，追溯用） */
  originalPath: string;
  /** 整目录卡 = true */
  isDir: boolean;
  /** 入口文件在 library 里的绝对路径（抽图标用；整目录卡为空） */
  entryAbsPath: string;
}

const PENDING_STORE = "launcher_pending_cards";

/**
 * 「批量复制完成，待建卡片已登记」的浏览器事件名。
 *
 * ⚠️ 为什么必须是事件，不能让首页「挂载时读一次」：
 *
 *   首页在 App.tsx 里是**常驻**的（切到设置页只是 `display:none`，
 *   组件不卸载、effect 不重跑）。所以「挂载时读一次待建清单」这个设计
 *   根本不成立 —— 实测的后果是：
 *     程序启动 → 首页 effect 跑一次 → 读到空清单 → 置 ref 守卫
 *     → 用户去批量复制 → 回首页 → effect 不再跑 → **一张卡都不建**
 *     → 只有重启程序才会突然出现（那时才第一次消费）
 *
 *   用户看到的是「复制成功了、磁盘上有、界面没有」，而且 BatchPage 还
 *   弹了「回首页就能看到新卡片」—— 提示是假的。
 *
 *   改成事件驱动后，批量页复制完直接 `window.dispatchEvent(...)`，
 *   首页监听即建卡，跟挂载时机无关，随便复制几次都能建出来。
 */
export const PENDING_CARDS_READY = "zerayui-pending-cards-ready";

/** 把批量复制的结果转成待建卡片清单 */
export function toPendingCards(
  tasks: BatchTask[],
  results: Array<{
    ok: boolean;
    containerRel?: string;
    entryRel?: string | null;
    /** 后端给的**副本目录名**（不是入口名，别拿它当卡片名） */
    name?: string;
    /** 后端给的入口绝对路径，抽图标要用 */
    entryPath?: string;
    /** 后端给的入口名（入口文件去扩展名）。有值就用它当卡片名 */
    entryName?: string;
  }>
): PendingCard[] {
  const out: PendingCard[] = [];
  tasks.forEach((t, i) => {
    const r = results[i];
    if (!r?.ok) return;
    const containerRel = r.containerRel ?? "";
    if (!containerRel) return;
    const isFolder = !r.entryRel;
    // ⚠️ 卡片名要和「立即复制」保持一致：有入口就用**入口名**，整目录才用目录名。
    //
    //    以前这里写 `(r.name || "").trim() || t.entryName`，而 r.name 是后端返回的
    //    `dst.name`（**副本目录名**，永远非空）→ t.entryName 永远用不上。
    //    结果：同一个入口先用「立即复制」加得到「game」（入口名），
    //    再用「加入队列 → 批量复制」加得到「游戏目录名」—— 两条路两种结果，
    //    用户在队列里明明选的是入口名（实测的 Bug）。
    const name = isFolder
      ? (r.name || "").trim() || t.entryName
      : (r.entryName || "").trim() || t.entryName || (r.name || "").trim();
    out.push({
      containerRel,
      path: isFolder ? containerRel : r.entryRel || containerRel,
      name,
      originalPath: t.sourceDir,
      isDir: isFolder,
      entryAbsPath: isFolder ? "" : r.entryPath || "",
    });
  });
  return out;
}

/**
 * 待建卡片的读-改-写串行化锁。
 *
 * ⚠️ `pushPendingCards` 是「读 → 拼 → 写」，两次并发调用会读到同一份 cur，
 *    后写的 `[...cur, ...cards]` 不含前一批 → 前一批已复制进 library/ 的副本
 *    没有任何卡片引用，变成磁盘垃圾，而用户以为两批都进去了。
 *    所有对 PENDING_STORE 的写都串到这条链上。
 */
let pendingWriteChain: Promise<void> = Promise.resolve();

/** 记下待建卡片（合并到已有清单，避免覆盖掉还没处理完的） */
export async function pushPendingCards(cards: PendingCard[]): Promise<void> {
  if (!cards.length) return;
  const run = async () => {
    try {
      const cur = await loadPendingCards();
      await store.set(PENDING_STORE, [...cur, ...cards]);
      await store.save();
    } catch (e) {
      console.warn("[批量] 待建卡片写入 store 失败：", e);
    }
    flog("batch:pending-cards", { count: cards.length });
    // 通知首页立刻建卡（首页常驻挂载，不能指望它「重新挂载」时才发现）
    try {
      window.dispatchEvent(
        new CustomEvent(PENDING_CARDS_READY, { detail: { count: cards.length } })
      );
    } catch {
      /* 非浏览器环境：忽略 */
    }
  };
  pendingWriteChain = pendingWriteChain.catch(() => undefined).then(run);
  await pendingWriteChain;
}

/** 读待建卡片 */
export async function loadPendingCards(): Promise<PendingCard[]> {
  try {
    const v = await store.get<unknown>(PENDING_STORE);
    if (!Array.isArray(v)) return [];
    return v.filter((x): x is PendingCard => {
      if (!x || typeof x !== "object") return false;
      const o = x as Record<string, unknown>;
      return typeof o.containerRel === "string" && typeof o.path === "string";
    });
  } catch {
    return [];
  }
}

/** 清空待建卡片（整库清空仅用于兼容保留；正常消费请用 removePendingCards 按批移除）。 */
export async function clearPendingCards(): Promise<void> {
  const run = async () => {
    try {
      await store.delete(PENDING_STORE);
      await store.save();
    } catch {
      /* 清不掉不致命：下次读到的卡片会重复建，但 name+path 去重能挡住 */
    }
  };
  pendingWriteChain = pendingWriteChain.catch(() => undefined).then(run);
  await pendingWriteChain;
}

/** 待建卡片稳定标识：同一副本容器 + 同一路径视为同一张待建卡（兼容历史无 id 数据） */
export function pendingCardKey(card: Pick<PendingCard, "containerRel" | "path">): string {
  return `${card.containerRel}::${card.path}`;
}

/**
 * 按本批 key 移除已消费的待建卡片（在 pendingWriteChain 锁内读-改-写）。
 *
 * ⚠️ 不能消费完直接 clearPendingCards()：消费抽图标很慢，期间第二批复制完成
 *    push 进来的待建项会被整库清空一起抹掉（文件已拷进 library/ 却永远建不出卡）。
 *    这里只移除本次已消费的那几项，锁内排队保证与并发的 pushPendingCards 互不覆盖。
 */
export async function removePendingCards(consumed: PendingCard[]): Promise<void> {
  if (!consumed.length) return;
  const keys = new Set(consumed.map(pendingCardKey));
  const run = async () => {
    try {
      const cur = await loadPendingCards();
      const remaining = cur.filter((c) => !keys.has(pendingCardKey(c)));
      if (remaining.length > 0) {
        await store.set(PENDING_STORE, remaining);
        await store.save();
      } else {
        await store.delete(PENDING_STORE);
        await store.save();
      }
    } catch (e) {
      console.warn("[批量] 移除已消费待建卡片失败：", e);
    }
  };
  pendingWriteChain = pendingWriteChain.catch(() => undefined).then(run);
  await pendingWriteChain;
}


// 从 src/lib/launchers.ts 拆分：程序列表读写与文件库路径判断
import { loadAppData, saveAppData, dataStatus, isDesktopShell } from "@/lib/native-bridge";
import { LauncherData, LauncherTab, createDefaultData } from "./launcher-types";
import { normalizeLauncherData } from "./launcher-normalize";

export const LS_KEY = "zerayui_launchers";

/**
 * 读取数据：文件（权威）→ localStorage 镜像 → 默认空数据。
 *
 * ⚠️⚠️ 这里必须区分「文件不存在」和「文件存在但坏了」。
 *
 * 以前两种情况都返回默认值 / 镜像，而调用方拿到的数据随后任何一次操作
 * 都会 persist 整份写回 —— 于是：
 *   用户手改 程序列表.json 少个逗号 → 解析失败 → 回落空数据
 *   → 用户加一张卡 → 空数据被写成新的权威文件 → **上百张卡永久消失**。
 * 这是本项目唯一会静默丢光用户数据的路径，`data_status` 就是为了堵住它。
 *
 * 现在：文件存在但不健康时返回 `healthy: false`，调用方据此进入
 * 「只读保护模式」（禁止写盘 + 界面明确提示），由用户自己决定怎么处理。
 */
export interface LoadLaunchersResult {
  data: LauncherData;
  /**
   * 可以安全写盘吗？
   * false = 磁盘上的 程序列表.json 存在但读不出来（空文件 / 编码坏 / JSON 坏）。
   * 此时 data 是兜底值（镜像或默认），**绝不能写回文件**。
   */
  healthy: boolean;
  /** 不健康的原因（给用户看的话术） */
  problem: string;
  /** 坏文件被备份到哪了（后端给，可能为空） */
  quarantinePath: string;
}

export async function loadLaunchers(): Promise<LoadLaunchersResult> {
  const fromMirror = (): LauncherData | null => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return null;
      return normalizeLauncherData(JSON.parse(raw));
    } catch {
      return null;
    }
  };

  // ① 先问后端这份文件的健康状况。拿不到（老后端 / 浏览器调试）就按健康处理，
  //    行为和以前一致，不制造新的失败路径。
  let healthy = true;
  let problem = "";
  let quarantinePath = "";
  let fileExists = false;
  let statusKnown = false;
  try {
    const st = await dataStatus("launchers");
    // ⚠️ 不能写成 `st.ok && st.exists && !st.healthy`。
    //    后端在「文件存在但读不出来」时也会返回 ok:false
    //    （读取抛 OSError：文件被杀软/同步盘/编辑器独占、stat 失败等），
    //    那是**真实的高频场景**，不是"接口不存在"。
    //    把 ok:false 当成"询问失败、按健康处理"，就会出现：
    //      文件被占用 → 读不到 → 回落镜像/默认 → 用户随便点一下 → 覆盖真文件。
    //    判据应该是「文件确实存在，且后端说它不健康」，与 ok 无关。
    if (st) {
      statusKnown = true;
      fileExists = !!st.exists;
    }
    if (st && st.exists && !st.healthy) {
      healthy = false;
      problem = st.message || "程序列表.json 读取失败";
      quarantinePath = st.quarantinePath || "";
    }
  } catch {
    /* 诊断失败不阻断加载 */
  }

  const text = await loadAppData("launchers");
  if (text && text.trim()) {
    try {
      const data = normalizeLauncherData(JSON.parse(text));
      // 读到权威文件后顺手刷新 localStorage 镜像：
      // 镜像以前只在「保存」时才更新，长期不操作会一直留着历史测试 / 旧版本残留数据，
      // 一旦哪里回落到镜像，就会冒出一堆和当前文件无关的旧卡片（用户实测踩过）。
      try {
        localStorage.setItem(LS_KEY, JSON.stringify(data));
      } catch {
        /* 镜像写失败不影响本次加载 */
      }
      return {
        data,
        healthy,
        problem,
        quarantinePath,
      };
    } catch {
      // 后端说健康但前端还是解析不了（极少见：极端编码边界）。同样按不健康处理。
      console.warn("[启动器] 程序列表.json 解析失败，改用本地镜像");
      healthy = false;
      problem = problem || "程序列表.json 解析失败";
    }
  }

  // ⚠️ 桌面外壳里「文件存在（或状态都问不到）却拿不到内容」= 后端未就绪 / 读取失败，
  //    绝不能当成「没有文件」并继续把旧镜像当健康数据用：
  //    以前冷启动抢跑时就是这里回落到了 localStorage 里的旧测试卡片，界面看起来正常，
  //    实际 healthy=true —— 用户随便操作一下就会把旧镜像整份写回 程序列表.json。
  //    现在统一进只读保护模式（仍展示镜像兜底，但禁止写盘）。
  //    浏览器调试没有桌面外壳，isDesktopShell() 为 false，保持原有回退行为。
  if (healthy && isDesktopShell() && (fileExists || !statusKnown)) {
    healthy = false;
    problem =
      problem ||
      "未能从桌面后端读取 程序列表.json（后端尚未就绪或读取失败），本次处于只读保护模式";
    console.warn(`[启动器] ${problem}`);
  }

  return {
    data: fromMirror() ?? createDefaultData(),
    healthy,
    problem,
    quarantinePath,
  };
}

/**
 * 保存数据：先写文件，再无条件刷新 localStorage 镜像。
 *
 * 镜像失败不抛异常（浏览器隐私模式/配额满都可能失败），但要把结果告诉调用方，
 * 免得用户以为存住了、重启全丢。
 *
 * ⚠️ 返回值里的 ok **必须**被调用方检查。以前多处 `void persist(next)` 丢掉它，
 *    于是「写盘失败 → 照样删磁盘副本 / 照样清待建清单」这类不可恢复的操作
 *    全都发生了。
 *
 * ⚠️⚠️ 保护模式闸门在这里、不在调用方。
 *
 *    `程序列表.json` 存在但读不出来时（0 字节 / 编码坏 / JSON 坏 / 被独占读不了），
 *    写盘等于用兜底的空数据覆盖用户唯一的数据源 —— 这是本项目唯一不可恢复的
 *    丢数据路径。以前这道闸只做在 HomePage 的 persist 里，结果
 *    「设置 → 高级 → 一键补全图标」和「清缩略图缓存」两条路径直接调
 *    saveLaunchers，**完全绕过**了它：用户看到横幅说"本次改动不会保存"，
 *    实际已经把坏文件覆盖掉了。
 *
 *    把闸门放在这里，任何调用者都绕不过。代价是每次写盘多一次 IPC 探测，
 *    相比"丢光用户配置"完全可以接受。
 */
export async function saveLaunchers(
  data: LauncherData,
  opts: { notifyHome?: boolean } = {}
): Promise<{ ok: boolean; message: string }> {
  // ── 写前校验：磁盘上那份文件还能读吗？ ──
  try {
    const st = await dataStatus("launchers");
    if (st && st.exists && !st.healthy) {
      const where = st.quarantinePath ? `（原文件已备份到 ${st.quarantinePath}）` : "";
      return {
        ok: false,
        message:
          `程序列表.json 已损坏，为避免覆盖你的数据，本次改动没有写盘${where}。` +
          "请先修复或移走该文件再重启程序。",
      };
    }
  } catch {
    // 探测本身失败不阻断保存（老后端 / 浏览器环境），行为和以前一致
  }

  const payload = JSON.stringify(data, null, 2);

  let ok = false;
  let message = "";
  try {
    const r = await saveAppData("launchers", payload);
    ok = !!r.ok;
    message = r.message || "";
  } catch (e) {
    ok = false;
    message = String(e);
  }

  try {
    localStorage.setItem(LS_KEY, payload);
  } catch (e) {
    if (ok) {
      // 文件写成功、镜像失败：数据没丢，只是首帧会慢一点，不算失败
      console.warn("[启动器] 本地镜像写入失败：", e);
    } else {
      return { ok: false, message: message || "保存失败（磁盘和本地存储都写不进去）" };
    }
  }

  // 侧边栏要跟着分页变化重画（它在本组件之外，只能靠事件同步）
  try {
    window.dispatchEvent(new CustomEvent(LAUNCHER_DATA_CHANGED, { detail: data }));
  } catch {
    /* 事件失败不影响数据本身 */
  }

  // 设置页等「程序列表.json 的其他写入方」保存后，通知常驻的 HomePage
  // 同步内存状态；HomePage 自己的写盘不会带这个标记，避免旧快照回滚新状态。
  if (opts.notifyHome && ok) {
    try {
      window.dispatchEvent(new CustomEvent(LAUNCHER_DATA_RELOAD, { detail: data }));
    } catch {
      /* 事件失败不影响数据本身 */
    }
  }

  return { ok, message };
}

/** 分页数据结构变化（增删改 / 改名 / 换图标）时广播，侧边栏据此刷新 */
export const LAUNCHER_DATA_CHANGED = "launcher-data-changed";

/** 其他写入方（如设置页）改写 程序列表.json 后广播，常驻的 HomePage 据此重载内存数据 */
export const LAUNCHER_DATA_RELOAD = "launcher-data-reload";

/** 备份还原等操作可能让原本失效的路径重新可用，广播后首页重算失效集合 */
export const LAUNCHER_PATHS_CHANGED = "launcher-paths-changed";

/**
 * 把存的路径收敛成可比较的形式：统一正斜杠 + 小写（Windows 不区分大小写）
 * + **去掉尾部斜杠**。
 *
 * ⚠️ 尾斜杠必须去：`D:\Games\A\` 和 `D:\Games\A` 是同一个目录，但不去尾斜杠时
 *    会被当成两个键 —— 批量队列的「同一目录不重复入队」就失效，
 *    同一个 20GB 目录被复制两遍（第二遍再占一份磁盘），用户还以为任务都成功了。
 *    目录选择器返回的路径经常带尾斜杠，而手输/拖入的往往不带。
 *    （sync-engine 里早就自己手动 `.replace(/\/+$/,"")` 补过一次，说明作者清楚这个缺口；
 *     统一收到这里，调用点就不用各补一遍。）
 */
export function normalizeStoredPath(p: string): string {
  const s = p.trim().replace(/\\/g, "/").toLowerCase();
  // 只对非根路径去尾斜杠，避免把 "d:/" 变成 "d:"
  const stripped = s.replace(/\/+$/, "");
  return stripped || s;
}

/** 是否「程序目录里的副本」（library/ 下的相对路径） */
export function isLibraryPath(p: string): boolean {
  return /^library\//.test(normalizeStoredPath(p));
}

/** 收集一批小分页里引用到的 library 副本路径（原样返回，供后端删除） */
export function libraryPathsOfTabs(tabs: LauncherTab[]): string[] {
  const out = new Set<string>();
  for (const t of tabs) {
    for (const it of t.items) {
      if (isLibraryPath(it.path)) out.add(it.path);
    }
  }
  return [...out];
}

/** 除了指定分页以外，其它分页还在引用的 library 路径 */
export function libraryPathsUsedElsewhere(
  data: LauncherData,
  except: { pageId?: string; tabId?: string }
): Set<string> {
  const used = new Set<string>();
  for (const p of data.pages) {
    for (const t of p.tabs) {
      if (except.pageId && except.tabId) {
        if (p.id === except.pageId && t.id === except.tabId) continue;
      } else if (except.pageId) {
        if (p.id === except.pageId) continue;
      }
      for (const it of t.items) {
        if (isLibraryPath(it.path)) used.add(normalizeStoredPath(it.path));
      }
    }
  }
  return used;
}

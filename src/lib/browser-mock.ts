// 浏览器环境下的 Tauri store 模拟层
// 必须在 main.tsx 的第一行 import，保证在 App 及其依赖图求值之前完成 mock 注册
// （ES 模块按 import 声明顺序求值，若写在 main.tsx 内部则会被 import 提升导致失效）
//
// 目标：没有 Rust 后端时让 `@tauri-apps/plugin-store`（设置持久化）照常工作。
// 真实后端能力统一走 `src/lib/native-bridge.ts` 的 `native.call()`，不经过这里。

import { mockIPC } from "@tauri-apps/api/mocks";
import { MAGIC_EMPTY, shouldReturnMagic } from "./magic-empty";
import { hasNative, loadAppData, saveAppData, dataStatus, isDesktopShell } from "./native-bridge";

// 成功读到设置文件后，缺失的键应使用默认值，不能恢复旧镜像。
export let settingsFromFile = false;

if (typeof window !== "undefined" && !("__TAURI_INTERNALS__" in window)) {
  const memStore = new Map<string, unknown>();

  // localStorage 持久化：让设置项刷新后仍保留
  const LS_KEY = "zerayui_mock_store";
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      for (const [k, v] of Object.entries(obj)) memStore.set(k, v);
    }
  } catch {
    /* 解析失败则忽略 */
  }
  /** 估算某个值的 JSON 体积，用于超配额时优先保住小体积设置项 */
  const valueSize = (v: unknown) => {
    try {
      return JSON.stringify(v)?.length ?? 0;
    } catch {
      return 0;
    }
  };

  const persist = () => {
    const writeAll = (obj: Record<string, unknown>) => {
      localStorage.setItem(LS_KEY, JSON.stringify(obj));
    };

    const all: Record<string, unknown> = {};
    for (const [k, v] of memStore.entries()) all[k] = v;

    // 上一次成功落盘的快照：降级时有它才能保住「以前存进去的大项」。
    // 没有它就只能凭体积猜，猜错就把用户已经保存成功的背景图抹掉。
    let prevOnDisk: Record<string, unknown> | null = null;
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          prevOnDisk = parsed as Record<string, unknown>;
        }
      }
    } catch {
      prevOnDisk = null;
    }

    try {
      writeAll(all);
      return;
    } catch {
      // 超配额（典型原因：用户加了多张 1MB 背景图，base64 后总量超过 localStorage 约 5MB 上限）。
      // 旧实现到这里直接放弃：之后**每一次**改设置都写不进 localStorage，
      // 界面当场生效、重启后全部回退（主题色/关闭行为/导航栏等一起丢）。
      // 这里降级为「逐条尽力保存」：按体积从小到大写入，小体积设置全部保住，
      // 只有超大项（背景图 dataURL）被跳过，并给出明确告警。
    }

    // 降级顺序很重要：**上一次已经落盘的项优先**。
    // 它们证明过自己能存进 localStorage，本次没被用户改过（值没变）就该原样保留；
    // 只按体积排序的话，一张 3MB 的背景图可能被后来新增的项挤掉，
    // 表现为「用户只是改了个关闭行为，重启后背景图没了」。
    const unchangedOnDisk: Array<[string, unknown]> = [];
    const changed: Array<[string, unknown]> = [];
    for (const [k, v] of memStore.entries()) {
      const prev = prevOnDisk?.[k];
      const sameAsPrev =
        prevOnDisk !== null && k in prevOnDisk && JSON.stringify(prev) === JSON.stringify(v);
      (sameAsPrev ? unchangedOnDisk : changed).push([k, v]);
    }
    // 已落盘且没变的先写（体积无关），其余按体积从小到大，尽量多保住
    const entries = [...unchangedOnDisk, ...changed.sort((a, b) => valueSize(a[1]) - valueSize(b[1]))];

    const kept: Record<string, unknown> = {};
    const dropped: string[] = [];
    for (const [k, v] of entries) {
      const candidate: Record<string, unknown> = { ...kept, [k]: v };
      try {
        writeAll(candidate);
        kept[k] = v;
      } catch {
        dropped.push(k);
      }
    }

    // 第二轮：被丢掉的项如果「上一次成功落盘过」，就把磁盘上那份旧值放回去。
    // 为什么必须这样：4 张 1MB 背景图 base64 后已经接近上限，用户加第 4 张时整份
    // 快照超配额 —— 只按上面那种写法，custom-bg-images 会被整条丢掉，
    // 用户前 3 张**已经保存成功**的图一起消失（重启后背景空白）。
    // 退回旧值最多是「第 4 张没加上」，远好于「4 张全没」。
    const stillDropped: string[] = [];
    for (const k of dropped) {
      const prev = prevOnDisk?.[k];
      if (prev === undefined) {
        stillDropped.push(k);
        continue;
      }
      const candidate: Record<string, unknown> = { ...kept, [k]: prev };
      try {
        writeAll(candidate);
        kept[k] = prev;
      } catch {
        stillDropped.push(k);
      }
    }

    if (stillDropped.length) {
      console.warn(
        `[mock-store] localStorage 空间不足，以下设置无法持久化（本次会话内仍然生效）：${stillDropped.join(", ")}`
      );
    }
  };

  /* ────────────────────────────────────────────────────────────────
   * 设置的**权威存储**：项目根 `设置.json`
   * ────────────────────────────────────────────────────────────────
   * 为什么不再只靠 localStorage：浏览器把 localStorage 按 **origin（含端口）**
   * 分桶。提权重启、端口被别的程序占用时会换成随机端口 → origin 变了 →
   * 主题/壁纸/问候语/导航顺序全部读不到（用户实测踩过）；整个文件夹拷到
   * 另一台电脑也不会带着走。落成项目根的真文件后，就和
   * `程序列表.json` / `library/` / `icons/` 一样「随拷随用」。
   *
   * localStorage 仍然保留，但降级成**首帧缓存**：它同步可读，能让启动第一帧
   * 就是用户自己的主题色，不会先闪一下默认皮肤。权威永远是文件。
   */
  const SETTINGS_KIND = "settings" as const;
  /** 文件已读进内存。读完之前**绝不写盘**，否则会拿默认值覆盖用户的真设置 */
  let settingsHydrated = false;
  /**
   * 磁盘上的 设置.json 存在但读不出来（0 字节 / JSON 坏 / 编码坏）。
   *
   * ⚠️ 为什么必须有这道闸（和 程序列表.json 的 dataHealthy 同一个道理）：
   *   `load_app_data` 对「文件不存在」和「文件坏了」都返回空串，前端分不清。
   *   以前这里一律当成"没有文件"，接着执行
   *     `if (memStore.size) await writeSettingsFile()`
   *   —— 也就是拿 localStorage 里那份**可能几个月前**的旧缓存整份覆盖掉它。
   *   后果：用户在记事本里手改 设置.json（使用说明明确允许），
   *   少打一个逗号 → 启动程序 → 文件被静默换成旧缓存，
   *   用户改的内容只剩 `设置.json.bad_xxx` 里能翻到，而界面上没有任何提示。
   *
   *   现在：读不出来就进"只读保护"，本次运行**绝不写这个文件**，
   *   界面照常用旧缓存（至少能用），但用户的数据不会被冲掉。
   */
  let settingsReadOnly = false;
  let settingsProblem = "";
  let hydration: Promise<void> | null = null;
  let fileSaveTimer: ReturnType<typeof setTimeout> | null = null;
  let warnedNoBackend = false;

  const snapshot = (): Record<string, unknown> => {
    const all: Record<string, unknown> = {};
    for (const [k, v] of memStore.entries()) all[k] = v;
    return all;
  };

  const writeSettingsFile = async (): Promise<void> => {
    if (!hasNative()) {
      // 在浏览器里调 UI（pnpm dev）时没有桌面后端：维持旧行为，只存 localStorage
      if (!warnedNoBackend) {
        warnedNoBackend = true;
        console.info("[设置] 无桌面后端，设置只存 localStorage（不生成 设置.json）");
      }
      return;
    }
    if (settingsReadOnly) {
      // 只读保护：文件坏了，写下去等于用旧缓存冲掉用户的原文
      return;
    }
    try {
      const r = await saveAppData(SETTINGS_KIND, JSON.stringify(snapshot(), null, 2));
      if (!r.ok) {
        // 不能静默：写不进去等于「这次改的设置重启就没了」，必须让人看得到
        console.warn(`[设置] 写入 设置.json 失败：${r.message || "原因未知"}`);
      }
    } catch (e) {
      console.warn("[设置] 写入 设置.json 异常：", e);
    }
  };

  // 串行化写盘链：防止连续两次写盘「后发起的旧快照先写完、先发起的慢写后落盘」互相覆盖
  let writeChain: Promise<void> = Promise.resolve();
  const enqueueWriteSettingsFile = (): Promise<void> => {
    writeChain = writeChain.catch(() => undefined).then(() => writeSettingsFile());
    return writeChain;
  };

  /** 取消 300ms 防抖并立即把当前内存快照写进 设置.json，返回真正写完的 Promise */
  const flushFileSave = (): Promise<void> => {
    if (fileSaveTimer) {
      clearTimeout(fileSaveTimer);
      fileSaveTimer = null;
    }
    if (!settingsHydrated || settingsReadOnly) return Promise.resolve();
    return enqueueWriteSettingsFile();
  };

  /** 300ms 内的连续改动合并成一次写盘（拖主题色滑杆别每次都写整份文件） */
  const queueFileSave = () => {
    if (!settingsHydrated) return;
    if (settingsReadOnly) return; // 只读保护：一个字节都不写
    if (fileSaveTimer) clearTimeout(fileSaveTimer);
    fileSaveTimer = setTimeout(() => {
      fileSaveTimer = null;
      void enqueueWriteSettingsFile();
    }, 300);
  };

  /**
   * 读一次 `设置.json`（只读一次，之后走内存）：
   * - 有内容 → 以文件为准覆盖内存（localStorage 里可能是别的端口留下的旧值）
   * - 没文件 → 把内存里现有的（也就是 localStorage 继承来的）整份写进文件，
   *   这就是首次升级的一次性迁移。**本地那份不删**，迁移失败也不丢数据。
   */
  const hydrateSettings = (): Promise<void> => {
    if (hydration) return hydration;
    hydration = (async () => {
      let fromFile: Record<string, unknown> | null = null;
      /** 设置.json 是否是合法的 JSON 对象（包括 {}）—— {} 也是合法配置，不能被当成"读不出来" */
      let fileParsed = false;
      let fileExists = false;
      let statusKnown = false;
      // ① 先问后端：这个文件是不是坏了？（区分「没有文件」和「文件坏了」）
      //    拿不到接口（浏览器调试）就按"没文件"处理，行为不变。
      try {
        const st = await dataStatus(SETTINGS_KIND);
        if (st) {
          statusKnown = true;
          fileExists = !!st.exists;
        }
        if (st && st.exists && !st.healthy) {
          settingsReadOnly = true;
          settingsProblem = st.message || "设置.json 读取失败";
          console.warn(
            `[设置] 设置.json 读不出来，本次运行不会写这个文件（改动只在本次有效）。` +
              `原因：${settingsProblem}` +
              (st.quarantinePath ? `　原文件已备份到：${st.quarantinePath}` : "")
          );
        }
      } catch {
        /* 诊断失败不阻断，按以前的行为继续 */
      }

      try {
        const text = await loadAppData(SETTINGS_KIND);
        if (text) {
          const parsed = JSON.parse(text) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            fromFile = parsed as Record<string, unknown>;
            fileParsed = true;
          }
        }
      } catch (e) {
        // 文件坏了也不能白屏：继续用本地缓存，用户至少能用
        console.warn("[设置] 设置.json 读取失败，本次沿用本地缓存：", e);
      }

      if (fileParsed && fromFile) {
        // ⚠️ 文件是权威：先整体清空再灌入。
        //    以前只往 memStore 里合并、不删旧键，localStorage 里残留的、
        //    已经从 设置.json 删掉的键会一直活着，并在下一次保存时被写回文件。
        //    另外合法的空对象 {} 也算"读到了权威配置"，不能再落到下面的只读保护分支。
        memStore.clear();
        for (const [k, v] of Object.entries(fromFile)) memStore.set(k, v);
        settingsFromFile = true;
        if (!memStore.has("nexbox_startup_page")) {
          try {
            localStorage.removeItem("nexbox_startup_page");
          } catch {
            /* 浏览器禁用本地存储 */
          }
        }
        settingsHydrated = true;
        // 本地缓存可能落后于文件，顺手刷一遍，下次启动首帧就准了
        try {
          persist();
        } catch {
          /* 缓存写失败（超配额等）不影响文件里的真数据 */
        }
        return;
      }

      // ⚠️ 与 loadLaunchers 同一类冷启动竞态：桌面外壳里后端未就绪 / 读取失败
      //    （返回空）时，不能把「旧 localStorage 缓存」当成首次迁移整份写进
      //    设置.json，否则会用旧缓存覆盖用户的主题 / 壁纸等真实设置。
      //    浏览器调试没有桌面外壳，isDesktopShell() 为 false，保持原行为。
      if (isDesktopShell() && (fileExists || !statusKnown)) {
        settingsReadOnly = true;
        settingsProblem =
          settingsProblem ||
          "未能从桌面后端读取 设置.json（后端尚未就绪或读取失败），本次处于只读保护模式";
        console.warn(`[设置] ${settingsProblem}`);
      }

      settingsHydrated = true;
      // ⚠️ 只读保护时**绝不能**执行这一步：那会拿 localStorage 的旧缓存
      //    整份覆盖掉用户手改坏、但还能抢救的原文件。
      if (settingsReadOnly) {
        console.warn("[设置] 处于只读保护，跳过「把旧缓存写回文件」这一步");
        return;
      }
      if (memStore.size) await writeSettingsFile();
    })();
    return hydration;
  };

  /**
   * 真实 @tauri-apps/plugin-store 默认 autoSave=true（约 100ms 防抖），
   * 也就是说 `store.set()` 之后**不调 save()** 也会落盘。
   *
   * 旧 mock 只在显式 `plugin:store|save` 时才 persist，于是所有「只 set 不 save」的
   * 代码在浏览器里刷新就丢、到桌面端反而能存住 —— 两边行为不一致，
   * 浏览器里调出来的「保存成功、重启就没了」根本无法复现真实环境。
   * 这里补上同样的自动保存，保证两条路径语义一致。
   */
  let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleAutoSave = () => {
    if (autoSaveTimer) clearTimeout(autoSaveTimer);
    autoSaveTimer = setTimeout(() => {
      autoSaveTimer = null;
      persist();
    }, 100);
  };

  mockIPC(
    async (cmd, args) => {
      // 设置类命令先等「设置.json」读进来再走。
      // 不等的话首帧会读到空值 → 界面用默认皮肤 → 任何一次 set 都可能把
      // 默认值连同其它键一起写回文件，用户的主题/壁纸就被覆盖了。
      // （mockIPC 官方支持处理器返回 Promise，invoke 会 await 它。）
      if (cmd.startsWith("plugin:store|") && cmd !== "plugin:store|load" && cmd !== "plugin:store|get_store") {
        await hydrateSettings();
      }
      // ── Store 插件（设置持久化）────────────────────────────────
      switch (cmd) {
        case "plugin:store|load":
        case "plugin:store|get_store":
          return 1;
        case "plugin:store|get": {
          const a = args as Record<string, unknown>;
          const v = memStore.get(a.key as string);
          return [v !== undefined ? v : null, v !== undefined];
        }
        case "plugin:store|set": {
          const a = args as Record<string, unknown>;
          memStore.set(a.key as string, a.value);
          // 真实 store 默认 autoSave，这里同步语义：即使调用方忘了 save() 也能落盘
          scheduleAutoSave();
          // 真正要长期保存的是项目根的 设置.json（localStorage 只是首帧缓存）
          queueFileSave();
          return;
        }
        case "plugin:store|has": {
          const a = args as Record<string, unknown>;
          return memStore.has(a.key as string);
        }
        case "plugin:store|delete": {
          const a = args as Record<string, unknown>;
          memStore.delete(a.key as string);
          scheduleAutoSave();
          queueFileSave();
          return;
        }
        case "plugin:store|keys":
          return Array.from(memStore.keys());
        case "plugin:store|clear":
          memStore.clear();
          persist();
          queueFileSave();
          return;
        case "plugin:store|save":
          // 显式 save 要取消挂起的 autoSave，避免写两次（与真实 store 一致）。
          // 必须返回真正写盘完成的 Promise：以前只 queueFileSave() 排 300ms 防抖就立即 resolve，
          // 调用方 await store.save() 后马上关窗时设置根本没写进 设置.json。
          if (autoSaveTimer) {
            clearTimeout(autoSaveTimer);
            autoSaveTimer = null;
          }
          persist();
          return flushFileSave();
        case "plugin:store|reload":
          return;
      }

      // ── 权限 / 状态查询（返回布尔）─────────────────────────────
      // 这里不能恒返回 false：false 是「查询成功，结果为否」的确定答案，
      // 调用方会把「后端根本没有这个能力」误当成「功能是关着的」。
      // 返回 undefined 让调用方走「不可用」分支。
      if (/^(is_|check_|has_)/.test(cmd)) return undefined;

      // ── 未显式 mock 的查询类命令：返回"万能空值代理" ──────────
      // 纯 UI 演示没有后端，返回 null 会让前端读属性时抛异常并白屏；
      // 这个代理支持任意深度属性访问 / 数组方法 / 数值方法，安全返回空值。
      if (shouldReturnMagic(cmd)) return MAGIC_EMPTY;

      // ── 插件命令兜底 ───────────────────────────────────────────
      if (cmd.startsWith("plugin:")) return undefined;

      // ── 动作类命令（set_/apply_/start_/stop_/open_/toggle_ 等）──
      // 纯 UI 演示无需真实副作用，直接当作成功
      return undefined;
    },
    { shouldMockEvents: true }
  );
}

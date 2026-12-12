// 浏览器环境下的 Tauri API 模拟层
// 必须在 main.tsx 的第一行 import，保证在 App 及其依赖图求值之前完成 mock 注册
// （ES 模块按 import 声明顺序求值，若写在 main.tsx 内部则会被 import 提升导致失效）
//
// 目标：让纯 UI 版本在没有 Rust 后端时也能完整渲染。
// 原则：列表类返回 []，状态类返回带默认字段的对象，动作类返回 undefined。

import { mockIPC, mockWindows, mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { MAGIC_EMPTY, shouldReturnMagic } from "./magic-empty";
import { hasNative, loadAppData, saveAppData, dataStatus } from "./native-bridge";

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

  /** 300ms 内的连续改动合并成一次写盘（拖主题色滑杆别每次都写整份文件） */
  const queueFileSave = () => {
    if (!settingsHydrated) return;
    if (settingsReadOnly) return; // 只读保护：一个字节都不写
    if (fileSaveTimer) clearTimeout(fileSaveTimer);
    fileSaveTimer = setTimeout(() => {
      fileSaveTimer = null;
      void writeSettingsFile();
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
      // ① 先问后端：这个文件是不是坏了？（区分「没有文件」和「文件坏了」）
      //    拿不到接口（浏览器调试）就按"没文件"处理，行为不变。
      try {
        const st = await dataStatus(SETTINGS_KIND);
        if (st.exists && !st.healthy) {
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
          }
        }
      } catch (e) {
        // 文件坏了也不能白屏：继续用本地缓存，用户至少能用
        console.warn("[设置] 设置.json 读取失败，本次沿用本地缓存：", e);
      }

      if (fromFile && Object.keys(fromFile).length) {
        for (const [k, v] of Object.entries(fromFile)) memStore.set(k, v);
        settingsHydrated = true;
        // 本地缓存可能落后于文件，顺手刷一遍，下次启动首帧就准了
        try {
          persist();
        } catch {
          /* 缓存写失败（超配额等）不影响文件里的真数据 */
        }
        return;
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


  /** 游戏模式状态：前端会读 effective_preset / presets */
  const fakeGameMode = {
    enabled: false,
    active_preset: null,
    effective_preset: null,
    preset: "balanced",
    auto_preset: false,
    presets: [
      { id: "game", name: "游戏模式", icon: "gamepad" },
      { id: "balanced", name: "平衡模式", icon: "scale" },
      { id: "battery", name: "最佳续航", icon: "battery" },
      { id: "performance", name: "最佳性能", icon: "zap" },
    ],
  };

  /** 悬浮窗设置：结构对齐 app-startup-context 的 OverlaySettings */
  const fakeOverlay = {
    display_items: [],
    custom_items: [],
    opacity: 0.9,
    style: "default",
    font: "MiSans",
    font_size: 14,
    item_width: 120,
    font_color: "#ffffff",
    _version: 4,
    position_x: null,
    position_y: null,
    vertical_position_x: null,
    vertical_position_y: null,
    delta_password_maps: [],
  };

  /** 悬浮窗硬件数据：HardwarePage 会读 gpu_sensors / active_gpu_index 等字段 */
  const fakeOverlayHardware = {
    fps: 0,
    cpu_usage: 0,
    cpu_load: 0,
    cpu_temp: 0,
    cpu_clock: 0,
    cpu_power: 0,
    gpu_usage: 0,
    gpu_load: 0,
    gpu_temp: 0,
    gpu_clock: 0,
    gpu_power: 0,
    gpu_memory_usage: 0,
    memory_usage: 0,
    memory_used: 0,
    memory_total: 0,
    network_up: 0,
    network_down: 0,
    gpu_sensors: [],
    active_gpu_index: 0,
    disk_usage: 0,
    disk_read: 0,
    disk_write: 0,
  };

  mockWindows("main");
  mockConvertFileSrc("windows");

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
          // 显式 save 要取消挂起的 autoSave，避免写两次（与真实 store 一致）
          if (autoSaveTimer) {
            clearTimeout(autoSaveTimer);
            autoSaveTimer = null;
          }
          persist();
          queueFileSave();
          return;
        case "plugin:store|reload":
          return;
      }

      // ── 系统 ──────────────────────────────────────────────────
      switch (cmd) {
        case "get_system_locale":
          return "zh";
        case "get_system_username":
          return "User";
        case "get_all_sensors":
          return [];
        case "clear_hardware_data":
        case "start_advert_hr_listen":
        case "main_window_ready":
        case "minimize_to_tray":
        case "show_window":
        case "exit_app":
        case "restart_app":
        case "is_autostart_mode":
          return undefined;
      }

      // ── 游戏模式 ───────────────────────────────────────────────
      if (cmd.startsWith("game_mode_")) return fakeGameMode;

      // ── 广告 / 公告 / 社区 ─────────────────────────────────────
      if (cmd === "get_ads") return { splash: [], banner: [], list: [], home: [] };
      if (cmd === "get_ad_image") return null;
      if (cmd === "get_announcements") return { version: 1, announce_list: [] };
      if (cmd === "get_thanks") return [];
      if (cmd === "get_qq_groups") return [];
      if (cmd === "get_community_tools") return [];
      if (cmd === "get_community_download_dir") return "";
      if (cmd === "invalidate_community_cache") return undefined;
      if (cmd === "get_gitcode_login_status") return { logged_in: false, username: null, avatar: null };
      if (cmd === "get_gitcode_avatar_data") return null;
      if (cmd === "get_random_image") return null;

      // ── 悬浮窗 / 准星 / 滤镜热键 ───────────────────────────────
      if (cmd === "get_overlay_current_settings") return fakeOverlay;
      if (cmd === "get_overlay_hardware_data") return fakeOverlayHardware;
      if (cmd === "get_overlay_panel_status") return { running: false };
      if (cmd === "get_crosshair_status")
        return {
          enabled: false,
          style: "cross",
          size: 12,
          thickness: 2,
          gap: 4,
          color: "#00ff00",
          outline: true,
          outline_color: "#000000",
          outline_thickness: 1,
          dot: false,
          dot_size: 2,
          opacity: 1,
          monitor_index: 0,
        };
      if (cmd === "get_crosshair_settings")
        return {
          enabled: false,
          style: "cross",
          size: 12,
          thickness: 2,
          gap: 4,
          color: "#00ff00",
          outline: true,
          outline_color: "#000000",
          outline_thickness: 1,
          dot: false,
          dot_size: 2,
          opacity: 1,
          monitor_index: 0,
        };
      if (cmd === "get_crosshair_displays") return [];
      if (cmd === "get_filter_settings" || cmd === "get_custom_filter_settings") return { enabled: false, presets: [] };
      if (cmd === "get_filter_presets" || cmd === "get_user_filter_presets" || cmd === "get_icc_presets") return [];
      if (cmd === "get_filter_hotkey" || cmd === "get_overlay_hotkey" || cmd === "get_crosshair_hotkey") return "";
      if (cmd === "get_autoclicker_hotkey") return "";
      if (cmd === "get_music_prev_hotkey") return "";
      if (cmd === "get_music_next_hotkey") return "";
      if (cmd === "get_music_playpause_hotkey") return "";
      if (cmd === "get_lyrics_btn_hotkey") return "";
      if (cmd === "get_hotkeys_enabled_cmd") return false;
      if (/^get_.*_hotkey_enabled$/.test(cmd)) return false;
      if (/^get_.*_hotkey$/.test(cmd)) return "";
      if (cmd === "restore_filter_state") return undefined;

      // ── 外设 / 进程 / 磁盘 ─────────────────────────────────────
      if (cmd === "get_peripheral_drivers" || cmd === "get_peripheral_status") return [];
      if (cmd === "get_process_list" || cmd === "list_running_processes") return [];
      if (cmd === "get_process_icons") return {};
      if (cmd === "get_drive_list" || cmd === "scan_drives") return [];
      if (cmd === "get_gpu_list" || cmd === "get_gpu_options") return [];
      if (cmd === "get_displays" || cmd === "get_screen_modes") return [];
      if (cmd === "get_startup_items" || cmd === "scan_startup_items") return [];
      if (cmd === "scan_context_menu_items") return [];
      if (cmd === "scan_services") return [];
      if (cmd === "scan_registry_tweaks" || cmd === "get_isolation_rules") return [];
      if (cmd === "get_builtin_power_plans" || cmd === "get_system_power_plans") return [];
      if (cmd === "get_ntp_servers" || cmd === "get_speedtest_servers") return [];
      if (cmd === "get_eq_presets") return [];
      if (cmd === "get_thirdparty_tools" || cmd === "get_app_icons") return [];
      if (cmd === "get_game_optimize_configs") return [];
      if (cmd === "get_game_auto_optimize_status") return [];
      if (cmd === "check_game_optimize_admin") return true;
      if (cmd === "feature_flags_status")
        return {
          supported: true,
          os_build: 22631,
          is_admin: true,
          boot_pending: false,
          dictionary_count: 0,
          change_stamp: 0,
        };
      if (cmd === "feature_flags_query") return [];
      if (cmd === "get_saved_rules") return [];
      if (cmd === "get_power_advanced_settings") return { settings: [] };
      if (cmd === "get_pagefile_status")
        // 全部置 0：读不到真实页面文件状态时不要编数字（原来写的 32GB/40GB 是本机值）
        return {
          physical_memory_mb: 0,
          total_virtual_memory_mb: 0,
          pagefile_size_mb: 0,
          drives: [],
          recommendation: null,
        };
      if (cmd === "get_game_start_clean_config") return { enabled: false };
      if (cmd === "test_dns_latency") return { latency_ms: 12, responder: "223.5.5.5", via_interface: null };
      if (cmd === "get_public_ip") return "";
      if (cmd === "get_steam_user_avatars") return [];
      if (cmd === "get_steam_inventory")
        return {
          source: "none",
          steam_running: false,
          current_user: null,
          stats: {
            total: 0,
            installed: 0,
            total_playtime_minutes: 0,
            total_size: 0,
            game_count: 0,
          },
          games: [],
          error: null,
        };
      if (cmd === "anticheat_get_groups") return [];
      if (cmd === "anticheat_get_auto_detect_status") return { enabled: false, groups: [] };
      if (cmd === "scan_storage_items" || cmd === "get_storage_sizes") return { items: [], categories: [], total_size: 0 };
      if (cmd === "scan_junk_categories") return { categories: [], total_size: 0 };
      if (cmd === "get_steam_all_data")
        return {
          install_info: { installed: false, install_path: "", is_running: false },
          users: [],
          libraries: [],
          games: [],
          accounts: [],
          recent: [],
        };
      if (cmd === "get_disk_health_info") return { disks: [], total_count: 0, healthy_count: 0, warning_count: 0, unhealthy_count: 0 };
      if (cmd === "get_process_affinity") return { pid: 0, name: "", affinity_mask: 0, cores: [] };
      if (cmd === "get_network_tweak_states") return {};
      if (cmd === "check_network_tweak_states") return [];
      if (cmd === "get_injected_resolutions") return [];
      if (cmd === "get_cpu_rename_info") return { current: null, available: [] };
      if (cmd === "get_affinity_topology" || cmd === "get_cpu_topology")
        return {
          cpu_name: "",
          total_physical_cores: 16,
          total_logical_processors: 32,
          has_hybrid_architecture: false,
          physical_cores: [],
          system_affinity_mask: 0xffffffff,
          has_e_cores: false,
          default_mask: 0xffffffff,
          cores: [],
          groups: [],
        };
      // 内存类查询一律返回 0（= 未接入真实后端），**不要填具体数字**。
      // 以前这里写的是 37% / 32GB 之类的演示值，换台机器（8GB 笔记本）
      // 会显示「32GB、用了 37%」，用户真以为软件读到了硬件，实则纯编造。
      // 0 在界面上会显示成「—」，语义诚实：读不到就是读不到。
      if (cmd === "get_memory_status")
        return { usage_percent: 0, used: 0, total: 0, available: 0 };
      if (cmd === "get_detailed_memory_status")
        return {
          usage_percent: 0,
          used: 0,
          total: 0,
          available: 0,
          cached: 0,
          physical_total: 0,
          physical_used: 0,
          physical_available: 0,
          virtual_total: 0,
          virtual_used: 0,
          virtual_available: 0,
          working_set_total: 0,
          working_set_used: 0,
          working_set_available: 0,
        };
      if (cmd === "get_disk_status")
        return {
          usage_percent: 50,
          used_gb: 512.4,
          total_gb: 1024.0,
          free_gb: 511.6,
          drive: "C:",
          name: "C:",
          file_system: "NTFS",
          disk_type: "SSD",
        };
      if (cmd === "get_runtime_statuses") return {};
      if (cmd === "get_vac_repair_status") return null;
      if (cmd === "get_df_stats_cached_data") return null;
      if (cmd === "get_delta_passwords") return [];
      if (cmd === "get_laptop_power_lock_status") return { locked: false };
      if (cmd === "get_memory_limit_status") return null;
      if (cmd === "get_isolation_state") return null;

      // ── 下载器 ─────────────────────────────────────────────────
      if (cmd === "accel_list" || cmd === "accel_scan_unfinished") return [];
      if (cmd === "accel_get_save_dir") return "";
      if (cmd === "cmd_list_pair_requests" || cmd === "cmd_list_paired_devices" || cmd === "cmd_transfer_list") return [];
      if (cmd === "cmd_transfer_unsaved_count") return 0;
      if (cmd === "cmd_get_remote_access") return { enabled: false };
      if (cmd === "cmd_get_clipboard_sync") return false;
      if (cmd === "cmd_get_proxy_port") return 0;
      if (cmd === "cmd_get_remote_access") return { enabled: false };

      // ── 权限 / 状态查询（返回布尔）─────────────────────────────
      // ⚠️ 这里不能恒返回 false：false 是「查询成功，结果为否」的确定答案，
      // 调用方会把「后端根本没有这个能力」误当成「功能是关着的」。
      // 尤其 check_nexbox_auto_start 这种，桌面上会永远显示「已关闭」，
      // 用户打开开关也只是 pseudo-success。返回 undefined 让调用方走「不可用」分支。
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
    { shouldMockEvents: true },
  );
}

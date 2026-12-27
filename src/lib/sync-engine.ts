/**
 * 刷新同步引擎
 * ============
 *
 * 用户需求（原话整理）：
 *   「A 目录存在了 A 分页里面之后，A 目录改动了，A 分页也要按刷新次数刷新。
 *     假设 A 目录增加了一个图片，那么 A 分页也要增加一个图片卡片；
 *     如果是增加了一个目录，那么就增加文件夹卡片。
 *     ……唯一不刷新的就是快捷方式这种情况，其他的都刷新。」
 *
 * ⚠️ 上面那句「快捷方式不刷新」**只针对「从目录里自动发现 / 自动移除」**：
 *    · 目录里新冒出来的 .lnk 不会自动变成卡片（用户不要这个）；
 *    · 卡片指向的 .lnk 不会因为"目录里扫不到"被删（扫描阶段本来就跳过 .lnk）。
 *    但卡片**自身状态的刷新**现在照常做 —— 后端会先展开 lnk 拿到真身，
 *    所以 lnk 卡的存在性、体积、图标都能真正更新了（见 shouldRefreshItem）。
 *
 * 所以刷新的粒度是**按卡片判断**：
 *   - `.lnk` 快捷方式        → 发现/移除跳过；状态刷新**参与**（按真身判断）
 *   - 复制进 library 的副本 → 刷新（校验存在性、体积、图标）
 *   - 文件夹卡片（isDir）  → 刷新（校验存在性；绑定了源目录的分页还会补内容）
 *   - 图片 / 视频 / 文档   → 刷新（补缩略图、更新体积）
 *
 * 两层结构：
 *   1. `syncTabWithSource()` —— 分页绑定了源目录（导入时勾了「记住这个目录」）
 *      时，做**差异同步**：目录里多出来的补卡、消失的删卡。
 *   2. `refreshCardsOfTab()` —— 所有卡片的基础刷新：校验存在性、更新体积、
 *      给缺图标的补缩略图。
 *
 * 三条铁律（改动前务必先读）
 * --------------------------
 * 1. **绝不删手动添加的卡片**。只有 `origin` 是 import / refresh 的自动卡片
 *    才允许被刷新移除，否则用户手加的卡会被"目录里没有"这个理由删掉。
 * 2. **绝不覆盖用户改过的图标**。`iconLocked === true` 的卡片一律不动 icon。
 * 3. **尊重删除记忆**。用户删掉的自动卡片路径记在 `source.ignored` 里，
 *    刷新时直接跳过，不能又加回来。
 */

import {
  addIgnored,
  createId,
  depthForMode,
  iconForExt,
  isIgnored,
  isLibraryPath,
  isSkippableEntry,
  itemFromDirEntry,
  normalizeStoredPath,
  type IconRule,
  type LauncherItem,
  type LauncherTab,
  type TabSource,
} from "@/lib/launchers";
import { diffDir, makeThumbnailsBatch, pathStats, type DirEntry } from "@/lib/native-bridge";
import { ICON_ONLY_EXTS } from "@/hooks/use-thumbnail";

/** 是不是快捷方式 */
export function isShortcutItem(item: LauncherItem): boolean {
  return /\.lnk$/i.test(item.path.trim());
}

/**
 * 这张卡参不参与刷新。
 *
 * ⭐ 规则变更（本次改动）：**快捷方式也参与刷新了**。
 *    以前是「只有快捷方式跳过，其它全刷」，理由是「.lnk 指向别处，
 *    它自己没变就不该动它」—— 这个理由在**后端能展开 lnk** 之后就不成立了：
 *
 *      · 后端 pathStats / pathsExist / makeThumbnailsBatch 现在都会先展开 lnk，
 *        查到的是**目标**的存在性、体积和图标；
 *      · 所以刷新 lnk 卡片是有意义的：目标被删了要能描红，
 *        图标要能补上（以前 lnk 卡永远是一张白纸图标）。
 *
 *    ⚠️ 但**新增 / 移除**仍然排除快捷方式，这两条规则不能动：
 *      · 扫描阶段（reflect.py / launchers.ts）本来就跳过 .lnk，
 *        所以它永远"不在目录里"，不排除的话每次刷新都会把 lnk 卡删掉（实测过的 bug）；
 *      · 目录里新出现的 .lnk 也不该自动变成卡片（用户明确说过不刷新快捷方式）。
 *      见下方 addCandidates 与 removedSet 两处的 isShortcutItem 判断。
 */
export function shouldRefreshItem(_item: LauncherItem): boolean {
  return !_item.plan && !_item.url;
}

/** 一次刷新的结果统计 */
export interface SyncStats {
  /** 新增了几张卡 */
  added: number;
  /** 移除了几张卡（目录里没了的自动卡片） */
  removed: number;
  /** 更新了几张卡的图标 / 体积 */
  updated: number;
  /** 跳过的（快捷方式） */
  skipped: number;
  /** 源目录读不了 / 不存在等 */
  error: string;
  /** 扫描被上限截断（此时绝不删卡，并要告知用户） */
  truncated?: boolean;
  /** 变化后的完整卡片数组 */
  items: LauncherItem[];
  /** 更新后的 source（含 lastSyncAt / 新的忽略记录） */
  source: TabSource | undefined;
}

/**
 * 默认缩略图尺寸（物理像素）。
 *
 * 为什么要按 DPI 算：卡片图标块是 52 CSS 像素。Win11 笔记本常见 150% 缩放，
 * 那时屏幕上占 78 物理像素；200% 缩放时需要 104。固定 96 在高缩放下会模糊。
 *
 * 与 `use-thumbnail.ts` 的 `physicalSize()` 保持一致（那边用于即时显示，
 * 这边用于刷新时批量补图，两条路径生成的图尺寸必须一样，否则同一张卡
 * 会生成两份不同尺寸的缓存）。
 */
function defaultThumbSize(): number {
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const raw = 52 * dpr; // 52 = 卡片图标块 CSS 尺寸
  const rounded = Math.ceil(raw / 16) * 16;
  return Math.max(32, Math.min(256, rounded));
}

/** 空结果（出错时返回，保持数据不变） */
function noChange(tab: LauncherTab, error = ""): SyncStats {
  return {
    added: 0,
    removed: 0,
    updated: 0,
    skipped: 0,
    error,
    items: tab.items,
    source: tab.source,
  };
}

/**
 * 给新造出来的卡片补图标。
 *
 * 补的顺序（也是优先级，从高到低）：
 *   1. 文件夹 → 内置文件夹图标（不需要生成）
 *   2. 设置→图标管理里按后缀配的图标
 *   3. 系统缩略图 / 系统图标（dll 的齿轮、视频首帧、图片预览）
 *
 * ⭐ 快捷方式（.lnk）现在也会走到第 3 步：后端 make_thumbnails_batch 会先展开
 *    lnk 再取图，所以 lnk 卡能拿到它指向的程序的图标，不再是统一的"白纸"图标。
 */
async function applyIcons(
  items: LauncherItem[],
  iconRules: IconRule[],
  thumbSize: number
): Promise<number> {
  if (!items.length) return 0;
  let updated = 0;

  // 第一轮：按后缀规则直接给图标（不需要走 IO，最快）
  const needThumb: LauncherItem[] = [];
  for (const it of items) {
    // 用户锁定的图标绝不覆盖
    if (it.iconLocked) continue;
    if (it.isDir) continue; // 文件夹卡用内置图标就行
    // library 副本存的是相对路径，缩略图接口解析不出绝对路径 → 必然失败，
    // 而且每次刷新都会重试一次。统一在这里挡掉，别让两个调用方各写一遍。
    if (isLibraryPath(it.path)) continue;
    const ruled = iconForExt(iconRules, it.path);
    if (ruled) {
      if (it.icon !== ruled) {
        it.icon = ruled;
        updated += 1;
      }
      continue;
    }
    // 已经有大图标的（比如 exe 抽出来的）不重复生成
    if (!it.icon) needThumb.push(it);
  }

  // 第二轮：批量生成缩略图
  //
  // ⚠️ 必须把「只用系统图标的扩展名」传下去（dll / txt / md …）。
  //    不传的话后端会返回 shell 的**内容缩略图**（txt 变成一小段文字预览、
  //    dll 变成别的样子），而且尺寸/风格和导入时不一致 ——
  //    用户会看到"刷了一下，图标全变了"，与设置页承诺的
  //    "dll 是齿轮、txt 是文档图标，和资源管理器一致"不符（实测过）。
  if (thumbSize > 0 && needThumb.length) {
    const batch = needThumb.slice(0, 300); // 单次刷新最多补 300 张，防卡死
    const r = await makeThumbnailsBatch(
      batch.map((it) => it.path),
      thumbSize,
      [...ICON_ONLY_EXTS]
    );
    if (r.ok) {
      // ⚠️ 同一个 path 可能对应**多张卡**（用户对同一目录导入了两次，
      //    或手动加了一张 + 自动又补了一张）。以前用 Map 按 path 建索引，
      //    后写的会覆盖先写的 —— 结果只有最后一张能补到缩略图，
      //    前面的那张**每次刷新都重新请求同一张图、结果永远补不上**，
      //    界面上一直是个首字母色块。
      //    这里改成 Map<path, card[]>，一次把缩略图分发给所有同路径的卡。
      const byPath = new Map<string, LauncherItem[]>();
      for (const it of needThumb) {
        const list = byPath.get(it.path);
        if (list) list.push(it);
        else byPath.set(it.path, [it]);
      }
      for (const [p, thumb] of Object.entries(r.items)) {
        if (!thumb.ok || !thumb.url) continue;
        const cards = byPath.get(p);
        if (!cards) continue;
        for (const card of cards) {
          // 只给还没有图标的卡片补（用户设过的绝不覆盖）
          if (!card.icon && !card.iconLocked) {
            card.icon = thumb.url;
            updated += 1;
          }
        }
      }
    }
  }

  return updated;
}

export interface SyncOptions {
  /** 设置→图标管理 的规则表 */
  iconRules?: IconRule[];
  /** 缩略图尺寸（0 = 不生成） */
  thumbSize?: number;
}

/**
 * ① 分页绑定源目录时：做差异同步。
 *
 * 流程：
 *   1. 算出「这个分页里属于该目录自动生成的卡」有哪些路径
 *   2. 调后端 diff_dir 对比目录现状
 *   3. 新增：目录有、卡片没有 → 造新卡（跳过删除记忆里的）
 *   4. 移除：卡片有、目录没有 → **只删自动卡片**，手动卡保留
 *   5. 更新：仍在的卡片补体积 / 图标
 *
 * 返回的 items 是**完整的新数组**，调用方直接写进数据落盘即可。
 */
export async function syncTabWithSource(
  tab: LauncherTab,
  options: SyncOptions = {}
): Promise<SyncStats> {
  const source = tab.source;
  if (!source?.dir) return noChange(tab);

  // single 模式 = 整个目录一张卡，内容变化不影响它，只校验目录还在不在
  if (source.mode === "single") {
    return refreshCardsOfTab(tab, options);
  }

  // 1) 分页里所有自动生成的卡片路径（只有这些能被刷新管理）
  const autoItems = tab.items.filter(
    (it) => it.origin === "import" || it.origin === "refresh"
  );
  const autoPaths = autoItems.map((it) => it.path);

  // 1.1) 全部分页卡片的路径（含手动卡），**新增侧去重要用它**
  //
  // ⚠️ 为什么必须单独一份：
  //   diff 的 existing 只传 autoPaths（对），所以后端会把「目录里有、自动卡里没有」
  //   的文件判成 added。但那个文件可能**已经有一张手动卡**了（用户自己加的）。
  //   如果新增侧不排除它，刷新就会给同一文件再补一张卡 —— 同一个程序出现两张，
  //   而且**每次刷新继续累积**（删掉一张，下次刷新又补回来）。
  //
  //   删除侧早就有 isAuto 守卫（手动卡不删），新增侧以前没有对称的守卫，
  //   这是漏改。这里用归一化路径集合补齐。
  const allCardPaths = new Set(
    tab.items.map((it) => normalizeStoredPath(it.path))
  );

  // 2) 对比目录现状
  const depth = depthForMode(source.mode);
  const diff = await diffDir(source.dir, autoPaths, depth);
  if (!diff.ok) {
    return noChange(tab, diff.message || "读不了源目录（可能已被移动或删除）");
  }

  const now = Date.now();
  let updated = 0;

  // 3) 新增：目录有、卡片没有
  //    跳过「删除记忆」里的路径 —— 用户删过的绝不复活
  //
  //    ⚠️ 还要**按导入方式过滤条目类型**，这一步不能省：
  //    后端 diff_dir 返回的是「目录里实际有的东西」，同一份结果要供
  //    不同 mode 使用。而 files 模式当初只把文件做成了卡片，
  //    目录从来没进过这个分页 —— 如果这里不滤掉目录，用户只是建了个
  //    空子文件夹，刷新就会突然给他加一张文件夹卡片，与当初的选择不符。
  //
  //    ⚠️ folders 模式只能用 depth=1 的结果：depthForMode 给的是 2
  //    （要看到子目录里的东西），但那样 `added` 里会混进「孙目录」，
  //    照单全收就会给用户凭空多出深层目录卡，与「只看一层」的选择不符。
  const mode = source.mode;
  const toAdd: LauncherItem[] = [];
  const addCandidates = diff.added.filter((e) => {
    if (isSkippableEntry(e.name)) return false;
    // 快捷方式不主动加（用户明确说不刷新快捷方式）
    if (/\.lnk$/i.test(e.name)) return false;
    if (isIgnored(source, e.path)) return false;
    // ⚠️ 已经有一张卡指向这个路径了（可能是用户手动加的），不能再补一张。
    // 否则同一个文件会出现两张卡，且每次刷新继续累积。
    if (allCardPaths.has(normalizeStoredPath(e.path))) return false;
    // files 模式只认文件；folders 模式只认目录（当初就只把它们做成了卡片），
    // recursive 模式两者都要
    if (mode === "files" && e.isDir) return false;
    if (mode === "folders" && !e.isDir) return false;
    // folders 模式：只接受第一层子目录（rel 里不能再有分隔符）
    if (mode === "folders") {
      const rel = (e as DirEntry & { rel?: string }).rel ?? "";
      if (rel.split(/[\\/]/).filter(Boolean).length > 1) return false;
    }
    return true;
  });

  for (const e of addCandidates) {
    toAdd.push(itemFromDirEntry(e as DirEntry, "refresh", now));
  }

  if (toAdd.length) {
    updated += await applyIcons(
      toAdd,
      options.iconRules ?? [],
      options.thumbSize ?? defaultThumbSize()
    );
  }

  // 4) 移除：卡片有、目录没有
  //    ⚠️ 只删 origin 是自动的那些；手动卡片一律保留（铁律 1）
  //    ⚠️ 快捷方式（.lnk）也在扫描阶段被跳过了，所以它永远"不在目录里"——
  //       如果不显式排除，用户每刷新一次，所有 .lnk 快捷方式卡片都会被当成
  //       "目录里已经没有了"而删掉（这是实测到的 bug，不是理论风险）。
  //
  //    ⚠️⚠️ 扫描被截断时**一律不删**（truncated=true）。
  //       reflect.py 有 MAX_ENTRIES=20000 / MAX_DEPTH=12 / MAX_SECONDS=8 三个上限，
  //       撞上任一条，没扫到的条目就会进 removed —— 但它们在磁盘上**完好无损**。
  //       照这份 removed 删卡就是成批丢用户数据（实测：20060 个文件时
  //       60 张卡被删、文件全在；15 层目录时 4 张深层卡被删）。
  //       宁可这次少删（下次扫描完整了自然会删），也不能误删。
  //
  //    ⚠️ 还要校验「这张卡本来就在源目录里」：用户对自动卡片做过「重定向」后，
  //       它的 path 指向别处（origin 仍是 import，重定向不改 origin），
  //       后端当然不会在源目录里扫到它 → 会被误判 removed → 用户改好的卡被删。
  //    同时做浅拷贝：下面会改 size / icon，不能直接改 React 状态里的原对象。
  const srcRoot = normalizeStoredPath(source.dir || "").replace(/\/+$/, "");
  const inSourceDir = (p: string): boolean => {
    const k = normalizeStoredPath(p);
    if (!srcRoot) return false;
    return k === srcRoot || k.startsWith(srcRoot + "/");
  };
  // 只删落在当前 mode/depth 实际扫描范围内的卡：files / folders 模式只扫第一层，
  // 用户重定向或额外导入到子目录里的卡根本没参与本次扫描，不能因出现在 removed 而误删。
  const inSourceScope = (p: string): boolean => {
    if (!inSourceDir(p)) return false;
    const k = normalizeStoredPath(p);
    const rel = k.slice(srcRoot.length).replace(/^\/+/, "");
    if (!rel) return false;
    if (source.mode === "files" || source.mode === "folders") return !rel.includes("/");
    return true;
  };

  const removedSet = new Set(diff.removed.map((p) => normalizeStoredPath(p)));
  const keptItems: LauncherItem[] = [];
  let removed = 0;
  const canRemove = !diff.truncated; // 截断时不删任何东西

  for (const it of tab.items) {
    const key = normalizeStoredPath(it.path);
    const isAuto = it.origin === "import" || it.origin === "refresh";
    if (
      canRemove && !it.locked &&
      isAuto &&
      removedSet.has(key) &&
      !isShortcutItem(it) &&
      !isIgnored(source, it.path) &&
      inSourceScope(it.path)
    ) {
      removed += 1;
      continue; // 丢掉这张卡
    }
    keptItems.push({ ...it }); // 浅拷贝：后面的更新只作用在副本上
  }

  // （truncNote 曾经在这里算出来却没人用 —— 真正的截断提示由 describeSync
  //   读 stats.truncated 生成，这个局部变量已删除。）

  // 5) 更新仍在的卡片：补体积、补图标
  //
  // ⭐ 快捷方式现在也刷新（shouldRefreshItem 恒为 true）。原因见它的文档：
  //    后端 pathStats / makeThumbnailsBatch 都会先展开 lnk，查到的是真身。
  //    但仍然**保留 skipped 这个计数位**，因为下面 needStats 只挑
  //    origin=import/refresh 的卡，手加的 lnk 卡照样不会进统计 ——
  //    它会在首页的 paths_exist 全量体检里被判失效，不会漏。
  let skipped = 0;
  const survivors = keptItems.filter((it) => {
    if (!shouldRefreshItem(it)) {
      skipped += 1;
    }
    return true;
  });

  // 只对「可能属于这个目录的」卡片查体积，避免一次请求几百个无关路径
  const needStats = survivors
    .filter((it) => shouldRefreshItem(it))
    .filter((it) => it.origin === "import" || it.origin === "refresh" || it.isDir)
    .map((it) => it.path);

  if (needStats.length) {
    // 分批查：以前只查前 500 张，其余静默跳过（size 永不更新）
    const STATS_BATCH = 500;
    for (let i = 0; i < needStats.length; i += STATS_BATCH) {
      const chunk = needStats.slice(i, i + STATS_BATCH);
      const stats = await pathStats(chunk);
      if (!stats.ok) break;
      for (const it of survivors) {
        const st = stats.items[it.path];
        if (!st) continue;
        // ⚠️ partial=true 表示目录体积没算完（后端 3 秒上限到了），
        // 那个 size 是偏小的随机值。不能用它覆盖卡片已有体积，
        // 否则「按大小排序」每次刷新数字都在变（实测 node_modules 差 400MB）。
        const sizeKnown = (st as { partial?: boolean }).partial !== true;
        if (st.exists && sizeKnown && typeof st.size === "number" && st.size !== it.size) {
          it.size = st.size;
          updated += 1;
        }
      }
    }
  }

  // 给缺图标的卡片补一下（复用它自己的逻辑，但只处理本分页）
  //
  // ⚠️ 这里必须和 refreshCardsOfTab 用同一套过滤条件（排除 library 副本）。
  //    副本存的是 `library/xxx` 相对路径，缩略图接口拿到它解析不出绝对路径 →
  //    这批卡永远补不上图标，而且**每次刷新都重复请求一次**（白耗 IPC + 磁盘），
  //    卡片永远停在首字母色块。两处口径不一致本身就是漏改的证据。
  const missingIcon = survivors.filter(
    (it) =>
      !it.icon && !it.isDir && !it.iconLocked && !isLibraryPath(it.path) && shouldRefreshItem(it)
  );
  if (missingIcon.length) {
    updated += await applyIcons(
      missingIcon,
      options.iconRules ?? [],
      options.thumbSize ?? defaultThumbSize()
    );
  }

  return {
    added: toAdd.length,
    removed,
    updated,
    skipped,
    error: "",
    // ⚠️ 必须把 truncated 传出去！以前算出了 truncNote 却没放进返回值，
    //    前端 describeSync 只能说「没有变化」—— 用户在磁盘上删了文件、
    //    卡片不消失，界面却显示一切正常，完全无法察觉是扫描被截断导致的。
    truncated: diff.truncated,
    items: [...survivors, ...toAdd],
    source: { ...source, lastSyncAt: now },
  };
}

/**
 * ② 所有分页的基础刷新：校验存在性、更新体积、补图标。
 *
 * 不依赖 source（手动分页也能用）。
 *
 * ⭐ 快捷方式（.lnk）也参与刷新：后端查的是它**指向的目标**的存在性与体积，
 *    见 shouldRefreshItem 的说明。
 *
 * 用途：
 *   - 手动分页点刷新按钮时
 *   - single 模式的分页刷新时
 *   - 自动刷新时（作为 syncTabWithSource 的补充）
 */
export async function refreshCardsOfTab(
  tab: LauncherTab,
  options: SyncOptions = {}
): Promise<SyncStats> {
  const items = tab.items.map((it) => ({ ...it })); // 浅拷贝，避免直接改原对象
  let updated = 0;
  let skipped = 0;

  // 只查需要查的（保留这层过滤：以后要再排除某类卡，只改 shouldRefreshItem 就行）
  const targets = items.filter((it) => {
    if (!shouldRefreshItem(it)) {
      skipped += 1;
      return false;
    }
    return true;
  });

  // 批量查体积 / 存在性
  //
  // ⚠️ 必须**分批**，不能只取前 800 张：`pathStats` 是同步 IPC，
  //    一次几百个路径已经要几百毫秒，一次塞几千个会把后端线程占住。
  //    但只发前 800 个、其余静默丢弃（旧实现）会造成：
  //    第 801 张以后的 size 永远不更新，「按大小排序」长期失真，
  //    而且用户拿不到任何「有 N 张没刷到」的提示。
  const paths = targets.map((it) => it.path);
  const STATS_BATCH = 800;
  for (let i = 0; i < paths.length; i += STATS_BATCH) {
    const chunk = paths.slice(i, i + STATS_BATCH);
    const stats = await pathStats(chunk);
    if (!stats.ok) break;
    for (const it of targets) {
      const st = stats.items[it.path];
      if (!st) continue;
      // ⚠️ partial=true 表示目录体积没算完（后端 3 秒上限到了），
      // 那个 size 是偏小的随机值。不能用它覆盖卡片已有体积，
      // 否则「按大小排序」每次刷新数字都在变（实测 node_modules 差 400MB）。
      const sizeKnown = (st as { partial?: boolean }).partial !== true;
      if (st.exists && sizeKnown && typeof st.size === "number" && st.size !== it.size) {
        it.size = st.size;
        updated += 1;
      }
    }
  }

  // 补缺失的图标
  const missingIcon = targets.filter(
    (it) => !it.icon && !it.isDir && !it.iconLocked && !isLibraryPath(it.path)
  );
  if (missingIcon.length) {
    updated += await applyIcons(
      missingIcon,
      options.iconRules ?? [],
      options.thumbSize ?? defaultThumbSize()
    );
  }

  return {
    added: 0,
    removed: 0,
    updated,
    skipped,
    error: "",
    items,
    source: tab.source ? { ...tab.source, lastSyncAt: Date.now() } : undefined,
  };
}

/**
 * 刷新一个分页（对外统一入口）。
 *
 * 有 source → 差异同步 + 基础刷新；没 source → 只做基础刷新。
 */
export async function refreshTab(
  tab: LauncherTab,
  options: SyncOptions = {}
): Promise<SyncStats> {
  if (tab.source?.dir) {
    return syncTabWithSource(tab, options);
  }
  return refreshCardsOfTab(tab, options);
}

/**
 * 用户手动删掉卡片时，把这些路径记进「删除记忆」。
 *
 * ⚠️ **所有 origin 都要记，不能只记 import/refresh。**
 *
 * 早期只记自动卡，理由是「手动卡本来不会被刷新加回来」。那个理由在
 * 「新增侧也不做路径去重」的年代勉强成立，但现在是错的：
 *   源目录里有 pic.jpg，用户手动给它建了一张卡（origin=manual）。
 *   用户删掉这张手动卡 → 没进 ignored →
 *   下次刷新发现「目录里有 pic.jpg、卡片里没有」→ **又给加回来一张**，
 *   用户看到的现象是「我删了它，它自己长回来了」。
 *
 * 删除记忆的语义应该是「这个路径我不想再看到卡片」，
 * 跟卡片当初是自动生成还是手动加的无关。
 */
export function rememberDeletions(
  source: TabSource | undefined,
  deletedItems: LauncherItem[]
): TabSource | undefined {
  if (!source) return source;
  const paths = deletedItems.map((it) => it.path).filter(Boolean);
  if (!paths.length) return source;
  return addIgnored(source, paths);
}

/** 刷新结果的一句话总结（提示文案用） */
export function describeSync(stats: SyncStats): string {
  if (stats.error) return stats.error;
  const bits: string[] = [];
  if (stats.added) bits.push(`新增 ${stats.added}`);
  if (stats.removed) bits.push(`移除 ${stats.removed}`);
  if (stats.updated) bits.push(`更新 ${stats.updated}`);
  // ⚠️ 扫描被截断时必须说出来。
  //
  // 不删卡是**保护**（防止把用户的东西当成"目录里没了"删掉），
  // 但用户得知道「为什么我在磁盘上删了文件、卡片还在」。
  // 以前 `truncNote` 算出来是死变量、SyncStats.truncated 也没赋值，
  // 界面只能显示「没有变化」—— 用户完全无法察觉是扫描截断导致的，
  // 会以为程序坏了。
  if (stats.truncated) {
    const tail = "目录内容太多，本次扫描不完整，已跳过删除";
    return bits.length ? `${bits.join(" · ")} · ${tail}` : tail;
  }
  if (!bits.length) return "没有变化";
  return bits.join(" · ");
}

/** 刷新有没有实际变化（决定要不要写盘） */
export function hasSyncChanges(stats: SyncStats): boolean {
  return stats.added > 0 || stats.removed > 0 || stats.updated > 0;
}

/** 造一张「单个目录」卡片（single 模式 / 手动加文件夹卡用） */
export function makeFolderCard(
  name: string,
  path: string,
  size?: number
): LauncherItem {
  return {
    id: createId("item"),
    name,
    path,
    kind: "file",
    isDir: true,
    icon: "preset:folder",
    addedAt: Date.now(),
    size,
    origin: "import",
  };
}

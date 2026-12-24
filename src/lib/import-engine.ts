/**
 * 目录导入执行引擎
 * ================
 *
 * 把「用户在导入向导里选的方式」真正变成卡片。
 *
 * 为什么单独一个文件
 * ------------------
 * 这段逻辑要在两个地方用：
 *   1. 「导入目录」按钮（新建卡片）
 *   2. 以后可能的「重新导入 / 补齐」流程
 * 塞进 HomePage.tsx 会让那个已经 3000+ 行的文件更难读。
 *
 * 为什么要分批 + 可取消
 * --------------------
 * 用户真实场景里有几百甚至上千个文件的目录。一次性 map 出上千个卡片对象：
 *   - 会让这一帧的 JS 卡住几百毫秒（界面像死了一样）
 *   - 没给用户任何进度反馈，他会以为程序挂了
 * 所以按批处理（默认 200 个/批），每批之间让出主线程，并且报告进度，
 * 用户可以中途取消（取消 = 已经加进去的保留，剩下的不加）。
 */

import {
  createId,
  itemFromDirEntry,
  readableNameForMachineFile,
  type LauncherItem,
  type TabSourceMode,
} from "@/lib/launchers";
import { scanDir, makeThumbnailsBatch, copyFilesToLibrary, copyFolderToLibrary, deleteLibraryPaths, mapDirsToLibrary, type DirEntry } from "@/lib/native-bridge";

/** 每批处理多少个条目（太大会卡帧，太小会让 IPC 次数变多） */
const BATCH_SIZE = 200;

/**
 * 取一个 Windows 路径的父目录（字符串处理，不依赖 path 模块）。
 *
 * 为什么要它：「文件夹里的东西 → 复制」以前把**所选目录本身**当 base，
 * 复制到 library 时顶层文件夹名被吃掉（`A\bin\x.exe` → `library\bin\x.exe`）。
 * 两个不同目录只要都有 `bin` 就会合并进同一个 `library\bin`，
 * 目录卡也指向同一份合并后的目录 —— 用户删/整理一边会连带另一边。
 * 用父目录当 base，副本就变成 `library\A\bin\x.exe`，顶层名字保住了。
 *
 * 边界：盘符根（`C:\`）和 UNC 根没有可用的父目录，原样返回（行为不变）。
 */
function parentDirOf(p: string): string {
  const raw = (p || "").trim();
  if (!raw) return raw;
  const norm = raw.replace(/[\\/]+$/, "");
  const idx = Math.max(norm.lastIndexOf("\\"), norm.lastIndexOf("/"));
  if (idx <= 0) return raw;
  const parent = norm.slice(0, idx);
  // `C:` 这种盘符根要补回反斜杠，否则 Path("C:") 会变成"当前目录"
  return /^[A-Za-z]:$/.test(parent) ? `${parent}\\` : parent;
}

export interface ImportProgress {
  /** 已处理 / 总数 */
  done: number;
  total: number;
  /** 当前阶段的说明文字 */
  stage: string;
}

export interface ImportResult {
  ok: boolean;
  /** 生成好的卡片（已按添加时间排好，可直接塞进 items） */
  items: LauncherItem[];
  /** 实际使用的展开方式 */
  mode: TabSourceMode;
  /** 是否被用户取消（items 里是取消前已完成的部分） */
  cancelled: boolean;
  /** 统计：文件卡片 / 目录卡片 各多少 */
  fileCards: number;
  dirCards: number;
  message: string;
}

export interface ImportOptions {
  /** 源目录绝对路径 */
  folderPath: string;
  /** 用户选的展开方式 */
  mode: TabSourceMode;
  /**
   * 存储方式：
   *   false（默认）= 引用原目录 → 卡片 path 就是源路径，能自动同步
   *   true          = 复制进 library → 卡片 path 是副本相对路径，**彻底独立**
   *
   * ⚠️ 用户对「复制」的语义要求很明确：
   *   「复制完了之后，内部和复制的原路径已经没有任何关系了。
   *    原工作区已经彻底被我删干净了，我不会一次存两份。」
   *   所以复制模式下卡片**不绑 source**，刷新永远不碰它。
   */
  copyIntoLibrary?: boolean;
  /** 进度回调 */
  onProgress?: (p: ImportProgress) => void;
  /** 每批之间检查一次，返回 true 表示用户点了取消 */
  shouldCancel?: () => boolean;
  /** 缩略图尺寸（0 = 不生成缩略图，让卡片先用默认图标） */
  thumbSize?: number;
}

/** 让出主线程一小会儿，让界面能刷新（进度条能动、取消按钮能点） */
function yieldToUI(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * 根据展开方式，拿到「要变成卡片的条目」列表。
 *
 * 四种方式的差别只在这一步，后面造卡片是共用的。
 */
async function collectEntries(folderPath: string, mode: TabSourceMode): Promise<{
  ok: boolean;
  entries: DirEntry[];
  /** 目录本身（mode=single 时变成那一张文件夹卡） */
  rootName: string;
  rootPath: string;
  truncated: boolean;
  message: string;
}> {
  const empty = {
    ok: false,
    entries: [],
    rootName: "",
    rootPath: folderPath,
    truncated: false,
    message: "",
  };

  // single：整个目录一张卡，不需要条目
  if (mode === "single") {
    const r = await scanDir(folderPath, false);
    if (!r.ok) return { ...empty, message: r.message || "读不了这个目录" };
    return {
      ok: true,
      entries: [],
      rootName: r.name,
      rootPath: r.path,
      truncated: false,
      message: "",
    };
  }

  const r = await scanDir(folderPath, true);
  if (!r.ok) return { ...empty, message: r.message || "读不了这个目录" };

  if (mode === "files") {
    return {
      ok: true,
      // 只要文件，不要目录（目录走 folders / recursive 模式）
      entries: r.entries.filter((e) => !e.isDir),
      rootName: r.name,
      rootPath: r.path,
      truncated: r.truncated,
      message: "",
    };
  }

  if (mode === "folders") {
    return {
      ok: true,
      // 只要第一层目录
      entries: r.entries.filter((e) => e.isDir),
      rootName: r.name,
      rootPath: r.path,
      truncated: r.truncated,
      message: "",
    };
  }

  // recursive：全展开。scanDir 只给了直接子项，需要再往下钻。
  // 这里用广度优先遍历，避免深层递归把调用栈打爆。
  //
  // ⚠️ 上限必须与后端 reflect.py 的计数规则**完全一致**，
  //    否则导入向导显示的「会建 N 张卡」和实际生成数量会差 2~100 倍：
  //    reflect.py 用 MAX_ENTRIES=20000 / MAX_DEPTH=12 / MAX_SECONDS=8 计数，
  //    这里却只有 guard<5000（数的是目录个数，且无深度限制），
  //    结果「全部铺成卡片」在深目录上显示 67 张、实际生成 132 张，
  //    黄色/红色数量保护完全失效（实测过）。
  const MAX_ENTRIES = 20000;
  const MAX_DEPTH = 12;

  const all: DirEntry[] = [];
  // 队列项带 level，用来卡深度（和后端 MAX_DEPTH 的语义对齐）
  const queue: Array<{ path: string; level: number }> = [{ path: r.path, level: 0 }];
  let truncated = r.truncated;

  while (queue.length > 0) {
    if (all.length >= MAX_ENTRIES) {
      truncated = true;
      break;
    }
    const cur = queue.shift()!;
    const sub = await scanDir(cur.path, false);
    if (!sub.ok) {
      // 子目录读不了（如无权限）：不能静默当没看见，标记截断让结果提示用户只导了一部分
      truncated = true;
      continue;
    }
    for (const e of sub.entries) {
      if (all.length >= MAX_ENTRIES) {
        truncated = true;
        break;
      }
      all.push({ ...e, rel: e.path.slice(r.path.length).replace(/^[\\/]/, "") });
      // 只在没到最大深度时继续下钻（level 从 0 起，与后端一致）
      if (e.isDir && cur.level + 1 < MAX_DEPTH) {
        queue.push({ path: e.path, level: cur.level + 1 });
      } else if (e.isDir) {
        truncated = true; // 有更深的目录但被深度上限挡住 → 结果不完整
      }
    }
    if (truncated && all.length >= MAX_ENTRIES) break;
  }

  return {
    ok: true,
    entries: all,
    rootName: r.name,
    rootPath: r.path,
    truncated,
    message: "",
  };
}

/**
 * 执行导入，返回生成好的卡片列表。
 *
 * 注意：这个函数**只负责造卡片，不碰数据**。真正写进 程序列表.json
 * 由调用方（HomePage）做，那样才能保证「先落盘再改状态」的顺序。
 */
export async function importFolderToCards(options: ImportOptions): Promise<ImportResult> {
  const { folderPath, mode, onProgress, shouldCancel, thumbSize = 0, copyIntoLibrary = false } = options;
  const now = Date.now();

  const base: ImportResult = {
    ok: false,
    items: [],
    mode,
    cancelled: false,
    fileCards: 0,
    dirCards: 0,
    message: "",
  };

  onProgress?.({ done: 0, total: 0, stage: "正在扫描目录…" });

  const collected = await collectEntries(folderPath, mode);

  // ⚠️ 扫描阶段也可能被用户取消。必须**先看取消**再看 ok：
  //    collectEntries 不响应取消，用户点了取消后它会继续扫完；
  //    如果目录恰好是空的/读不了，就会返回 ok:false，
  //    界面于是提示「没能导入这个目录 / 目录里没有可添加的内容」——
  //    用户以为目录有问题，其实是他自己取消的（实测过这条提示误导人）。
  if (shouldCancel?.()) {
    return { ...base, ok: false, cancelled: true, message: "已取消" };
  }

  if (!collected.ok) {
    return { ...base, message: collected.message || "扫描失败" };
  }

  // single：一张文件夹卡就完事
  if (mode === "single") {
    const item: LauncherItem = {
      id: createId("item"),
      name: collected.rootName || "目录",
      path: collected.rootPath,
      kind: "file",
      isDir: true,
      icon: "preset:folder",
      addedAt: now,
      origin: "import",
    };

    // ⚠️ 复制模式下 single 也必须真的把目录拷进 library。
    //
    // 踩过的真 Bug：这段 single 分支在主复制逻辑**之前** return，
    // 于是「复制模式 + 默认的整个文件夹搬进来」根本没调用任何 copy 函数，
    // 卡片 path 还是源目录绝对路径、copied 没置位。
    // 而 HomePage 对复制模式一律提示「原目录可以删了」——
    // 用户信了去删源目录 → 这张卡立刻失效，内容也没备份，**不可恢复**。
    // 而 single 恰好是导入向导的默认选项，几乎必然踩中。
    if (copyIntoLibrary) {
      onProgress?.({ done: 0, total: 1, stage: "正在复制文件夹到程序目录…" });
      const rd = await copyFolderToLibrary(collected.rootPath);
      if (!rd.ok || !rd.rel) {
        return {
          ...base,
          ok: false,
          message: rd.message || "复制文件夹到程序目录失败",
        };
      }
      item.originalPath = collected.rootPath;
      item.path = rd.rel;
      item.copied = true;
    }

    return {
      ...base,
      ok: true,
      items: [item],
      dirCards: 1,
      message: "",
    };
  }

  const total = collected.entries.length;
  if (total === 0) {
    return { ...base, ok: true, message: "这个目录里没有可以添加的内容" };
  }

  const items: LauncherItem[] = [];
  /** 「机器名」可读化用的序号（同一批里递增，避免都叫「图片」分不清） */
  let readableSeq = 0;
  /** 因超出后端单次复制上限而被跳过的文件数（必须报给用户） */
  let skippedByLimit = 0;
  let fileCards = 0;
  let dirCards = 0;
  let cancelled = false;

  // 分三阶段：
  //   1) 造卡片对象（纯内存，快）
  //   2) 批量补缩略图（慢，要走 IOC）
  //   3) 返回
  for (let i = 0; i < total; i += BATCH_SIZE) {
    if (shouldCancel?.()) {
      cancelled = true;
      break;
    }
    const chunk = collected.entries.slice(i, i + BATCH_SIZE);
    for (const e of chunk) {
      const card = itemFromDirEntry(e, "import", now);
      // 机器生成的哈希文件名（如下载工具导出的 `34ad6154...jpg`）显示成「图片 1」，
      // 否则卡片上全是一串乱码，用户不知道自己点的是哪张。
      // ⚠️ 只改 name，path 保持真实文件名（改了就打不开了）。
      if (!card.isDir) {
        const stem = e.name.replace(/\.[^.]+$/, "");
        const ext = e.ext || e.name.slice(stem.length);
        const pretty = readableNameForMachineFile(stem, ext, readableSeq + 1);
        if (pretty) {
          readableSeq += 1;
          card.name = pretty;
        }
      }
      items.push(card);
      if (card.isDir) dirCards += 1;
      else fileCards += 1;
    }
    onProgress?.({
      done: Math.min(i + BATCH_SIZE, total),
      total,
      stage: `正在创建卡片 ${Math.min(i + BATCH_SIZE, total)} / ${total}`,
    });
    await yieldToUI();
  }

  // ⚠️ 复制模式在建卡阶段被取消：此时**一个文件都还没复制**（复制阶段在下面）。
  //    以前这里继续往下走，跳过复制阶段却把已建的卡片原样返回（ok=true）——
  //    卡片存的是源目录绝对路径、copied 未置位，界面还提示「已复制进程序目录
  //    （原目录可以删了）」。用户照提示删掉源目录，卡片全部失效且 library 里
  //    没有副本（实测路径可复现）。所以复制模式在建卡阶段取消 = 什么都没发生：
  //    直接返回「已取消、0 张卡」，一张也不落盘。
  if (copyIntoLibrary && cancelled) {
    return {
      ...base,
      ok: false,
      items: [],
      cancelled: true,
      fileCards: 0,
      dirCards: 0,
      message: "已取消",
    };
  }

  // ══════════════════════════════════════════════════════════════
  // 复制模式：把每个文件拷进 library，卡片 path 改成副本相对路径
  //
  // 用户语义（原话）：
  //   「复制完了之后，内部和复制的原路径已经没有任何关系了。
  //    原来那个工作区已经彻底被我删干净了。」
  // 所以这里要做的不是"拷一份同时留着引用"，而是**把卡片的指向整个换掉**：
  //   path        → library 里的副本（相对路径，换电脑也能用）
  //   copied      → true
  //   originalPath→ 记下原位置，只为了以后能追溯，实际打开永远走 path
  //   source/origin 相关的自动同步 → 由调用方决定不绑 source（复制卡彻底脱钩）
  //
  // 目录卡片也要拷（整个子目录搬进来），这样点目录卡进去看到的是副本里的内容。
  // ══════════════════════════════════════════════════════════════
  if (copyIntoLibrary && items.length > 0 && !cancelled) {
    onProgress?.({ done: 0, total: items.length, stage: `正在复制文件到程序目录…` });

    // 只拷文件；目录稍后单独处理（目录卡指向副本目录本身）
    const fileItems = items.filter((it) => !it.isDir);
    const dirItems = items.filter((it) => it.isDir);

    // ⚠️ base 必须是**所选目录的父目录**，不能是所选目录本身。
    //    用目录本身当 base，副本会变成 `library\bin\x.exe`，顶层文件夹名被吃掉：
    //    两次导入不同目录时，同名的 `bin` / `asset` 会合并进同一份副本，
    //    目录卡指向同一处，删一边影响另一边（实测过的数据混杂）。
    //    改成父目录后，副本是 `library\<目录名>\bin\x.exe`，各导入互不干扰。
    const copyBase = parentDirOf(folderPath);

    // folders 模式没有文件批拷，先把整个目录拷一次：
    // 让每个子目录在 `library\<目录名>\` 下就位；否则下面的映射查不到，
    // 会退回 copyFolderToLibrary(sub) → `library\<sub>`，顶层名字又丢了。
    //
    // ⚠️ rootCopy.rel 必须留给下面的映射用：同名二次导入时副本会变成
    //    `library\<目录名> (2)`，而映射默认按 `library\<目录名>` 查表，
    //    会把第二次导入的目录卡指到第一次的副本上（内容串台、副本变孤儿）。
    let foldersRootRel = "";
    if (mode === "folders" && dirItems.length > 0) {
      onProgress?.({
        done: 0,
        total: dirItems.length,
        stage: "正在复制文件夹到程序目录…",
      });
      const rootCopy = await copyFolderToLibrary(folderPath);
      if (!rootCopy.ok || !rootCopy.rel) {
        return {
          ...base,
          ok: false,
          cancelled,
          message: rootCopy.message || "复制文件夹到程序目录失败",
        };
      }
      foldersRootRel = rootCopy.rel;
    }

    if (fileItems.length > 0) {
      const r = await copyFilesToLibrary(
        fileItems.map((it) => it.path),
        copyBase
      );

      // ⚠️ 超过 MAX_COPY_FILES（5000）时后端会**静默截断**：只复制前 5000 个，
      //    返回 ok:true / failed:0，把超出的数量放在 `skipped` 里。
      //    而导入向导允许到 20000 个文件 —— 如果这里不读 skipped，
      //    用户会以为 8000 个全导入了，实际少了 3000 个，界面上没有任何提示，
      //    事后也无从发现少了哪些。必须把这个数字报给用户看。
      if (r.skipped && r.skipped > 0) {
        skippedByLimit = r.skipped;
      }

      if (r.ok) {
        // 按源路径索引返回结果，避免依赖顺序
        const bySrc = new Map(r.items.map((e) => [e.src, e]));
        for (const card of fileItems) {
          const hit = bySrc.get(card.path);
          if (hit && hit.ok && hit.rel) {
            card.originalPath = card.path;
            card.path = hit.rel;
            card.copied = true;
          }
        }
        // 复制失败的卡片要丢掉，不能留一张指向原路径的卡（用户以为拷进来了）
        const failed = fileItems.filter((it) => !it.copied);
        if (failed.length > 0) {
          const bad = new Set(failed);
          for (let i = items.length - 1; i >= 0; i -= 1) {
            if (bad.has(items[i])) items.splice(i, 1);
          }
        }
      } else {
        // ⚠️ 整批复制失败时，前面已经成功的文件**真的落在 library/ 里**了。
        //    以前这里直接 return：文件留在磁盘上，卡片一张都不建，也没有任何
        //    「已复制但未登记」的记录 —— library/ 里堆积几百个无主文件，
        //    用户既看不到也删不掉（界面只显示一句「复制文件到程序目录失败」）。
        //    这里把已成功的副本回滚掉，保证「要么有卡片、要么没文件」。
        const copiedRels = r.items
          .filter((e) => e.ok && e.rel)
          .map((e) => e.rel);
        if (copiedRels.length) {
          try {
            await deleteLibraryPaths(copiedRels);
          } catch {
            /* 回滚失败不掩盖原始错误 */
          }
        }
        return {
          ...base,
          ok: false,
          cancelled,
          message:
            (r.message || "复制文件到程序目录失败") +
            (copiedRels.length ? `（已回滚 ${copiedRels.length} 个已复制的文件）` : ""),
        };
      }
    }

    // 目录卡：映射到第 1 步已经铺好的结构，**不再重复复制**
    //
    // ⚠️ 以前这里是对每个目录条目调 `copyFolderToLibrary(card.path)`，
    //    在 recursive 模式下是灾难性的：文件批拷已经把子目录里的文件按结构
    //    全铺进 library 了，这里又把每个子目录整个重新复制一遍 ——
    //    目标名已被占用，于是生成 `sub (2)` / `lv0 (2)` 这种副本，
    //    磁盘按层数成倍膨胀（实测 4 层 / 5MB → 15MB，3 倍），
    //    而且卡片指向的是**第二份**，用户删掉一份另一份还在，空间永远清不干净。
    //
    //    现在改成纯查表：`library/<相对路径>` 存在就直接拿来当 containerRel。
    //    files / folders 模式下第 1 步不一定铺出那些目录（folders 模式压根没有
    //    文件批拷），映射失败时**才退回真的复制**，行为不变。
    const dirPaths = dirItems.map((d) => d.path);
    const mapped = dirPaths.length
      ? await mapDirsToLibrary(copyBase, dirPaths, foldersRootRel)
      : { ok: false, items: {}, message: "" };

    // ⚠️ 进入复制阶段后不再响应取消：文件已经真拷进 library 了（上面的整目录
    //    复制也已完成），此时中途 break 会把剩下的目录卡丢掉，而磁盘上的副本
    //    已经落地 → 变成没有卡片引用的孤儿目录。取消只在「还没复制任何东西」
    //    的建卡阶段生效（见上面 copyIntoLibrary && cancelled 的提前返回）。
    for (const card of dirItems) {
      const hit = mapped.items[card.path];
      if (hit?.ok && hit.rel) {
        // 第 1 步已经把它铺好了：只换指向，一个字节都不拷
        card.originalPath = card.path;
        card.path = hit.rel;
        card.copied = true;
        continue;
      }
      // 映射不到（folders 模式 / 该目录里没有任何文件）→ 老实复制
      const rd = await copyFolderToLibrary(card.path);
      if (rd.ok && rd.rel) {
        card.originalPath = card.path;
        card.path = rd.rel;
        card.copied = true;
      }
    }

    // ⚠️ 目录卡复制失败也要丢掉 —— 和文件卡同样处理。
    //
    // 踩过的真 Bug：文件卡失败有专门清理（上面那段 splice），
    // 但目录卡的循环只是 `if (rd.ok && rd.rel) {...}`，**失败就什么也不做**，
    // 卡片原样保留、path 仍指向源目录、copied 未置位。
    // 用户看到这张卡以为已经拷进来了，把源目录一删就废了；
    // 而且返回值仍是 ok:true / message:""，界面完全不会提示有东西没复制成功。
    const failedDirs = dirItems.filter(
      (it) => !it.copied && items.includes(it)
    );
    if (failedDirs.length > 0) {
      const bad = new Set(failedDirs);
      for (let i = items.length - 1; i >= 0; i -= 1) {
        if (bad.has(items[i])) items.splice(i, 1);
      }
    }

    onProgress?.({
      done: items.length,
      total: items.length,
      stage: `已复制 ${items.filter((i) => i.copied).length} 个文件`,
    });
    await yieldToUI();
  }

  // 缩略图：只有用户开了才做（默认关，因为导入几百张会等很久）
  if (thumbSize > 0 && items.length > 0 && !cancelled) {
    onProgress?.({ done: 0, total: items.length, stage: "正在生成缩略图…" });
    // ⚠️ 复制模式下 `it.path` 已经被换成 `library/xxx` 相对路径了
    //    （见上面 `card.path = hit.rel`），而缩略图接口要的是能 stat 的绝对路径，
    //    返回结果的键也按绝对路径给。直接传 path 会让这批卡**全部拿不到预览图**：
    //    后端解析不到文件 → 不返回 → byPath 查不到 → 永远是首字母色块，
    //    而且刷新也修不回来（sync-engine 对 library 相对路径直接跳过）。
    //    所以这里优先用 originalPath（复制前记下的真实绝对路径）。
    const paths = items
      .filter((it) => !it.isDir)
      .map((it) => it.originalPath || it.path);
    for (let i = 0; i < paths.length; i += BATCH_SIZE) {
      if (shouldCancel?.()) {
        cancelled = true;
        break;
      }
      const chunk = paths.slice(i, i + BATCH_SIZE);
      const r = await makeThumbnailsBatch(chunk, thumbSize);
      if (r.ok) {
        // 键同样是绝对路径，所以索引用 originalPath ?? path，两边保持一致
        const byPath = new Map(
          items.map((it) => [it.originalPath || it.path, it] as const)
        );
        for (const [p, thumb] of Object.entries(r.items)) {
          if (thumb.ok && thumb.url) {
            const card = byPath.get(p);
            // 只给还没有图标的卡片补（用户设过的绝不覆盖）
            if (card && !card.icon) card.icon = thumb.url;
          }
        }
      }
      onProgress?.({
        done: Math.min(i + BATCH_SIZE, paths.length),
        total: paths.length,
        stage: `正在生成缩略图 ${Math.min(i + BATCH_SIZE, paths.length)} / ${paths.length}`,
      });
      await yieldToUI();
    }
  }

  const notes: string[] = [];
  if (collected.truncated) notes.push("目录内容过多或部分子目录无权限读取，只取了一部分");
  // 超出后端单次复制上限（MAX_COPY_FILES=5000）时必须告诉用户。
  // 后端只复制前 5000 个、返回 ok:true/failed:0，超出的数量放在 skipped 里 ——
  // 不报出来的话用户以为 8000 个全导入了，实际少了 3000 个，事后无从发现。
  if (skippedByLimit > 0) {
    notes.push(`${skippedByLimit} 个超出单次复制上限，没复制`);
  }

  // ⚠️ 复制/丢弃之后必须**重新统计**卡片数量。
  //
  // 踩过的真 Bug：fileCards/dirCards 在造卡片时就已经 +1，
  // 后面复制失败把卡片丢掉了，但计数没跟着减。
  // 界面于是提示「已导入 5 个文件」，用户数卡片只有 4 张，
  // 而且没有任何「失败 1 个」的说明 —— 数字对不上，用户无法判断是丢了还是没导。
  if (copyIntoLibrary) {
    let fc = 0;
    let dc = 0;
    for (const it of items) {
      if (it.isDir) dc += 1;
      else fc += 1;
    }
    fileCards = fc;
    dirCards = dc;

    const dropped = total - items.length;
    if (dropped > 0) {
      notes.push(`${dropped} 个没复制成功，已跳过`);
    }
  }

  return {
    ok: items.length > 0,
    items,
    mode,
    cancelled,
    fileCards,
    dirCards,
    message: notes.join("；"),
  };
}

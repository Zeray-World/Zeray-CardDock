// 从 src/pages/HomePage.tsx 的 HomePage 拆分：确认导入文件夹并批量入库
import {
  DEFAULT_TAB_ID,
  HOME_PAGE_ID,
  LAUNCHER_PREFS_CHANGED,
  LAUNCHER_DATA_RELOAD,
  LAUNCHER_PATHS_CHANGED,
  addIgnored,
  autoPageName,
  collectFavorites,
  createId,
  describeResourceKind,
  fileOpenModeLabel,
  findDuplicateItem,
  findItemOwner,
  isCompactPage,
  isCopiedItem,
  isExecutablePath,
  isLibraryPath,
  libraryPathsOfTabs,
  libraryPathsUsedElsewhere,
  loadLaunchers,
  loadPrefs,
  normalizeStoredPath,
  nextSort,
  patchItemAt,
  pushRecent,
  readPrefsSync,
  readRecentSync,
  removeRecentByIds,
  saveLaunchers,
  savePrefs,
  sortItems,
  humanAgo,
  viewerKindOf,
  type FavoriteEntry,
  type ItemOwner,
  type LauncherData,
  type LauncherItem,
  type LauncherPage,
  type LauncherPrefs,
  type LauncherTab,
  type RecentEntry,
  type TabSource,
} from "@/lib/launchers";
import { importFolderToCards } from "@/lib/import-engine";

export async function handleImportConfirm(deps: Record<string, any>, arg0: any) {
  const { activePage, activeTab, addProgress, data, importCancelRef, importFolder, patchTab, persist, setImportFolder, toast } = deps;
  const choice = arg0;
const target = importFolder;
    if (!data || !activePage || !activeTab || !target) return;

    setImportFolder(null);
    importCancelRef.current = false;
    /** 复制阶段已开始：此时引擎不再响应取消，不能再伪造「已取消」 */
    let copyStageStarted = false;
    // 灵动岛立即显示进度（不再用全屏遮罩挡界面）；取消入口放在岛右侧
    if (
      !addProgress.start({
        onCancel: () => {
          importCancelRef.current = true;
        },
      })
    ) {
      toast({ title: "已有添加 / 导入任务正在进行", description: "请等当前任务完成或在灵动岛取消后再试", status: "info", duration: 3000, isClosable: true });
      return;
    }

    try {
      const result = await importFolderToCards({
        folderPath: target.path,
        mode: choice.mode,
        // 复制模式：把文件拷进 library，卡片指向副本（彻底独立）
        copyIntoLibrary: target.copyIntoLibrary === true,
        onProgress: (p) => {
          const stage = p.stage || "";
          // 进入复制阶段：归零进度（上一阶段建卡已到 100%，不归零会把它钳死），
          // 并隐藏取消按钮（文件已经在真拷了，中途停会留下孤儿副本）。
          if (!copyStageStarted && stage.startsWith("正在复制")) {
            copyStageStarted = true;
            addProgress.reset(stage);
            addProgress.disableCancel();
            return;
          }
          // 扫描/建卡阶段：用 done/total 算百分比，右侧显示当前阶段
          const total = p.total > 0 ? p.total : 0;
          if (total > 0) addProgress.update((p.done / total) * 100, stage);
          else addProgress.update(0, stage);
        },
        shouldCancel: () => importCancelRef.current,
      });

      if (!result.ok) {
        // 用户主动取消不是错误：给一句"已取消"就够了，别吓唬他
        if (result.cancelled) {
          addProgress.finish(false, "", true);
          toast({
            title: "已取消",
            description: "没有添加任何卡片",
            status: "info",
            duration: 2400,
            isClosable: true,
          });
          return;
        }
        addProgress.finish(false, result.message || "导入失败");
        toast({
          title: "没能导入这个目录",
          description: result.message || "目录里没有可添加的内容",
          status: "error",
          duration: 4600,
          isClosable: true,
        });
        return;
      }

      if (!result.items.length) {
        addProgress.finish(false, result.message || "目录是空的");
        toast({
          title: "没有可添加的内容",
          description: result.message || "这个目录是空的",
          status: "info",
          duration: 3200,
          isClosable: true,
        });
        return;
      }

      // 记住源目录 = 这个分页以后能刷新同步
      //
      // ⚠️ 一个分页只能绑一个源目录（source 是单个对象，不是数组）。
      //    所以这里必须防「二次导入覆盖」：
      //    分页已经绑了目录 A，用户又导入目录 B（不管勾没勾"记住"），
      //    如果直接把 source 换成 B，下次刷新就会拿 B 的内容去比 A 的卡片 →
      //    A 的卡片全被判「目录里没了」→ 整批删除并落盘（实测丢数据）。
      //
      //    处理方式：
      //      · 用户在 B 这次勾了「记住」→ 明确想换源：允许覆盖，但要提示
      //      · 用户在 B 这次没勾「记住」→ 保留原来的 A（否则 B 的卡会被 A 的刷新删掉）
      //    两种情况下，B 的这批卡片都记进 `ignored`（用 B 的路径形式存），
      //    防止旧 source 的刷新把它们当"目录里没了"删掉。
      // 用于结果提示文案；真正落盘用的 source 在 patchTab 里从最新 tab.source 计算
      const oldSource = activeTab.source;

      // ⚠️ 用户中途点了「取消」时**不能**绑源目录。
      //    取消的语义是「后面的不要再加了」，但那张目录里还有几千个没加的条目 —
      //    一旦绑上 source，下次刷新就会把它们全部当成「新增」补回来，
      //    等于取消按钮失效（实测：取消掉的 38400 张会在下一次刷新时瞬间灌满）。
      //    所以取消时：不绑源；如果本来就有源，把这次已加的部分记进 ignored。
      const cancelled = result.cancelled;

      // ⚠️⚠️ 复制模式（target.copyIntoLibrary）**绝不绑 source**。
      //
      //    用户的原话：
      //      「复制完了之后，内部和复制的原路径已经没有任何关系了。
      //       我为了方便把工作区复制到程序内部，然后把几个框架引用的工作区路径改成内部，
      //       原来的工作区已经彻底被我删干净了。我不会一次存两份。」
      //
      //    所以复制出来的卡片是**快照**：源目录后来新增/删除/改名都不该影响它。
      //    如果这里绑上 source，下次刷新会拿源目录去比 library 里的副本路径
      //    —— 两套路径根本对不上，会把所有副本卡判成「目录里没了」然后整批删掉。
      const copiedMode = target.copyIntoLibrary === true;

      // 如果换源了（或原本就有别的源），把这次导入的卡片路径记进新 source 的
      // ignored 里吗？不需要 —— 换源后它们**属于**新源目录，刷新时会正常匹配。
      // 但如果**没换源**而原有 source 是另一个目录，这批卡片对旧源来说就是
      // "目录里不该有的东西"，必须记进 ignored，否则旧源的刷新会删掉它们。
      const replacingSource =
        !copiedMode && !!choice.remember && !!oldSource?.dir && oldSource.dir !== target.path;

      let skippedDupCount = 0;
      let freshCount = 0;
      const next = patchTab(activeTab.id, (tab) => {
        // 按规范化 path 过滤本分页已有项（同时去本批内部重复）：
        // 以前直接 [...tab.items, ...result.items] 追加，重复引用同一目录会让卡片成倍堆积，
        // 且源文件仍在 diff_dir 不会报 removed，刷新同步永远清不掉。
        const existingPaths = new Set(tab.items.map((it) => normalizeStoredPath(it.path)));
        const freshItems: LauncherItem[] = [];
        for (const it of result.items) {
          const key = normalizeStoredPath(it.path);
          if (existingPaths.has(key)) continue;
          existingPaths.add(key);
          freshItems.push(it);
        }
        skippedDupCount = result.items.length - freshItems.length;
        freshCount = freshItems.length;

        // source 必须在 patchTab 回调里以**最新的 tab.source** 为基底算：
        // 导入可能持续很久，期间用户删卡/移动卡写入的 ignored 不能用导入开始时的
        // activeTab.source 旧快照覆盖（否则下次刷新被删卡片会复活 / 源绑定被回滚）。
        const latestSource = tab.source;
        let nextSource: TabSource | undefined;
        if (cancelled || copiedMode) {
          // 取消 / 复制模式：不动 source；如果旧源存在，把这次加的卡记进它的 ignored
          // （防止旧源的刷新把这批"不属于它"的卡当垃圾删掉）
          nextSource = latestSource?.dir
            ? addIgnored(latestSource, result.items.map((it) => it.path))
            : undefined;
        } else if (choice.remember) {
          nextSource = {
            dir: target.path,
            mode: choice.mode,
            autoRefresh: true,
            lastSyncAt: Date.now(),
          };
        } else {
          // 不勾「记住」：保留原有 source（可能是上一个目录，也可能没有）
          nextSource = latestSource;
        }
        if (!cancelled && !copiedMode && !choice.remember && latestSource?.dir && latestSource.dir !== target.path) {
          // 保留旧源 + 这批卡不属于旧源 → 全部记进删除记忆（= 刷新别管它们）
          nextSource = addIgnored(latestSource, result.items.map((it) => it.path));
        }
        return {
          ...tab,
          items: [...tab.items, ...freshItems],
          source: nextSource ?? tab.source,
        };
      });

      if (!next) {
        addProgress.finish(false, "目标分页已不存在");
        toast({
          title: "导入的内容没能加进列表",
          description:
            "导入期间目标分页已经不存在了（可能被删除），卡片没有建出来。" +
            (copiedMode ? "复制进程序目录的副本可能已经成为无主文件，可在 library 里手动清理。" : ""),
          status: "error",
          duration: 6000,
          isClosable: true,
        });
        return;
      }

      // ⚠️ 必须看写盘结果：写盘失败（磁盘满 / 文件被占用 / 保护模式）时
      //    卡片只在内存里，重启就没了。以前这里照样弹「已导入」，
      //    用户以为已经加好，关掉程序再开发现全没了。
      const saved = await persist(next);
      if (!saved.ok) {
        addProgress.finish(false, saved.message || "没能保存到程序列表");
        toast({
          title: "导入的内容没能保存",
          description:
            `程序列表.json 写入失败（${saved.message ?? "原因未知"}）。` +
            `这次导入的 ${result.items.length} 张卡片只在本次运行有效，重启后会消失。`,
          status: "error",
          duration: 6000,
          isClosable: true,
        });
        return;
      }

      const bits: string[] = [];
      if (result.fileCards) bits.push(`${result.fileCards} 个文件`);
      if (result.dirCards) bits.push(`${result.dirCards} 个目录`);
      // 有截断/部分复制失败说明（result.message）时绝不提示「原目录可以删了」，并把原因亮出来
      const msgNote = (result.message || "").trim();
      const hasIssues = !result.cancelled && msgNote.length > 0;
      const tail = copiedMode
        ? (hasIssues ? " · 部分已复制进程序目录" : " · 已复制进程序目录（原目录可以删了）")
        : replacingSource
          ? " · 已切换到这个目录（原来的同步已解除）"
          : choice.remember
            ? " · 已开启自动刷新"
            : "";
      if (freshCount === 0 && skippedDupCount > 0) {
        toast({
          title: "没有新内容可添加",
          description: `目录里的 ${skippedDupCount} 项在当前分页都已存在，已全部跳过重复。`,
          status: "info",
          duration: 3400,
          isClosable: true,
        });
      } else {
        toast({
          title: result.cancelled
            ? "已取消（已加的先留着）"
            : hasIssues
              ? copiedMode
                ? "部分复制完成（未全部导入）"
                : "部分导入完成（目录未全部读取）"
              : "已导入",
          description:
            `「${target.path.split(/[\\/]/).pop() || "目录"}」：` +
            (bits.length ? bits.join(" + ") : `${freshCount} 张卡片`) +
            tail +
            (skippedDupCount > 0 ? ` · 已跳过 ${skippedDupCount} 个重复项` : "") +
            (hasIssues ? ` · ${msgNote}（未导入的源文件请保留）` : ""),
          status: hasIssues ? "warning" : "success",
          duration: hasIssues ? 6500 : 3400,
          isClosable: true,
        });
      }
      if (result.cancelled) addProgress.finish(false, "", true);
      else addProgress.finish(true);
    } catch (e) {
      addProgress.finish(false, String(e));
      toast({
        title: "导入出错",
        description: String(e),
        status: "error",
        duration: 5000,
        isClosable: true,
      });
    } finally {
      importCancelRef.current = false;
    }
  
}

"use client";

/**
 * 「添加内容」的灵动岛进度控制器
 * ================================
 *
 * 用户要求：
 *   - 点击添加后**立即**在灵动岛显示进度；
 *   - 左侧沿用现有对号 UI，中间显示整体百分比（不要进度条）；
 *   - 右侧显示当前正在传输的文件名；
 *   - 多任务 / 一键添加时右侧显示「1/3」这样的任务序号，中间是整体百分比；
 *   - 完成后停留约 2 秒收回；失败换成错误图标 + 原因，2.5 秒后收回。
 *
 * 数据来源以后端 `get_copy_progress()` 为主（目录/文件复制都会写进度），
 * 建卡阶段用调用方传进来的 percent/right 直接更新（导入目录的 onProgress）。
 */

import { useCallback, useEffect, useRef } from "react";
import { getCopyProgress } from "@/lib/native-bridge";
import { useDynamicIsland } from "@/components/ui/dynamic-island";

const ISLAND_ID = "add-progress";
const POLL_MS = 400;
const DONE_HOLD_MS = 2000;
const FAIL_HOLD_MS = 2500;

interface StartOptions {
  /** 任务总数（批量添加 / 一键添加时传，普通添加默认 1） */
  totalTasks?: number;
  /** 可选的取消回调；传了才在灵动岛右侧显示「取消」 */
  onCancel?: () => void;
  /** 抬到 Modal 之上（批量复制时界面被 Modal 挡住） */
  elevated?: boolean;
}

function baseName(p: string): string {
  if (!p) return "";
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

export function useAddProgress() {
  const island = useDynamicIsland();
  const percentRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const totalTasksRef = useRef(1);
  const cancelledRef = useRef(false);
  /** 复制阶段一旦开始就无法取消，锁定后忽略取消点击并隐藏取消按钮 */
  const cancelLockedRef = useRef(false);

  const stopPoll = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const push = useCallback(
    (percent: number, right: string, status: "success" | "error" | "warning" = "success") => {
      // 百分比只增不减：复制阶段 → 建卡阶段切换时不能倒退
      const next = Math.max(percentRef.current, Math.min(100, Math.max(0, percent)));
      percentRef.current = next;
      island.updatePersistent(
        ISLAND_ID,
        {
          progress: next,
          progressMode: "text",
          description: right,
          status,
        },
        false
      );
    },
    [island]
  );

  const start = useCallback(
    (options: StartOptions = {}) => {
      stopPoll();
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      percentRef.current = 0;
      totalTasksRef.current = Math.max(1, options.totalTasks ?? 1);
      cancelledRef.current = false;
      cancelLockedRef.current = false;

      island.showPersistent({
        id: ISLAND_ID,
        title: "正在添加",
        description: "准备中…",
        status: "success",
        persistent: true,
        progress: 0,
        progressMode: "text",
        isClosable: false,
        elevated: options.elevated,
        onCancel: options.onCancel
          ? () => {
              // 复制阶段开始后后端不会中途停，点击取消不能伪造「已取消」
              if (cancelLockedRef.current) return;
              cancelledRef.current = true;
              island.updatePersistent(
                ISLAND_ID,
                { description: "正在取消…", progressMode: "text" },
                false
              );
              options.onCancel?.();
            }
          : undefined,
      });

      // 轮询后端复制进度（后台线程在拷，前端拿不到中间状态）
      timerRef.current = setInterval(() => {
        void getCopyProgress()
          .then((p) => {
            // 用户已经点了取消：轮询到的旧快照不能再覆盖「正在取消…」文案，
            // 否则灵动岛会在取消后继续跳回复制进度，看起来像取消没生效。
            if (cancelledRef.current) return;
            // ⚠️ 只认「正在复制」的快照（active=true）。
            //    后端 _copy_progress_finish 只把 active 置 False，done/total 仍留着，
            //    上一次复制完成后 get_copy_progress 会一直返回 percent=100。
            //    以前这里只跳过 `!active && percent<0`，于是：
            //      · 上一次复制留下的 100% 会被当成当前进度 → 灵动岛立刻 100%，
            //        右侧还显示上一次的目录名；
            //      · push() 只增不减，percentRef 被顶到 100 后，本次复制/建卡阶段
            //        的 update() 全部被 Math.max 钳在 100% → 整段进度卡死。
            //    非 active 的旧快照一律忽略：复制结束后的收尾由调用方 finish() 负责。
            if (!p.active) return;
            const total = totalTasksRef.current;
            // 批量任务的 label 形如 "[2/5] 游戏名"：取出当前是第几个 / 共几个
            const m = /^\[(\d+)\/(\d+)\]\s*(.*)$/.exec(p.label || "");
            const idx = m ? Number(m[1]) : 1;
            const count = m ? Number(m[2]) : total;
            const taskName = m ? m[3] : p.label || "";

            let taskPercent = p.percent;
            if (!(taskPercent >= 0)) {
              const tf = Number(p.totalFiles || 0);
              const df = Number(p.doneFiles || 0);
              taskPercent = tf > 0 ? (df * 100) / tf : percentRef.current;
            }

            if (count > 1) {
              const overall = ((idx - 1) * 100 + taskPercent) / count;
              // 右侧只显示任务序号（用户要求的 "1/3" 格式）
              push(overall, `${idx}/${count}`);
            } else {
              const current = baseName(p.current || taskName);
              push(taskPercent, current || "正在复制…");
            }
          })
          .catch(() => {
            /* 轮询失败不影响复制本身 */
          });
      }, POLL_MS);
    },
    [island, push, stopPoll]
  );

  /** 非复制阶段（建卡 / 生成缩略图）用调用方给的百分比直接更新 */
  const update = useCallback(
    (percent: number, right?: string) => {
      if (cancelledRef.current) return;
      push(percent, right ?? "处理中…");
    },
    [push]
  );

  /**
   * 进入新阶段（如建卡 → 复制文件）时把百分比归零，
   * 否则上一阶段已到 100% 会把后续真实进度用 Math.max 钳死在 100%。
   */
  const reset = useCallback(
    (right?: string) => {
      if (cancelledRef.current) return;
      percentRef.current = 0;
      island.updatePersistent(
        ISLAND_ID,
        {
          progress: 0,
          progressMode: "text",
          description: right ?? "处理中…",
          status: "success",
        },
        false
      );
    },
    [island]
  );

  /** 复制阶段开始后无法取消：隐藏取消按钮并锁住取消逻辑 */
  const disableCancel = useCallback(() => {
    cancelLockedRef.current = true;
    island.updatePersistent(ISLAND_ID, { onCancel: undefined }, false);
  }, [island]);

  const finish = useCallback(
    (ok: boolean, message?: string, cancelled = false) => {
      stopPoll();
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      // ok=true 代表操作真的完成了，优先于可能残留的 cancelledRef（取消点得太晚时）
      if (ok) {
        percentRef.current = 100;
        island.updatePersistent(
          ISLAND_ID,
          { progress: 100, description: "完成", status: "success", progressMode: "text" },
          true
        );
        closeTimerRef.current = setTimeout(() => island.closePersistent(ISLAND_ID), DONE_HOLD_MS);
        return;
      }
      if (cancelled || cancelledRef.current) {
        percentRef.current = Math.min(percentRef.current, 100);
        island.updatePersistent(
          ISLAND_ID,
          { description: "已取消", status: "warning", progressMode: "text" },
          true
        );
        closeTimerRef.current = setTimeout(() => island.closePersistent(ISLAND_ID), DONE_HOLD_MS);
        return;
      }
      island.updatePersistent(
        ISLAND_ID,
        {
          description: message || "失败",
          status: "error",
          progressMode: "text",
        },
        true
      );
      closeTimerRef.current = setTimeout(() => island.closePersistent(ISLAND_ID), FAIL_HOLD_MS);
    },
    [island, stopPoll]
  );

  useEffect(
    () => () => {
      stopPoll();
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    },
    [stopPoll]
  );

  return { start, update, reset, disableCancel, finish };
}

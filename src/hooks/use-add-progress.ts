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

/** 一次进度会话：timer / 百分比 / 取消状态全部按会话独立持有，避免 A 收尾停 B 的轮询 */
interface ProgressSession {
  seq: number;
  timer: ReturnType<typeof setInterval> | null;
  closeTimer: ReturnType<typeof setTimeout> | null;
  percent: number;
  totalTasks: number;
  cancelled: boolean;
  cancelLocked: boolean;
  done: boolean;
}

// 灵动岛同一时刻只有一个屏幕位置：序号最大的会话拥有显示权，旧会话收尾绝不能碰新会话的岛
let sessionSeq = 0;
let islandOwnerSeq = 0;

export function useAddProgress() {
  const island = useDynamicIsland();
  const mySessionRef = useRef<ProgressSession | null>(null);

  const stopSessionPoll = useCallback((s: ProgressSession | null) => {
    if (s?.timer) {
      clearInterval(s.timer);
      s.timer = null;
    }
  }, []);

  const push = useCallback(
    (s: ProgressSession, percent: number, right: string, status: "success" | "error" | "warning" = "success") => {
      if (s.seq !== islandOwnerSeq) return; // 屏幕已让给新任务，不再覆盖新任务进度
      // 百分比只增不减：复制阶段 → 建卡阶段切换时不能倒退
      const next = Math.max(s.percent, Math.min(100, Math.max(0, percent)));
      s.percent = next;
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
    (options: StartOptions = {}): boolean => {
      // 同一 hook 实例同一时间只允许一个任务：否则后启动的 B 覆盖 ref 后，
      // 先完成的 A 再调 finish() 会误停 B 的轮询、误关 B 的进度岛。拒绝启动并交由调用方提示。
      const prev = mySessionRef.current;
      if (prev && !prev.done) return false;
      if (prev) {
        stopSessionPoll(prev);
        if (prev.closeTimer) {
          clearTimeout(prev.closeTimer);
          prev.closeTimer = null;
        }
      }

      const s: ProgressSession = {
        seq: ++sessionSeq,
        timer: null,
        closeTimer: null,
        percent: 0,
        totalTasks: Math.max(1, options.totalTasks ?? 1),
        cancelled: false,
        cancelLocked: false,
        done: false,
      };
      mySessionRef.current = s;
      islandOwnerSeq = s.seq;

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
              if (s.cancelLocked) return;
              s.cancelled = true;
              if (s.seq === islandOwnerSeq) {
                island.updatePersistent(
                  ISLAND_ID,
                  { description: "正在取消…", progressMode: "text" },
                  false
                );
              }
              options.onCancel?.();
            }
          : undefined,
      });

      // 轮询后端复制进度（后台线程在拷，前端拿不到中间状态）；timer 挂在会话 s 上，跨会话互不清理
      s.timer = setInterval(() => {
        void getCopyProgress()
          .then((p) => {
            // 已取消或已被新任务取代会话的迟到轮询结果直接丢弃，不污染当前进度岛
            if (s.cancelled || s.seq !== islandOwnerSeq) return;
            if (!p.active) return;
            const total = s.totalTasks;
            const m = /^\[(\d+)\/(\d+)\]\s*(.*)$/.exec(p.label || "");
            const idx = m ? Number(m[1]) : 1;
            const count = m ? Number(m[2]) : total;
            const taskName = m ? m[3] : p.label || "";

            let taskPercent = p.percent;
            if (!(taskPercent >= 0)) {
              const tf = Number(p.totalFiles || 0);
              const df = Number(p.doneFiles || 0);
              taskPercent = tf > 0 ? (df * 100) / tf : s.percent;
            }

            if (count > 1) {
              const overall = ((idx - 1) * 100 + taskPercent) / count;
              push(s, overall, `${idx}/${count}`);
            } else {
              const current = baseName(p.current || taskName);
              push(s, taskPercent, current || "正在复制…");
            }
          })
          .catch(() => {
            /* 轮询失败不影响复制本身 */
          });
      }, POLL_MS);
      return true;
    },
    [island, push, stopSessionPoll]
  );

  /** 非复制阶段（建卡 / 生成缩略图）用调用方给的百分比直接更新 */
  const update = useCallback(
    (percent: number, right?: string) => {
      const s = mySessionRef.current;
      if (!s || s.cancelled) return;
      push(s, percent, right ?? "处理中…");
    },
    [push]
  );

  /** 进入新阶段时把百分比归零，否则上一阶段 100% 会把后续真实进度钳死在 100% */
  const reset = useCallback(
    (right?: string) => {
      const s = mySessionRef.current;
      if (!s || s.cancelled) return;
      s.percent = 0;
      if (s.seq === islandOwnerSeq) {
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
      }
    },
    [island]
  );

  /** 复制阶段开始后无法取消：隐藏取消按钮并锁住取消逻辑 */
  const disableCancel = useCallback(() => {
    const s = mySessionRef.current;
    if (!s) return;
    s.cancelLocked = true;
    if (s.seq === islandOwnerSeq) {
      island.updatePersistent(ISLAND_ID, { onCancel: undefined }, false);
    }
  }, [island]);

  const finish = useCallback(
    (ok: boolean, message?: string, cancelled = false) => {
      const s = mySessionRef.current;
      if (!s) return;
      s.done = true; // 标记会话已收尾，允许后续启动新任务
      // 只停本会话自己的轮询 timer：即便同实例 timerRef 已被新任务覆盖，这里停的也只是本会话旧 timer
      stopSessionPoll(s);
      // 若灵动岛屏幕已让给新任务 B：本会话在后台收尾，绝不更新、绝不关闭 B 的进度岛
      if (s.seq !== islandOwnerSeq) return;
      if (s.closeTimer) clearTimeout(s.closeTimer);

      const scheduleClose = (delay: number) => {
        s.closeTimer = setTimeout(() => {
          s.closeTimer = null;
          // 2s 停留期内若又启动新任务，绝不能把新任务的岛关掉
          if (s.seq === islandOwnerSeq) island.closePersistent(ISLAND_ID);
        }, delay);
      };

      // ok=true 代表操作真的完成了，优先于可能残留的 cancelled 标记（取消点得太晚时）
      if (ok) {
        s.percent = 100;
        island.updatePersistent(
          ISLAND_ID,
          { progress: 100, description: "完成", status: "success", progressMode: "text" },
          true
        );
        scheduleClose(DONE_HOLD_MS);
        return;
      }
      if (cancelled || s.cancelled) {
        s.percent = Math.min(s.percent, 100);
        island.updatePersistent(
          ISLAND_ID,
          { description: "已取消", status: "warning", progressMode: "text" },
          true
        );
        scheduleClose(DONE_HOLD_MS);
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
      scheduleClose(FAIL_HOLD_MS);
    },
    [island, stopSessionPoll]
  );

  useEffect(
    () => () => {
      const s = mySessionRef.current;
      if (s) s.done = true;
      stopSessionPoll(s);
      if (s?.closeTimer) clearTimeout(s.closeTimer);
    },
    [stopSessionPoll]
  );

  return { start, update, reset, disableCancel, finish };
}

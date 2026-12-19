/**
 * 设置 → 批量
 * ============
 *
 * 用户原话（需求来源）
 * --------------------
 * 「在设置里面增加一个分页，叫做批量，就放在关于的前面，把关于排在最后。
 *   里面主要就是批量添加内容的 —— 比如说我要复制三个大游戏，
 *   每一个都要间隔十几分钟的复制时间太慢了，它就是模拟的直接添加，
 *   只不过变成当你全部添加完了之后才开始复制，过程中是 Modal，防用户乱跑出现问题」
 *
 * 这个页面干三件事
 * ----------------
 * 1. 看队列：攒了哪些目录、每个多大、入口是什么、加起来多大
 * 2. 管队列：单项移除 / 清空 / 手动再添加（走正常「+ 添加」流程）
 * 3. 开始复制：全屏 Modal 挡住界面，逐项复制，失败跳过继续
 *
 * 为什么用 Modal 挡着
 * -------------------
 * 复制期间用户如果去删卡片、改设置、切分页，会出现「拷到一半数据被改了」
 * 这种极难排查的状态。挡住不是不信任用户，是把这类问题从根上消掉。
 * 但**取消按钮要给**：拷一个 50GB 的盘要一小时，得能中途叫停。
 */

import {
  Box,
  Button,
  Divider,
  HStack,
  Progress,
  Text,
  VStack,
  useColorModeValue,
} from "@chakra-ui/react";
import { AlertTriangle, FolderOpen, Play, RotateCcw, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import {
  MAX_BATCH_TASKS,
  MAX_QUEUE_SIZE,
  humanBytes,
  loadBatchQueue,
  pushPendingCards,
  readBatchQueueSync,
  saveBatchQueue,
  toPendingCards,
  totalBytesOf,
  type BatchTask,
} from "@/lib/batch-queue";
import { flog } from "@/lib/debug-log";
import {
  batchCopyFolders,
  checkDiskSpace,
  getCopyProgress,
  openFolder,
  type BatchCopyItem,
  type CopyProgress,
} from "@/lib/native-bridge";
import { useDynamicIsland } from "@/components/ui/dynamic-island";
import { useAddProgress } from "@/hooks/use-add-progress";

/** 一项复制任务的运行时状态 */
interface RunState {
  id: string;
  status: "pending" | "copying" | "done" | "failed";
  message: string;
  /** 复制成功后的副本相对路径 */
  containerRel?: string;
  entryRel?: string | null;
  name?: string;
}

/**
 * 从进度 label 里解析「当前正在拷第几个」。
 *
 * 后端 label 形如 `[2/5] 游戏名`（batch_copy_folders 拼的前缀，
 * 现在会一路透传到进度字典）。拿到后面的数字就能在任务列表里
 * 标出 ⏳ —— 否则用户完全看不出队列走到哪了。
 *
 * 解析不出来返回 -1（例如单次复制，label 就是目录名）。
 */
function parseActiveIndex(label: string): number {
  const m = /^\[(\d+)\s*\/\s*(\d+)\]/.exec(label.trim());
  if (!m) return -1;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : -1;
}

/**
 * 把「剩余秒数」说成人话。
 *
 * ⚠️ 后端 get_copy_progress 返回的 eta 单位是**秒**（`(total-done)/speed`），
 *    以前这里写成 `humanBytes(eta * 1024 * 1024)` 当字节格式化 ——
 *    「还要 60 秒」显示成「剩 60MB」、「还要 1 小时」显示成「剩 3.5GB」，
 *    数字看着很像真的，用户会严重误判还要等多久（实测的 Bug）。
 */
function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const s = Math.round(seconds);
  if (s < 60) return `剩 ${s} 秒`;
  const m = Math.floor(s / 60);
  if (m < 60) return `剩 ${m} 分钟`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm > 0 ? `剩 ${h} 小时 ${rm} 分` : `剩 ${h} 小时`;
}

export default function BatchPage() {
  const toast = useDynamicIsland("settings");
  // 批量复制：灵动岛显示「整体百分比 + 1/3」，因为 Modal 挡着界面所以抬到最上层
  const addProgress = useAddProgress();

  // 和 AdvancedPage 用同一套取色方式：useColorModeValue 会跟着主题模式走
  const textColor = useColorModeValue("gray.800", "#ffffff");
  const subColor = useColorModeValue("gray.500", "rgba(255,255,255,0.6)");

  /** 队列（存盘） */
  const [queue, setQueue] = useState<BatchTask[]>(() => readBatchQueueSync());
  /** 这一批的运行时状态（null = 没有批次结果可展示） */
  const [running, setRunning] = useState<RunState[] | null>(null);
  /**
   * 批次阶段：copying = 正在复制（全屏遮罩挡住界面）；
   * done = 复制结束（显示结果面板，可点「知道了」回到页面）。
   * ⚠️ 不能用 `running !== null` 当复制中的判据：复制结束后 running 仍是数组，
   *    会导致遮罩永不消失、结果面板的条件永远为假，整页被永久锁死。
   */
  const [phase, setPhase] = useState<"idle" | "copying" | "done">("idle");
  /** 进度快照 */
  const [progress, setProgress] = useState<CopyProgress | null>(null);
  /** 轮询定时器 */
  const pollRef = useRef(0);
  /**
   * 开始复制的**同步锁**（防快速双击 / 连点「开始复制」）。
   *
   * 为什么不能用 `running` state：`setRunning` 在 await checkDiskSpace 之后才调用，
   * 且 state 更新是异步的 —— 两次点击都落在同一批渲染之前，第二次读到的还是
   * 旧值 null，两路 batchCopyFolders 同时跑同一批目录，后端 `_claim_dst` 会生成
   * `xxx (2)` 副本并重复登记待建卡片。用 ref 同步置位才能真正拦住。
   */
  const startLockRef = useRef(false);

  /** 首次加载读 store（localStorage 可能落后） */
  useEffect(() => {
    void (async () => {
      const q = await loadBatchQueue();
      setQueue(q);
    })();
  }, []);

  /** 离开页面时停轮询（组件卸载后 setState 会警告） */
  useEffect(() => {
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, []);

  const totalBytes = useMemo(() => totalBytesOf(queue), [queue]);

  /** 队列变了就存盘 */
  const commit = useCallback(async (next: BatchTask[]) => {
    const saved = await saveBatchQueue(next);
    setQueue(saved);
  }, []);

  const removeTask = (id: string) => {
    const next = queue.filter((t) => t.id !== id);
    flog("batch:remove", { id, left: next.length });
    void commit(next);
  };

  const clearAll = () => {
    if (!queue.length) return;
    flog("batch:clear", { count: queue.length });
    void commit([]);
    toast({
      title: "队列已清空",
      description: `移除了 ${queue.length} 个任务`,
      status: "info",
      duration: 2400,
      isClosable: true,
    });
  };

  const openSource = (t: BatchTask) => {
    void openFolder(t.sourceDir).then((r) => {
      if (!r.ok) {
        toast({
          title: "打不开这个目录",
          description: r.message || t.sourceDir,
          status: "error",
          duration: 3600,
          isClosable: true,
        });
      } else if (r.degraded) {
        toast({
          title: "这个目录已经不存在了",
          description: r.message,
          status: "warning",
          duration: 4800,
          isClosable: true,
        });
      }
    });
  };

  /** 开始复制 */
  const start = async () => {
    if (!queue.length || running || startLockRef.current) return;
    startLockRef.current = true;
    try {
      await runBatch();
    } finally {
      // 无论成功、失败还是中途抛异常都必须解锁，否则「开始复制」永久失效
      startLockRef.current = false;
    }
  };

  const runBatch = async () => {
    // 磁盘空间提前检查：等拷到一半才发现满，用户白等
    const need = totalBytes;
    if (need > 0) {
      const disk = await checkDiskSpace("", need);
      if (disk.ok && disk.enough === false) {
        toast({
          title: "磁盘空间可能不够",
          description: `这批一共 ${humanBytes(need)}，剩余只有 ${humanBytes(disk.free)}`,
          status: "warning",
          duration: 6000,
          isClosable: true,
        });
      }
    }

    const init: RunState[] = queue.map((t) => ({
      id: t.id,
      status: "pending",
      message: "",
    }));
    setRunning(init);
    setPhase("copying");
    setProgress(null);
    addProgress.start({
      totalTasks: Math.min(queue.length, MAX_BATCH_TASKS),
      elevated: true,
    });
    flog("batch:start", {
      count: queue.length,
      totalBytes: need,
      tasks: queue.map((t) => ({ src: t.sourceDir, entry: t.entryRel || "(整目录)" })),
    });

    // 进度轮询：后端在另一个线程拷，这边只能主动问
    pollRef.current = window.setInterval(() => {
      void getCopyProgress().then(setProgress);
    }, 500);

    let items: BatchCopyItem[] = [];
    let hadError = false;
    try {
      const r = await batchCopyFolders(
        // 只发前 MAX_BATCH_TASKS 个（=100，和后端 cap 一致）。
        // 队列本身允许攒更多，但「一次开始复制」最多这么多 ——
        // 后端超出的部分会直接不处理，前端如果照样发过去就会把那些项
        // 标成「失败：没有返回结果」，用户以为拷坏了（实测的 Bug）。
        queue.slice(0, MAX_BATCH_TASKS).map((t) => ({
          source: t.sourceDir,
          entryRel: t.entryRel,
          label: t.entryName,
        }))
      );
      items = r.items ?? [];
      flog("batch:done", {
        done: r.done,
        failed: r.failed,
        skipped: r.skipped ?? 0,
        message: r.message,
      });
      if (!r.ok && r.items.length === 0) {
        toast({
          title: "复制没有开始",
          description: r.message || "后端没有返回结果",
          status: "error",
          duration: 5200,
          isClosable: true,
        });
      } else if ((r.skipped ?? 0) > 0) {
        // 后端明确说「超出上限跳过了 N 个」时必须告诉用户，
        // 不能让它悄悄消失（以前 skipped 字段算了却没读，白算）
        toast({
          title: `还有 ${r.skipped} 个没开始`,
          description: "一次最多复制 100 个目录，剩下的还在队列里，拷完这批再来一次就行",
          status: "warning",
          duration: 6000,
          isClosable: true,
        });
      }
    } catch (e) {
      hadError = true;
      flog("batch:error", { error: String(e) });
      toast({
        title: "批量复制出错",
        description: String(e),
        status: "error",
        duration: 6000,
        isClosable: true,
      });
    } finally {
      if (pollRef.current) {
        window.clearInterval(pollRef.current);
        pollRef.current = 0;
      }
    }

    // 灵动岛：全部完成后显示 100% 并停 2 秒；有失败项换成错误图标
    const failedCount = items.filter((it) => !it.ok).length;
    addProgress.finish(
      !hadError && failedCount === 0,
      hadError ? "批量复制出错" : failedCount > 0 ? `${failedCount} 个失败` : undefined
    );

    // 把后端结果映射回队列项（顺序一致：后端按传入顺序返回）
    // 只发了前 MAX_BATCH_TASKS 个，超出部分后端根本没看到，
    // 必须保持在队列里等下一批，不能标成「失败：没有返回结果」。
    const sent = Math.min(queue.length, MAX_BATCH_TASKS);
    const final: RunState[] = queue.map((t, i) => {
      if (i >= sent) {
        // 这一批没轮到它，保持「待复制」，下一批再开始
        return { id: t.id, status: "pending", message: "本批未开始，下一批继续" };
      }
      const it = items[i];
      if (!it) {
        return { id: t.id, status: "failed", message: "没有返回结果" };
      }
      return {
        id: t.id,
        status: it.ok ? "done" : "failed",
        message: it.message || "",
        containerRel: it.containerRel || it.rel,
        entryRel: it.entry ? it.entry.rel : null,
        // 显示名：优先入口名（和卡片名一致），整目录才用目录名，最后退回队列里的名字。
        // 不能用 it.name 单独当名字 —— 那是副本目录名，入口卡会显示成目录名。
        name: it.entry?.name || it.name || t.entryName,
      };
    });
    setRunning(final);
    setPhase("done");
    setProgress(await getCopyProgress());

    // ⭐ 复制成功的目录登记成「待建卡片」，首页下次挂载/聚焦时会建卡。
    //    为什么不在这个页面建：程序列表.json 归 HomePage 的 data 管，
    //    两个 owner 同时写会丢数据（见 batch-queue.ts 里的说明）。
    const pendingCards = toPendingCards(
      queue,
      items.map((it) => ({
        ok: it.ok,
        containerRel: it.containerRel || it.rel,
        entryRel: it.entry ? it.entry.rel : null,
        // name 是副本目录名（整目录卡才用它）；entryName 是入口名（入口卡用它）
        name: it.name,
        entryPath: it.entry?.path ?? "",
        entryName: it.entry?.name ?? "",
      }))
    );
    if (pendingCards.length) await pushPendingCards(pendingCards);

    const okCount = final.filter((f) => f.status === "done").length;
    const failCount = final.filter((f) => f.status === "failed").length;
    const pendingCount = final.filter((f) => f.status === "pending").length;
    toast({
      title:
        failCount === 0
          ? pendingCount > 0
            ? `完成 ${okCount} 个，还有 ${pendingCount} 个没开始`
            : "全部复制完成"
          : `完成 ${okCount} 个，失败 ${failCount} 个`,
      description:
        failCount === 0
          ? pendingCount > 0
            ? `本批已拷完；剩下 ${pendingCount} 个仍留在队列里，再点一次「开始复制」继续`
            : "回首页就能看到新卡片；队列已清空"
          : "失败项已标出，可单独移除后重试",
      status: failCount === 0 && pendingCount === 0 ? "success" : "warning",
      duration: 5200,
      isClosable: true,
    });

    // 成功的从队列移除；失败的和「本批没轮到」的都留着让用户看/重试
    const keepIds = new Set(
      final.filter((f) => f.status === "failed" || f.status === "pending").map((f) => f.id)
    );
    void commit(queue.filter((t) => keepIds.has(t.id)));
  };

  /** 关掉结果面板：成功的卡片已经登记好了，去首页就会建出来 */
  const closeResult = () => {
    setRunning(null);
    setPhase("idle");
    setProgress(null);
  };

  const busy = phase === "copying";

  return (
    <Box>
      {/* 标题 + 说明包进玻璃卡：设置页背景是用户壁纸（可能纯白），
          白字直接压上去会看不清 —— 和下面那些卡片保持同一套底。
          踩过：第一版说明文字裸放在壁纸上，亮色壁纸下几乎读不出来。 */}
      <LiquidGlassCard mb={5} py={4} px={5} boxShadow="sm">
        <Text fontSize="lg" fontWeight="bold" mb={1.5} color={textColor}>
          批量
        </Text>
        <Text fontSize="12.5px" color={subColor} lineHeight="tall">
          先把要拷的目录都配好，最后一次性复制 —— 不用一个一个等十几分钟。
          在首页点 <b>「+ 添加 → 一整个文件夹 → 复制」</b>，选完入口后点
          <b>「加入队列」</b>就能攒到这里。
        </Text>
      </LiquidGlassCard>

      {/* 汇总 */}
      <LiquidGlassCard mb={5} py={4} px={5} boxShadow="sm">
        <HStack justify="space-between" flexWrap="wrap" gap={3}>
          <VStack align="start" spacing={0.5}>
            <Text fontSize="12px" color={subColor}>
              队列里共
            </Text>
            <HStack spacing={2}>
              <Text fontSize="22px" fontWeight="bold" color={textColor}>
                {queue.length}
              </Text>
              <Text fontSize="13px" color={subColor}>
                个目录 · 合计 {totalBytes > 0 ? humanBytes(totalBytes) : "体积未知"}
              </Text>
            </HStack>
          </VStack>
          <HStack spacing={2}>
            <Button
              size="sm"
              variant="ghost"
              color={subColor}
              leftIcon={<Trash2 size={14} />}
              isDisabled={!queue.length || busy}
              onClick={clearAll}
            >
              清空
            </Button>
            <Button
              size="sm"
              leftIcon={<Play size={14} />}
              bg="var(--z-accent)"
              color="var(--z-on-accent)"
              _hover={{ filter: "brightness(1.1)" }}
              borderRadius="full"
              px={5}
              isDisabled={!queue.length || busy}
              onClick={() => void start()}
              data-batch-start="1"
            >
              开始复制
            </Button>
          </HStack>
        </HStack>
        {queue.length >= MAX_BATCH_TASKS && (
          <Text fontSize="11px" color="rgba(255,205,130,0.95)" mt={2}>
            {/* 以前写「队列已满」是错的：队列本身能攒 200 个（MAX_QUEUE_SIZE），
                100 是「一次最多提交多少」。用户看到「已满」却发现还能继续加，很困惑。 */}
            已达单次上限（{MAX_BATCH_TASKS} 个）。仍可继续加入队列（最多 {MAX_QUEUE_SIZE} 个），但只有前 {MAX_BATCH_TASKS} 个会被本次处理。
          </Text>
        )}
      </LiquidGlassCard>

      {/* 队列列表 */}
      {queue.length === 0 ? (
        <LiquidGlassCard py={10} px={5} boxShadow="sm">
          <VStack spacing={2}>
            <Text fontSize="13px" color={textColor} fontWeight="medium">
              队列是空的
            </Text>
            <Text fontSize="12px" color={subColor} textAlign="center" lineHeight="tall">
              去首页点右上角「+ 添加」，选「一整个文件夹 → 复制」，
              <br />
              选完入口后点「加入队列」。
            </Text>
          </VStack>
        </LiquidGlassCard>
      ) : (
        <VStack align="stretch" spacing={2}>
          {queue.map((t, i) => {
            const st = running?.find((r) => r.id === t.id);
            const isDone = st?.status === "done";
            const isFail = st?.status === "failed";
            return (
              <LiquidGlassCard key={t.id} py={3} px={4} boxShadow="sm">
                <HStack spacing={3} align="center">
                  <Text
                    fontSize="11px"
                    color={subColor}
                    minW="20px"
                    textAlign="right"
                    flexShrink={0}
                  >
                    {i + 1}
                  </Text>
                  <VStack align="start" spacing={0.5} flex={1} minW={0}>
                    <HStack spacing={2} flexWrap="wrap">
                      <Text
                        fontSize="13px"
                        fontWeight="medium"
                        color={isFail ? "rgba(255,150,150,0.95)" : textColor}
                        noOfLines={1}
                      >
                        {t.entryName}
                      </Text>
                      <Text
                        fontSize="10.5px"
                        px={1.5}
                        borderRadius="full"
                        bg={
                          t.kind === "folder"
                            ? "rgba(255,255,255,0.10)"
                            : "rgba(var(--z-accent-rgb), 0.22)"
                        }
                        color={t.kind === "folder" ? subColor : "var(--z-text)"}
                        flexShrink={0}
                      >
                        {t.kind === "folder" ? "整个目录" : "入口"}
                      </Text>
                      {t.bytes > 0 && (
                        <Text fontSize="10.5px" color={subColor} flexShrink={0}>
                          {humanBytes(t.bytes)}
                        </Text>
                      )}
                      {isDone && (
                        <Text fontSize="10.5px" color="rgba(140,230,170,0.95)" flexShrink={0}>
                          已复制
                        </Text>
                      )}
                      {isFail && (
                        <Text fontSize="10.5px" color="rgba(255,150,150,0.95)" noOfLines={1}>
                          失败：{st?.message || "未知原因"}
                        </Text>
                      )}
                    </HStack>
                    <HStack spacing={1.5} minW={0}>
                      <Text
                        fontSize="11px"
                        color={subColor}
                        noOfLines={1}
                        title={t.sourceDir}
                      >
                        {t.sourceDir}
                      </Text>
                      {t.entryRel && (
                        <Text fontSize="11px" color={subColor} noOfLines={1} flexShrink={1}>
                          · 入口 {t.entryRel}
                        </Text>
                      )}
                    </HStack>
                  </VStack>
                  <HStack spacing={1} flexShrink={0}>
                    <Button
                      size="xs"
                      variant="ghost"
                      color={subColor}
                      leftIcon={<FolderOpen size={12} />}
                      onClick={() => openSource(t)}
                      title="打开源目录"
                    >
                      源目录
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      color={subColor}
                      isDisabled={busy}
                      onClick={() => removeTask(t.id)}
                      title="从队列移除"
                      aria-label="从队列移除"
                    >
                      <X size={13} />
                    </Button>
                  </HStack>
                </HStack>
              </LiquidGlassCard>
            );
          })}
        </VStack>
      )}

      {/* ────────────── 复制中的 Modal ────────────── */}
      {busy && (
        <Box
          position="fixed"
          inset={0}
          zIndex={1800}
          bg="var(--z-overlay)"
          backdropFilter="var(--z-backdrop)"
          display="flex"
          alignItems="center"
          justifyContent="center"
          data-batch-running="1"
        >
          <Box
            w="440px"
            px={6}
            py={5}
            borderRadius="18px"
            bg="var(--z-panel-bg)"
            border="1px solid var(--z-panel-border)"
            boxShadow="0 30px 80px -30px rgba(0,0,0,0.95)"
            color="var(--z-text)"
          >
            <HStack spacing={2.5} mb={1}>
              <RotateCcw
                size={16}
                color="var(--z-accent)"
                style={{ animation: "spin 1.2s linear infinite" }}
              />
              <Text fontSize="14px" fontWeight="semibold">
                正在批量复制
              </Text>
            </HStack>
            <Text fontSize="11.5px" color="var(--z-text-sub)" mb={3} lineHeight="tall">
              复制期间请不要关闭程序。一个目录拷完后会自动开始下一个。
            </Text>

            {/* 当前这一项 */}
            {progress && progress.active && (
              <>
                <HStack justify="space-between" mb={1}>
                  <Text fontSize="12px" color="var(--z-text)" noOfLines={1} flex={1}>
                    {progress.label || "准备中…"}
                  </Text>
                  <Text fontSize="11px" color="var(--z-text-sub)" flexShrink={0} ml={2}>
                    {progress.percent >= 0 ? `${progress.percent}%` : "…"}
                  </Text>
                </HStack>
                <Progress
                  value={progress.percent >= 0 ? progress.percent : 0}
                  size="sm"
                  borderRadius="full"
                  bg="var(--z-field-bg)"
                  mb={1.5}
                  sx={{
                    "& > div": {
                      background: "linear-gradient(90deg, var(--z-accent) 0%, var(--z-accent-2) 100%)",
                    },
                  }}
                />
                <HStack justify="space-between" mb={3}>
                  <Text fontSize="10.5px" color="var(--z-text-muted)" noOfLines={1}>
                    {progress.doneFiles}/{progress.totalFiles} 个文件 ·{" "}
                    {humanBytes(progress.doneBytes)} / {humanBytes(progress.totalBytes)}
                  </Text>
                  <Text fontSize="10.5px" color="var(--z-text-muted)" flexShrink={0} ml={2}>
                    {progress.speed > 0 ? `${humanBytes(progress.speed)}/s` : ""}
                    {/* ⚠️ eta 单位是**秒**（后端 (total-done)/speed），不能当字节格式化。
                        以前写的是 humanBytes(eta * 1024 * 1024)，于是「还要 60 秒」
                        显示成「剩 60MB」、「还要 1 小时」显示成「剩 3.5GB」——
                        数字看着像真的，用户会误判要等多久。 */}
                    {progress.eta > 0 ? ` · ${formatEta(progress.eta)}` : ""}
                  </Text>
                </HStack>
              </>
            )}

            {/* 总进度：第几个 / 共几个 */}
            <Divider borderColor="var(--z-field-border)" mb={2.5} />
            <VStack align="stretch" spacing={1} maxH="180px" overflowY="auto">
              {(running ?? []).map((r, i) => {
                // ⚠️ 名字不能只从 queue 里找：复制成功后队列会被过滤掉成功项，
                //    而 running 还留着这一批的状态 → queue.find 找不到 → 名字空。
                //    所以优先用 running 自己带的 name，最后才退回 queue / 序号。
                const t = queue.find((q) => q.id === r.id);
                const displayName = r.name || t?.entryName || `第 ${i + 1} 个`;
                // ⚠️ 「正在拷」不能靠 r.status === "copying" —— batch_copy_folders
                //    是一次调用跑完全部，前端拿不到中间状态，那个状态**从来没被赋值过**
                //    （以前这个三元判断写了但永远走不到 ⏳ 分支，等于死代码）。
                //    正确做法：用进度 label 里的「[N/M]」前缀反推当前是第几个。
                //    后端现在会透传这个前缀（见 main.py _copytree_with_progress）。
                const activeIdx = parseActiveIndex(progress?.label ?? "");
                const isActive = activeIdx === i + 1 && !!progress?.active;
                const mark =
                  r.status === "done"
                    ? "✅"
                    : r.status === "failed"
                      ? "❌"
                      : isActive
                        ? "⏳"
                        : "·";
                return (
                  <HStack key={r.id} spacing={2} fontSize="11px">
                    <Text
                      color={
                        isActive ? "var(--z-accent)" : "var(--z-text-sub)"
                      }
                      minW="86px"
                      noOfLines={1}
                      fontWeight={isActive ? "medium" : "normal"}
                    >
                      {mark} {i + 1}. {displayName}
                    </Text>
                    {r.status === "failed" && (
                      <Text color="rgba(255,150,150,0.9)" noOfLines={1}>
                        {r.message}
                      </Text>
                    )}
                  </HStack>
                );
              })}
            </VStack>

            {/* ⚠️ 这里原来有个「取消」按钮，但它是**纯装饰**：
                  cancelRef 全项目只有「声明 + 置 false + 置 true」三处，
                  **没有任何地方读取**，后端也没有取消入口。
                  点了之后弹「会在当前这一项拷完后停下」，实际整批照旧跑完
                  → 用户以为停了去关程序/删文件，反而更容易撞上
                  「拷到一半数据被改」——正是这个 Modal 要防的那类问题。
                  用户明确说「这个取消按钮有个屁用啊，右上角已经有一个叉号了，
                  我每次都是点叉号的，给他删了吧」→ 直接删掉。
                  真要中途停就点右上角叉号关掉整个 Modal（后台复制会继续，
                  但界面不再挡着）。 */}
          </Box>
        </Box>
      )}

      {/* 复制结束后的结果面板（不能直接关：卡片还没建，得回首页） */}
      {!busy && running !== null && (
        <Box
          position="fixed"
          inset={0}
          zIndex={1800}
          bg="var(--z-overlay)"
          backdropFilter="var(--z-backdrop)"
          display="flex"
          alignItems="center"
          justifyContent="center"
          data-batch-result="1"
        >
          <Box
            w="440px"
            px={6}
            py={5}
            borderRadius="18px"
            bg="var(--z-panel-bg)"
            border="1px solid var(--z-panel-border)"
            boxShadow="0 30px 80px -30px rgba(0,0,0,0.95)"
            color="var(--z-text)"
          >
            <HStack spacing={2} mb={2}>
              <AlertTriangle size={15} color="rgba(255,205,130,0.95)" />
              <Text fontSize="14px" fontWeight="semibold">
                复制结束
              </Text>
            </HStack>
            <Text fontSize="11.5px" color="var(--z-text-sub)" mb={3} lineHeight="tall">
              成功的目录已进 library，<b>卡片会在你打开首页时自动建好</b>。
              失败的项还留在队列里，可以移除或修好后重试。
            </Text>
            <Button
              size="sm"
              bg="var(--z-accent)"
              color="var(--z-on-accent)"
              _hover={{ filter: "brightness(1.1)" }}
              onClick={closeResult}
              data-batch-result-close="1"
            >
              知道了
            </Button>
          </Box>
        </Box>
      )}
    </Box>
  );
}

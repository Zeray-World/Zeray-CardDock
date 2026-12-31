// 从 src/studio/Studio.tsx 的 WorkspaceContent 拆分：计划步骤编排编辑区
import {
  Layers,
  Library,
  TimerReset,
  ArrowLeftRight,
  FolderInput,
  BarChart3,
  SlidersHorizontal,
  HardDrive,
  Globe,
  Plus,
  X,
  Play,
  ChevronUp,
  ChevronDown,
  ArrowRight,
  ArrowLeft,
  Save,
  Check,
  Search,
} from "lucide-react";

export function PlanStepsPanel(props: Record<string, any>) {
  const { byId, change, check, draft, found, plan, search, set, shift, steps } = props;
  return (
    <>
      {(plan && (
    <>
      <div className="ds-line wrap">
        {check("卡片夹（点击展开）", draft.stack, (v) => set("stack", v))}
        {!draft.stack &&
          [
            ["parallel", "同时启动"],
            ["skip", "跳过已运行的 EXE"],
            ["stop", "失败即停止"],
            ["hide", "完成后隐藏"],
            ["quiet", "暂停媒体"],
          ].map(([key, label]) =>
            key === "stop" && plan.parallel ? null : (
              <span key={key}>
                {check(label, plan[key], (v) =>
                  set("plan", { ...plan, [key]: v }),
                )}
              </span>
            ),
          )}
      </div>
      <div className="ds-cols">
        <div>
          <h4>跨分页选取</h4>
          {search()}
          <div className="ds-scroll">
            {found
              .filter((h) => !h.item.plan)
              .map((h) => (
                <button
                  key={h.item.id}
                  className="ds-member"
                  disabled={steps.some((a) => a.id === h.item.id)}
                  onClick={() =>
                    change([
                      ...steps,
                      { id: h.item.id, delay: 0, enabled: true },
                    ])
                  }
                >
                  <Plus size={15} />
                  <div>
                    {h.item.name}
                    <small>
                      {h.pageName} / {h.tabName}
                    </small>
                  </div>
                </button>
              ))}
          </div>
        </div>
        <div>
          <h4>已选 {steps.length} 项 · 启动前等待（秒）</h4>
          <div className="ds-scroll tall">
            {!steps.length && (
              <p>从左侧选择卡片，或在首页勾选后点击「创建组合」。</p>
            )}
            {steps.map((step, i) => (
              <div
                key={step.id}
                className="ds-line step"
                draggable
                onDragStart={(e) =>
                  e.dataTransfer.setData("application/x-step", String(i))
                }
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  const n = e.dataTransfer.getData("application/x-step");
                  if (n) shift(+n, i - Number(n));
                }}
              >
                {check(
                  byId.get(step.id)?.item.name || "卡片已移除",
                  step.enabled,
                  (v) =>
                    change(
                      steps.map((a, j) => (j === i ? { ...a, enabled: v } : a)),
                    ),
                )}
                {!draft.stack && (
                  <input
                    type="number"
                    min={0}
                    max={600}
                    value={step.delay}
                    onChange={(e) =>
                      change(
                        steps.map((a, j) =>
                          j === i
                            ? {
                                ...a,
                                delay: Math.min(
                                  600,
                                  Math.max(0, +e.target.value),
                                ),
                              }
                            : a,
                        ),
                      )
                    }
                  />
                )}
                <button title="上移" disabled={!i} onClick={() => shift(i, -1)}>
                  <ChevronUp size={14} />
                </button>
                <button
                  title="下移"
                  disabled={i === steps.length - 1}
                  onClick={() => shift(i, 1)}
                >
                  <ChevronDown size={14} />
                </button>
                <button
                  title="移除"
                  onClick={() => change(steps.filter((_, j) => j !== i))}
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
      <small>
        顺序模式逐项等待，同时模式从点击时分别计时。带参数的程序保留多配置启动。暂停媒体后可在首页恢复。
      </small>
    </>
  ))}
    </>
  );
}

// 从 src/studio/Studio.tsx 的 WorkspaceContent 拆分：文件库浏览与筛选面板
import {
  createId,
  normalizeLauncherData,
  isLibraryPath,
  isExecutablePath,
  removeRecentByIds,
  readRecentSync,
  type LauncherData as Data,
  type LauncherItem as Card,
} from "../../lib/launchers";
import {
  activity,
  clearStats,
  hydrate,
  options,
  saveOptions,
  studioCall,
  invoke,
  recover,
  quiet,
  today,
} from "../runtime";
import {
  caption,
  pathKey,
  spelling,
  allCards,
  indexHits,
  rankHits,
  virtual,
  editCards,
  validLink,
  matchRule,
  mappedPath,
  launchKey,
  type Step,
} from "../model";

export function LibraryPanel(props: Record<string, any>) {
  const { add, btn, cfg, close, extra, filter, filtered, goto, launch, line, mode, q, query, search, setExtra, show, update } = props;
  return (
    <>
      {((
      <>
        <div className="ds-line">
          {btn("＋ 新建组合", () => show("plan"), true)}
          {btn("本页生成组合", () => show("plan", undefined, "page"))}
          {btn("＋ 添加网址", () => show("link"))}
          {btn("关联库内文件", async () => {
            const r = await invoke("associate");
            if (!r.cancel)
              await add([
                {
                  ...r.card,
                  id: createId(),
                  copied: true,
                  addedAt: Date.now(),
                  origin: "manual",
                },
              ]);
          })}
        </div>
        {search()}
        <div className="ds-line wrap">
          {[
            "全部",
            "组合",
            "近 7 天",
            "新添加",
            "90 天未用",
            "未分类",
            "已失效",
            "大文件",
            "管理员",
            "正在运行",
          ].map((v) => (
            <button
              key={v}
              className={mode === v ? "chosen" : ""}
              onClick={() => filter(v)}
            >
              {v}
            </button>
          ))}
        </div>
        <div className="ds-line wrap">
          {btn("保存为动态分页", () => {
            const name = prompt("分页名称", q || mode);
            if (name)
              return update({ views: [...cfg.views, { name, q, mode }] });
          })}
          {cfg.views.map((v, i) => (
            <span key={i}>
              <button
                onClick={() => {
                  filter(v.mode);
                  query(v.q);
                }}
              >
                {v.name}
              </button>
              <button
                title="移除分页"
                onClick={() =>
                  update({ views: cfg.views.filter((_, j) => j !== i) })
                }
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <h4>匹配 {filtered.length} 张卡片</h4>
        {filtered.slice(0, extra.limit || 80).map((h) =>
          line(
            h.item,
            <>
              {btn("定位", () => {
                close();
                goto(h);
              })}
              {btn("编辑", () => show("edit", h.item))}
              {btn(
                "启动",
                () => {
                  close();
                  launch(h.item);
                },
                true,
              )}
            </>,
            h.pageName +
              " / " +
              h.tabName +
              " · " +
              (h.item.tags || caption(h.item)),
          ),
        )}
        {filtered.length > (extra.limit || 80) &&
          btn("加载更多", () => setExtra({ limit: (extra.limit || 80) + 80 }))}
      </>
    ))}
    </>
  );
}

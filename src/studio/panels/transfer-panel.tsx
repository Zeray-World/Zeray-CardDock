// 从 src/studio/Studio.tsx 的 WorkspaceContent 拆分：资源打包转移面板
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

export function TransferPanel(props: Record<string, any>) {
  const { big, btn, check, data, extra, fmt, folders, msg, save, selectedFolders, setExtra } = props;
  return (
    <>
      {((
      <>
        <h4>导出 ZIP</h4>
        <p>
          包含程序列表和设置。分享分页只导出当前大分页的记录，可能包含个人路径及参数。
        </p>
        <div className="ds-line wrap">
          {folders.map((k) => (
            <span key={k}>
              {check(
                k + " " + (extra.items ? fmt(extra.items[k]) : ""),
                selectedFolders.includes(k),
                (v) =>
                  setExtra({
                    ...extra,
                    folders: v
                      ? [...selectedFolders, k]
                      : selectedFolders.filter((y) => y !== k),
                  }),
              )}
            </span>
          ))}
        </div>
        <div className="ds-line wrap">
          {btn("统计占用", async () =>
            setExtra({ ...extra, ...(await invoke("space")) }),
          )}
          {btn("轻量", () => setExtra({ ...extra, folders: ["icons"] }))}
          {btn("完整", () => setExtra({ ...extra, folders }))}
          {[false, true].map((one) => (
            <span key={String(one)}>
              {btn(
                one ? "分享当前分页" : "导出所选",
                async () => {
                  const r = await invoke("export", {
                    folders: one ? [] : selectedFolders,
                    page: one ? { ...data, pages: [big] } : null,
                  });
                  if (!r.cancel) msg(r.path + " · " + fmt(r.bytes));
                },
                !one,
              )}
            </span>
          ))}
        </div>
        {extra.items && (
          <small>
            已选资源约{" "}
            {fmt(selectedFolders.reduce((n, k) => n + extra.items[k], 0))} ·
            缩略图 {fmt(extra.items.thumbnails)}
          </small>
        )}
        <h4>导入 · 仅使用可信来源</h4>
        <div className="ds-line">
          {btn("选择 ZIP 并预览", async () => {
            const r = await invoke("inspect");
            if (r.cancel) return;
            const pack = normalizeLauncherData(r.data);
            // 分享非主页分页时，完整列表的规范化会补一个空主页。合并只取包内分页。
            if (
              r.data.pages.some((p) => Array.isArray(p?.tabs)) &&
              !r.data.pages.some((p) => p?.id === "home")
            ) {
              pack.pages = pack.pages.filter((p) => p.id !== "home");
            }
            setExtra({ ...extra, pack, bytes: r.bytes });
          })}
        </div>
        {extra.pack && (
          <>
            <p>
              {extra.pack.pages.map((p) => p.name).join(" / ")} ·{" "}
              {allCards(extra.pack).length} 张 · 解包 {fmt(extra.bytes)}
              。合并只导入卡片，保留现有分页，移除导入的快捷键和自动同步。
            </p>
            <div className="ds-line">
              {btn("解包至独立目录", async () => {
                if (confirm("解压到新的迁移目录？不会覆盖当前文件。"))
                  msg((await invoke("unpack")).path);
              })}
              {btn(
                "合并为新分页",
                async () => {
                  if (
                    !confirm(
                      "确认信任这些卡片和启动参数？相同名称会附加「导入」，不会自动启动。",
                    )
                  )
                    return;
                  const d: Data = structuredClone(extra.pack),
                    ids = new Map(
                      allCards(d).map((c) => [c.id, createId("import")]),
                    );
                  for (const p of d.pages) {
                    p.id = createId("page");
                    p.name += " · 导入";
                    for (const t of p.tabs) {
                      delete t.source;
                      t.id = createId("tab");
                      for (const i of t.items) {
                        i.id = ids.get(i.id);
                        delete i.hotkey;
                        if (i.plan || i.url)
                          i.path = "carddock://launch/" + i.id;
                        if (i.plan)
                          i.plan.steps = i.plan.steps.map((x) => ({
                            ...x,
                            id: ids.get(x.id) || "missing",
                          }));
                      }
                    }
                  }
                  await save({ ...data, pages: [...data.pages, ...d.pages] });
                },
                true,
              )}
            </div>
          </>
        )}
        {extra.library?.length > 0 && (
          <>
            <h4>文件库占用 · 前 30 项</h4>
            {extra.library.map(([name, n]) => (
              <div key={name} className="ds-row">
                <span className="ds-grow">{name}</span>
                {fmt(n)}
              </div>
            ))}
          </>
        )}
      </>
    ))}
    </>
  );
}

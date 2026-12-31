// 从 src/studio/Studio.tsx 的 WorkspaceContent 拆分：失效路径修复面板
import {
  native,
  pickFolder,
  checkPathsExist,
  revealInFolder,
} from "../../lib/native-bridge";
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

export function RepairPanel(props: Record<string, any>) {
  const { browse, btn, check, choose, data, extra, msg, old, pick, picked, preview, refs, root, rows, save, setExtra, setRows } = props;
  return (
    <>
      {((
      <>
        <p>
          仅处理外部引用。先预览，再勾选确认。按名称扫描时优先列出大小相符的文件。
        </p>
        {["old", "root"].map((k, i) => (
          <div className="ds-line" key={k}>
            <input
              value={extra[k] || ""}
              placeholder={i ? "新目录，如 E:\\Tools" : "旧目录，如 D:\\Tools"}
              onChange={(e) => {
                setExtra({ ...extra, [k]: e.target.value });
                setRows([]);
                pick([]);
              }}
            />
            {i === 1 &&
              btn("浏览", async () => {
                setRows([]);
                pick([]);
                await browse(k);
              })}
          </div>
        ))}
        <div className="ds-line">
          {btn("预览路径替换", () => preview(), true, !old || !root)}
          {btn("按文件名找回失效卡片", () => preview(true), false, !root)}
        </div>
        {btn("识别盘符变化", async () => {
          const r = await invoke(
            "drives",
            refs.map((i) => i.path),
          );
          setExtra({ ...extra, drives: r.items });
          msg(
            r.items.length
              ? "根据路径存在性推荐，点击后先预览。"
              : "未检测到可替换盘符",
          );
        })}
        {extra.drives?.map((x) => (
          <button
            key={x.old + x.root}
            onClick={() => {
              setRows([]);
              pick([]);
              setExtra({ ...extra, ...x });
            }}
          >
            {x.old} → {x.root} {x.label} · {x.count} 项
          </button>
        ))}
        {check(
          "同步修复工作目录、绑定目录和忽略列表（以设置的旧目录为准）",
          extra.sync,
          (v) => setExtra({ ...extra, sync: v }),
        )}
        {rows.map((r, i) => (
          <div className="ds-row" key={r.c.id}>
            {r.value &&
              check("", picked.includes(r.c.id), () => choose(r.c.id))}
            <div className="ds-grow">
              <b>{r.c.name}</b>
              <small>{r.c.path}</small>
              {r.matches.length ? (
                <select
                  value={r.value}
                  onChange={(e) =>
                    setRows(
                      rows.map((x, j) =>
                        j === i ? { ...x, value: e.target.value } : x,
                      ),
                    )
                  }
                >
                  {r.matches.map((y) => (
                    <option key={y}>{y}</option>
                  ))}
                </select>
              ) : (
                <small>没有找到</small>
              )}
            </div>
          </div>
        ))}
        {!!rows.length && (
          <footer>
            {btn(
              "应用修改 · " + picked.length,
              async () => {
                const chosen = rows.filter(
                  (r) => picked.includes(r.c.id) && r.value,
                );
                if (
                  !chosen.length ||
                  !confirm(
                    "修改 " +
                      chosen.length +
                      " 张卡片" +
                      (extra.sync ? "，并更新所有匹配的源目录" : "") +
                      "？",
                  )
                )
                  return;
                const r = await checkPathsExist(chosen.map((x) => x.value));
                if (!r.ok || r.missing.length || r.offline?.length)
                  throw Error("文件状态已变化，请重新预览");
                const next = editCards(data, (c) => {
                  const x = chosen.find((y) => y.c.id === c.id);
                  if (!x) return c;
                  if (x.c.path !== c.path || c.locked)
                    throw Error("卡片已变更");
                  return {
                    ...c,
                    path: x.value,
                    workDir:
                      extra.sync && c.workDir
                        ? mappedPath(c.workDir, old, root)
                        : c.workDir,
                  };
                });
                if (extra.sync && old)
                  for (const p of next.pages)
                    for (const t of p.tabs)
                      if (t.source)
                        t.source = {
                          ...t.source,
                          dir: mappedPath(t.source.dir, old, root),
                          ignored: t.source.ignored?.map((y) =>
                            pathKey(mappedPath(y, old, root)),
                          ),
                        };
                await save(next);
              },
              true,
              !picked.length,
            )}
          </footer>
        )}
      </>
    ))}
    </>
  );
}

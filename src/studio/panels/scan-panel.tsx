// 从 src/studio/Studio.tsx 的 WorkspaceContent 拆分：目录扫描入库面板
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

export function ScanPanel(props: Record<string, any>) {
  const { btn, cfg, check, choose, data, dest, patch, pick, picked, rows, save, scan, search, select, setRows, shown, target, update } = props;
  return (
    <>
      {((
      <>
        <h4>分类规则 · 从上到下匹配，第一条生效</h4>
        <p>
          填写扩展名、文件名片段或路径片段，用逗号分隔。未匹配项使用默认分页。
        </p>
        {cfg.rules.map((r, i) => (
          <div className="ds-line" key={i}>
            <input
              placeholder=".exe, .lnk"
              value={r.match}
              onChange={(e) =>
                patch({
                  rules: cfg.rules.map((x, j) =>
                    j === i ? { ...x, match: e.target.value } : x,
                  ),
                })
              }
            />
            {select(r.dest, (v) =>
              patch({
                rules: cfg.rules.map((x, j) =>
                  j === i ? { ...x, dest: v } : x,
                ),
              }),
            )}
            {btn("移除", () =>
              patch({ rules: cfg.rules.filter((_, j) => j !== i) }),
            )}
          </div>
        ))}
        <div className="ds-line">
          {btn("＋ 规则", () =>
            patch({ rules: [...cfg.rules, { match: "", dest }] }),
          )}
          {btn("保存规则", () => update({ rules: cfg.rules }))}
        </div>
        <div className="ds-line">
          默认分页{select(dest, target)}
          {btn("扫描桌面", () => scan("desktop"), true)}
          {btn("发现已安装软件", () => scan("apps"))}
        </div>
        {!!rows.length && (
          <>
            {search("筛选名称或路径")}
            <div className="ds-line">
              {btn("选择筛选结果", () => pick(shown.map((r) => r.path)))}
              {btn("清空选择", () => pick([]))}
              {btn(
                "添加 " + picked.length + " 项",
                () => {
                  const next = structuredClone(data);
                  for (const row of rows.filter((r) =>
                    picked.includes(r.path),
                  )) {
                    const t = next.pages.flatMap((p) =>
                      p.tabs.filter((t) => p.id + "|" + t.id === row.dest),
                    )[0];
                    if (!t) throw Error("规则指向的分页已删除，请重新选择");
                    if (
                      !t.items.some(
                        (c) => pathKey(c.path) === pathKey(row.path),
                      )
                    )
                      t.items.push({
                        id: createId("item"),
                        name: row.name,
                        path: row.path,
                        isDir: row.isDir,
                        kind: isExecutablePath(row.path) ? "program" : "file",
                        origin: "manual",
                        addedAt: Date.now(),
                      });
                  }
                  return save(next);
                },
                true,
                !picked.length,
              )}
            </div>
            {shown.map((r) => (
              <div key={r.path} className="ds-row">
                {check(r.name, picked.includes(r.path), () => choose(r.path))}
                {select(r.dest, (v) =>
                  setRows(rows.map((y) => (y === r ? { ...r, dest: v } : y))),
                )}
              </div>
            ))}
          </>
        )}
      </>
    ))}
    </>
  );
}

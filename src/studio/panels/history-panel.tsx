// 从 src/studio/Studio.tsx 的 WorkspaceContent 拆分：删除历史记录与恢复面板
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
import { store } from "../../lib/store";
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

export function HistoryPanel(props: Record<string, any>) {
  const { add, btn, deleted, fmt, here, line, recent, redo, rows, save, targets, travel } = props;
  return (
    <>
      {((
      <>
        <div className="ds-line">
          {btn("撤销 Ctrl Z", () => travel(), true, !recent.length)}
          {btn("重做 Ctrl Y", () => travel(true), false, !redo.length)}
        </div>
        <p>
          历史恢复卡片、配置和分页。已移走的文件请在「设置 → 高级 →
          管理备份」还原。永久删除的文件无法找回。
        </p>
        <h4>回收站 · {deleted.size} 张</h4>
        {[...deleted.values()].map((h) =>
          line(
            h.item,
            btn("恢复卡片", () =>
              add(
                [h.item],
                targets.some((t) => t.key === h.pageId + "|" + h.tabId)
                  ? h.pageId + "|" + h.tabId
                  : here,
              ),
            ),
            h.pageName + " / " + h.tabName,
          ),
        )}
        <h4>磁盘快照 · 每类最近 30 份</h4>
        {rows.map((r) => (
          <div className="ds-row" key={r.name}>
            <span className="ds-grow">
              {r.name}
              <small>{fmt(r.size)}</small>
            </span>
            {btn("预览", async () => {
              const d = (await invoke("read_history", r.name)).data;
              if (r.name.startsWith("设置")) {
                if (
                  confirm(
                    "用这份快照替换设置并重新加载？共 " +
                      Object.keys(d).length +
                      " 个键。",
                  )
                ) {
                  await store.clear();
                  for (const k of Object.keys(d)) await store.set(k, d[k]);
                  await store.save();
                  location.reload();
                }
              } else {
                const next = normalizeLauncherData(d);
                if (
                  confirm(
                    "用这份快照替换当前列表？共 " +
                      next.pages.length +
                      " 个分页、" +
                      allCards(next).length +
                      " 张卡片。",
                  )
                )
                  await save(next);
              }
            })}
          </div>
        ))}
      </>
    ))}
    </>
  );
}

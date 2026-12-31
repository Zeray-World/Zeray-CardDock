// 从 src/studio/Studio.tsx 的 WorkspaceContent 拆分：使用统计面板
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

export function StatsPanel(props: Record<string, any>) {
  const { btn, check, hits, line, msg, running, stats, sum, update } = props;
  return (
    <>
      {((
      <>
        <div className="ds-line">
          {[
            ["今日启动", sum(true)],
            ["累计启动", sum()],
            ["运行中", Object.keys(running).length],
            ["全部卡片", hits.length],
          ].map(([k, v]) => (
            <div className="ds-stat" key={k}>
              <small>{k}</small>
              <strong>{v}</strong>
            </div>
          ))}
        </div>
        <div className="ds-line">
          {check("隐私模式 · 不再记录最近使用和次数", options.private, (v) =>
            update({ private: v }),
          )}
          {btn("清空记录", async () => {
            if (confirm("清空使用次数和最近使用？")) {
              removeRecentByIds(readRecentSync().map((x) => x.id));
              await clearStats();
              await store.save();
              window.dispatchEvent(new Event("studio-cleared"));
              msg("已清空");
            }
          })}
        </div>
        <h4>启动次数排行</h4>
        {stats.map(({ item: i }) =>
          line(
            i,
            <b>{activity[i.id].count} 次</b>,
            new Date(activity[i.id].last).toLocaleString(),
          ),
        )}
      </>
    ))}
    </>
  );
}

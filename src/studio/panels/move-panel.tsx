// 从 src/studio/Studio.tsx 的 WorkspaceContent 拆分：批量移动卡片目标分页面板
import { rememberDeletions } from "../../lib/sync-engine";

export function MovePanel(props: Record<string, any>) {
  const { add, btn, data, dest, here, select, selected, summary, target } = props;
  return (
    <>
      {((
      <>
        <p>移动 {selected.length} 张卡片至</p>
        {select(dest, target)}
        {btn(
          "确认移动",
          () => {
            if (selected.some((i) => i.locked)) throw Error("请先解锁");
            const next = structuredClone(data);
            for (const p of next.pages)
              for (const t of p.tabs)
                if (p.id + "|" + t.id === here) {
                  t.items = t.items.filter(
                    (i) => !selected.some((a) => a.id === i.id),
                  );
                  t.source = rememberDeletions(t.source, selected);
                }
            return add(selected, dest, next);
          },
          true,
          dest === here || !summary().length,
        )}
      </>
    ))}
    </>
  );
}

// 从 src/studio/Studio.tsx 的 WorkspaceContent 拆分：卡片夹预览与打开面板
export function StackPanel(props: Record<string, any>) {
  const { btn, byId, close, item, launch, line, show, steps } = props;
  return (
    <>
      {((
      <>
        {steps
          .filter((x) => x.enabled)
          .map((x) => byId.get(x.id)?.item)
          .filter(Boolean)
          .map((c) =>
            line(
              c,
              btn("打开", () => {
                close();
                launch(c);
              }),
            ),
          )}
        {btn("编辑卡片夹", () => show("edit", item))}
      </>
    ))}
    </>
  );
}

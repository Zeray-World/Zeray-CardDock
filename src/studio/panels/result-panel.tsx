// 从 src/studio/Studio.tsx 的 WorkspaceContent 拆分：执行结果文本面板
export function ResultPanel(props: Record<string, any>) {
  const { text } = props;
  return (
    <>
      {(<pre>{text}</pre>)}
    </>
  );
}

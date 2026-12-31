// 从 src/studio/Studio.tsx 的 WorkspaceContent 拆分：编辑/组合/链接卡片面板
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

export function EditPlanLinkPanel(props: Record<string, any>) {
  const { add, btn, check, close, dest, draft, field, fmt, item, launch, msg, page, plan, planUI, proc, select, set, submit, target } = props;
  return (
    <>
      {((
      <>
        <div className="ds-line">
          {field("名称", "name", plan ? "例如 开发工作区" : "卡片名称")}
          {!item ? (
            <label>保存到{select(dest, target)}</label>
          ) : (
            field("自定义别名", "alias", "多个词用空格分隔")
          )}
        </div>
        {(draft.url !== undefined || page === "link") &&
          field("目标地址", "url", "https://… 或 steam://run/…")}
        {planUI}
        <div className="ds-line">
          {field("标签", "tags", "工作 开发")}
          {field("全局快捷键", "hotkey", "Ctrl+Alt+1")}
          {field("悬停备注", "note")}
        </div>
        <div className="ds-line wrap">
          {check("锁定卡片", draft.locked, (v) => set("locked", v))}
          <label className="ds-inline">
            尺寸
            <select
              value={draft.span || 1}
              onChange={(e) => set("span", +e.target.value)}
            >
              <option value={1}>1 × 1</option>
              <option value={2}>2 × 1</option>
              <option value={3}>2 × 2</option>
            </select>
          </label>
          {virtual(draft) && (
            <select
              aria-label="图标"
              value={draft.icon}
              onChange={(e) => set("icon", e.target.value)}
            >
              {[
                "layers",
                "browser",
                "folder",
                "game",
                "work",
                "code",
                "music",
                "grid",
              ].map((n) => (
                <option key={n} value={"preset:" + n}>
                  {
                    {
                      layers: "叠层",
                      browser: "浏览器",
                      folder: "文件夹",
                      game: "游戏",
                      work: "工作",
                      code: "开发",
                      music: "音乐",
                      grid: "网格",
                    }[n]
                  }
                </option>
              ))}
            </select>
          )}
          {item &&
            btn("复制为新卡片", () => {
              const id = createId("item");
              return add([
                {
                  ...draft,
                  id,
                  path: virtual(draft) ? "carddock://launch/" + id : draft.path,
                  hotkey: "",
                  name: draft.name + " 副本",
                  origin: "manual",
                  addedAt: Date.now(),
                },
              ]);
            })}
          {item &&
            !plan &&
            btn("复制路径", async () => {
              await navigator.clipboard.writeText(item.url || item.path);
              msg("已复制");
            })}
          {item &&
            !virtual(item) &&
            btn("创建桌面快捷方式", async () => {
              await invoke("shortcut", item);
              msg("已在桌面创建");
            })}
        </div>
        {proc && (
          <div className="ds-line">
            <small>
              运行 {Math.floor((Date.now() / 1000 - proc.since) / 60)} 分钟 ·
              内存 {fmt(proc.memory)} · CPU 累计 {proc.cpu}s
            </small>
            {btn("切换窗口", () => invoke("focus", draft.path))}
            {btn("新实例", () => launch(draft))}
            {btn(
              "请求关闭",
              () =>
                confirm("请求程序正常关闭窗口？") &&
                invoke("close", draft.path),
            )}
          </div>
        )}
        <footer>
          {btn("取消", close)}
          {btn(
            item ? "保存更改" : plan ? "创建组合" : "添加网址",
            submit,
            true,
          )}
        </footer>
      </>
    ))}
    </>
  );
}

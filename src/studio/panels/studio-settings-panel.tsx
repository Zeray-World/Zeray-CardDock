// 从 src/studio/Studio.tsx 的 WorkspaceContent 拆分：工作台样式与规则设置面板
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

export function StudioSettingsPanel(props: Record<string, any>) {
  const { big, btn, cfg, check, patch, rows, s, show, style, styleSet, update } = props;
  return (
    <>
      {((
      <>
        <h4>系统与启动</h4>
        <div className="ds-line">
          <label>
            悬浮搜索热键
            <input
              placeholder="Alt+Space，留空停用"
              value={cfg.quick}
              onChange={(e) => patch({ quick: e.target.value })}
            />
          </label>
          <label>
            显示器
            <select
              value={cfg.monitor ?? ""}
              onChange={(e) =>
                patch({
                  monitor: e.target.value === "" ? null : +e.target.value,
                })
              }
            >
              <option value="">保持当前位置</option>
              {rows.map((n, i) => (
                <option key={i} value={i}>
                  {i + 1} · {n}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="ds-line wrap">
          {[
            ["running", "显示程序运行状态"],
            ["watch", "每 6 秒检查当前页源目录变化"],
            ["sleep", "窗口隐藏时暂停媒体"],
            ["game", "全屏游戏时暂停媒体与扫描"],
            ["edge", "鼠标靠左边缘唤出"],
            ["locked", "锁定布局"],
            ["updates", "启动时检查上游版本"],
            ["hideBar", "自动隐藏侧栏"],
          ].map(([k, l]) => (
            <span key={k}>{check(l, cfg[k], (v) => patch({ [k]: v }))}</span>
          ))}
        </div>
        <h4>「{big.name}」独立布局</h4>
        <div className="ds-line">
          <label>
            每行卡片数
            <select
              value={style.cols || 0}
              onChange={(e) => styleSet("cols", +e.target.value)}
            >
              {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                <option value={n} key={n}>
                  {n || "自动"}
                </option>
              ))}
            </select>
          </label>
          <label>
            {style.color ? "本页强调色" : "强调色 · 跟随主题"}
            <input
              type="color"
              value={style.color || s.theme.primary}
              onChange={(e) => styleSet("color", e.target.value)}
            />
          </label>
          {style.color && btn("跟随主题色", () => styleSet("color", ""))}
          <label>
            分页背景
            <input
              type="file"
              accept="image/*"
              onChange={(e) => {
                const f = e.target.files[0];
                if (f) {
                  const a = new Image();
                  a.onload = () => {
                    const canvas = document.createElement("canvas"),
                      z = Math.min(1, 1440 / a.width);
                    canvas.width = a.width * z;
                    canvas.height = a.height * z;
                    canvas
                      .getContext("2d")
                      .drawImage(a, 0, 0, canvas.width, canvas.height);
                    styleSet("image", canvas.toDataURL("image/jpeg", 0.77));
                    URL.revokeObjectURL(a.src);
                  };
                  a.src = URL.createObjectURL(f);
                }
              }}
            />
          </label>
          {btn("重置本页", () =>
            patch({ styles: { ...cfg.styles, [big.id]: {} } }),
          )}
        </div>
        <div className="ds-line wrap">
          {btn("另存布局", () => {
            const n = prompt("布局名称，例如 工作、娱乐");
            if (n) patch({ profiles: { ...cfg.profiles, [n]: cfg.styles } });
          })}
          {Object.keys(cfg.profiles).map((n) => (
            <span key={n}>
              {btn(n, () => patch({ styles: cfg.profiles[n] }))}
              {btn("×", () =>
                patch({
                  profiles: Object.fromEntries(
                    Object.entries(cfg.profiles).filter(([k]) => k !== n),
                  ),
                }),
              )}
            </span>
          ))}
        </div>
        <div className="ds-line">
          <label>
            删除记录保留时间
            <select
              value={cfg.retention ?? 30}
              onChange={(e) => patch({ retention: +e.target.value })}
            >
              <option value={7}>7 天</option>
              <option value={30}>30 天</option>
              <option value={0}>一直保留</option>
            </select>
          </label>
          <small>只管理回收站的卡片记录。不会删掉文件备份。</small>
        </div>
        <h4>搜索扩展</h4>
        <p>使用网址模板添加自定义搜索服务。仅在手动提交时打开网站。</p>
        {cfg.plugins.map((v, i) => (
          <div className="ds-line" key={i}>
            <input
              placeholder="名称"
              value={v.name}
              onChange={(e) =>
                patch({
                  plugins: cfg.plugins.map((x, j) =>
                    j === i ? { ...x, name: e.target.value } : x,
                  ),
                })
              }
            />
            <input
              value={v.url}
              placeholder="https://…?q={q}"
              onChange={(e) =>
                patch({
                  plugins: cfg.plugins.map((x, j) =>
                    j === i ? { ...x, url: e.target.value } : x,
                  ),
                })
              }
            />
            {btn("移除", () =>
              patch({ plugins: cfg.plugins.filter((_, j) => j !== i) }),
            )}
          </div>
        ))}
        <div className="ds-line">
          {btn("＋ 搜索插件", () =>
            patch({ plugins: [...cfg.plugins, { name: "", url: "" }] }),
          )}
          {btn("查看上游版本", async () => {
            const r = await invoke("update");
            show("result", undefined, r.version + "\\n" + r.notes);
          })}
        </div>
        <footer>
          {btn(
            "保存偏好设置",
            async () => {
              if (
                cfg.plugins.some(
                  (x) =>
                    !x.name ||
                    !x.url.startsWith("https://") ||
                    !x.url.includes("{q}"),
                )
              )
                throw Error("请填写名称与包含 {q} 的 HTTPS 地址");
              await update({ ...cfg, brandName: options.brandName });
              if (cfg.monitor != null) await invoke("monitor", cfg.monitor);
            },
            true,
          )}
        </footer>
      </>
    ))}
    </>
  );
}

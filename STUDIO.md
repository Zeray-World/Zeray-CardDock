# Zeray新功能预览 · CardDock Studio

基于 [Zeray-World/Zeray-CardDock](https://github.com/Zeray-World/Zeray-CardDock) 的功能预览版，沿用 GPL-3.0。当前版本为 `2.6.0`（本次预览代号「Zeray新功能预览」，2026-12-27；应用内“当前版本”由 Vite 从 `package.json` 注入，显示为 `2.6.0`）。完整变更见 `CHANGELOG.md`。

## 两条运行路线：打包版 vs 源码运行

### 1. 打包版（普通安装包 / 更新向导安装后，推荐普通用户）

- 桌面 / 开始菜单快捷方式指向安装目录的 **`Zeray-CardDock.exe`**。
- 它是 PyInstaller 打包的单文件程序（**内置 Python 3.12 运行时与依赖**：`pywebview`、`Pillow`、`psutil`、`pythonnet`/`clr`、`local_wallpapers` 等均已打进 exe），用户电脑**无需预装 Python**，也不弹旧版的「环境检测与安装 Python」界面。
- **它不是单文件独立运行**：exe 内部启动器 `zcd_launcher_entry` 会从 **exe 所在目录**导入外部 `main.py` 并调用 `main.main()`，前端页面读取同目录 `dist/`。因此 `Zeray-CardDock.exe`、`main.py`、`dist/` 必须放在一起（完整安装或完整拷贝目录即可）；单独拷走 exe 会弹「缺少主程序文件」并退出。
- 仍需要系统具备 **Microsoft Edge WebView2 运行时**（Windows 10/11 一般已预装；Python 运行时不能替代 WebView2）。涉及视频转码 / 压缩的功能仍需外部 `ffmpeg`（可选）。
- 配置与用户数据（`程序列表.json`、`设置.json`、`library/`、`icons/` 等）保存在 exe 所在目录，打包版入口不会运行 `studio_start.py` 的源码自检。

### 2. 从源码运行

Windows 10/11 x64 需要 Node.js（`安装依赖.py` 最低要求 18+，建议 20+）、pnpm、Python **3.9+**（`安装依赖.py` 最低要求 3.9，推荐 3.11+）、Microsoft Edge WebView2 与 .NET Framework 4.8。在项目根目录执行：

```sh
pnpm install
python 安装依赖.py
pnpm build

# 启动（二选一）
Start.cmd
python studio_start.py
```

- `Start.cmd`：双击启动脚本，无黑色控制台窗口；优先使用项目 `.venv` / `venv` 里的 `pythonw.exe`，否则用系统 `pythonw.exe`（找不到则用 `python.exe`）运行 `studio_start.py`；如果 `dist/` 不存在会自动执行 `pnpm install` 和 `pnpm build`。
- 启动前检查环境：运行 `python studio_start.py --check-studio`（在 `run()` 内检查 Python 包 `webview`、`clr`、`PIL`、`psutil`）。
- 必需 Python 依赖：`pywebview`、`Pillow`、`psutil`、`pythonnet`（`studio_start.py` 启动时缺一即报错退出并写 `studio-start.log`）；`安装依赖.py` 还会自动安装 `local-wallpapers`（缺失时本机工坊壁纸开关置灰，不影响主程序其它功能）。
- 用户数据（`程序列表.json`、`设置.json`、`library/`、`icons/`、`backgrounds/`、`audio/`、`backups/`、`.webview_data/`、`启动统计.json` 等）全部保存在程序目录；更新向导原位升级不会覆盖这些数据。

## 工作台功能

- 主页右上角点「工作台」按钮打开（带淡入放大入场动画）。左侧九个功能页：收藏库、组合、网址、扫描、修复、历史、统计、迁移、偏好设置。
- 从「工作台」入口进入会显示九步功能引导，可上一步、下一步、跳过或点「完成」回到收藏库；也可随时点左侧菜单直接使用。
- 工作台左侧栏底部（菜单下方）提供名称输入框，默认 `Zeray-World`，带输入防抖与保存串行化，自动保存到本地设置（`studio.v1` 的 `brandName`）。
- 主题跟随：工作台弹窗、主页「工作台 / 组合启动 / 批量移动」按钮、框选、运行状态点以及独立悬浮搜索窗口统一使用全局主题变量（`--ds-*` 写入 `:root`），实时跟随应用主题色、明暗模式和玻璃效果（液态玻璃 / 毛玻璃 / 关闭）。

## 使用要点

- 组合启动：跨页勾选卡片，设置启动顺序与延迟，保存为组合卡片；可配置按名/拼音/标签搜索与全局热键。
- 卡片管理：支持跨分页移动、标签/备注/快捷键编辑、尺寸调整、网址与 Steam 添加、路径批量修复、去重与路径体检；误删可在「历史」或回收站恢复，文件级还原依赖删除前的自动备份。
- 统计与隐私：「统计」页记录卡片启动次数与最近使用；开启「隐私模式」后不再记录；「清空记录」会同时清空 `studio.stats` 和最近使用列表。

## 测试与自测

```sh
pnpm typecheck
python -m py_compile main.py studio.py studio_start.py organizer.py reflect.py shortcuts.py thumbnails.py 安装依赖.py
python -m unittest discover -s tests -p "test_studio.py"
node --experimental-strip-types --test tests/studio.test.mjs
```

> 注意：`node --experimental-strip-types` 需要 **Node.js 22.6+**（Node 20 不支持该参数；本机 Node 24 可直接运行）。`tests/studio.test.mjs` 会直接 import `src/studio/model.ts`。

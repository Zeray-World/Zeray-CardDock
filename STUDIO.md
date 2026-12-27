# Zeray新功能预览 · CardDock Studio

基于 [Zeray-World/Zeray-CardDock](https://github.com/Zeray-World/Zeray-CardDock) 的功能预览版，沿用 GPL-3.0。完整变更见 `CHANGELOG.md`。

## 从源码运行

Windows 10/11 x64 需要 Node.js（建议 20+）、pnpm、Python 3.10+、Microsoft Edge WebView2 与 .NET Framework 4.8。在项目根目录执行：

```sh
pnpm install
python 安装依赖.py
pnpm build

# 启动（二选一）
Start.cmd
python studio_start.py
```

- `Start.cmd`：双击启动脚本，使用系统 `pythonw.exe`（找不到则用 `python.exe`）运行 `studio_start.py`；如果 `dist/` 不存在会自动执行 `pnpm install` 和 `pnpm build`。
- 启动前检查环境：运行 `python studio_start.py --check-studio`（检查 Python、pywebview、.NET、Pillow、psutil）。
- 必需 Python 依赖：`pywebview`、`Pillow`、`psutil`、`pythonnet`（`安装依赖.py` 会自动安装）。用户数据（`程序列表.json`、`设置.json`、`library/`、`icons/`、`backgrounds/`、`audio/`、`backups/`、`.webview_data/`、`启动统计.json` 等）全部保存在本目录，不会被安装包强制覆盖。

## 工作台功能

- 主页右上角点「工作台」按钮打开（带淡入放大入场动画）。左侧九个功能页：收藏库、组合、网址、扫描、修复、历史、统计、迁移、偏好设置。
- 从「工作台」入口进入会显示功能引导，可逐步预览或点「跳过引导」直接操作；也可随时点左侧菜单直接使用。
- 工作台左侧栏底部（菜单下方）提供名称输入框，默认 `Zeray-World`，可直接修改并自动保存到本地设置（`studio.v1` 的 `brandName`）。
- 主题跟随：工作台弹窗、主页「工作台 / 组合启动 / 批量移动」按钮、框选、运行状态点以及独立悬浮搜索窗口统一使用全局主题变量（`--ds-*` 写入 `:root`），实时跟随应用主题色、明暗模式和玻璃效果（液态玻璃 / 毛玻璃 / 关闭）。

## 使用要点

- 组合启动：跨页勾选卡片，设置启动顺序与延迟，保存为组合卡片；可配置按名/拼音/标签搜索与全局热键。
- 卡片管理：支持跨分页移动、标签/备注/快捷键编辑、尺寸调整、网址与 Steam 添加、路径批量修复、去重与路径体检；误删可在「历史」或回收站恢复，文件级还原依赖删除前的自动备份。
- 统计与隐私：「统计」页记录卡片启动次数与最近使用；开启「隐私模式」后不再记录；「清空记录」会同时清空 `studio.stats` 和最近使用列表。

## 测试与自测

```sh
pnpm typecheck
python -m unittest discover -s tests -p "test_studio.py"
node --experimental-strip-types --test tests/studio.test.mjs
```

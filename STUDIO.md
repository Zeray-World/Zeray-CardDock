# Zeray新功能预览 · CardDock Studio

基于 [Zeray-World/Zeray-CardDock](https://github.com/Zeray-World/Zeray-CardDock) 的功能预览版，沿用 GPL-3.0。当前版本为 `2.6.0`（本次预览代号「Zeray新功能预览」，2026-12-27；应用内“当前版本”由 Vite 从 `package.json` 注入，显示为 `2.6.0`）。完整变更见 `CHANGELOG.md`。


## 本轮预览行为

设置侧栏直接列出七个分类，已移除分类搜索框。默认分页、工作台和极简模式开关共用搜索按钮的主题样式。全局卡片搜索（Ctrl+K）仍可用。

动态背景的轮换设置始终可见。调序不改变当前播放文件，手动点选视频会关闭自动轮播。搬动程序目录后，启动校验会合并指向同一副本的路径并保留仍可用的选中视频。

本机工坊和「使用离线版 Wallpaper 壁纸（便携）」各自保存自动轮播、顺序或随机、列表顺序和切换时机。悬停卡片可用左右箭头排序。至少两段视频时，「播完切换」每播完一次就换片，「自定义秒数」按播放时间累计，10 秒视频设为 100 秒会播放 10 遍。

检测窗口使用 Windows 原生控件。源码启动失败时，弹窗会显示具体错误，完整记录见程序目录下的 `studio-start.log`。

启动检测未找到 WebView2 时，点蓝色链接即可打开微软官方下载页。网页打不开时，点下方的「进不去链接点我」。程序会联网下载在线安装器，验证微软数字签名后打开向导。请按向导提示完成安装。检测窗口显示「已安装」后，点「启动程序」。

在 Windows 上首次运行和以后每次启动都会显示运行环境检测窗口，即使所有项目都已就绪。点「启动程序」只放行本次。点「以后不再提醒」会启动并关闭提醒。在「设置 → 通用 → 启动时检测运行环境」重新开启后，每次启动都会再次显示，直到手动关闭。 命令行自检 `python studio_start.py --check-studio` 不显示窗口。

更新向导兼容全新安装。当前 Windows 用户已用相同 AppId 安装时，向导沿用原目录并保留本地数据。便携副本没有安装记录，更新前请确认所选目录并备份个人资料。

工作台导出会保留空目录，支持读取 GBK 和 UTF-16 程序列表。单独分享非主页分页时，合并预览只显示被分享的分页。

## 两条运行路线：打包版 vs 源码运行

### 1. 打包版（普通安装包 / 更新向导安装后，推荐普通用户）

- 桌面 / 开始菜单快捷方式指向安装目录的 **`Zeray-CardDock.exe`**。
- 它是 PyInstaller 打包的单文件程序（**内置 Python 3.12 运行时与依赖**：`pywebview`、`Pillow`、`psutil`、`pythonnet`/`clr`、`local_wallpapers` 等均已打进 exe），用户电脑**无需预装 Python**。运行环境检测由外部 main.py 显示。
- **它不是单文件独立运行**：exe 内部启动器 `zcd_launcher_entry` 会从 **exe 所在目录**导入外部 `main.py` 并调用 `main.main()`，前端页面读取同目录 `dist/`。因此 `Zeray-CardDock.exe`、`main.py` 及其同目录拆出的 5 个 `api_*.py` Mixin 模块（`api_window.py`、`api_backup.py`、`api_media.py`、`api_files.py`、`api_cards.py`）、`dist/` 必须放在一起（完整安装或完整拷贝目录即可）；单独拷走 exe 会弹「缺少主程序文件」并退出，只拷 `main.py` 而漏掉 `api_*.py` 也会因找不到模块而启动失败。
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
python -m py_compile main.py api_window.py api_backup.py api_media.py api_files.py api_cards.py studio.py studio_start.py organizer.py reflect.py shortcuts.py thumbnails.py 安装依赖.py
python -m unittest discover -s tests -p "test_studio.py"
node --experimental-strip-types --test tests/studio.test.mjs
```

> 注意：`node --experimental-strip-types` 需要 **Node.js 22.6+**（Node 20 不支持该参数；本机 Node 24 可直接运行）。`tests/studio.test.mjs` 会直接 import `src/studio/model.ts`。

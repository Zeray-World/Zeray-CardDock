# 更新日志（CHANGELOG）

本项目的所有重要变更都记录在这里。
格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [1.1.0] - 2026-12-13

### 修复

- **背景不能正常显示的问题**：设置里保存的背景视频 / 图片存的是「复制进程序目录时的绝对路径」，
  项目文件夹改名、搬动、或从旧版本/旧项目继承数据之后，这些路径会悬空 ——
  表现为启动后背景无声消失，只能删掉旧背景重新上传一遍。
  现在启动时会自动校验背景资源：
  - 程序 `backgrounds/` 目录里还有同名文件 → **自动接回**（自愈），无需任何手动操作；
  - 文件彻底丢失 → **自动回退预设壁纸**，不再无声黑屏。

### 优化（便携版）

- **背景资源防丢失**：复制背景图/视频时自动在 `backups/backgrounds_backup/` 留一份
  隐藏副本（文件名含内容哈希，同一文件只备一次）；启动校验发现
  `backgrounds/` 里的文件被外部程序删除时，**自动从备份还原**，背景不再需要重新上传。
- **所有数据全部收敛到程序根目录**，整个文件夹拷到哪里，数据就带到哪里：
  - WebView2 数据（localStorage / 会话）从 `%LOCALAPPDATA%\ZerayUI` 迁移到程序根 `.webview_data\`；
  - 后端日志从 `%LOCALAPPDATA%\ZerayUI\main.log` 改为程序根 `main.log`；
  - 同一台电脑放多份程序不再互相覆盖 localStorage。
- **老版本用户下载新版本可以自动替换**：首次启动会自动把老版本存在
  `%LOCALAPPDATA%\ZerayUI` 的旧数据整体迁移到程序目录（只搬一次，不覆盖新数据、
  不删除旧目录），导航顺序、侧栏标签等设置无感延续，无需手动操作。

[1.1.0]: https://github.com/keepachangelog/keepachangelog

# 更新日志（CHANGELOG）

本项目的所有重要变更都记录在这里。
格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [2.3.2] - 2026-12-20

### 新增

- **根目录新增「启动（无黑窗口）.exe」**（`启动（无黑窗口）.exe`、`启动.py`）：
  - 把 `启动.py` 打包成不弹出黑色控制台窗口的启动器，程序图标使用根目录的 `Zeray女仆装.ico`（作者个人 OC 图标）；根目录只放置这一个 exe，打包临时文件（`build/`、`*.spec`、PyInstaller 缓存等）均不进入项目目录。
  - 功能与 `启动.py` 一致：检查依赖与 `dist/`、源码比产物新时自动构建、用 pywebview 打开原生窗口，并支持原参数 `--rebuild` / `--dev` / `--debug` / `--autostart`。
  - 仍是轻量启动外壳：**需要本机已安装 Python 与 pywebview**（和直接运行 `启动.py` 的要求完全一致）。打包版会优先寻找 `.venv` / 系统 `pythonw.exe` / `pyw.exe` / `py.exe` 中能导入 `pywebview` 的解释器，再用 `pythonw` 无黑窗口运行同目录 `启动.py`；找不到 Python、缺少 `启动.py` 或启动失败时会弹出系统提示框说明原因。
  - `启动.py` 在 PyInstaller 冻结环境（`sys.frozen`）下用 **exe 所在目录**作为程序根目录，而不是临时解包目录 `_MEIxxxx`，确保能找到同目录的 `启动.py`、`main.py`、`dist/`。

### 修复

- **无控制台启动时闪出黑色 cmd 窗口**（`启动.py`、`main.py`）：以前脚本顶部无条件执行 `os.system("chcp 65001 >nul 2>&1")`，用 `pythonw` 或无黑窗口 exe 启动时没有控制台仍会弹出一下 cmd；现在仅在 `sys.stdout` 存在（有控制台）时才执行 `chcp` 与输出编码重配。`启动.py` 在无控制台时改用 `pythonw.exe` 启动 `main.py`，自动构建的子进程也加 `CREATE_NO_WINDOW` 保持无窗口。

## [2.3.1] - 2026-12-20

> 修复维护版：集中修复音频 / 背景视频联动、Wallpaper 空列表状态、问候语编辑、视频背景失败恢复、设置.json 同步、缩略图缓存清理与图标规则显示等问题。

### 修复

- **选择「MP4 自带音乐」后首页播放 / 暂停图标不随视频播放状态更新**（`src/contexts/audio-context.tsx`、`src/components/ui/main-layout.tsx`）：`registerBackgroundVideo` 以前通过 ref 绑定监听器，`MainLayout` 的 effect 早于 Provider 的 effect 执行时拿到的是初始空函数，`play` / `pause` 事件永远不触发状态同步。现在改为稳定的 `videoPlayHandler` / `videoPauseHandler`（`useCallback`，空依赖）直接 `addEventListener` / `removeEventListener`，视频播放时首页按钮正确显示暂停图标。
- **静态 / 图片背景时隐藏的 `<video>` 被误判为可播放**（`src/components/ui/main-layout.tsx`）：常驻 `<video>` 元素离开视频模式后仍留在 DOM 里，以前无条件注册给音频上下文，导致音频来源选「MP4 自带音乐」后点击播放没有反应也不提示；现在仅在 `showVideoBg` 为真时注册（依赖 `[showVideoBg, videoSrc, videoAttempt, registerBackgroundVideo]`），点击会正确提示「播放失败，没有音乐」。
- **Wallpaper Engine 壁纸列表为空 / 全部失效时启用状态残留**（`src/contexts/background-context.tsx`）：启动加载时若库不可用或校验后列表为空，强制把 `wallpaper-engine-enabled` 写回 `false` 并回退背景模式；`setWallpaperEngineItemsPersist` 清空列表时同步取消启用，避免开关卡在勾选态、背景模式停在已无壁纸的 `wallpaper`。
- **首页编辑自定义问候语时被轮播覆盖**（`src/pages/HomePage.tsx`）：初始化草稿的 effect 依赖里含有 `greetingList / greetingIndex / greetingText`，轮播定时器每切一条都会重跑 `setDraft`，把正在输入的内容覆盖成下一条问候语。现在只在进入编辑态（`isEditing` 翻转）时初始化一次草稿并聚焦。
- **视频背景连续失败后，切换背景模式再切回原视频无法恢复**（`src/components/ui/main-layout.tsx`）：重试用尽置 `videoFailed=true` 后，若切回的是同一个视频，`retainedVideo` 不变导致清理失败态的 effect 不重跑，一直停在预设壁纸兜底。现在用 `wasVideoModeRef` 记录上次模式，从非视频模式进入视频模式时重置 `videoFailed` / `videoAttempt` / 错误提示去重标记 / 重试定时器。
- **设置.json 被 localStorage 旧缓存污染 / 合法空对象被误判只读**（`src/lib/browser-mock.ts`）：`hydrateSettings` 以前只把文件里的键合并进 `memStore`，不删除旧键，用户手改 / 回滚 `设置.json` 删掉的键会被旧缓存复活并在启动保存时写回文件；同时 `{}` 因键数量为 0 落入「读不出来」的只读保护分支。现在用 `fileParsed` 标记解析成功，合法文件（含 `{}`）整体清空 `memStore` 后灌入。
- **清理缩略图缓存后已打开的卡片不重建缩略图**（`src/hooks/use-thumbnail.ts`）：`clearThumbnailMemo()` 只清模块级 Map，已挂载卡片把上次生成的 URL 存在组件 state 里，依赖没变不会重跑 effect，清空文件后回首页不重建缩略图。现在增加 `memoVersion` + `useSyncExternalStore` 订阅，清理时通知所有已挂载卡片重跑 effect 并先清旧 URL 再生成；`fetchThumb` 记录发起时版本，防止清理前发出的旧请求把过期 URL 写回缓存或误删新请求的 `inflight`。
- **图标管理规则指向 `/backgrounds/` 预设图时卡片退化为字母块**（`src/components/home/launcher-icons.tsx`）：`isImageIcon()` 不认识 `/backgrounds/` 前缀，设置页规则预览（直接 `<img src>`）正常但卡片退化成首字母色块；补充识别 `/backgrounds/`。

## [2.3.0] - 2026-12-20

### 优化与新增

- **添加音乐提速 + 批量添加文件夹**（`main.py`、`src/lib/native-bridge.ts`、`src/contexts/audio-context.tsx`、`src/pages/SettingsPage.tsx`）：
  - 新增 `pick_and_copy_audio_file`：原生选文件 + 复制合并为一次 IPC 调用（原来拆成 pick / copy 两次）；复制改用 `shutil.copyfile` 写临时文件 + 原子替换 + 字节数校验，目标同名且大小一致时直接复用；程序目录可写作一次性探针。
  - 新增 `pick_and_copy_audio_folder` / `copy_audio_folder` + 设置页「添加文件夹」按钮：递归扫描所选文件夹（跳过隐藏目录）内全部 `.mp3` 批量复制进 `audio/`，单次 IPC 完成；前端 `addTracks()` 一次合并去重并只持久化一次。完成后灵动岛提示成功添加数量、不是 MP3 未添加数量、重复/失败/文件名异常跳过数量。
- **修复点击「候选音乐」胶囊不自动播放**：已有候选音乐时，点击候选音乐即自动播放当前曲目（暂停中则续播；之前在切换来源后必须再点一次列表才会播放）。
- **离谱音乐文件名检测**（`_audio_filename_issue`）：文件名超过 80 字符、含控制/不可见/乱码字符、首尾空格或点、纯符号、大段连续符号/空格时，单首添加会拒绝并提示「文件名过于离谱，请改名后再添加」及原因；批量添加会跳过并在灵动岛列出异常文件名与原因，提醒用户改名后重试。

## [2.2.1] - 2026-12-20

### 新增

- **设置 → 音频最上方新增胶囊开关「停止播放音乐」**（`src/contexts/audio-context.tsx`、`src/pages/SettingsPage.tsx`、`src/pages/HomePage.tsx`）：
  - 开启后立即暂停候选音乐并静音壁纸视频；下方所有音频设置（音频来源胶囊、播放模式胶囊、无限循环开关、添加音乐按钮、候选音乐列表点击/删除/长按拖拽、全局音量滑块）整体置灰并 **真正不可点击**（外层容器 `pointerEvents: none` + 各项 `isDisabled` + 事件守卫），不存在「点一下下方开关就自动解除禁用」的情况，必须先取消「停止播放音乐」才能继续操作。
  - 状态持久化到 `audio-stopped`，重启保留；开启期间首页播放/上一首/下一首点击会提示「已停止播放音乐，请先到设置 → 音频取消」。

## [2.2.0] - 2026-12-20

> 新功能：全局音频系统（候选音乐 + 壁纸 MP4 自带音乐）。新增「音频」设置分页、首页播放/上一首/下一首按钮、0–200% 全局音量、顺序/随机播放、单曲无限循环与长按拖拽排序。

### 新增

- **全局音频上下文**（`src/contexts/audio-context.tsx`、`src/main.tsx`）：
  - 候选音乐列表 `{id, name, file}`（`file` 为根目录 `audio/` 内相对文件名）、当前索引、播放模式 `sequential/random`、单曲无限循环 `loop-single`、全局音量 `0–200`、音频来源 `source-mode`（`none/music/video`，候选音乐与壁纸自带音乐互斥）。
  - 候选音乐用单个 `HTMLAudioElement` 播放，路径走 `/user-audio/*`；曲目结束按播放模式切下一首（随机模式不连续重复当前），开启无限循环则重播当前曲。
  - **MP4 自带音乐**：将主界面背景 `<video>` 注册到音频上下文（`registerBackgroundVideo`），只有来源选 `video` 时取消静音并套用增益；选 `music` 时暂停并静音 `<video>`，不会同时出声；静态背景没有视频时点击播放提示没有自带音乐。
  - **0–200% 音量**：`AudioContext` + `GainNode` 统一接管候选 `<audio>` 与背景 `<video>` 的增益（100%→1.0，200%→2.0），首次用户交互时恢复 AudioContext；上限可能失真已在界面注明。
  - 持久化设置键：`audio-tracks`、`audio-current-index`、`audio-play-mode`、`audio-loop-single`、`audio-volume`、`audio-source-mode`，重启后保留列表顺序、播放模式、无限循环、音量与来源；启动时经 `validate_audio_tracks` 校验并剔除失效文件。
- **后端音频存储**（`main.py`、`src/lib/native-bridge.ts`）：
  - 新增 `audio/` 目录与只读路由 `/user-audio/*`（复用 Range 发送）；`pick_audio_file()` 选择 MP3；`copy_audio_asset()` 原子复制 MP3 到 `audio/`（ASCII+哈希命名），先探测程序目录是否可写并给出明确中文错误；`delete_audio_asset()` 仅允许删除 `audio/` 内文件；`validate_audio_tracks()` 启动自愈。
- **设置 → 音频分页**（`src/pages/SettingsPage.tsx`）：侧栏顺序改为 通用 / 外观 / 高级 / 批量 / **音频** / 关于。顶部胶囊按钮选择「候选音乐 / MP4 自带音乐」二选一；顺序 / 随机胶囊；无限循环开关（开启时提示「选择了无限循环」）；候选音乐常驻列表 + 添加音乐（复制到根目录 `audio/`）+ 删除；长按约 320ms 后拖动调整顺序（Pointer Events 自实现）；最下方胶囊为 0–200% 全局音乐音量滑块。
- **首页音频控制**（`src/pages/HomePage.tsx`）：左上角「一键提权」右侧常驻播放小按钮；没有候选音乐时点击播放提示「播放失败，没有音乐」；有候选音乐且来源不是 MP4 时左右各显示上一首 / 下一首；选择 MP4 自带音乐后隐藏上一首 / 下一首。

## [2.1.0] - 2026-12-20

> 新功能：设置 → 外观新增「本机 Wallpaper Engine 壁纸」，直接扫描并复用本机 Wallpaper Engine 工坊里的视频壁纸，支持轮换与顺序 / 随机轮换规则。

### 特别说明：使用作者自发布库

本功能调用的 **`local-wallpapers`** 库是作者 Zeray 自己开发并发布的 Python 库（MIT，当前 v0.1.2），用于一次调用扫描本机已存在的壁纸（当前功能只用到其中的 Wallpaper Engine 工坊来源）：

- **项目地址**：https://github.com/Zeray-World/local-wallpapers-lib
- **下载安装命令**：`pip install local-wallpapers`（导入名 `local_wallpapers`；`安装依赖.py` 已加入自动安装与自检）
- 未安装该库时主程序照常运行；点击扫描会提示安装命令，不影响其它功能。

### 新增

- **本机 Wallpaper Engine 壁纸**（`main.py`、`src/contexts/background-context.tsx`、`src/components/ui/main-layout.tsx`、`src/pages/SettingsPage.tsx`、`src/lib/native-bridge.ts`）：
  - 设置 → 外观最底部新增一个与其他项样式一致的整行圆角开关「启用本机 Wallpaper Engine 壁纸」（默认关闭），只有开启后才展开下方内容。
  - 开启后提供「扫描本机壁纸」按钮：后端懒加载 `local_wallpapers`，只用 `WallpaperOptions(include_workshop=True)` 扫描 Steam 工坊 `431960` 条目，筛选出可直接播放的视频壁纸（`.mp4` / `.webm`）；场景 / 网页类条目库里返回的是预览图，无法直接作为动态视频背景，会被跳过并提示数量。
  - 扫描结果以卡片列表展示（悬停预览），点击卡片即设为当前背景并停用自动轮播；支持自动轮播（沿用 `carousel-enabled`，每 10 秒）与轮换规则「顺序轮换 / 随机轮换」（沿用 `dynamic-video-rotate-mode`），在全部可用工坊壁纸间切换，与现有预设 / 图片 / 动态视频壁纸的交互保持一致。
  - 底部只保留「启用本机 Wallpaper Engine 壁纸」勾选框，扫描按钮 / 壁纸列表 / 自动轮播 / 轮换规则改为常驻显示（不再需要先勾选才展开）。勾选后直接开始播放里面的工坊壁纸：若还没选过卡片则默认播放第 1 个；自动轮播关闭时单视频无限循环，开启后才按下方轮换规则切换；取消勾选时停用并回到纯色底。
  - **与自定义背景互斥（两个开关始终可点击）**：启用其中一个会自动把另一个取消勾选（开关变回灰色未勾选状态），不会禁用点击；例如正开着自定义背景时直接勾选 Wallpaper Engine 壁纸，上方自定义背景会自动取消勾选并切到工坊壁纸，反之亦然。
  - **修复从动态背景切到 Wallpaper 壁纸再关闭后，启用自定义背景跳回「图片背景」**：新增 `last-custom-bg-mode` 记住上一次使用的自定义背景模式（预设 / 图片 / 动态 / 时间变换），重新启用自定义背景时恢复上次模式而不是固定跳图片背景。
  - 修复外观页内容区在扫描出大量工坊壁纸（如 24 个）后横向溢出、界面像被撑到屏幕外的问题：Flex 内容区补 `minW={0}`，壁纸卡片行限制宽度并横向滚动。
  - 工坊壁纸**只读复用原文件**，不复制、不修改 Wallpaper Engine 文件；新增 `/workshop-wallpapers?path=...` 本地只读路由，严格校验目标必须位于 Steam 工坊 `steamapps/workshop/content/431960` 目录内且为视频文件，防目录穿越。
  - 新增持久化设置键 `wallpaper-engine-enabled` / `wallpaper-engine-items` / `wallpaper-engine-active-index`；启动时通过 `validate_wallpaper_engine_items` 校验并剔除已取消订阅 / 失效的壁纸条目，全部失效或功能关闭时自动回退预设壁纸，不黑屏。
  - 容错：库未安装 → 返回安装提示；没 Steam / 没 Wallpaper Engine / 工坊为空 / 只有场景类壁纸 → 友好提示；视频加载失败复用现有自动重试与预设壁纸兜底逻辑。
  - **启动时快速探测 `local-wallpapers`**（`main.py` 的 `check_local_wallpapers` + `background-context.tsx`）：有些用户让 AI 直接构建、没跑 `安装依赖.py`；探测到动态导入失败时，底部「启用本机 Wallpaper Engine 壁纸」开关直接置灰禁用（扫描按钮同步禁用），上方显示红字「没有安装 local_wallpapers，请运行 安装依赖.py」，不影响主程序其它功能；已保存的 Wallpaper 背景模式会自动回退，不黑屏。
- **`安装依赖.py` 加入 `local-wallpapers`**：自动检测、安装、自检与手动安装命令同步更新。

## [2.0.2] - 2026-12-20

> 修复维护版：解决启动后进入外观页下滑黑屏 / 背景视频误报「播放不了」的问题。

### 修复

- **启动后点开外观页向下滚动直接黑屏、弹出「背景视频播放不了」，只能重启恢复**（`main.py`、`src/components/ui/main-layout.tsx`）：根因不是自动轮播或 HEVC 编码（背景视频是 `avc1` H.264，且只有 1 个视频时轮播定时器未启动），而是 WebView2 的 `gpu-process` 在 NVIDIA 驱动（`nvgpucomp64.dll` / `nvldumdx`）与 ANGLE D3D11 `CreatePixelShader` 上崩溃，合成器黑屏的同时 `<video>` 解码链路断开触发 `onError`，`videoFailed` 置位后 body 退回深色底色；Crashpad 在 18:32:10/11 留有对应崩溃转储。现在 `main.py` 启动 WebView2 前通过 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` 追加 `--disable-gpu` 走软件合成，避开该驱动崩溃点（动态视频背景不会因此停用）。
- **背景视频加载 / 解码失败后永久停在黑底**（`src/components/ui/main-layout.tsx`）：失败时先延迟 1.2 秒重建 `<video>` 自动重试（最多 2 次），连续失败才置 `videoFailed` 并临时显示预设壁纸兜底（不改动用户的背景设置）；提示文案改为「背景视频播放异常」，不再误报为编码不支持。
- **外观页动态视频缩略图与主背景同时解码同一视频**（`src/pages/SettingsPage.tsx`）：移除缩略图自动播放，改为仅鼠标悬停时播放、移出即暂停，降低解码器 / GPU 占用。

## [2.0.1] - 2026-12-19

> 修复维护版：修掉 2.0.0 反馈的问题，并给视频壁纸补上多视频与轮换。

### 新增

- **视频壁纸支持多个视频 + 顺序 / 随机轮换**（`src/contexts/background-context.tsx`、`src/pages/SettingsPage.tsx`）：和图片背景一样最多可放 4 个视频壁纸，点缩略图切换当前视频、右上角 × 移除（同步删除副本）；新增 `dynamic-bg-videos` / `active-dynamic-video-index` / `dynamic-video-rotate-mode` 三个设置键（旧单视频 `dynamic-bg-video` 自动迁移并继续同步为当前视频）；支持自动轮播（沿用 `carousel-enabled`，每 10 秒切换）与轮换规则「顺序轮换 / 随机轮换」两种，随机模式不会连续重复当前视频；手动点选视频会像图片一样停用自动轮播。

### 修复

- **体检清理 / 单卡删除在等待落盘期间被自动刷新改过的数据会被旧快照覆盖**（`src/pages/HomePage.tsx`）：`applyHealthCleanup` 和 `deleteItemWithBackup` 仍以渲染时的闭包 `data` 为基底展开新数据；全量体检检查几千个路径、或删除等待写盘的间隙里自动刷新可能已经写完新卡片 / 删除记忆，再按旧快照 persist 就会把那次刷新结果整个覆盖掉。现在统一改用 `dataRef.current` 为基底，清理孤儿图标的基线也改用操作前的最新快照。
- **同一副本被多个槽位 / 时间变换分组共用时，移除其中一个会误删共用文件**（`src/pages/SettingsPage.tsx`、`src/contexts/background-context.tsx`）：自定义图片可以重复添加同一张、动态视频同一源文件转码后的副本路径也完全相同；以前移除槽位时无条件 `deleteBackgroundAsset`，其余仍引用该路径的图片 / 时间变换视频直接破图或失效。现在移除前检查是否还被其它槽位或时间变换分组引用，仍被引用则保留文件；同时「添加视频」先去重再判上限，避免列表满时重复上传被误判失败而删掉共用副本。
- **HEVC/H.265（抖音下载）视频设为壁纸后一片空白、静默失败**（`main.py`、`src/components/ui/main-layout.tsx`、`src/pages/SettingsPage.tsx`、`src/lib/native-bridge.ts`）：导入背景视频时读取 MP4 视频轨编码，遇到 `hvc1/hev1` 自动用 ffmpeg 转成 H.264/AAC 的 MP4（`_h264.mp4`）再入库，没有 ffmpeg 或转码失败返回明确中文原因；前端 `<video>` 触发 `onError` 时置失败态、停止催播并弹出「背景视频播放不了」提示，不再只打 `console.error`。
- **修改「标题用户名」后首页问候语仍显示旧名字**（`src/pages/HomePage.tsx`）：旧逻辑用带 `Math.random()` 的默认问候做相等比较，永远判定为不相等而保留旧文案；改为按是否没有自定义问候语列表判断，直接重新生成。
- **悬浮滚动条滑块悬停时跳回旧位置**（`src/components/ui/floating-scrollbar.tsx`）：滚动时位移只写 DOM 和 ref，JSX 不再从可能过期的 state 回写 `transform`。

## [2.0.0] - 2026-12-19

### 写在前面

这次其实没有特别大的更新。只是回头一看，这段时间陆陆续续改了这么多东西、修了这么多 Bug，
也补了不少新功能，攒在一起已经不像一个小版本了。再加上感觉后面估计也不会再有很大的更新了
——这个项目的上限没有那么大，所以它更配得上 2.0 这个版本号。2.0 之后以稳定和维护为主，
不再追求功能堆叠。

### 2.0 包含什么（1.1.x 累积更新概览）

- **主页与分页**：大 / 小分页、问候语轮播、一键提权、收藏与最近使用、极简模式、拖拽排序、全局搜索。
- **添加与导入**：引用 / 复制双模式、文件夹导入（选入口 / 批量队列）、目录自动刷新同步、重定向、体检。
- **图标与外观**：自定义大图标 / 角标、缩略图缓存、主题色、液态玻璃 / 毛玻璃 / 纯色、字体导入、
  自定义背景（预设 / 图片 / 视频 / 时间变换）。
- **桌面与系统**：无边框窗口、跟随主题的托盘菜单与退出确认弹窗、程序图标自定义、开机自启、
  数据只读保护、备份压缩与还原。
- **关于与反馈**：项目作者与项目链接、版本对比、启动次数统计与求 Star 弹窗。

### 新增

- **全局热键管理（设置 → 高级）**：可给「唤出 / 隐藏主窗口」绑定全局组合键，每个组合最多 3 个键（含修饰键、至少一个修饰键 + 一个主键）；支持同时绑定多个组合键防止某个被系统或其他软件吞掉（一般推荐只绑 1 个）。后端用独立线程 `RegisterHotKey` 注册并逐个反馈占用状态，绑定列表存 `设置.json` 的 `zerayui_global_hotkeys`，启动时自动恢复。

### 修复

- **时间变换没有可用视频时，首页标题仍按残留隐藏视频取色**（`src/hooks/use-adaptive-text-color.ts`、`src/components/ui/main-layout.tsx`）：视频模式现在要求时间变换确实存在完整分组；采样只取真正显示中的 `<video>`（跳过 `visibility: hidden` 的常驻缓存元素），没有可见视频时清空亮度回退主题底色；`retainedVideo` 在时间变换无可用视频时同步清空。
- **在其它背景模式停留跨过时间段后再切进时间变换，首帧用过期时间选旧视频并白等 1.5 秒淡出**（`src/components/ui/main-layout.tsx`）：`timeNow` 时钟改为无论当前哪种背景模式都持续按边界校准，切进时间变换时第一时间就选中正确时段视频，直接播放不再先闪旧视频 / 等淡出。
- **设置页「当前生效：xx（xx时段）」的时段文案不随时间更新**（`src/pages/SettingsPage.tsx`）：新增按时间段边界刷新（最长 30 秒兜底）的时钟状态，开着设置页跨过边界后文案自动跟上。
- **自定义图片背景的首页标题不会按图片实际明暗取色**（`src/hooks/use-adaptive-text-color.ts`）：自定义壁纸存的是本地绝对路径，以前直接塞给 `<img src>` 采样必然失败，于是永远按主题亮度回退（浅色主题 + 深色壁纸时标题变黑字看不清）。现在统一经 `backgroundAssetUrl` 转成 `/user-backgrounds/*` URL 再采样。
- **重定向整目录卡时，仍被别的卡片引用的副本目录会被整份移进备份**（`src/pages/HomePage.tsx`）：收尾统一改用 `planLibraryRemoval` 判断引用（同时认目录内文件、整目录卡与 `containerPath`），被引用时保留不移动。
- **缩略图 COM 失败路径把 GDI 位图句柄当 COM 对象释放**（`thumbnails.py`）：`GetObjectW` 失败时会拿 `HBITMAP` 调 `IUnknown::Release`，造成非法指针访问（进程闪退）且位图句柄泄漏；改为 `DeleteObject` 释放。

- **批量复制完成后界面永久卡在遮罩上、结果面板打不开**（`src/pages/BatchPage.tsx`）：
  `busy` 以前用 `running !== null` 判断，复制结束后 `running` 仍是数组，遮罩永不消失，
  而结果面板条件 `!busy && running !== null` 恒假。现在引入 `phase = idle / copying / done`，
  结束后进入结果面板、点「知道了」回到页面。
- **批量队列超过 100 项时提示「队列已清空」**（`src/pages/BatchPage.tsx`）：
  第 101+ 项保持 `pending` 并留在队列中，但 toast 固定写「全部复制完成 / 队列已清空」；
  现在按实际 `pending` 数量提示还有多少项没开始，状态用 warning。
- **「一键提权」后旧窗口不关闭，造成双实例 / 占端口 / 设置丢失**（`main.py`）：
  `restart_as_admin` 未设 `_exit_confirmed`，`destroy()` 触发 `FormClosing` 后被
  `on_window_closing` 拦下（ask 弹确认框、minimize 藏进已被销毁托盘的隐形窗口）。
  现在销毁前先放行关闭事件。
- **文件夹卡等内置大图标退化成首字母色块**（`src/components/home/program-card.tsx`）：
  卡片渲染只认 `isImageIcon`，`preset:folder` 等预设图标落入 `LetterTile`。
  现在预设图标走 `LauncherIconView`，网格 / 极简模式都能正常显示文件夹图标。
- **编辑卡片改路径后刷新冒出旧文件重复卡、旧副本变孤儿**（`src/pages/HomePage.tsx`）：
  `submitProgram` 的 `pathChanged` 分支补上 `addIgnored` 记录旧路径，并用
  `planLibraryRemoval` 把不再被引用的旧副本按统一口径移入备份；同时重新读取最新快照，
  避免 `getPathInfo` 的等待期间覆盖自动刷新结果。
- **编辑程序卡换 exe 仍显示旧程序图标**（`src/pages/HomePage.tsx`）：
  路径变化时若图标不是用户本次修改 / 已锁定图标，会重新从新 exe / lnk 抽取；抽不到就清空，
  不再沿用旧程序图标。
- **设置页问候语只读 localStorage，编辑会覆盖 设置.json 里的原配置**
  （`src/pages/SettingsPage.tsx`）：进入设置页时从 store 加载权威问候语列表 / 间隔 / 模式。
- **默认启动页面忽略 设置.json**（`src/App.tsx`）：启动跳转改为优先读取 store 的
  `nexbox_startup_page`，localStorage 只做镜像回填。
- **背景资源校验失败时清空自定义壁纸并覆盖配置**
  （`src/contexts/background-context.tsx`）：`effectiveImages` 先用保存值初始化，
  校验失败 / 无后端时保留原列表继续使用。
- **移除背景资源后隐藏备份残留，且可能被自动复活**（`main.py`）：
  `delete_background_asset` 同步删除 `backups/backgrounds_backup/` 下同名副本。
- **背景上传成功提示显示哈希磁盘名**（`main.py`）：`copy_background_asset` 返回原文件名。
- **复制模式导入进度卡在 100% / 取消后显示假「已取消」**
  （`src/hooks/use-add-progress.ts`、`src/pages/HomePage.tsx`）：
  进入复制阶段归零进度并隐藏取消按钮；`finish(ok=true)` 优先显示完成，不再被残留的取消标记覆盖。
- **单文件复制进度永远 0%**（`main.py`）：`_copy_atomic` 支持分块进度回调，
  `copy_program_to_library` 实时累计 `done_bytes` 并在结束写满 100%。
- **重定向弹窗可绕过库内 / 磁盘空间校验**（`src/components/home/redirect-modal.tsx`）：
  选文件 / 选目录与探测开始时清空旧 `info/space`，`canNext` 增加 `!checking`。
- **批量缩略图重复路径互相覆盖**（`main.py`）：`make_thumbnails_batch` 改为绝对路径对应
  原始路径列表，回填每一个原路径的结果。
- **7z（py7zr）备份静默丢失空子目录**（`main.py`）：新增 `_walk_empty_dirs`，显式写入空目录条目。
- **手机照片缩略图方向错误**（`thumbnails.py`）：Pillow 快路先 `ImageOps.exif_transpose`。
- **3 位十六进制颜色输入打断 6 位输入**
  （`src/components/special/custom-color-picker.tsx`）：
  输入框只在完整 6 位时提交，3 位与非法值在失焦时归一化 / 还原。
- **冷启动只读保护在后端超时 / 方法缺失时失效**（`src/lib/native-bridge.ts`）：
  `dataStatus` 改为拿不到后端返回 `null`，`statusKnown` 不再被兜底对象误置为 true。
- **开机自启写注册表失败被误判为环境不支持**（`src/pages/SettingsPage.tsx`）：
  只有后端不可用才禁用开关；后端返回 `ok:false` 时展示真实原因且允许重试。
- **备份 delete-page 还原提示错误、列表显示英文键**（`src/pages/AdvancedPage.tsx`、
  `src/components/home/launcher-tools.tsx`）：补齐 `delete-page` 分支与中文标签。
- **删除非当前分页后重启打开错误标签**（`src/pages/HomePage.tsx`）：
  删除非当前小分页 / 大分页时保留当前停留的 `lastTabId`。
- **界面原样显示 Markdown 符号**（`import-folder-modal.tsx`、`BatchPage.tsx`、
  `AdvancedPage.tsx`、`entry-picker-modal.tsx`）：把 `**` 与反引号改为正常 JSX 文本 / `<b>`。
- **`安装依赖.py --check` 实际会安装依赖并构建**：`check_frontend` 增加 `check_only`，
  `--check` 只报告缺失项，不执行安装 / 构建。

## [1.1.10] - 2026-12-18

### 修复

- **启动时前端抢跑，回落到 localStorage 里的旧测试卡片**（`src/lib/native-bridge.ts`、
  `src/lib/launchers.ts`，用户实测发现）：
  pywebview 在 WebView2 里要等页面加载完成（`NavigationCompleted`）后才起线程注入
  `window.pywebview`；第二次启动资源走缓存、前端脚本执行更早，`getApiReady()` 看到
  `window.pywebview` 尚未出现就直接当成「浏览器调试」返回 null，`load_app_data` 立刻
  返回空 → `loadLaunchers()` 回落到 localStorage 镜像（历史测试留下的 4 张垃圾卡：
  `b` / `inner` / `demo_app`），界面突然出现一堆与当前文件无关的卡片。
  更危险的是此时 `healthy` 仍为 true，用户随便切标签或收藏一下就会把这堆旧卡片
  整份写回真实的 `程序列表.json`。
  现在检测 WebView2 宿主（`window.chrome.webview`，它在页面脚本执行前就存在），
  只要在桌面外壳里就等待 `pywebviewready` / api 方法注入（最长 5 秒），不再提前
  回退；纯浏览器调试（没有 WebView2 宿主）仍立即返回 null，行为不变。
- **桌面端读取数据失败时误把旧 localStorage 缓存当健康数据并允许写盘**
  （`src/lib/launchers.ts`、`src/lib/browser-mock.ts`）：
  即使桥接真的超时/失败，只要文件存在（或健康状态都问不到），也进入只读保护，
  不再把旧镜像/旧设置缓存当成「首次迁移」覆盖 `程序列表.json` / `设置.json`。
- **localStorage 镜像长期不刷新**（`src/lib/launchers.ts`）：
  读到权威 `程序列表.json` 后同步刷新镜像，历史残留的旧测试卡片不再留在本地存储里。

## [1.1.9] - 2026-12-18

### 修复

- **复制模式导入中途取消会落盘未复制的卡片**（`src/lib/import-engine.ts`）：
  建卡阶段（还没开始复制）点取消时，以前跳过复制阶段却照样把已建的卡片返回
  `ok=true`，path 仍指向源目录、copied 未置位，界面还提示「已复制进程序目录（原目录
  可以删了）」。用户照提示删掉源目录后卡片全部失效，library 里没有副本。
  现在复制模式在建卡阶段取消 = 直接返回「已取消、0 张卡」，一张也不落盘；
  进入复制阶段后也不再中途取消（文件已真拷进 library，中途停会留下孤儿副本）。
- **重定向引用型自动卡片后旧文件刷新复活**（`src/pages/HomePage.tsx` `applyRedirect`）：
  非复制卡重定向到另一个文件时走的是短路分支，以前漏了把旧路径记进
  该分页 `source.ignored`，下次刷新发现旧文件仍在源目录又没有卡片 → 补出一张重复的
  旧文件卡。现在与实际复制分支（`finishRedirect`）口径一致，重定向时同步记删除记忆。
- **编辑卡片改路径后派生字段不同步**（`src/pages/HomePage.tsx` `submitProgram`）：
  以前只覆盖 path/name/kind。现在路径变化时按探测结果重算 isDir / kind / icon，
  并清掉 copied / originalPath / containerPath：
  - 文件夹卡改指向 exe 后：isDir 清空、图标不再用内置文件夹、点一下真正启动程序
    （以前 isDir 仍为 true → 打开所在文件夹）；
  - 已复制卡改指向库外文件后：copied 清空，菜单恢复「复制进程序目录」，删卡不再
    遗留旧的 library 孤儿副本；
  - containerPath 不再指着旧副本根目录。
- **失效快捷方式卡刷新时体积取错**（`main.py` `path_stats`）：
  `.lnk` 目标已不存在时不再退回原 lnk 文件自身做 stat（会得到 exists=True + 约 1KB
  体积，与 `paths_exist` 判失效矛盾、误导按大小排序）；展开失败统一按不存在返回。
- **失效快捷方式卡的路径探测结果矛盾**（`main.py` `path_info`，实测发现）：
  展开失败（目标被删/移动，或 lnk 本身无效）时以前把原 lnk 当目标返回
  `exists=True` + 约 1KB，和 `paths_exist` / `path_stats` 判「不存在」相反，
  重定向弹窗还会放行一个打不开的死链做目标。现在统一按 `exists=False`、
  `bytes=0` 返回，并带上 `linkMessage` 说明原因。

## [1.1.8] - 2026-12-17

### 修复

- **library 为 junction 时的复制保护**（`main.py` `copy_folder_to_library`）：
  以前只比较 `resolve()` 后的路径，junction 指向别的盘时 `library` 解析到程序目录外，
  「复制程序根目录 / 上级目录」会绕过拦截，copytree 跟随 junction 把副本递归拷进自己。
  现在同时按字面路径和 resolve 路径判断，正确拒绝并提示。
- **library 为 junction 时入口相对路径丢失**（`main.py` `copy_folder_to_library`）：
  入口文件用 `resolve()` 后的路径算 `_rel_to_app` 恒为空串，卡片退化成打不开的目录卡。
  改为用字面路径计算 `rel` / `path`，junction 场景也能得到 `library\<目录>\<入口>`。
- **library 为 junction 时备份还原位置错误**（`main.py` `backup_path`）：
  `restoreRel` 改用字面路径计算；嵌套路径（如 `library\游戏\bin\game.exe`）备份后
  还原回原位，不再被扔回 `library` 根目录。
- **刷新收尾覆盖最新 source**（`HomePage.tsx`）：刷新期间分页被改过时，以前把 `source`
  整体换成刷新开始时的旧快照，会丢掉期间写入的 `ignored` 删除记忆甚至回滚换源；
  现在只把 `lastSyncAt` 更新到最新 `source` 上。
- **导入收尾覆盖最新 source**（`HomePage.tsx` `handleImportConfirm`）：长耗时导入结束后
  不再用导入开始时的 `activeTab.source` 旧快照覆盖最新 `tab.source`，而是以 `patchTab`
  回调里的最新 `source` 为基底计算 ignored / 换源。
- **写盘失败回滚内存**（`HomePage.tsx`）：`persist()` 先乐观 `setData(next)`，失败时不回滚，
  导致删卡 / 批量删 / 编辑 / 重定向 / 复制进库 / 体检清理失败后界面已变但提示「没有改动」，
  下次成功写盘还会把失败操作静默提交。现在这些分支在 `saved.ok === false` 时恢复失败前快照
  （与「删除分页」原有回滚保持一致）。
- **重定向到库内路径**（`redirect-modal.tsx`）：`inLibrary` 时明确提示不支持并禁用「下一步」，
  避免复制型卡片又复制出一份 `(2)` 副本、非复制卡写入绝对路径后脱离库管理。
- **重定向显示名被探测覆盖**（`redirect-modal.tsx`）：异步探测返回时改用函数式
  `setName(prev => ...)`，不会把用户在探测期间手动填写的显示名覆盖回文件名。

### 验证

- `tsc -p tsconfig.json --noEmit` 0 错误、`python -m py_compile` 通过、`pnpm build` 成功。
- junction 场景脚本（临时 `mklink /J` 构造 `app\library -> real_lib`）验证：
  复制程序目录 / 上级目录被拒绝；复制目录选入口后 `entry.rel = library\srcproj\bin\run.bat`
  且文件存在；zip 备份后 `restoreRel` 保留嵌套路径并成功还原到原位置。
- 已知但未修（非严重）：快捷方式展开缓存对「首次解析时目标不存在」的负结果按 lnk mtime 缓存，
  目标恢复后需重启程序才重新识别；问候语轮播在编辑草稿时可能重置草稿。

## [1.1.7] - 2026-12-17

### 修复

- **设置页与常驻首页的数据同步**：在「设置 → 高级」里补全图标或清理缩略图缓存后，
  设置页改写的程序列表会立即同步到常驻内存的首页（`LAUNCHER_DATA_RELOAD`），
  首页不再用旧快照把刚保存的数据覆盖回去。
- **待添加 / 导入卡片不再静默丢失**：`patchTab()` 找不到目标分页或标签时返回 `null`
  而不是原对象；添加、导入确认、提交编辑与待建卡片队列都会明确提示失败，
  不再出现「点了没反应、卡片没了」。
- **重定向弹窗校验修正**：
  - 目标形态以探测结果为准：指向目录的卡不再按旧 `isDir` 误判为文件；
    非复制卡选目录进库前也会检查磁盘空间并拦截不足的情况；
  - 探测与空间检查带序号，连续修改输入时旧请求的结果不会覆盖新输入；
  - 更换路径时重置 `isDir` / 空间 / 路径信息，避免残留上一次的结论。
- **重定向 / 收尾按卡片 id 重新定位归属**：落盘前用 `findItemOwner(latest, item.id)`
  重新查找卡片所在的页 / 标签；弹窗打开期间卡片被移动或删除时不再写错卡或误报成功。
- **压缩备份还原不再跳过 `backup.json`**：解压后的临时目录里没有元数据文件，
  扫描还原内容时只在非压缩备份中跳过 `backup.json`；原文件 / 目录本身叫 `backup.json`
  时可以正常还原，不再出现「备份里没有内容」或还原失败。
- **公告留空保存恢复默认**：把公告内容清空后点「保存」会调用 `resetNotice()` 重新读取
  `公告.txt`，不会停在空白公告。
- **失效路径集合及时重算**：备份还原后广播 `LAUNCHER_PATHS_CHANGED`，首页在窗口重新聚焦、
  页面可见性变化以及点击失效卡片时重新检测路径；文件恢复后卡片不再继续描红 / 被拦截。
  打开失效卡片前会先复测并清除已恢复的路径。
- **打包版一键提权入口修正**：`restart_as_admin()` 在 `sys.frozen` 为真时直接用
  `runas` 启动 `sys.executable`（不再拼接不存在的 `main.py` 参数），源码版保持原行为。

### 验证

- `tsc -p tsconfig.json --noEmit` 0 错误、`python -m py_compile main.py` 通过、`pnpm build` 成功。
- 真实窗口全功能实测（UIA + WebView2 CDP）：主页 / 系统维护 / 小玩意 / 设置（通用 / 外观 /
  高级 / 批量 / 关于）、添加程序 / 文件夹 / 导入目录（引用与复制）、目录刷新同步、
  收藏、编辑 / 重命名、重定向、移动到其它分页、极简模式、搜索、体检（重复卡片 / 失效路径）、
  删除分页、7z 压缩备份与还原、公告空值恢复、程序图标设置与恢复、主题 / 玻璃 / 果冻 / 背景切换、
  关闭行为与退出确认等；页面重载控制台无错误 / 警告，背景视频正常播放。
- 后端脚本回归：目录扫描 / 对比、入口候选、复制 / 删除程序与文件、批量复制、磁盘空间、
  zip / 7z / 普通备份与还原（含名为 `backup.json` 的文件和目录）、路径信息 / 统计 /
  缩略图缓存统计等均通过。

## [1.1.6] - 2026-12-17

### 新增

- **关于页：项目作者与项目链接**：设置 → 关于新增「项目作者：Zeray」和蓝色可点击的
  项目链接 `https://github.com/Zeray-World/Zeray-CardDock`，点击用系统默认浏览器打开
  （后端 `open_url`，仅允许 http/https）。
- **关于页：当前版本与版本对比**：显示「当前版本: 1.1.6」，点版本号打开 GitHub 项目，
  点旁边的展开按钮查看本版本对比上一版本（1.1.5）的更新内容。版本号由 `package.json`
  的 `version` 经 vite 注入（`src/config/app-info.ts`），发版只改这一处并同步
  `APP_RELEASES` 与 `CHANGELOG.md`。
- **启动次数统计与求 Star 弹窗**：后端新增 `launch_stats`，在项目根 `启动统计.json`
  记录启动次数（`count`）、是否已点「点过啦」（`done`）、是否点过项目链接（`opened`）、
  上次已弹里程碑（`lastMilestone`）。每次启动计数 +1，第 3 / 20 / 100 次启动弹出
  「使用 N 次啦，要不要点个 star？求求！」弹窗（带表情包 `public/star-please.png`）。
  弹窗为横向长方形、沿用主题配色并带背景虚化：左侧上方 `Ciallo～(∠・ω< )⌒☆`、下方缩小图标；
  右侧上方为提示文案、其下为蓝色可点击的「项目链接: https://github.com/Zeray-World/Zeray-CardDock」、
  底部三个按钮：「下次再说」（只关本次，以后到 20 / 100 次仍提醒）、「点过啦」（永久不再提醒）、
  「现在就去点」（主题色实底最显眼，打开 GitHub 并永久不再提醒）；点蓝色项目链接同样打开浏览器并永久不再提醒。
- **维护约定**：每次发新版本时维护者要把用户本机 `启动统计.json` 的 `count` 清零
  （`done` / `opened` 保留），详见 `维护文档.md` 的「启动次数与求 Star 弹窗」章节。

### 修复

- **压缩备份不再丢文件**：zip / py7zr 备份遇到被占用、无权限写进压缩包的文件时，
  以前只记一条日志就继续，压缩包缺文件却仍把源目录删掉（永久丢失）。
  现在任何一个文件没写进压缩包就中止本次备份并清理半成品，源文件原封不动。
- **批量队列不再复活旧任务**：首页「加入队列」改为当场从存储读最新队列再追加，
  在「设置 → 批量」里移除/清空/跑完一批后，旧任务不会再被写回队列重复复制。
- **文件夹引用卡重定向到文件后行为正确**：按新路径重算 `kind`、清掉 `isDir` 与
  文件夹图标，点卡片会正常启动程序而不是打开所在文件夹；该分支同时改为基于
  最新数据写盘并检查写盘结果，写盘失败时弹窗保留并提示错误、不再谎报「已重定向」。
- **添加进度不再卡在 100%**：灵动岛轮询只采纳后端 `active=true` 的复制快照，
  不会再把上一次复制残留的 100% 和旧目录名当成当前进度。
- **体检清理关闭自动备份时也会删副本**：与单卡/批量删除保持一致，不再把 library
  副本留在磁盘上变成无主文件。
- **重定向收尾按最新落盘数据判断旧副本占用**：复制期间新增的引用卡不会再被误删
  旧目录；旧副本引用判断也不再按旧下标跳过相邻卡片。
- **开机自启真正生效**：后端新增 `check_nexbox_auto_start` / `set_nexbox_auto_start`
  （HKCU Run 键），设置页改为走 `native.call` 而不是不存在的 Tauri 命令；新增
  `--autostart` 启动参数，「开机最小化启动」勾选后登录直接收进托盘。
- **首页默认问候语拿到真实系统用户名**：新增 `getSystemUsername()` 桥接，不再走
  只返回 `"User"` 的 mock。
- **紧凑阈值输入框失焦真正收敛**：清空/非法值恢复显示为已保存值，合法值夹紧到
  10~2000 后写盘。
- **删除「节约内存（实验性）」僵尸功能**：后端从来没有 `set_memory_saving_mode`，
  开关只是调了个不存在的命令，整块删除并同步文档。
- **清理死代码与配置残留**：删除无人消费的 `app-startup-context.tsx`、灵动岛跨窗口
  协议与 `/dynamic-island` 透明窗残留、永不触发的 `window-visibility-changed` 监听、
  零引用 `Api.get_data_paths`、死导出/死常量、不可达的 `browser-mock` 假处理器、
  未用依赖 `@tauri-apps/plugin-opener` 与坏 `lint` 脚本、死资源
  `public/logo/Chinesew.webp`、过期副本 `维护文档(2).md`。
- **文档与品牌统一**：README / 使用说明 / 维护文档的 `ZerayUI-NexBox` 旧目录名、
  过期日志路径与已删功能说明全部更新，安装脚本与用户可见提示统一为 Zeray-CardDock。

## [1.1.5] - 2026-12-14

### 新增

- **无边框窗口**：去掉系统外层标题栏（以及自带的三个按钮），只保留程序内自绘的
  最小化 / 最大化 / 关闭；窗口仍保留原生缩放手感 —— 拖标题栏移动、双击最大化、
  边缘缩放、Alt+F4 / 任务栏关闭都照旧。
- **跟随主题的退出确认弹窗**：自绘液态玻璃弹窗替换系统 MessageBox，横向两个勾选框
  （左边「不再提醒」、右边「缩小到托盘」）。
  - 只勾「缩小到托盘」：退出收进托盘，下次弹窗默认仍勾选；
  - 只勾「不再提醒」：下次直接退出；
  - 两个都勾：下次直接收进托盘，不再弹窗；
  - 想恢复弹窗：设置 → 通用 → 关闭行为 → 「每次询问」。
- **系统托盘**：托盘图标 + 右键菜单（打开主界面 / 退出），「最小化到托盘」现在
  真的会隐藏窗口到托盘，而不是只最小化到任务栏。
  - **左键单击托盘图标直接打开主界面**（并抢到前台），不用再右键选菜单；
  - **右键菜单换成自绘面板**：原来的系统菜单永远是白底 + 系统蓝高亮，改主题
    完全不跟着变。现在菜单底色、文字、圆角描边都跟明暗模式走，悬停高亮用
    主题色混合（浅色模式白底深字、深色模式深底白字），每次打开都重新读设置，
    改完主题立刻生效。
- **程序图标自定义**：设置 → 外观新增「程序图标」，选一张图片自动转成根目录的
  `.ico`，同时应用到托盘和任务栏；可随时恢复默认。
  默认图标 `Zeray女仆装.ico` 是作者的个人 OC（个人使用 / 二创随意，禁止商用）。
- **添加进度上灵动岛**：添加程序 / 目录 / 资源时立即在灵动岛显示进度 ——
  左侧对号、中间整体百分比（不画进度条）、右侧当前文件名；
  批量 / 一键添加时右侧显示「1/3」，中间是整体百分比。
  完成停留 2 秒收起；失败换成错误图标并显示原因，2.5 秒后收起；取消显示「已取消」。
  原来挡住界面的导入进度遮罩已移除，取消入口移到灵动岛右侧。

### 界面

- 「添加」和激活的「默认分页」标签改为与「添加分页 / 搜索 / 体检 / 删除分页」
  一致的深玻璃配色，不再使用紫色渐变。
- **全界面统一跟随主题（不再是写死的深色玻璃 + 紫色）**：
  - 新增 `useThemeSurface` 统一取色：液态玻璃 / 毛玻璃 / 关闭（纯色）三套皮肤，
    强调色一律取主题色，深浅文字跟着明暗模式走；
  - 中间的程序卡片（含极简模式小卡、首字母色块、角标、勾选框、⋮ 按钮）
    在液态玻璃下是**中性玻璃**（不拿主题色铺底，只留一层很淡的反光），
    毛玻璃下是灰白磨砂，纯色下是不透明卡片；主题色只出现在描边、选中态、
    主按钮这些「点」上 —— 这样主题色选成青 / 黄 / 粉也不会把整块卡片染色；
  - 工具栏（添加 / 添加分页 / 删除分页 / 搜索 / 体检 / 极简模式 / 刷新 / 排序）、
    小分页标签、一键提权、改名按钮、问候输入框全部走同一套皮肤；
  - 右侧「收藏 / 最近使用」面板与空状态用**同一套**卡片 token，
    左右两块底色、描边、模糊完全一致，不会再一边青绿一边深灰；
  - 卡片右键菜单、排序菜单、退出确认弹窗；
  - **所有弹窗**（添加分页 / 编辑分页 / 添加或编辑程序 / 全部收藏 / 移动分页等）
    的底色、边框、输入框、选中态、主按钮强调色：这些颜色原本是模块级常量，
    现在改成读 `--z-*` CSS 变量（由 `useThemeCssVars` 在根部统一写入），
    不再写死紫色；
  - 左侧导航栏也按三套皮肤取色（毛玻璃单独做了磨砂观感）。
  用户把主题色改成什么色、或者切到毛玻璃 / 纯色，这些地方都会跟着变。
- **「你要添加什么？」面板改成跟随主题的玻璃面板**：主体换成和卡片一致的
  `LiquidGlassCard`，玻璃效果开关切到液态玻璃 / 毛玻璃 / 关闭时会一起变；
  强调色（复制按钮、高亮选项、图标底色、徽标）全部取主题色，不再写死紫色，
  用户把主题色改成其它颜色时整个面板会跟着变。

### 修复

- **液态玻璃下卡片整片发白、白字看不清**：主题色偏浅时（青 / 黄 / 粉），
  半透明主题色叠在亮色壁纸上会变成一块发白的板子，白字直接糊掉。
  现在液态玻璃的「面」（卡片 / 面板 / 弹窗）一律用中性深色（浅色模式为白色）
  半透明底 + 很淡的顶部反光，文字对比度不再依赖壁纸明暗，界面也不会被主题色染色。
- **「添加分页 / 编辑分页」等弹窗还是紫色、而且只是描了个边**：这些弹窗的配色
  原本是模块级常量（紫色 `#7C5CFF` / `rgba(124,92,255,…)`），换主题色和玻璃样式
  都不会变；底色又是 `rgba(16,19,28,0.88)` 这种近乎不透明的黑，看起来就是个
  黑框，根本不是玻璃。现在：
  - 面板底色改成 `rgba(14,17,25,0.58)`（毛玻璃 0.74、纯色模式不透明），
    配 `blur(≥18px)`，壁纸能真正透上来；
  - 背后的遮罩从写死的 `rgba(6,10,20,0.62~0.72)` 收淡到 `0.26`（纯色 0.58），
    不再把壁纸压成黑色，遮罩本身也跟着做模糊；
  - 遮罩与弹窗底色统一由 `--z-overlay` / `--z-panel-bg` 驱动，
    所有弹窗（添加分页 / 编辑分页 / 添加程序 / 导入目录 / 全部收藏 /
    移动分页 / 打开失败 / 退出确认 / 添加菜单）一次性统一。
- **清理剩下的写死紫色**：`#7C5CFF` / `#B9A5FF` / `#5B3DF0` /
  `rgba(124,92,255,…)` / `rgba(160,138,255,…)` 这些老紫色，除了上面几个弹窗外
  还散落在「导入目录 / 选择入口 / 移动分页 / 备份 / 搜索 / 批量 / 高级 /
  侧栏数量角标 / BETA 徽标 / 导入目录的勾选框」。
  现在统一改读主题色：新增 `--z-accent-rgb`（主题色的 RGB 通道），
  任意透明度都能写成 `rgba(var(--z-accent-rgb), 0.24)`，不用为每个透明度再定义变量；
  Chakra 的 `colorScheme="purple"` 也都换成了主题色的 `bg` / `color` / 边框。
- **偶发：程序启动后还带着系统标题栏、且没有托盘图标**。原生初始化
  （去标题栏 / 限制最大化边界 / 设窗口图标 / 建托盘）在 `window.native` 有了
  但 WinForms 句柄还没创建时就调 `Invoke`，会抛「在创建窗口句柄之前，
  不能在控件上调用 Invoke」然后整段跳过。现在等到 `IsHandleCreated` 为真
  再执行，并且失败会重试，不再静默留下带标题栏的窗口。
- **删除卡片 / 分页后，「最近使用」里还留着它**：最近使用只存 localStorage，
  卡片删掉后记录不会自己消失（界面虽然会按当前卡片列表过滤，但缓存里的死链
  一直留着，别处直接读缓存时就会把已删除的卡片又露出来）。
  现在单张删除、批量删除、体检清理、删分页四条路径在列表落盘成功后，
  都会同步把对应卡片从最近使用缓存里清掉。
- 最近使用本来就会汇总**所有分页**里启动过的卡片（不是只看当前分页），
  这次一并实测确认：在其它分页启动的卡片会出现在主页的最近使用里。

## [1.1.4] - 2026-12-13

### 修复

- **备份面板把程序内部的背景防丢副本 `backgrounds_backup` 当成用户备份**：
  「全选 + 删除选中 / 全部删除」会把 `backups/backgrounds_backup/` 一起删掉，
  之后 `backgrounds/` 被外部程序清理时就再也无法自动还原背景。
  现在：
  - 备份列表**不再列出**这个内部目录；
  - 删除 / 还原接口也会**拒绝**内部备份 id（旧版本或手改数据也删不掉）。
- **「删除选中」永久删除备份却没有二次确认**：和「全部删除」行为不一致，
  配合新增的「全选」极易误删唯一恢复点。现在两种删除都会先弹确认框
  （标题分别是「删除选中的 N 份备份？」和「把 N 份备份全删掉？」）。
- **删除卡片后 `icons/` 里留下取出来的图标**：从 exe 抽取的图标会缓存成
  `icons/exe_<hash>.png`，卡片删掉后文件没人引用却永远留在目录里，越攒越多。
  现在单张删除、批量删除、体检清理、删分页四条路径都会在**列表落盘成功后**
  对比删除前后的引用，只清理不再被任何卡片 / 分页 / 图标规则使用的
  `/user-icons/*` 文件；共享的图标会保留到最后一张引用它的卡片被删。

### 新增

- **备份面板支持全选 / 反选**：反选按当前列表计算，已删除的条目不会残留选中状态。

### 修复（数据组织）

- **「文件夹里的东西 → 复制」丢掉顶层文件夹名**：以前把所选目录本身当复制基准，
  `A\bin\x.exe` 会变成 `library\bin\x.exe` —— 两个不同目录只要都有 `bin`
  就会合并进同一份副本，目录卡指向同一处，删/整理一边会连带另一边。
  现在副本落在 `library\<目录名>\...`，各次导入互不干扰；
  「每个子文件夹各一张卡」的复制模式也会先把整个目录按名字铺好再映射。
- **同名文件夹二次导入时，目录卡指到第一次的副本**：folders 复制模式会先整目录
  拷一份，同名时副本变成 `library\<目录名> (2)`，但映射仍按不带后缀的路径查表 ——
  第二次导入的目录卡实际指向第一次的副本（内容串台，第二份副本变成无人引用的垃圾）。
  现在映射会按**真实副本目录**（含 `(2)` 后缀）计算。

## [1.1.3] - 2026-12-13

### 修复

- **删除卡片后 library 里留下整个目录、备份里却只有入口文件**：
  「复制目录 / 游戏」建出来的卡片，`path` 只是入口（`library\游戏\bin\game.exe`），
  真正的副本是 `containerPath`（`library\游戏`）。以前删除时只把入口 exe 移进备份，
  游戏的 dll / 素材 / 配置全留在 library —— 备份里缺文件，还原回去等于没还原。
  现在删除、批量删除、体检清理、删分页、重定向都按**整份副本**处理：
  - 整份副本只有这一张卡在用 → 连整个目录一起备份 / 删除；
  - 还有别的卡片指向它里面的文件 → 退回只处理这张卡自己的入口，绝不误伤别的卡。
- **关闭「自动备份」后副本其实没删**：单张删除和批量删除以前只是提示
  「副本仍留在 library/，需要手动清理」，但界面上根本没有清理入口。
  现在按设置里的承诺**直接永久删除**（删分页、重定向本来就是这么做的）。

### 新增

- **备份压缩（设置 → 高级）**：开启后每次备份先按选定的格式打包，
  压缩成功才删除 library 里的原副本。
  - 支持 `zip`（程序内置，免安装）和 `7z`（压缩率更高）；
  - 程序会**先找系统里的压缩工具**：7-Zip（`7z.exe`）、Bandizip（`bz.exe`），
    都找不到时明确提示「没有找到可用的压缩工具」，并给出「安装第三方库」按钮
    （自动 `pip install py7zr`，把 pip 的报错原文带回界面）；
  - 备份面板会显示「ZIP 压缩后 3.2 MB」这类信息，还原时自动解压回原位。

## [1.1.2] - 2026-12-13

### 修复

- **如果使用项目作者 Zeray 的另一个项目 [PY脚本打包器](https://github.com/Zeray-World/PyPackSmith)
  的「模式5 轻量启动器」打包 `启动.py`，最后会得到一个每次启动都悄悄删掉你背景文件的 exe**：
  打包器注入的 `sitecustomize` 垫片为了让缓存目录里的脚本找到旁边的文件，
  会重写 `pathlib.PurePath.__truediv__`，把「不存在的拼接路径」静默改写成 exe 根目录的路径。
  而旧版数据迁移代码恰好在用 `Path(LOCALAPPDATA) / "ZerayUI" / "backgrounds"` 构造旧目录 ——
  这个路径通常不存在，于是被垫片改写成了**用户正在使用的 backgrounds/ 自己**，
  迁移循环把刚上传的背景全部当成「旧目录重复项」删除，再把空目录整个 rmdir。
  表现为：exe 启动背景必丢、`启动.py` 直启完全正常。
  **两侧已同步修复**：
  - **PY脚本打包器已从源头修复**（垫片回退范围收紧为「脚本缓存目录内」），
    现在重新打包的 exe 彻底免疫此问题；
  - **本项目也加了容错**：迁移路径改用 `os.path.join` 构造（不受垫片影响）+
    「旧目录绝不允许等于当前目录」双保险，`_migrate_webview_data` 同款写法一并加固 ——
    即使你手里还是旧版打包器打的 exe，背景也不会再被删。
  另外配合 1.1.0 的备份自动还原机制，就算背景文件被任何程序误删，重启也能自动找回。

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

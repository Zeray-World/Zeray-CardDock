# Zeray-CardDock

A Windows desktop **app launcher**: organize your frequently used programs, images, videos and documents into paged card grids, and open them with a single click.

**语言 / Language**: [简体中文](README.md) | **English**


## Startup and wallpapers

The check uses a native Windows dialog. If startup fails from source, check the exception in the message and the traceback in `studio-start.log`.

If the startup check cannot find WebView2, follow the blue link to Microsoft’s download page. If the page does not open, click **进不去链接点我** below it. CardDock downloads the online installer, verifies Microsoft’s digital signature and opens the wizard. Follow the prompts, then start CardDock when the check shows WebView2 is installed.

Windows shows the runtime check at every launch, including the first, even when all checks pass. **Start** continues once. **Do not remind me again** starts the app and disables the prompt. Re-enable it under **Settings → General → Check runtime on startup** to see it at every launch until disabled.

Under **Settings → Appearance → Custom background → Dynamic background**, you can set rotation before adding a second clip. With auto carousel on and at least two distinct videos, choose sequential or random playback. Hover over a card to reorder it with the arrows. Switch after a chosen interval (10 seconds by default) or at the end of each clip.

Local Workshop and portable wallpapers remember separate carousel, order and timing choices. Hover over a card to move it left or right. With at least two videos, choose sequential or random order and switch at the end of each video or after a chosen number of playback seconds. A 10-second clip plays ten times at a 100-second interval.

Settings lists all seven categories without a filter box. The default tab, Workbench and minimal mode toggle use the Search button theme. Ctrl+K still searches cards.

The Update Wizard also supports a clean install. A matching AppId registered for the current Windows user lets it reuse the install folder and preserve local data. For an unregistered portable copy, back up your data and confirm the destination folder.

## Origin & Licensing (Important)

- **UI & animations**: taken directly from the open-source project [NexBox](https://github.com/MuLiuSaMa/NexBox) (GPL-3.0). Pages unrelated to "launcher" were removed; the skeleton now centers on **Home + Settings** (7 settings tabs), plus custom big pages (`/p/<id>`) and the **Zeray Studio workbench** opened from a Home button.
- **Program logic**: the page/card data model, file copy & backup, directory scanning & refresh, exit behavior, autostart, Studio workbench, audio background playback, etc. are **all implemented in this project**. The backend was rewritten from Rust/Tauri to **Python + pywebview**.
- Current version: `package.json` is `2.6.0`; in-app `APP_VERSION` is injected from `package.json` by Vite so the About page shows `当前版本: 2.6.0` ("Zeray新功能预览" is the preview codename).
- Since the UI originates from a GPL-3.0 project, **this project is also released under GPL-3.0** (see [LICENSE](./LICENSE)). If you redistribute or publish a modified version, keep the same license and attribution.

- Full user guide → [`使用说明.en.md`](./使用说明.en.md) (English) / [`使用说明.md`](./使用说明.md) (Chinese)
- Dev notes & pitfalls → [`维护文档.md`](./维护文档.md) (Chinese)

---

## Features

### Home

- **Greeting**: large text at top-left; auto changes by time of day, or manually edited; supports multiple greetings with rotation (home page only)
- **One-click elevation**: when not running as admin, click to relaunch as administrator via UAC
- **Two kinds of pages**
  - **Big pages** → left sidebar, siblings of "Home / Settings" (e.g. "Tools", "Games")
  - **Small pages** → the tab strip inside a big page
  - New big pages are inserted between Home and Settings; empty names auto-become "New page 1 / 2…"
- **Glass cards**: large icon on the left + small badge at top-right, name, path
  - Large icon = the program's own icon (auto-extracted from exe) or a custom image; badge = built-in icon library; the two never override each other
  - Click icon / name → open (programs launch directly; images & videos follow the configured open mode)
  - Click the path row → folder cards open that directory; file/program cards reveal the file in Explorer
  - Top-right checkboxes → multi-select / select all / delete selected
  - Hover pencil / trash → edit / delete a single card
- **Minimal mode** (third row toggle, affects non-home pages only): cards become squares with icon + name only;
  clicking a card launches it directly and right-click opens the full menu; path row / checkboxes / badges / ⋮ / dragging are all hidden.
  The home page is never affected. The toggle state persists across restarts.
- **Top-right buttons**
  - Row 1: `Add`, `Add page` (big/small), `Delete page`
  - Row 2: `Search`, `Health check`
  - Row 3: `Minimal mode` / `Exit minimal` (disabled on the home page)
  - Every option in the `Add` panel has **Reference** / **Copy** buttons:
    - **Reference** = card points at the original location; can auto-sync with the folder
    - **Copy** = a copy goes into `library/`; the original can be deleted afterwards; fully independent (no more syncing)

> Deleting a page also removes the copies it placed in `library/` (the confirmation dialog spells out the count and consequences);
> Home and Settings cannot be deleted, and copies still referenced by other pages are kept.

### Desktop organizer / drop list

A small floating button at the bottom-right of the home page opens the **Desktop list** (files and folders on your desktop);
you can also drag files / folders from Explorer into the window to open the same list.

- Each row can switch **Add by path / Copy into app**; click the **✓ check button** on the right to add that single item —
  it disappears from the list immediately after a successful add
- Search at the top only filters what is shown; **Add all (N)** adds every remaining item at once; ✕ only removes it from this list and can be undone
- Failures keep the row and show the reason; a path already in the current tab is not added twice
- Dropping a single file lets you choose shortcut (by path) or copy into the app; a dropped folder can be added as one folder card via **Whole folder**

### Zeray Studio workbench

Opened from the **"工作台" (Workbench)** button at the top-right of Home (a 9-step tour appears on entry, with Previous / Next / Skip; finishing returns to the library tab):

- Nine left-side pages: Library (收藏库), Combos (组合), URLs (网址), Scan (扫描), Repair (修复), History (历史), Statistics (统计), Migration (迁移), Preferences (偏好设置).
- Cross-page combo launching (order & delay, name/pinyin/tag search, global hotkey), tags/notes/shortcut editing, card sizing, URL & Steam entries, cross-page move, batch path repair, deduplication, card health check, recycle bin & history recovery, migration export/import.
- "Statistics" records launch counts and recently used items (disabled in privacy mode; "Clear records" clears both `studio.stats` and recent items).
- Brand name at the bottom of the Studio sidebar (default `Zeray-World`) auto-saves with debounce and serialized writes (`studio.v1` → `brandName`). Studio UI, dialogs, related Home buttons, selection rectangle and floating search all follow the app theme color, light/dark mode and glass style.

### Copying a folder in: pick an entry, then decide when to copy

Click `Add → A whole folder → Copy`: after choosing the folder the app **scans it and lists every file** so you pick the entry
(no extension filtering — `.exe` / `.bat` / `.py` / images can all be entries), then you choose:

| Button | Behavior |
| --- | --- |
| **Copy now** | Copies the folder into `library/` immediately, with a progress bar |
| **Add to queue** | Register it only; batch several and copy them all at once in `Settings → Batch` |

After the card is created:

- **Click the card body** → launches the chosen entry
- **Click the path row** → opens the **root of the copy** (`containerPath`, not the subfolder of the entry)
- Don't want an entry? Click **"Whole directory"** to create a folder card that opens the directory in Explorer

### Settings

There are **7 tabs** in order: General / Appearance / Advanced / Optimization / Batch / Audio / About (About is last).

| Tab | Contents |
| --- | --- |
| General | Greetings (multiple / rotation / sequential or random, black/white/cyan text color), autostart, close-button behavior, default start page, nav position, sidebar labels |
| Appearance | Persistent dynamic island (scrolling title, elapsed/total time, animated bars while music plays), theme style / color, app icon, app name, fullscreen (covers taskbar; max-reminder tip at most 3 times), custom tray right-click menu (favorites top 3 / recent top 3 / custom up to 3), fonts (incl. import), liquid glass / frosted glass / off, jelly bounce, custom backgrounds (image / dynamic video: up to 4, sequential or random rotation / time-based switching; HEVC auto-transcoded to H.264; no preset images — fallback is plain grey), local Wallpaper Engine wallpapers and **downloaded workshop wallpapers** (powered by the author's `local-wallpapers` library) |
| Advanced | How non-program files open, copy-on-add, directory auto-refresh interval, import count warnings, auto-compact threshold, fill missing icons, auto-backup & backup compression (zip / 7z), backup management, icon rules, thumbnail cache, always-on-top, global hotkey manager, GPU hardware acceleration (experimental), **Runtime log panel** (view / clear `main.log` in one click, open its folder, or open in Notepad) |
| Optimization | Smooth scrolling mode, wallpaper thumbnail lazy-loading, on-demand tab loading (all optional, off by default), background video compression (15/30/45/60 fps, 1080p cap, in-place H.264 re-encode; requires external ffmpeg) |
| Batch | Queued folders to copy in one go (failures are skipped and reported; the queue is persisted) |
| Audio | "Stop playing music" master switch (stops all sound and locks every control below), candidate music (add MP3 or batch-add a folder, copied to root `audio/`, click-to-play, drag reorder, absurd-name check) / MP4 built-in music (mutually exclusive), sequential / random playback, loop current track, 0–200% global volume; home play / previous / next controls |
| About | App name, author Zeray, blue clickable project link, current version (click version to open GitHub; click the arrow to compare with the previous release) |

### Copy once, use anywhere

Cards created by copying store **relative paths** — move the whole program folder to any PC or drive and it still works;
deleting the original file doesn't matter. Shortcuts (`.lnk`) are expanded to their real target before being copied.

**Want to convert an existing reference card into a copy?** Card ⋮ menu → **"Copy into app folder"**.
Afterwards `path` points to the copy, `copied: true`, `originalPath` is kept for reference,
icon / name / favorite / badge are all preserved, and the original file can be deleted.

> **Copy means fully independent**: the copy has no further relation to the source folder, and refresh never touches it.
> That's why copy-mode cards don't bind a `source` — otherwise refresh would compare the source directory against
> library paths, mismatch them, and wrongly delete all the copied cards.

> Card data lives in `程序列表.json` (pages & cards); theme / wallpaper / greetings / nav order live in `设置.json`.
> Both are at the project root and travel with the folder (`localStorage` is only a first-paint cache, not the authority).
> Manual edits or rolling back `设置.json` replace memory as a whole, so removed keys are not resurrected by the stale local cache, and a valid empty object `{}` can still be saved.
> The local server prefers fixed port `5200`; only when it is genuinely occupied does it wait and switch to a random port,
> and settings are still read from `设置.json` so nothing is lost.

> **About "old data shows up on first launch"**: WebView2 data (localStorage / session) is stored in
> `.webview_data/` inside the app folder, so it travels with the folder and is not shared between copies.
> If you want to start this copy from scratch, close the app, delete `.webview_data/` and relaunch
> (the authoritative settings / launcher data live in `设置.json` / `程序列表.json`, so they are not lost).

---

## Getting started

### Install with the installer / upgrade with the Update Wizard (recommended)

Download from [GitHub Releases](https://github.com/Zeray-World/Zeray-CardDock/releases) (built with the author's WinInstallerPacker using Inno Setup 7):

- **Standard installer**: fresh installation into `%LOCALAPPDATA%\Programs\Zeray-CardDock` by default (`PrivilegesRequired=lowest`, no admin prompt). For the 2.6.0 local build the output file is `Zeray-CardDock-2.6.0.exe` (older docs/releases may name it `Zeray-CardDock-x.y.z-Setup.exe`; check the actual Release asset names).
- **Update Wizard**: current build output is `Zeray-CardDock-x.y.z-更新向导.exe` (older releases may use `Zeray-CardDock-x.y.z-UpdateWizard.exe`).
  - **Existing installed users** (same AppId `Zeray-CardDock`): upgrades in place into the original installation directory and **keeps all personal data** (`程序列表.json`, `设置.json`, window prefs, icons, backgrounds, wallpapers, audio, backups, etc.) without creating a duplicate installation.
  - **Users who never used the installer before**: running it performs a full fresh installation identical to the standard installer (directory picker, shortcuts, uninstall entry).
- **Bundled Python runtime after installation**: shortcuts point to **`Zeray-CardDock.exe`** in the install folder — a PyInstaller build bundling **Python 3.12 and dependencies** (`pywebview`, `Pillow`, `psutil`, `pythonnet`/`clr`, `local_wallpapers`, etc.), so **no system Python** is required. The runtime check is built into the app. Note that it **still requires `main.py` and `dist/` beside the exe** (its embedded launcher loads external `main.py` from the exe folder and calls `main.main()`; copying the exe alone fails with a "missing main.py" dialog). **Edge WebView2 runtime** is still required on the system. Settings and data stay in the install folder.

### Run from source

Source runs need Windows 10/11 x64, Python **3.9+** (recommended 3.11+; minimum enforced by `安装依赖.py` is 3.9), Node.js 18+ (recommended 20+), pnpm, Edge WebView2 and .NET Framework 4.8.

```bat
:: First time (install deps + build frontend)
pnpm install
python 安装依赖.py
pnpm build

:: Launch (either one)
Start.cmd
python studio_start.py
```

- ``Start.cmd``: double-click launcher without a console window; prefers ``.venv`` / ``venv`` ``pythonw.exe`` in the project folder, otherwise system ``pythonw.exe`` (falling back to ``python.exe``), and automatically runs ``pnpm install`` / ``pnpm build`` when ``dist/`` is missing.
- Required Python packages for `studio_start.py`: `pywebview`, `Pillow`, `psutil`, `pythonnet` (all four are checked at startup; missing any writes `studio-start.log` and fails). `安装依赖.py` also installs `local-wallpapers` (if absent, local Workshop wallpaper scanning is greyed out).
- ``python studio_start.py``: direct CLI entry; pass ``--check-studio`` to verify Python, pywebview, .NET, Pillow and psutil.
- After editing frontend sources, run ``pnpm build`` to regenerate ``dist/``.

| Argument | Effect |
| --- | --- |
| (none) | Load ``dist/`` and open the native window |
| ``--check-studio`` | Check Python runtime dependencies and exit |
| ``--dev`` | Dev mode via Vite HMR (run ``pnpm dev`` first) |
| ``--debug`` | Enable WebView devtools |

> If you have multiple Python installations: run ``安装依赖.py`` and ``python studio_start.py`` with the same interpreter (requires ``pywebview``, ``Pillow``, ``psutil``, ``pythonnet``).

---

## Project layout (key parts)

```
Zeray-CardDock/
├─ Zeray-CardDock.exe         ← PyInstaller main program (bundled Python 3.12; needs main.py & dist/ beside it)
├─ main.py                    ← pywebview window + js_api + local static server (SPA fallback, 6 /user-* routes + /workshop-wallpapers)
├─ studio_start.py            ← source launcher entry (env check / open native window; not used by the packaged exe)
├─ Start.cmd                  ← double-click launcher (no console, prefers .venv/venv, builds dist if missing)
├─ studio.py / src/studio/    ← Zeray Studio backend and frontend modules (built into dist/)
├─ organizer.py               ← desktop organizer / drop list backend
├─ 安装依赖.py                ← one-click install of pywebview / Pillow / psutil / pythonnet / local-wallpapers
├─ shortcuts.py               ← .lnk shortcut parsing (MS-SHLLINK)
├─ reflect.py                 ← directory scanning / diff / refresh
├─ thumbnails.py              ← thumbnails (image / video first frame / shell icons)
├─ quick.html / requirements-studio.txt ← standalone floating search page / Studio Python deps list
├─ src/
│  ├─ App.tsx                 ← routes: Home & big pages (/ and /p/<id>) persistent, /settings rendered via Routes
│  ├─ pages/HomePage.tsx      ← greeting + elevation + page tabs + card grid + Studio entry etc.
│  ├─ pages/SettingsPage.tsx  ← settings shell (General / Appearance / Advanced / Optimization / Batch / Audio / About)
│  ├─ pages/AdvancedPage.tsx  ← advanced tab (launcher options / always-on-top / backup management)
│  ├─ pages/BatchPage.tsx     ← batch copy queue
│  ├─ components/home/        ← cards, icon library, dialogs, built-in viewer
│  ├─ lib/launchers.ts        ← page & card data model + persistence (程序列表.json)
│  └─ lib/native-bridge.ts    ← unified wrappers for every window.pywebview.api call
├─ public/                    ← fonts / logo (bundled into dist)
├─ 程序列表.json               ← pages & cards (generated on first save; plain-text editable)
├─ 设置.json                   ← theme / wallpaper / greetings etc. (generated on first save)
├─ 窗口设置.json               ← close behavior
├─ library/                   ← programs / folders / files copied in
└─ icons/                     ← card icons (custom or extracted from exe)
```

---

## Differences from NexBox

These features were **removed from the code** (not hidden), because a launcher doesn't need them:

| Removed | Why |
| --- | --- |
| Hardware info page (CPU / RAM / disk / GPU) | Hardware page and `agent/hardware.py` were removed entirely |
| Network speed test page | Same |
| PawnIO driver install | No page needs temperature / fan data anymore |
| Cache clearing / data reset | No session or cache directories left to clear |
| Original standalone music player backend (`music-store.ts` etc.) | Called nonexistent backend methods and was removed; **the current Settings → Audio background music feature is a later re-implementation and IS present** |
| Original system-optimization page, game tools page | Original pages removed; **the current Settings → Optimization performance tab was added later and IS present** |
| Multi-language switcher | UI is fixed to Chinese (`src/lib/i18n.ts`); `i18next` is kept only to load Chinese message keys |

---

## Default icon

The app uses `Zeray-CardDock.ico` in the repository root as the default window, taskbar and tray icon.
To customize it, go to **Settings → Appearance → App icon** and pick your own image; the app converts it to
`程序图标.ico` in the root directory, and you can restore the default at any time.

---

## Common commands

```bat
:: Type check
.\node_modules\.bin\tsc -p tsconfig.json --noEmit

:: Python syntax check
python -m py_compile main.py studio_start.py studio.py 安装依赖.py

:: Production build (required after editing sources, or the UI won't change)
pnpm build

:: Unit tests (node --experimental-strip-types requires Node 22.6+)
python -m unittest discover -s tests -p "test_studio.py"
node --experimental-strip-types --test tests/studio.test.mjs
```

---

## License

Released under **GPL-3.0**, see [LICENSE](./LICENSE).
The UI is derived from [NexBox](https://github.com/MuLiuSaMa/NexBox) (also GPL-3.0).

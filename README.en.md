# Zeray-CardDock

A Windows desktop **app launcher**: organize your frequently used programs, images, videos and documents into paged card grids, and open them with a single click.

**语言 / Language**: [简体中文](README.md) | **English**

## Origin & Licensing (Important)

- **UI & animations**: taken directly from the open-source project [NexBox](https://github.com/MuLiuSaMa/NexBox) (GPL-3.0). Pages unrelated to "launcher" were removed entirely, keeping only a **Home + Settings** skeleton.
- **Program logic**: the page/card data model, file copy & backup, directory scanning & refresh, exit behavior, autostart, etc. are **all implemented in this project**. The backend was rewritten from Rust/Tauri to **Python + pywebview**.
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

| Tab | Contents |
| --- | --- |
| General | Greetings (multiple / rotation / sequential or random), autostart, close-button behavior, default start page, nav position, sidebar labels |
| Appearance | Theme style / color, app icon, fonts (incl. import), liquid glass / frosted glass / off, jelly bounce, custom backgrounds (image / dynamic video: up to 4, sequential or random rotation / time-based switching; HEVC videos are auto-transcoded to H.264), local Wallpaper Engine wallpapers (scan workshop video wallpapers and rotate, powered by the author's own `local-wallpapers` library) |
| Advanced | How non-program files open, copy-on-add, directory auto-refresh interval, import count warnings, auto-compact threshold, fill missing icons, auto-backup & backup compression (zip / 7z), backup management, icon rules, thumbnail cache, always-on-top, global hotkey manager, **Runtime log panel** (view / clear `main.log` in one click, open its folder, or open in Notepad) |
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

Download from [GitHub Releases](https://github.com/Zeray-World/Zeray-CardDock/releases) (installers are built with the author's WinInstallerPacker):

- **`Zeray-CardDock-x.y.z-Setup.exe` (Standard installer)**: full fresh installation; on first run `Zeray-CardDock.exe` checks the environment and can install missing dependencies in one click.
- **`Zeray-CardDock-x.y.z-UpdateWizard.exe` (Update Wizard)**:
  - **Existing installed users**: upgrades in place into the original installation directory and **keeps all personal data** (cards, settings, icons, backgrounds, music, backups, etc.) without creating a duplicate installation.
  - **Users who never used the installer before**: running it performs a full installation identical to the standard installer (directory picker, shortcuts, uninstall entry).

### Run from source

```bat
:: First time (once each)
pnpm install
pip install pywebview

:: Afterwards
python 启动.py
```

`启动.py` checks dependencies, rebuilds automatically when sources are newer than `dist/` (~20 s), then opens the native window.
You can also double-click **`启动（无黑窗口）.exe`** in the project root: same behavior without a black console window, using the root `Zeray女仆装.ico` icon. It requires Python + pywebview installed (same as `启动.py`); it finds `pythonw` / `pyw` and runs `启动.py` in the same folder. Keep `main.py`, `dist/` etc. in the root.

| Argument | Effect |
| --- | --- |
| (none) | Smart start; auto-rebuilds when needed |
| `--rebuild` | Force a rebuild |
| `--dev` | Dev mode, connects to Vite HMR (run `pnpm dev` first) |
| `--debug` | Open the F12 devtools |

> If you have multiple Python installations: the interpreter that runs `启动.py` must be the one
> `pip install pywebview` installed into, otherwise you get `ModuleNotFoundError: No module named 'webview'`.

---

## Project layout (key parts)

```
Zeray-CardDock/
├─ main.py                    ← pywebview window + js_api + local static server (SPA fallback, file routes)
├─ 启动.py                    ← smart launcher (dependency check / on-demand build / open window)
├─ 启动（无黑窗口）.exe        ← no-console packaged launcher (Zeray女仆装.ico icon; needs system Python + pywebview)
├─ 安装依赖.py                ← one-click install of pywebview / Pillow (auto-picks a mirror)
├─ shortcuts.py               ← .lnk shortcut parsing (MS-SHLLINK)
├─ reflect.py                 ← directory scanning / diff / refresh
├─ thumbnails.py              ← thumbnails (image / video first frame / shell icons)
├─ src/
│  ├─ App.tsx                 ← routes: home is persistent + /settings
│  ├─ pages/HomePage.tsx      ← greeting + elevation + page tabs + card grid + buttons
│  ├─ pages/SettingsPage.tsx  ← settings shell (General / Appearance / Advanced / Batch / About)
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
| Music player, game tools, i18n | Unrelated to launching |

---

## Default icon

`Zeray女仆装.ico` in the repository root is the author's personal OC (original character):

- Personal use, sharing and derivative works are all allowed;
- **Commercial use is strictly prohibited** — personal use and fan art only;
- It is bundled just so everyone gets a nice-looking icon out of the box.
  If you don't like it, go to **Settings → Appearance → App icon**, pick your own
  image and the app will convert it to a `.ico` in the root directory.
  You can always restore the default afterwards.

---

## Common commands

```bat
:: Type check
.\node_modules\.bin\tsc -p tsconfig.json --noEmit

:: Python syntax check
python -m py_compile main.py 启动.py

:: Production build (required after editing sources, or the UI won't change)
.\node_modules\.bin\vite build
```

---

## License

Released under **GPL-3.0**, see [LICENSE](./LICENSE).
The UI is derived from [NexBox](https://github.com/MuLiuSaMa/NexBox) (also GPL-3.0).

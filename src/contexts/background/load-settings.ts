// 从 BackgroundProvider 的挂载 useEffect 抽取：启动设置批量读取、旧键清理、背景资源存在性自愈校验与回退
import { store } from "@/lib/store";
import {
  native,
  deleteBackgroundAsset,
  deleteDownloadedWallpaper,
  validateDownloadedWallpapers,
  type DownloadedWallpaper,
} from "@/lib/native-bridge";
import {
  type TimeBgBoundaries,
  type TimeBgGroup,
  type TimePeriodKey,
  DEFAULT_TIME_BG_BOUNDARIES,
  TIME_PERIOD_KEYS,
  collectTimeBgVideoPaths,
  createEmptyTimeBgVideos,
  createTimeBgGroupId,
  isTimeBgBoundariesOrdered,
  isTimeBgGroupComplete,
  minutesToTimeString,
  parseTimeToMinutes,
  sanitizeTimeBgBoundaries,
  sanitizeTimeBgGroups,
} from "@/lib/time-background";
import { WallpaperRotation, maxRotationSeconds, BackgroundMode, DynamicVideoRotateMode, GlassStyle, IslandGlassMode, MAX_BG_IMAGES, MAX_BG_VIDEOS, WallpaperEngineItem } from "./bg-types";

export async function loadBackgroundSettings(deps: Record<string, any>) {
  const { activeDownloadedIndexRef, activeDynamicVideoIndexRef, activeWallpaperEngineIndexRef, downloadedWallpaperEnabledRef, downloadedWallpapersRef, dynamicBgVideosRef, persist, persistDelete, setActiveBgIndex, setActiveDownloadedIndexState, setActiveDynamicVideoIndexState, setActiveWallpaperEngineIndexState, setBackgroundBlur, setBackgroundMode, setCarouselEnabled, setCustomBgImages, setDownloadedWallpaperEnabledState, setDownloadedWallpapersState, setDynamicBgVideos, setDynamicVideoRotateModeState, setGlassStyleState, setIslandGlassMode, setIslandLiquidGlassEnabled, setJellyBounceEnabled, setLiquidGlassBlur, setTimeBgActiveGroupIdState, setTimeBgBoundaries, setTimeBgGroups, setWallpaperEngineEnabledState, setWallpaperEngineInstalled, setWallpaperEngineItemsState, timeBgActiveGroupIdRef, timeBgBoundariesRef, timeBgGroupsRef, wallpaperEngineItemsRef } = deps;
try {
        // 启动时快速尝试动态导入 local-wallpapers（库缺失时把启用开关置灰并提示红字，
        // 避免用户用 AI 直接构建、没跑 安装依赖.py 时点了启用却没有任何反应）
        let wallpaperLibAvailable = true;
        try {
          const chk = await native.call<{ ok: boolean; version?: string }>("check_local_wallpapers");
          if (chk && typeof chk === "object") wallpaperLibAvailable = !!chk.ok;
        } catch {
          /* 探测失败（无后端/接口异常）按可用处理，不误伤 */
        }
        setWallpaperEngineInstalled(wallpaperLibAvailable);

        // 批量读取所有设置，减少 store IO 调用次数
        const [savedMode, savedImages, savedActiveIndex, savedDynamicVideo, savedVideosRaw, savedActiveVideoIndex, savedRotateMode, savedWallpaperEnabled, savedWallpaperItemsRaw, savedWallpaperActiveIndex, savedLiquidGlass, savedLiquidGlassBlur, savedIslandLiquidGlass, savedBgBlur, savedCarousel, savedJellyBounce, hasLaunched, savedIslandGlassMode, savedGlassStyle, savedTimeGroupsRaw, savedTimeActiveGroup, savedTimeBoundariesRaw, savedDownloadedItemsRaw, savedDownloadedEnabled, savedDownloadedActiveIndex, engineRotation, downloadedRotation, dynamicTiming] =
          await Promise.all([
            store.get<string>("background-mode"),
            store.get<string[]>("custom-bg-images"),
            store.get<number>("active-bg-index"),
            store.get<string>("dynamic-bg-video"),
            store.get<unknown>("dynamic-bg-videos"),
            store.get<number>("active-dynamic-video-index"),
            store.get<string>("dynamic-video-rotate-mode"),
            store.get<boolean>("wallpaper-engine-enabled"),
            store.get<unknown>("wallpaper-engine-items"),
            store.get<number>("wallpaper-engine-active-index"),
            store.get<boolean>("liquid-glass-enabled"),
            store.get<number>("liquid-glass-blur"),
            store.get<boolean>("island-liquid-glass-enabled"),
            store.get<number>("background-blur"),
            store.get<boolean>("carousel-enabled"),
            store.get<boolean>("jelly-bounce-enabled"),
            store.get<boolean>("has-launched"),
            store.get<string>("island-glass-mode"),
            store.get<string>("glass-style"),
            store.get<unknown>("time-bg-groups"),
            store.get<string>("time-bg-active-group"),
            store.get<unknown>("time-bg-boundaries"),
            store.get<unknown>("wallpaper-downloaded-items"),
            store.get<boolean>("wallpaper-downloaded-enabled"),
            store.get<number>("wallpaper-downloaded-active-index"),
            store.get<WallpaperRotation>("wallpaper-engine-rotation"),
            store.get<WallpaperRotation>("wallpaper-downloaded-rotation"),
            store.get<WallpaperRotation>("dynamic-video-timing"),
          ]);

        // 透明液态玻璃已移除：旧版模式 / 增强设置一律删除，统一走毛玻璃
        // MR 霓虹背景已替换为「时间变换」，旧的配色设置一并清掉
        const [savedLiquidGlassMode, savedLiquidGlassEnhanced, savedMrColorMode, savedMrCustomColor, savedPresetIndexLegacy] = await Promise.all([
          store.get<string>("liquid-glass-mode"),
          store.get<boolean>("liquid-glass-enhanced"),
          store.get<string>("mr-color-mode"),
          store.get<string>("mr-custom-color"),
          store.get<number>("active-preset-index"),
        ]);
        // 自带 4 张图片预设已移除：清掉遗留的预设索引
        if (savedPresetIndexLegacy !== null && savedPresetIndexLegacy !== undefined) {
          persistDelete("active-preset-index");
        }
        if (savedLiquidGlassMode !== null && savedLiquidGlassMode !== undefined) {
          persistDelete("liquid-glass-mode");
        }
        if (savedLiquidGlassEnhanced !== null && savedLiquidGlassEnhanced !== undefined) {
          persistDelete("liquid-glass-enhanced");
        }
        if (savedMrColorMode !== null && savedMrColorMode !== undefined) {
          persistDelete("mr-color-mode");
        }
        if (savedMrCustomColor !== null && savedMrCustomColor !== undefined) {
          persistDelete("mr-custom-color");
        }

        // ── 背景资源存在性校验（自愈 + 回退）────────────────────────────
        // dynamic-bg-video / custom-bg-images 存的是「复制进项目根 backgrounds/
        // 时的**绝对路径**」。项目文件夹改名 / 搬动 / 从旧项目继承设置后，这些
        // 绝对路径会悬空 —— 前端只拿文件名走 /user-backgrounds/* 路由，文件不在
        // 当前项目的 backgrounds/ 里就 404，表现为「背景无声消失」。
        // （2026-12-13 实测：设置里留着已删除的旧项目 NexBox 的视频路径，
        //   无论 exe 还是 启动.py 启动背景都是黑的，用户只能删掉重新上传。）
        //
        // 这里把所有资源一次性交给后端校验（resolve_background_assets）：
        //   · backgrounds/ 里还有同名文件 → 自愈：写回新路径（项目改名后自动接上）
        //   · 彻底丢了 → 清掉该设置；动态/图片背景丢失时回退预设壁纸，
        //     绝不再无声黑屏。写盘走统一的 persist（250ms 合并），只在校验结果
        //     有变化时才落盘，避免每次启动都写 设置.json。
        // 视频壁纸：新数据是数组 dynamic-bg-videos；老数据只有单个 dynamic-bg-video → 迁移成第一项
        const savedVideoArray =
          savedVideosRaw && Array.isArray(savedVideosRaw)
            ? savedVideosRaw.filter((v): v is string => typeof v === "string" && !!v.trim())
            : [];
        let effectiveVideos: string[] =
          savedVideoArray.length > 0
            ? [...new Set(savedVideoArray)].slice(0, MAX_BG_VIDEOS)
            : typeof savedDynamicVideo === "string" && savedDynamicVideo
              ? [savedDynamicVideo]
              : [];
        /** 老数据（只有单视频键）迁移后需要把新数组写回设置 */
        const videoListWasLegacy =
          (!savedVideosRaw || !Array.isArray(savedVideosRaw) || savedVideosRaw.length === 0) &&
          effectiveVideos.length > 0;
        let videosPersistedChanged = Array.isArray(savedVideosRaw) && savedVideosRaw.length !== effectiveVideos.length;
        const savedIndex = typeof savedActiveVideoIndex === "number" && Number.isFinite(savedActiveVideoIndex)
          ? Math.max(0, Math.min(Math.floor(savedActiveVideoIndex), MAX_BG_VIDEOS - 1))
          : 0;
        // 过滤和去重会改变下标，先记住用户选中的文件。
        const selected = Array.isArray(savedVideosRaw) ? savedVideosRaw[savedIndex] : savedDynamicVideo;
        const selectedIndex = effectiveVideos.indexOf(selected);
        let effectiveActiveVideoIndex = selectedIndex >= 0 ? selectedIndex : savedIndex;
        const effectiveRotateMode: DynamicVideoRotateMode =
          savedRotateMode === "random" ? "random" : "sequential";
        // 旧版本共用轮播开关和顺序。首次读取时分别继承，之后独立保存。
        const restoreRotation = (raw?: WallpaperRotation | null): WallpaperRotation => ({
          enabled: typeof raw?.enabled === "boolean" ? raw.enabled : savedCarousel === true,
          order: raw?.order === "random" || raw?.order === "sequential" ? raw.order : effectiveRotateMode,
          trigger: raw?.trigger === "ended" ? "ended" : "seconds",
          seconds: raw && Number.isInteger(raw.seconds) && raw.seconds >= 1 && raw.seconds <= maxRotationSeconds
            ? raw.seconds : 10,
        });
        const rotations = { engine: restoreRotation(engineRotation), downloaded: restoreRotation(downloadedRotation) };
        deps.setRotations(rotations);
        const { seconds, trigger } = restoreRotation(dynamicTiming);
        deps.setDynamicTiming({ seconds, trigger });
        if (!engineRotation) persist("wallpaper-engine-rotation", rotations.engine);
        if (!downloadedRotation) persist("wallpaper-downloaded-rotation", rotations.downloaded);
        // 本机 Wallpaper Engine 壁纸：清洗持久化数据；启动时交给后端校验路径是否仍有效
        // （取消订阅 / 卸载 Wallpaper Engine 后自动剔除失效项，绝不让悬空路径拖垮启动）
        let effectiveWallpaperItems: WallpaperEngineItem[] = Array.isArray(savedWallpaperItemsRaw)
          ? savedWallpaperItemsRaw
              .filter(
                (it): it is { name?: unknown; path: unknown } =>
                  !!it && typeof it === "object" && typeof (it as any).path === "string"
              )
              .map((it) => ({
                name: typeof it.name === "string" && it.name.trim() ? it.name : "",
                path: String((it as any).path),
              }))
              .filter((it) => !!it.path.trim())
          : [];
        let wallpaperItemsChanged = false;
        {
          // 同路径去重（Windows 不区分大小写）
          const seenPaths = new Set<string>();
          effectiveWallpaperItems = effectiveWallpaperItems.filter((it) => {
            const key = it.path.toLowerCase();
            if (seenPaths.has(key)) {
              wallpaperItemsChanged = true;
              return false;
            }
            seenPaths.add(key);
            return true;
          });
          if (effectiveWallpaperItems.length > 0) {
            try {
              const r = await native.call<{ ok: boolean; items: WallpaperEngineItem[] }>(
                "validate_wallpaper_engine_items",
                effectiveWallpaperItems
              );
              if (r?.ok && Array.isArray(r.items)) {
                const before = effectiveWallpaperItems.length;
                effectiveWallpaperItems = r.items.filter((it) => !!it?.path);
                if (effectiveWallpaperItems.length !== before) wallpaperItemsChanged = true;
              }
            } catch {
              // 校验失败（无后端 / 接口异常）就按原列表继续，不挡住启动
            }
          }
        }
        let effectiveWallpaperActiveIndex =
          typeof savedWallpaperActiveIndex === "number" && Number.isFinite(savedWallpaperActiveIndex)
            ? Math.max(0, Math.floor(savedWallpaperActiveIndex))
            : 0;
        if (effectiveWallpaperItems.length === 0) {
          effectiveWallpaperActiveIndex = 0;
        } else if (effectiveWallpaperActiveIndex >= effectiveWallpaperItems.length) {
          effectiveWallpaperActiveIndex = effectiveWallpaperItems.length - 1;
        }
        const wallpaperEngineEnabledEffective = savedWallpaperEnabled === true;
        // 已下载工坊壁纸：清洗持久化数据 + 启动校验 wallpapers/ 里的文件是否还在
        // （存的是相对文件名，换电脑 / 搬目录不受影响；只有文件真被外部删了才剔除并修正索引）
        let effectiveDownloaded: DownloadedWallpaper[] = Array.isArray(savedDownloadedItemsRaw)
          ? savedDownloadedItemsRaw
              .filter(
                (it): it is Record<string, unknown> =>
                  !!it && typeof it === "object" && typeof (it as any).file === "string"
              )
              .map((it) => ({
                id: typeof it.id === "string" && it.id.trim() ? it.id : String(it.file),
                name: typeof it.name === "string" && it.name.trim() ? it.name : String(it.file),
                file: String(it.file),
                sourcePath: typeof it.sourcePath === "string" ? it.sourcePath : "",
                size: typeof it.size === "number" && Number.isFinite(it.size) ? it.size : 0,
                addedAt: typeof it.addedAt === "number" && Number.isFinite(it.addedAt) ? it.addedAt : 0,
              }))
          : [];
        let downloadedItemsChanged = false;
        {
          const seenFiles = new Set<string>();
          const deduped = effectiveDownloaded.filter((it) => {
            const key = it.file.toLowerCase();
            if (seenFiles.has(key)) return false;
            seenFiles.add(key);
            return true;
          });
          if (deduped.length !== effectiveDownloaded.length) downloadedItemsChanged = true;
          effectiveDownloaded = deduped;
          if (effectiveDownloaded.length > 0) {
            try {
              const r = await validateDownloadedWallpapers(effectiveDownloaded);
              if (r.ok) {
                if (r.items.length !== effectiveDownloaded.length) downloadedItemsChanged = true;
                effectiveDownloaded = r.items;
              }
            } catch {
              // 校验异常（浏览器预览 / 无后端）按原列表继续，不挡启动
            }
          }
        }
        let effectiveDownloadedActiveIndex =
          typeof savedDownloadedActiveIndex === "number" && Number.isFinite(savedDownloadedActiveIndex)
            ? Math.max(0, Math.floor(savedDownloadedActiveIndex))
            : 0;
        if (effectiveDownloaded.length === 0) {
          effectiveDownloadedActiveIndex = 0;
        } else if (effectiveDownloadedActiveIndex >= effectiveDownloaded.length) {
          effectiveDownloadedActiveIndex = effectiveDownloaded.length - 1;
        }
        const downloadedEnabledEffective =
          savedDownloadedEnabled === true && effectiveDownloaded.length > 0;
        // 上方「启用本机 Wallpaper Engine 壁纸」与下方「使用离线版 Wallpaper 壁纸（便携）」联动：
        // 任一开着都算启用壁纸背景；新开关开着时优先播放已下载壁纸（不依赖 local-wallpapers 库）。
        const wallpaperWantEnabled = wallpaperEngineEnabledEffective || downloadedEnabledEffective;
        const wallpaperHasPlayable =
          (downloadedEnabledEffective && effectiveDownloaded.length > 0) ||
          (wallpaperLibAvailable && effectiveWallpaperItems.length > 0);
        const wallpaperEnabledEffective = wallpaperWantEnabled && wallpaperHasPlayable;
        // 先按原值初始化：校验失败/无后端时必须保留原列表继续用，
        // 不能留 null（后面会走 else 清空 customBgImages，再加新图就把设置里的旧列表覆盖掉）。
        const savedImageArray = savedImages && Array.isArray(savedImages) ? savedImages : null;
        let effectiveImages: string[] | null =
          savedImageArray && savedImageArray.length > 0
            ? savedImageArray.filter((img): img is string => typeof img === "string" && !!img)
            : null;
        let videoMissing = false;
        // 时间变换壁纸分组：清洗脏数据 + 校验每个视频路径（自愈 / 清空丢失项）
        let effectiveTimeGroups = sanitizeTimeBgGroups(savedTimeGroupsRaw);
        let timeActiveId =
          typeof savedTimeActiveGroup === "string" && savedTimeActiveGroup ? savedTimeActiveGroup : null;
        const storedToCheck: string[] = [];
        for (const v of effectiveVideos) storedToCheck.push(v);
        if (savedImages && Array.isArray(savedImages)) {
          for (const img of savedImages) {
            if (typeof img === "string" && img) storedToCheck.push(img);
          }
        }
        for (const p of collectTimeBgVideoPaths(effectiveTimeGroups)) storedToCheck.push(p);
        if (storedToCheck.length > 0) {
          try {
            const r = await native.call<{
              ok: boolean;
              results: Array<{ stored: string; exists: boolean; path: string | null; healed: boolean }>;
            }>("resolve_background_assets", storedToCheck);
            if (r?.ok && Array.isArray(r.results)) {
              const byStored = new Map(r.results.map((it) => [it.stored, it]));

              // 视频列表：丢失项剔除、同名自愈写回新路径；有变化才写盘
              if (effectiveVideos.length > 0) {
                const nextVideos: string[] = [];
                let nextActive = -1;
                const current = effectiveVideos[effectiveActiveVideoIndex];
                let changed = false;
                for (const v of effectiveVideos) {
                  const res = byStored.get(v);
                  if (!res || !res.exists) {
                    changed = true;
                    continue;
                  }
                  const finalV = res.healed && res.path ? res.path : v;
                  if (finalV !== v) changed = true;
                  // 多个旧目录可能恢复到同一个本地副本，只保留一个槽位。
                  const existing = nextVideos.indexOf(finalV);
                  if (v === current) nextActive = existing >= 0 ? existing : nextVideos.length;
                  if (existing >= 0) changed = true;
                  else nextVideos.push(finalV);
                }
                if (nextVideos.length === 0) videoMissing = true;
                effectiveVideos = nextVideos;
                if (nextActive >= 0) effectiveActiveVideoIndex = nextActive;
                if (changed) {
                  videosPersistedChanged = true;
                  if (effectiveVideos.length > 0) {
                    persist("dynamic-bg-videos", effectiveVideos);
                    const idx = Math.min(effectiveActiveVideoIndex, effectiveVideos.length - 1);
                    persist("dynamic-bg-video", effectiveVideos[idx]);
                  } else {
                    persistDelete("dynamic-bg-videos");
                    persistDelete("dynamic-bg-video");
                  }
                }
              }

              // 图片列表：过滤丢失项、替换自愈项；列表有变化才写盘
              if (savedImages && Array.isArray(savedImages)) {
                const next: string[] = [];
                let changed = false;
                for (const img of savedImages) {
                  if (typeof img !== "string" || !img) {
                    changed = true; // 脏数据直接剔除
                    continue;
                  }
                  const res = byStored.get(img);
                  if (res && !res.exists) {
                    changed = true;
                    continue;
                  }
                  const finalImg = res?.healed && res.path ? res.path : img;
                  next.push(finalImg);
                  if (finalImg !== img) changed = true;
                }
                effectiveImages = next;
                if (changed) {
                  if (next.length > 0) persist("custom-bg-images", next);
                  else persistDelete("custom-bg-images");
                }
              }

              // 时间变换分组里的视频：丢失的清空该时段；同名自愈则写回新路径
              let timeGroupsChanged = false;
              effectiveTimeGroups = effectiveTimeGroups.map((group) => {
                let changed = false;
                const videos = { ...group.videos };
                for (const key of TIME_PERIOD_KEYS) {
                  const v = videos[key];
                  if (!v) continue;
                  const res = byStored.get(v);
                  if (!res || !res.exists) {
                    videos[key] = null;
                    changed = true;
                  } else if (res.healed && res.path && res.path !== v) {
                    videos[key] = res.path;
                    changed = true;
                  }
                }
                if (!changed) return group;
                timeGroupsChanged = true;
                return { ...group, videos };
              });
              if (timeGroupsChanged) {
                if (effectiveTimeGroups.length > 0) persist("time-bg-groups", effectiveTimeGroups);
                else persistDelete("time-bg-groups");
              }
            }
          } catch (e) {
            // 校验失败（无后端/接口异常）就按原值继续，绝不因为校验挡住启动
            console.warn("[背景] 资源存在性校验失败（按原值继续）：", e);
          }
        }
        // 图片模式但图片全丢了：同样回退预设壁纸
        const imagesMissing =
          Array.isArray(savedImages) && savedImages.length > 0 && !!effectiveImages && effectiveImages.length === 0;
        // 时间变换模式但没有任何完整分组（无可用视频）：同样回退预设壁纸，避免黑屏
        const timeMissing = !effectiveTimeGroups.some(isTimeBgGroupComplete);

        // 检测是否首次启动
        if (!hasLaunched) {
          // 首次启动默认没有背景（使用无背景时的纯灰底），不自动轮播
          const defaultMode: BackgroundMode = "none";
          setBackgroundMode(defaultMode);
          setCarouselEnabled(false);
          await store.set("background-mode", defaultMode);
          await store.set("carousel-enabled", false);
          await store.set("has-launched", true);
          await store.save();
        } else {
          // 非首次启动，加载保存的设置
          if (savedMode && ["none", "image", "dynamic", "time", "wallpaper"].includes(savedMode)) {
            if (
              (savedMode === "dynamic" && videoMissing) ||
              (savedMode === "image" && imagesMissing) ||
              (savedMode === "time" && timeMissing) ||
              (savedMode === "wallpaper" && !wallpaperEnabledEffective)
            ) {
              // 动态视频 / 自定义图片 / 时间变换分组已全部丢失：回退无背景纯灰底，而不是无声黑屏。
              // 回退要写盘 —— 不然下次启动又会走一遍「加载悬空模式 → 回退」的循环。
              setBackgroundMode("none");
              persist("background-mode", "none");
            } else {
              setBackgroundMode(savedMode as BackgroundMode);
            }
          } else if (savedMode === "preset" || savedMode === "mr") {
            // 自带的 4 张图片预设已移除（旧版 preset）或旧版 MR 霓虹背景已淘汰：统一回退无背景纯灰底
            setBackgroundMode("none");
            persist("background-mode", "none");
            if (savedCarousel === true) {
              setCarouselEnabled(false);
              persist("carousel-enabled", false);
            }
          }
          if (
            savedCarousel !== null &&
            savedCarousel !== undefined &&
            savedMode !== "preset" &&
            savedMode !== "mr"
          ) {
            setCarouselEnabled(savedCarousel);
          }
        }

        if (effectiveImages) {
          // 用校验/自愈后的图片列表（丢失项已剔除、悬空路径已改写）
          setCustomBgImages(effectiveImages);
          // 选中索引越界（丢失项被过滤后列表变短）就收敛到最后一张，并写回
          if (
            savedActiveIndex !== null &&
            savedActiveIndex !== undefined &&
            savedActiveIndex >= effectiveImages.length
          ) {
            const clamped = Math.max(0, effectiveImages.length - 1);
            setActiveBgIndex(clamped);
            persist("active-bg-index", clamped);
          }
        } else {
          setCustomBgImages([]);
        }
        if (savedActiveIndex !== null && savedActiveIndex !== undefined && !effectiveImages) {
          setActiveBgIndex(savedActiveIndex);
        }
        // 视频壁纸列表 + 当前选中：越界收敛；新数组键写入设置，同时同步旧的单视频键（兼容旧读取方）
        if (effectiveVideos.length > 0) {
          const clamped = Math.max(0, Math.min(effectiveActiveVideoIndex, effectiveVideos.length - 1));
          const needsWrite = videoListWasLegacy || videosPersistedChanged || clamped !== effectiveActiveVideoIndex;
          effectiveActiveVideoIndex = clamped;
          if (needsWrite) {
            persist("dynamic-bg-videos", effectiveVideos);
            persist("dynamic-bg-video", effectiveVideos[clamped]);
            persist("active-dynamic-video-index", clamped);
          }
        } else {
          effectiveActiveVideoIndex = 0;
        }
        dynamicBgVideosRef.current = effectiveVideos;
        activeDynamicVideoIndexRef.current = effectiveActiveVideoIndex;
        setDynamicBgVideos(effectiveVideos);
        setActiveDynamicVideoIndexState(effectiveActiveVideoIndex);
        setDynamicVideoRotateModeState(effectiveRotateMode);
        // 本机 Wallpaper Engine 壁纸：写入状态与镜像；校验把失效项剔掉了就同步写回设置
        wallpaperEngineItemsRef.current = effectiveWallpaperItems;
        activeWallpaperEngineIndexRef.current = effectiveWallpaperActiveIndex;
        // 没有可用壁纸 / 库缺失时不能保持“已启用”：wallpaperEnabledEffective 已在上面按
        // 「工坊开关 / 已下载开关联动 + 是否有可播资源」算好
        setWallpaperEngineEnabledState(wallpaperEnabledEffective);
        setWallpaperEngineItemsState(effectiveWallpaperItems);
        setActiveWallpaperEngineIndexState(effectiveWallpaperActiveIndex);
        if (wallpaperEngineEnabledEffective && !wallpaperEnabledEffective) {
          persist("wallpaper-engine-enabled", false);
        }
        if (wallpaperEnabledEffective && !wallpaperEngineEnabledEffective) {
          // 新开关单独开着（启动恢复）：补勾上方开关，保持联动状态一致
          persist("wallpaper-engine-enabled", true);
        }
        if (wallpaperItemsChanged) {
          if (effectiveWallpaperItems.length > 0) persist("wallpaper-engine-items", effectiveWallpaperItems);
          else persistDelete("wallpaper-engine-items");
        }
        // 已下载工坊壁纸：写入状态与镜像；失效项被剔除 / 越界索引修正时同步写回
        downloadedWallpapersRef.current = effectiveDownloaded;
        downloadedWallpaperEnabledRef.current = downloadedEnabledEffective;
        activeDownloadedIndexRef.current = effectiveDownloadedActiveIndex;
        setDownloadedWallpapersState(effectiveDownloaded);
        setDownloadedWallpaperEnabledState(downloadedEnabledEffective);
        setActiveDownloadedIndexState(effectiveDownloadedActiveIndex);
        if (savedDownloadedEnabled === true && !downloadedEnabledEffective) {
          persist("wallpaper-downloaded-enabled", false);
        }
        if (downloadedItemsChanged || (savedDownloadedActiveIndex ?? 0) !== effectiveDownloadedActiveIndex) {
          if (effectiveDownloaded.length > 0) {
            if (downloadedItemsChanged) persist("wallpaper-downloaded-items", effectiveDownloaded);
            persist("wallpaper-downloaded-active-index", effectiveDownloadedActiveIndex);
          } else {
            persistDelete("wallpaper-downloaded-items");
            persistDelete("wallpaper-downloaded-active-index");
          }
        }
        // 时间变换分组：写入状态与镜像，选中的分组不存在时清掉
        if (timeActiveId && !effectiveTimeGroups.some((g) => g.id === timeActiveId)) {
          timeActiveId = null;
          persistDelete("time-bg-active-group");
        }
        timeBgGroupsRef.current = effectiveTimeGroups;
        setTimeBgGroups(effectiveTimeGroups);
        timeBgActiveGroupIdRef.current = timeActiveId;
        setTimeBgActiveGroupIdState(timeActiveId);
        // 时间段边界：清洗非法数据；旧数据有误时顺带写回规范化后的值
        const effectiveBoundaries = sanitizeTimeBgBoundaries(savedTimeBoundariesRaw);
        if (
          savedTimeBoundariesRaw !== null &&
          savedTimeBoundariesRaw !== undefined &&
          JSON.stringify(effectiveBoundaries) !== JSON.stringify(savedTimeBoundariesRaw)
        ) {
          persist("time-bg-boundaries", effectiveBoundaries);
        }
        timeBgBoundariesRef.current = effectiveBoundaries;
        setTimeBgBoundaries(effectiveBoundaries);
        // 玻璃质感：优先读新的 glass-style；旧版只有 liquid-glass-enabled 布尔值，做一次迁移
        if (savedGlassStyle === "off" || savedGlassStyle === "liquid" || savedGlassStyle === "frost") {
          setGlassStyleState(savedGlassStyle);
        } else if (savedLiquidGlass !== null && savedLiquidGlass !== undefined) {
          setGlassStyleState(savedLiquidGlass ? "liquid" : "off");
        }
        if (savedLiquidGlassBlur !== null && savedLiquidGlassBlur !== undefined) {
          setLiquidGlassBlur(savedLiquidGlassBlur);
        }
        if (savedIslandLiquidGlass !== null && savedIslandLiquidGlass !== undefined) {
          setIslandLiquidGlassEnabled(savedIslandLiquidGlass);
        }
        if (savedIslandGlassMode === "real" || savedIslandGlassMode === "frosted") {
          setIslandGlassMode(savedIslandGlassMode);
        }
        if (savedBgBlur !== null && savedBgBlur !== undefined) {
          setBackgroundBlur(savedBgBlur);
        }
        if (savedJellyBounce !== null && savedJellyBounce !== undefined) {
          setJellyBounceEnabled(savedJellyBounce);
        }
      } catch (error) {
        console.error("Failed to load background settings:", error);
      }
}

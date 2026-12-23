import { useEffect, useRef } from "react";
import { Routes, Route, useLocation, useNavigate, Navigate } from "react-router-dom";
import { Box } from "@chakra-ui/react";
import { MainLayout } from "./components/ui/main-layout";
import HomePage from "./pages/HomePage";
import SettingsPage from "./pages/SettingsPage";
import { ErrorBoundary } from "./components/ui/error-boundary";
import { DynamicIslandHost } from "./components/ui/dynamic-island";
import { MusicIslandController } from "./components/ui/music-island-controller";
import { WallpaperDownloadController } from "./components/ui/wallpaper-download-controller";
import { TrayMenuController } from "./components/ui/tray-menu-controller";
import { ScrollPerformanceController } from "./components/ui/scroll-performance-controller";
import { readStartupPage, isValidStartupPage, STARTUP_PAGE_STORE_KEY } from "./config/startup-pages";
import { HOME_PAGE_ID } from "./lib/launchers";
import { store } from "./lib/store";

/**
 * 纯 UI 外壳版
 * -------------
 * 页面只剩两个：首页（程序启动器）/ 设置。
 *
 * 常驻挂载策略：
 *   首页**始终挂载**，切到设置只 display:none。
 *   原因：首页持有问候语轮播、程序列表等状态，按路由卸载会让每次切页
 *   都重新读一遍磁盘、重放一遍进场动画，看起来很"闪"。
 */

/**
 * 首次进入时按「设置 → 通用 → 默认启动页面」跳转。
 *
 * 只在 pathname 是根路径时执行一次：用户之后手动点侧边栏导航不能再被拽回去。
 * 用 replace 而不是 push，避免用户点后退又被弹回同一个页面。
 */
function useStartupRedirect() {
  const location = useLocation();
  const navigate = useNavigate();
  const done = useRef(false);

  useEffect(() => {
    if (done.current) return;
    // 只处理根路径（兼容 /index.html 直接打开的情况）
    if (location.pathname !== "/" && location.pathname !== "/index.html") {
      done.current = true;
      return;
    }
    done.current = true;

    // 设置.json（store）是权威，localStorage 只是首帧镜像：镜像缺失/过期
    // （换机、清 WebView 数据、手改设置.json）时必须以 store 为准。
    let cancelled = false;
    let finished = false;
    (async () => {
      let target = "/";
      try {
        const saved = await store.get<string>(STARTUP_PAGE_STORE_KEY);
        if (isValidStartupPage(saved)) {
          target = saved;
          try {
            localStorage.setItem(STARTUP_PAGE_STORE_KEY, saved);
          } catch {
            /* 镜像写失败不影响本次跳转 */
          }
        } else {
          // readStartupPage 内部已做白名单校验，非法值返回 "/"
          target = readStartupPage();
        }
      } catch {
        target = readStartupPage();
      }
      if (cancelled) return;
      finished = true;
      if (target && target !== "/") {
        navigate(target, { replace: true });
      }
    })();
    return () => {
      cancelled = true;
      // StrictMode 开发模式会「挂载→清理→再挂载」：还没跑完就允许下次重跑
      if (!finished) done.current = false;
    };
  }, [location.pathname, navigate]);
}

function App() {
  const location = useLocation();
  const path = location.pathname;
  // 兼容以 /index.html 打开的情况
  // 启动器有三个入口："/"（主页大分页）、"/p/:id"（其它大分页）、"/index.html"
  const isLauncher =
    path === "/" || path === "/index.html" || path.startsWith("/p/");
  const pageId = path.startsWith("/p/")
    ? decodeURIComponent(path.slice("/p/".length).replace(/\/+$/, ""))
    : HOME_PAGE_ID;

  useStartupRedirect();

  return (
    <MainLayout>
      {/* 启动器（主页 / 各大分页）：常驻，切页只换数据不卸载 */}
      <Box display={isLauncher ? "block" : "none"}>
        <ErrorBoundary area="首页">
          <HomePage pageId={pageId} active={isLauncher} />
        </ErrorBoundary>
      </Box>

      {/* 设置页按路由渲染 */}
      {!isLauncher && (
        <Routes location={location}>
          <Route
            path="/settings"
            element={
              <ErrorBoundary area="设置">
                <SettingsPage />
              </ErrorBoundary>
            }
          />
          {/* 兜底：任何未注册路径都回首页。
              历史书签里的 /hardware、/agent 之类会落到这里。 */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      )}

      {/* 灵动岛常驻：播放候选音乐时顶部显示歌名 / 时间 / 三条杠（需在 AudioProvider 内） */}
      <MusicIslandController />
      {/* 已下载工坊壁纸：下载完成 / 失败事件 → 写入列表 + 灵动岛提示 */}
      <WallpaperDownloadController />
      {/* 托盘右键菜单：把配置 + 收藏/最近/自定义入口解析结果推给后端 */}
      <TrayMenuController />
      {/* 滚动流畅模式：滚动期间临时降级玻璃模糊 / 折射 / 阴影 / 过渡，停手恢复 */}
      <ScrollPerformanceController />
      <DynamicIslandHost />
    </MainLayout>
  );
}

export default App;

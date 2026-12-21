"use client";

import { Box, Flex, HStack, IconButton, useColorModeValue } from "@chakra-ui/react";
import { LuMinus, LuSquare, LuCopy, LuX, LuMinimize2 } from "react-icons/lu";
import { useCallback, useEffect, useState } from "react";
import { store } from "@/lib/store";
import { win, waitForPywebview } from "@/lib/window-bridge";
import { getFullscreenState } from "@/lib/native-bridge";
import { useDynamicIsland } from "@/components/ui/dynamic-island";
import {
  getFullscreenSettingsSnapshot,
  maybeShowFullscreenHint,
  setFullscreenEnabled,
} from "@/lib/fullscreen";

export function TitleBar() {
  const iconColor = useColorModeValue("gray.600", "gray.400");
  const hoverColor = useColorModeValue("gray.800", "gray.200");
  const closeHoverColor = useColorModeValue("red.600", "red.400");
  const minimizeHoverBg = useColorModeValue("gray.100", "gray.700");
  const closeHoverBg = useColorModeValue("red.50", "red.900");
  const bgColor = useColorModeValue("whiteAlpha.800", "blackAlpha.800");

  const [navPosition, setNavPosition] = useState<"left" | "top">("left");
  const [isMaximized, setIsMaximized] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const toast = useDynamicIsland("monitor");

  // 等 pywebview 注入完成，再同步最大化 / 全屏状态；监听后端全屏切换事件
  useEffect(() => {
    let disposed = false;
    (async () => {
      await waitForPywebview();
      if (disposed) return;
      setIsMaximized(await win.isMaximized());
      const fs = await getFullscreenState();
      if (!disposed) setIsFullscreen(fs.fullscreen);
    })();
    const onFullscreenChanged = (e: Event) => {
      const fullscreen = !!(e as CustomEvent<{ fullscreen?: boolean }>).detail?.fullscreen;
      setIsFullscreen(fullscreen);
      if (fullscreen) setIsMaximized(false);
    };
    const onSettingsChanged = () => {
      if (!getFullscreenSettingsSnapshot().enabled) setIsFullscreen(false);
    };
    window.addEventListener("app-fullscreen-changed", onFullscreenChanged);
    window.addEventListener("fullscreen-settings-changed", onSettingsChanged);
    return () => {
      disposed = true;
      window.removeEventListener("app-fullscreen-changed", onFullscreenChanged);
      window.removeEventListener("fullscreen-settings-changed", onSettingsChanged);
    };
  }, []);

  // 读取导航栏位置（影响左上角留白）
  useEffect(() => {
    (async () => {
      const nv = await store.get<string>("nexbox_nav_position");
      if (nv === "top" || nv === "left") {
        setNavPosition(nv);
      } else {
        setNavPosition(localStorage.getItem("nexbox_nav_position") === "top" ? "top" : "left");
      }
    })();

    const handler = (e: CustomEvent) => setNavPosition(e.detail === "top" ? "top" : "left");
    window.addEventListener("nav-position-changed", handler as EventListener);
    return () => window.removeEventListener("nav-position-changed", handler as EventListener);
  }, []);

  // 整个标题栏可拖动窗口：系统标题栏已经去掉，这里把鼠标按下转成
  // 原生 WM_NCLBUTTONDOWN + HTCAPTION，拖动/贴边/多屏都由 Windows 处理。
  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest("button") || target.closest("input") || target.closest('[role="search"]')) {
      return;
    }
    void win.startDrag();
  }, []);

  const handleMinimize = () => {
    void win.minimize();
  };

  const handleMaximize = async () => {
    // 全屏中：点最大化按钮 = 退出全屏，并同步关掉设置里的全屏开关（避免重启又自动进全屏）
    if (isFullscreen || getFullscreenSettingsSnapshot().enabled) {
      const r = await setFullscreenEnabled(false);
      if (r.ok) {
        setIsFullscreen(false);
        setIsMaximized(false);
      }
      return;
    }
    const maximized = await win.toggleMaximize();
    setIsMaximized(maximized);
    // 每次最大化后提醒「可以使用设置里的全屏功能」——灵动岛只弹 3 次，之后不再打扰
    if (maximized) void maybeShowFullscreenHint((opts) => toast(opts));
  };

  const handleClose = () => {
    void win.close();
  };

  return (
    <Box
      position="fixed"
      top={0}
      left={0}
      right={0}
      h="48px"
      zIndex={999}
      onMouseDown={handleMouseDown}
      onDoubleClick={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest("button") || target.closest("input")) return;
        void handleMaximize();
      }}
      style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
    >
      <Flex justify="space-between" align="center" h="full" pl={4} pr={4}>
        {/* 左侧留空：应用名称已从标题栏移除（可在「设置 → 关于」里改） */}
        <Box
          flex={1}
          ml={navPosition === "top" ? "16px" : "112px"}
          transition="margin 0.4s cubic-bezier(0.4, 0, 0.2, 1)"
        />

        {/* 右侧：窗口控制（映射到 pywebview） */}
        <HStack
          id="window-controls"
          spacing={1}
          h="40px"
          align="center"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <IconButton
            icon={<LuMinus size={18} />}
            aria-label="最小化"
            variant="solid"
            borderRadius="full"
            bg={bgColor}
            backdropFilter="blur(10px)"
            color={iconColor}
            h="36px"
            minW="36px"
            w="36px"
            _hover={{ color: hoverColor, bg: minimizeHoverBg }}
            onClick={handleMinimize}
          />
          <IconButton
            icon={isFullscreen ? <LuMinimize2 size={15} /> : isMaximized ? <LuCopy size={15} /> : <LuSquare size={15} />}
            aria-label={isFullscreen ? "退出全屏" : isMaximized ? "还原" : "最大化"}
            variant="solid"
            borderRadius="full"
            bg={bgColor}
            backdropFilter="blur(10px)"
            color={iconColor}
            h="36px"
            minW="36px"
            w="36px"
            _hover={{ color: hoverColor, bg: minimizeHoverBg }}
            onClick={handleMaximize}
          />
          <IconButton
            icon={<LuX size={18} />}
            aria-label="关闭"
            variant="solid"
            borderRadius="full"
            bg={bgColor}
            backdropFilter="blur(10px)"
            color={iconColor}
            h="36px"
            minW="36px"
            w="36px"
            _hover={{ color: closeHoverColor, bg: closeHoverBg }}
            onClick={handleClose}
          />
        </HStack>
      </Flex>
    </Box>
  );
}

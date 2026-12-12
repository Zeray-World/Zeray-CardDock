/**
 * 内置查看器
 * ==========
 *
 * 给「不是可启动程序」的条目用（图片 / 视频 / 音频）。
 * 只在**文件位于程序目录 library/ 里**时可用：
 * 浏览器不允许页面直接读 file://，本地 HTTP 服务也只开放了 library 这一条路由 ——
 * 这是有意的，放开任意路径等于给页面一个「读全盘」的后门。
 *
 * 打不开的时候不装作能开：直接给一句原因 + 一个「用系统默认程序打开」的按钮。
 */

import { Box, Button, HStack, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, ModalOverlay, Text, Spinner, Center } from "@chakra-ui/react";
import { ExternalLink, X } from "lucide-react";
import { useEffect, useState } from "react";
import { libraryUrl } from "@/lib/native-bridge";
import { viewerKindOf, type LauncherItem } from "@/lib/launchers";

interface FileViewerProps {
  isOpen: boolean;
  item: LauncherItem | null;
  onClose: () => void;
  onOpenExternal: (item: LauncherItem) => void;
}

type ViewerState = "loading" | "ready" | "unsupported";

export function FileViewer({ isOpen, item, onClose, onOpenExternal }: FileViewerProps) {
  const [state, setState] = useState<ViewerState>("loading");
  const [src, setSrc] = useState("");
  const [message, setMessage] = useState("");
  const kind = item ? viewerKindOf(item.path) : null;

  useEffect(() => {
    if (!isOpen || !item) return;
    let cancelled = false;
    setState("loading");
    setSrc("");
    setMessage("");

    void (async () => {
      const r = await libraryUrl(item.path);
      if (cancelled) return;
      if (!r.ok) {
        setState("unsupported");
        setMessage(r.message || "这个文件不在程序目录里，内置查看器打不开");
        return;
      }
      setSrc(r.url);
      if (!kind) {
        setState("unsupported");
        setMessage("这个文件类型不支持内置预览（目前支持图片 / 视频 / 音频）");
        return;
      }
      setState("ready");
    })();

    return () => {
      cancelled = true;
    };
    // item 的 path 变了就要重新取 URL；用 id+path 做依赖避免对象引用抖动
  }, [isOpen, item?.id, item?.path, kind]);

  const title = item?.name ?? "查看";

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="6xl" isCentered motionPreset="scale">
      <ModalOverlay bg="rgba(4,7,14,0.82)" backdropFilter="blur(10px)" />
      <ModalContent
        bg="rgba(12,15,22,0.96)"
        border="1px solid rgba(255,255,255,0.12)"
        borderRadius="20px"
        overflow="hidden"
        mx={4}
        maxH="88vh"
      >
        <ModalHeader fontSize="15px" color="#F3F6FF" pr={12}>
          {title}
          <Text as="span" fontSize="11.5px" fontWeight="normal" color="rgba(214,226,245,0.55)" ml={2} noOfLines={1}>
            {item?.path}
          </Text>
        </ModalHeader>

        <ModalBody px={4} pb={2} display="flex" flexDirection="column" minH="240px">
          {state === "loading" && (
            <Center h="240px">
              <Spinner color="#8FB6FF" />
            </Center>
          )}

          {state === "ready" && kind === "image" && (
            <Center h="min(64vh, 640px)" bg="rgba(0,0,0,0.35)" borderRadius="14px" overflow="hidden">
              <img
                src={src}
                alt={title}
                style={{
                  maxWidth: "100%",
                  maxHeight: "min(64vh, 640px)",
                  objectFit: "contain",
                  display: "block",
                }}
              />
            </Center>
          )}

          {state === "ready" && kind === "video" && (
            <Center bg="rgba(0,0,0,0.45)" borderRadius="14px" overflow="hidden">
              <video
                src={src}
                controls
                autoPlay
                playsInline
                style={{ width: "100%", maxHeight: "min(64vh, 640px)", display: "block" }}
              />
            </Center>
          )}

          {state === "ready" && kind === "audio" && (
            <Box bg="rgba(0,0,0,0.35)" borderRadius="14px" p={6}>
              <Text fontSize="13px" color="rgba(214,226,245,0.7)" mb={3}>
                音频文件
              </Text>
              <audio src={src} controls autoPlay style={{ width: "100%" }} />
            </Box>
          )}

          {state === "unsupported" && (
            <Center h="240px" flexDirection="column" gap={2} px={6} textAlign="center">
              <Text fontSize="14px" color="#F3F6FF" fontWeight="medium">
                打不开这个文件的预览
              </Text>
              <Text fontSize="12.5px" color="rgba(214,226,245,0.6)" maxW="520px" lineHeight="tall">
                {message}
              </Text>
            </Center>
          )}
        </ModalBody>

        <ModalFooter pt={2}>
          <HStack spacing={2}>
            <Button
              size="sm"
              variant="ghost"
              color="rgba(214,226,245,0.7)"
              _hover={{ bg: "rgba(255,255,255,0.10)", color: "#fff" }}
              leftIcon={<X size={14} />}
              onClick={onClose}
            >
              关闭
            </Button>
            {item && (
              <Button
                size="sm"
                borderRadius="full"
                bg="rgba(255,255,255,0.12)"
                color="#EAF2FF"
                border="1px solid rgba(255,255,255,0.18)"
                leftIcon={<ExternalLink size={14} />}
                _hover={{ bg: "rgba(255,255,255,0.20)" }}
                onClick={() => onOpenExternal(item)}
              >
                用系统默认程序打开
              </Button>
            )}
          </HStack>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

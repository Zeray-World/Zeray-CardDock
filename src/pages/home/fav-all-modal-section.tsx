// 从 src/pages/HomePage.tsx 的 HomePage 拆分：首页收藏夹全览弹窗
import {
  Box,
  Text,
  HStack,
  VStack,
  Input,
  IconButton,
  Button,
  Tooltip,
  Flex,
  Spinner,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalHeader,
  ModalOverlay,
  useColorModeValue,
} from "@chakra-ui/react";
import { getContrastColor } from "@/lib/color-utils";
import { CheckCheck, ChevronRight, Heart, LayoutGrid, Plus, FolderPlus, Search, Sparkles, Stethoscope, Trash2, X, RefreshCw, ArrowUpDown, AlertTriangle, Grid2X2, Rows3, Play, Pause, SkipBack, SkipForward } from "lucide-react";
import { LauncherIconView } from "@/components/home/launcher-icons";

export function HomeFavAllModalSection(props: Record<string, any>) {
  const { favAllOpen, favorites, gotoSearchHit, handleOpen, setFavAllOpen, t, toggleFavoriteAt } = props;
  return (
    <>
<Modal isOpen={favAllOpen} onClose={() => setFavAllOpen(false)} isCentered size="xl">
        <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
        <ModalContent
          bg={t.modalBg}
          border="1px solid"
          borderColor={t.cardBorder}
          borderRadius="20px"
          backdropFilter={t.modalBackdropFilter}
          boxShadow="0 30px 80px -30px rgba(0,0,0,0.85)"
          color={t.cardText}
          mx={4}
        >
          <ModalHeader fontSize="15px">
            全部收藏
            <Text as="span" fontSize="11.5px" fontWeight="normal" color={t.cardTextSub} ml={2}>
              {favorites.length} 个 · 只支持取消收藏，细致管理请跳回原分页
            </Text>
          </ModalHeader>
          <ModalCloseButton
            color={t.cardTextSub}
            borderRadius="full"
            _hover={{ bg: t.cardOverlayBgHover, color: t.cardText }}
          />
          <ModalBody pb={4}>
            <Box
              display="grid"
              gap="10px"
              gridTemplateColumns="repeat(auto-fill, minmax(180px, 1fr))"
              maxH="440px"
              overflowY="auto"
              pr={1}
            >
              {favorites.map((f) => (
                <Box
                  key={`${f.owner.pageId}-${f.owner.tabId}-${f.item.id}`}
                  borderRadius="14px"
                  bg={t.cardOverlayBg}
                  border="1px solid"
                  borderColor={t.cardOverlayBorder}
                  p={2.5}
                  position="relative"
                  transition="all 0.16s ease"
                  _hover={{ bg: t.cardOverlayBgHover, borderColor: t.accentBorder }}
                >
                  <HStack spacing={2} align="flex-start">
                    <Flex
                      w="30px"
                      h="30px"
                      flexShrink={0}
                      align="center"
                      justify="center"
                      borderRadius="9px"
                      bg={t.cardTileBg}
                      overflow="hidden"
                    >
                      {f.item.icon ? (
                        <LauncherIconView icon={f.item.icon} size={20} />
                      ) : (
                        <Text fontSize="13px" fontWeight="bold" color={t.cardText}>
                          {(Array.from<string>(f.item.name)[0] ?? "?").toUpperCase()}
                        </Text>
                      )}
                    </Flex>
                    <Box minW={0} flex={1}>
                      <Text fontSize="12px" color={t.cardText} noOfLines={1}>
                        {f.item.name}
                      </Text>
                      <Text fontSize="10px" color={t.cardTextMuted} noOfLines={1}>
                        来自「{f.pageName} / {f.tabName}」
                      </Text>
                    </Box>
                  </HStack>
                  <HStack spacing={1.5} mt={2}>
                    <Button
                      size="xs"
                      h="24px"
                      px={2.5}
                      flex={1}
                      borderRadius="full"
                      bg={t.accent}
                      color={getContrastColor(t.accent)}
                      fontSize="11px"
                      _hover={{ filter: "brightness(1.1)" }}
                      onClick={() => {
                        setFavAllOpen(false);
                        void handleOpen(f.item);
                      }}
                    >
                      启动
                    </Button>
                    <Button
                      size="xs"
                      h="24px"
                      px={2.5}
                      borderRadius="full"
                      variant="ghost"
                      color="rgba(190,220,255,0.86)"
                      fontSize="11px"
                      _hover={{ bg: "rgba(90,160,255,0.26)", color: "#fff" }}
                      title="跳到它所在的分页去管理"
                      onClick={() => {
                        setFavAllOpen(false);
                        gotoSearchHit({
                          item: f.item,
                          pageName: f.pageName,
                          tabName: f.tabName,
                          pageId: f.owner.pageId,
                          tabId: f.owner.tabId,
                        });
                      }}
                    >
                      去原页
                    </Button>
                    <IconButton
                      aria-label="取消收藏"
                      size="xs"
                      h="24px"
                      minW="24px"
                      borderRadius="full"
                      variant="ghost"
                      color="rgba(255,190,205,0.9)"
                      _hover={{ bg: "rgba(255,90,120,0.26)", color: "#fff" }}
                      icon={<Heart size={12} />}
                      onClick={() => toggleFavoriteAt(f.owner)}
                    />
                  </HStack>
                </Box>
              ))}
            </Box>
          </ModalBody>
        </ModalContent>
      </Modal>
    </>
  );
}

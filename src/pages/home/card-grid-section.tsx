// 从 src/pages/HomePage.tsx 的 HomePage 拆分：首页卡片网格、收藏与最近区域
import {CardWindow,boxSelect} from "../../studio/grid";
import {quiet,studioCall,collectMeta,options,record,runPlan,cancelPlan,openOne} from "../../studio/runtime";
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
import { AnimatePresence, motion } from "framer-motion";
import { CheckCheck, ChevronRight, Heart, LayoutGrid, Plus, FolderPlus, Search, Sparkles, Stethoscope, Trash2, X, RefreshCw, ArrowUpDown, AlertTriangle, Grid2X2, Rows3, Play, Pause, SkipBack, SkipForward } from "lucide-react";
import {
  DEFAULT_TAB_ID,
  HOME_PAGE_ID,
  LAUNCHER_PREFS_CHANGED,
  LAUNCHER_DATA_RELOAD,
  LAUNCHER_PATHS_CHANGED,
  addIgnored,
  autoPageName,
  collectFavorites,
  createId,
  describeResourceKind,
  fileOpenModeLabel,
  findDuplicateItem,
  findItemOwner,
  isCompactPage,
  isCopiedItem,
  isExecutablePath,
  isLibraryPath,
  libraryPathsOfTabs,
  libraryPathsUsedElsewhere,
  loadLaunchers,
  loadPrefs,
  normalizeStoredPath,
  nextSort,
  patchItemAt,
  pushRecent,
  readPrefsSync,
  readRecentSync,
  removeRecentByIds,
  saveLaunchers,
  savePrefs,
  sortItems,
  humanAgo,
  viewerKindOf,
  type FavoriteEntry,
  type ItemOwner,
  type LauncherData,
  type LauncherItem,
  type LauncherPage,
  type LauncherPrefs,
  type LauncherTab,
  type RecentEntry,
  type TabSource,
} from "@/lib/launchers";
import { ProgramCard, cardGridStyle, type CardDensity } from "@/components/home/program-card";
import { LauncherIconView } from "@/components/home/launcher-icons";

export function HomeCardGridSection(props: Record<string, any>) {
  const { activePage, activeTab, beginDrag, data, density, dragging, dropOnCardById, favCollapsed, favGrid, favRestCount, favorites, gridStyle, handleOpen, handleReveal, isHome, items, launchingId, minimalActive, missingPaths, openCardMenu, prefs, rangeStart, recentItems, selectedIds, setDragging, setFavAllOpen, setFavCollapsed, setSelectedIds, studio, t, toggleSelect } = props;
  return (
    <>
<Box
        flex={1}
        minH={0}
        mt={3}
        display="flex"
        gap={3}
        flexDirection={isHome ? "row" : "column"}
      >
        {/* ---------- 左：应用卡片区（独立滚动） ---------- */}
        <Box
          flex={isHome ? 1 : 1}
          minW={0}
          minH={0}
          overflowY="auto"
          data-dock-scroll="true"
          onPointerDown={e=>{if(!minimalActive)boxSelect(e,setSelectedIds)}}
          style={{containerType:"inline-size"}}
          pr={1.5}
          sx={{
            "&::-webkit-scrollbar": { width: "6px" },
            "&::-webkit-scrollbar-track": { background: "transparent" },
            "&::-webkit-scrollbar-thumb": {
              background: "rgba(190,205,235,0.42)",
              borderRadius: "3px",
            },
            "&::-webkit-scrollbar-thumb:hover": { background: "rgba(210,225,255,0.62)" },
            scrollbarWidth: "thin",
          }}
        >
        {data === null ? (
          // 首帧：数据还在从磁盘读，别闪一个「没有程序」的空状态
          <Flex align="center" justify="center" h="160px" color={t.cardTextSub}>
            <Text fontSize="13px">正在读取程序列表…</Text>
          </Flex>
        ) : (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activePage?.id ?? "empty"}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            >
              {items.length ? (
                <Box
                  display="grid" className="ds-grid"
                  style={{gridTemplateColumns:studio.style.cols?"repeat("+studio.style.cols+",minmax(0,1fr))":studio.zoom?"repeat(auto-fill,minmax(min(100%,"+Math.max(100,(minimalActive?132:density==="compact"?236:320)+studio.zoom)+"px),1fr))":undefined}}
                  gap={minimalActive ? "12px" : gridStyle.gap}
                  // 极简模式：正方形卡片，固定列宽让每张卡接近 1:1
                  // 其余情况保持原有密度列宽（主页单独收窄）
                  gridTemplateColumns={
                    minimalActive
                      ? "repeat(auto-fill, minmax(132px, 1fr))"
                      : isHome
                        ? density === "compact"
                          ? "repeat(auto-fill, minmax(232px, 1fr))"
                          : // 主页左边占一大半：2 列宽卡，名字和路径能完整显示
                            // （3 列会把名字截成 "VS..."，看着很难受 —— 实测过）
                            "repeat(auto-fill, minmax(380px, 1fr))"
                        : gridStyle.columns
                  }
                  pb={2}
                >
                  <CardWindow key={activeTab?.id} enabled={!minimalActive} items={items} render={(item,index)=>(
                    <ProgramCard
                      key={item.id}
                      item={item}
                      index={index}
                      density={density}
                      launching={launchingId === item.id}
                      selected={selectedIds.has(item.id)}
                      missing={missingPaths.has(normalizeStoredPath(item.path))}
                      running={!!studio.running[item.path]}
                      onToggleSelect={(it,shift)=>{
                        const a=items.findIndex(i=>i.id===rangeStart.current)
                        if(shift&&a>=0)setSelectedIds(new Set([...selectedIds,...items.slice(Math.min(index,a),Math.max(index,a)+1).map(i=>i.id)]))
                        else toggleSelect(it)
                        rangeStart.current=it.id
                      }}
                      onLaunch={handleOpen}
                      onReveal={handleReveal}
                      onOpenMenu={(it, anchor) => openCardMenu(it, anchor)}
                      onDragStart={options.locked||item.locked?undefined:beginDrag}
                      onDragEnd={() => setDragging(null)}
                      onDropOnCard={() => dropOnCardById(item.id)}
                      dropHint={!!dragging && dragging.item.id !== item.id}
                      iconRules={prefs.iconRules}
                      minimal={minimalActive}
                    />
                  )}/>
                </Box>
              ) : (
                <Box
                  border="1.5px dashed"
                  borderColor={t.cardBorder}
                  borderRadius="20px"
                  bg={t.cardBg}
                  backdropFilter={t.backdropFilter}
                  px={6}
                  py={10}
                  textAlign="center"
                >
                  <VStack spacing={2.5}>
                    <Box color={t.cardTextSub}>
                      {activePage ? (
                        <LauncherIconView icon={activePage.icon} size={30} />
                      ) : (
                        <LayoutGrid size={30} />
                      )}
                    </Box>
                    <Text fontSize="14px" fontWeight="medium" color={t.cardText}>
                      {activePage ? `「${activePage.name}」还是空的` : "还没有分页"}
                    </Text>
                    <HStack spacing={1.5} color={t.cardTextMuted} fontSize="12.5px">
                      <Sparkles size={12} />
                      <Text>
                        点右上角「添加」—— 可以加单个程序或图片，也可以把一整个文件夹铺成卡片墙
                      </Text>
                    </HStack>
                  </VStack>
                </Box>
              )}
            </motion.div>
          </AnimatePresence>
        )}
        </Box>

        {/* ---------- 右：九宫格区（只有主页有；收藏 + 最近使用） ---------- */}
        {isHome && (
          <Box
            w="380px"
            flexShrink={0}
            minH={0}
            display="flex"
            flexDirection="column"
            gap={3}
            overflowY="auto"
            pr={0.5}
            sx={{
              "&::-webkit-scrollbar": { width: "6px" },
              "&::-webkit-scrollbar-track": { background: "transparent" },
              "&::-webkit-scrollbar-thumb": {
                background: "rgba(190,205,235,0.42)",
                borderRadius: "3px",
              },
              scrollbarWidth: "thin",
            }}
          >
            {/* 收藏九宫格 */}
            {favorites.length > 0 && (
              <Box
                flexShrink={0}
                borderRadius="18px"
                bg={t.cardBg}
                border="1px solid"
                borderColor={t.cardBorder}
                backdropFilter={t.backdropFilter}
                px={2.5}
                py={2.5}
                data-grid-panel="favorites"
              >
                <HStack spacing={1.5} mb={2} align="center">
                  <Box color="#FF9BB5" lineHeight={0}>
                    <Heart size={12} fill="#FF9BB5" />
                  </Box>
                  <Text fontSize="12px" fontWeight="medium" color={t.cardText} lineHeight="1">
                    收藏
                  </Text>
                  <Text fontSize="10px" color={t.cardTextMuted} lineHeight="1">
                    {favorites.length}
                  </Text>
                  <Box flex={1} />
                  <Box
                    as="button"
                    px={1.5}
                    h="16px"
                    borderRadius="full"
                    bg={t.cardOverlayBg}
                    color={t.cardTextSub}
                    fontSize="9.5px"
                    lineHeight="1"
                    _hover={{ bg: t.cardOverlayBgHover, color: t.cardText }}
                    onClick={() => setFavCollapsed((v) => !v)}
                  >
                    {favCollapsed ? "展开" : "收起"}
                  </Box>
                </HStack>

                {!favCollapsed && (
                  <Box
                    display="grid"
                    gap="7px"
                    // 三列九宫格：一个图标 + 下方名字，只支持点击启动
                    gridTemplateColumns="repeat(3, minmax(0, 1fr))"
                  >
                    {favGrid.map((f) => {
                      const missingHit = missingPaths.has(normalizeStoredPath(f.item.path));
                      return (
                        <Box
                          key={`${f.owner.pageId}-${f.owner.tabId}-${f.item.id}`}
                          as="button"
                          title={`${f.item.name}\n来自「${f.pageName} / ${f.tabName}」`}
                          data-fav-cell="1"
                          onClick={() => void handleOpen(f.item)}
                          display="flex"
                          flexDirection="column"
                          alignItems="center"
                          gap={1}
                          px={1}
                          py={1.5}
                          borderRadius="11px"
                          bg={t.cardOverlayBg}
                          border="1px solid"
                          borderColor={
                            missingHit ? "rgba(255,132,132,0.6)" : t.cardOverlayBorder
                          }
                          transition="all 0.16s ease"
                          _hover={{
                            bg: t.accentSoft,
                            borderColor: t.accentBorder,
                            transform: "translateY(-1px)",
                          }}
                          _active={{ transform: "scale(0.96)" }}
                        >
                          <Flex
                            w="34px"
                            h="34px"
                            align="center"
                            justify="center"
                            borderRadius="10px"
                            bg={t.cardTileBg}
                            overflow="hidden"
                          >
                            {f.item.icon ? (
                              <LauncherIconView icon={f.item.icon} size={23} />
                            ) : (
                              <Text fontSize="12px" fontWeight="bold" color={t.cardText}>
                                {(Array.from<string>(f.item.name)[0] ?? "?").toUpperCase()}
                              </Text>
                            )}
                          </Flex>
                          <Text
                            fontSize="11px"
                            color={t.cardTextSub}
                            noOfLines={1}
                            w="100%"
                            textAlign="center"
                            lineHeight="1.3"
                          >
                            {f.item.name}
                          </Text>
                        </Box>
                      );
                    })}

                    {/* 超过 9 张：右下角小箭头 → 全部收藏 */}
                    {favRestCount > 0 && (
                      <Box
                        as="button"
                        gridColumn="3"
                        h="100%"
                        minH="46px"
                        display="flex"
                        flexDirection="column"
                        alignItems="center"
                        justifyContent="center"
                        gap={0.5}
                        borderRadius="11px"
                        bg={t.activeBg}
                        border="1px solid"
                        borderColor={t.activeBorder}
                        color="#fff"
                        title={`还有 ${favRestCount} 个收藏，点开看全部`}
                        _hover={{ bg: t.activeBg, borderColor: t.accentBorder }}
                        onClick={() => setFavAllOpen(true)}
                        data-fav-more="1"
                      >
                        <ChevronRight size={14} />
                        <Text fontSize="9px" lineHeight="1">
                          +{favRestCount}
                        </Text>
                      </Box>
                    )}
                  </Box>
                )}
              </Box>
            )}

            {/* 最近使用（九宫格下方，横向三列网格） */}
            {recentItems.length > 0 && (
              <Box
                flexShrink={0}
                borderRadius="18px"
                bg={t.cardBg}
                border="1px solid"
                borderColor={t.cardBorder}
                backdropFilter={t.backdropFilter}
                px={2.5}
                py={2.5}
                data-grid-panel="recent"
              >
                <HStack spacing={1.5} mb={2} align="center">
                  <Text fontSize="12px" fontWeight="medium" color={t.cardText} lineHeight="1">
                    最近使用
                  </Text>
                  <Text fontSize="10px" color={t.cardTextMuted} lineHeight="1">
                    {recentItems.length}
                  </Text>
                </HStack>
                <Box
                  display="grid"
                  gap="7px"
                  gridTemplateColumns="repeat(3, minmax(0, 1fr))"
                >
                  {recentItems.slice(0, 9).map((it) => (
                    <Box
                      key={`recent-${it.id}`}
                      as="button"
                      title={`${it.name}\n${it.path}`}
                      onClick={() => void handleOpen(it)}
                      display="flex"
                      flexDirection="column"
                      alignItems="center"
                      gap={1}
                      px={1}
                      py={1.5}
                      borderRadius="11px"
                      bg={t.cardOverlayBg}
                      border="1px solid"
                      borderColor={
                        missingPaths.has(normalizeStoredPath(it.path))
                          ? "rgba(255,132,132,0.55)"
                          : t.cardOverlayBorder
                      }
                      transition="all 0.16s ease"
                      _hover={{
                        bg: t.accentSoft,
                        borderColor: t.accentBorder,
                        transform: "translateY(-1px)",
                      }}
                      _active={{ transform: "scale(0.96)" }}
                    >
                      <Flex
                        w="34px"
                        h="34px"
                        align="center"
                        justify="center"
                        borderRadius="10px"
                        bg={t.cardTileBg}
                        overflow="hidden"
                      >
                        {it.icon ? (
                          <LauncherIconView icon={it.icon} size={23} />
                        ) : (
                          <Text fontSize="12px" fontWeight="bold" color={t.cardText}>
                            {(Array.from<string>(it.name)[0] ?? "?").toUpperCase()}
                          </Text>
                        )}
                      </Flex>
                      <Text
                        fontSize="10px"
                        color={t.cardTextSub}
                        noOfLines={1}
                        w="100%"
                        textAlign="center"
                        lineHeight="1.3"
                      >
                        {it.name}
                      </Text>
                    </Box>
                  ))}
                </Box>
              </Box>
            )}

            {/* 两个区都空时给一句提示，别让右边是个空白条 */}
            {favorites.length === 0 && recentItems.length === 0 && (
              <Box
                borderRadius="18px"
                bg={t.cardBg}
                border={`1.5px dashed ${t.cardBorder}`}
                backdropFilter={t.backdropFilter}
                px={3}
                py={6}
                textAlign="center"
                data-grid-panel="empty"
              >
                <Box color={t.cardTextMuted} mb={1.5} lineHeight={0}>
                  <Heart size={22} />
                </Box>
                <Text fontSize="11.5px" color={t.cardTextSub} lineHeight="tall">
                  还没有收藏
                </Text>
                <Text fontSize="10.5px" color={t.cardTextMuted} mt={1} lineHeight="tall">
                  任意卡片的 ⋮ →「收藏到主页」
                </Text>
              </Box>
            )}
          </Box>
        )}
      </Box>
    </>
  );
}

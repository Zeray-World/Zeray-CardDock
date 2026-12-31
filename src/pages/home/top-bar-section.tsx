import { homeControlStyle } from "@/hooks/use-theme-surface";
// 从 src/pages/HomePage.tsx 的 HomePage 拆分：首页顶部签名、提权、音频与控制栏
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
import {
  LuPencil,
  LuCheck,
  LuX,
  LuRotateCcw,
  LuShieldAlert,
  LuShieldCheck,
} from "react-icons/lu";
import { CheckCheck, ChevronRight, Heart, LayoutGrid, Plus, FolderPlus, Search, Sparkles, Stethoscope, Trash2, X, RefreshCw, ArrowUpDown, AlertTriangle, Grid2X2, Rows3, Play, Pause, SkipBack, SkipForward } from "lucide-react";
import { LauncherIconView } from "@/components/home/launcher-icons";

export function HomeTopBarSection(props: Record<string, any>) {
  const { activePage, adaptiveTextColor, adminLoading, audioIsPlaying, audioSourceMode, audioTracks, draft, elevating, greeting, greetingDisplayColor, greetingDisplayShadow, greetingEmoji, greetingIndex, greetingList, greetingMain, handleAudioNext, handleAudioPlayClick, handleAudioPrev, handleCancel, handleElevate, handleReset, handleSave, inputRef, isAdminUser, isEditing, isHome, prefs, runHealthCheck, setAddMenuOpen, setDeletePageOpen, setDraft, setIsEditing, setPageModal, setSearchOpen, studio, subColor, t, toggleMinimalMode } = props;
  return (
    <>
<Flex align="flex-start" justify="space-between" gap={4} flexShrink={0}>
        <Box minW={0} flex={1}>
          {!isHome ? (
            /* 大分页：顶上显示这一页自己的名字和图标，不显示问候语 */
            <HStack spacing={3} align="center">
              <Flex
                w="38px"
                h="38px"
                align="center"
                justify="center"
                borderRadius="12px"
                bg={t.controlBg}
                border="1px solid"
                borderColor={t.controlBorder}
                backdropFilter={t.backdropFilter}
                color={t.controlText}
              >
                <LauncherIconView icon={activePage?.icon ?? "preset:grid"} size={20} />
              </Flex>
              <Text
                fontSize="3xl"
                fontWeight="bold"
                color={adaptiveTextColor.text}
                textShadow={adaptiveTextColor.shadow}
                lineHeight="1.4"
                noOfLines={1}
              >
                {activePage?.name ?? "分页"}
              </Text>
              {activePage && (
                <Button
                  aria-label="重命名这个分页"
                  title="改名 / 换图标"
                  size="xs"
                  height="24px"
                  px={2.5}
                  borderRadius="full"
                  leftIcon={<LuPencil size={11} />}
                  bg={t.controlBg}
                  color={t.controlText}
                  border="1px solid"
                  borderColor={t.controlBorder}
                  backdropFilter={t.backdropFilter}
                  fontSize="2xs"
                  fontWeight="normal"
                  flexShrink={0}
                  _hover={{ bg: t.controlBgHover, borderColor: t.cardBorderHover }}
                  _active={{ transform: "scale(0.96)" }}
                  onClick={() => setPageModal({ mode: "edit", scope: "big", page: activePage })}
                >
                  改名
                </Button>
              )}
            </HStack>
          ) : isEditing ? (
            <HStack spacing={2} align="center" maxW="680px">
              <Input
                ref={inputRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSave();
                  if (e.key === "Escape") handleCancel();
                }}
                placeholder="输入你想显示的文字，留空则恢复自动问候"
                size="md"
                // 皮肤跟着主题：玻璃模式半透明底 + 模糊，纯色模式不透明底
                bg={t.controlBg}
                color={t.controlText}
                borderColor={t.controlBorder}
                _placeholder={{ color: t.cardTextMuted }}
                _hover={{ borderColor: t.cardBorderHover }}
                _focus={{ borderColor: t.accentBorder, boxShadow: "none" }}
                backdropFilter={t.backdropFilter}
                borderRadius="xl"
                fontSize="lg"
                fontWeight="medium"
              />
              <IconButton
                aria-label="保存"
                icon={<LuCheck size={15} />}
                size="sm"
                borderRadius="full"
                bg="rgba(56,161,105,0.92)"
                color="white"
                _hover={{ bg: "rgba(72,187,120,1)" }}
                title="保存（Enter）"
                onClick={handleSave}
              />
              <IconButton
                aria-label="取消"
                icon={<LuX size={15} />}
                size="sm"
                borderRadius="full"
                bg={t.controlBgHover}
                color={t.controlText}
                _hover={{ bg: t.controlBgHover }}
                title="取消（Esc）"
                onClick={handleCancel}
              />
              <IconButton
                aria-label="恢复默认"
                icon={<LuRotateCcw size={14} />}
                size="sm"
                borderRadius="full"
                bg={t.controlBgHover}
                color={t.controlText}
                _hover={{ bg: t.controlBgHover }}
                title="恢复自动问候"
                onClick={handleReset}
              />
            </HStack>
          ) : (
            <HStack spacing={2.5} align="center">
              <Text
                fontSize="3xl"
                fontWeight="bold"
                color={greetingDisplayColor}
                textShadow={greetingDisplayShadow}
                lineHeight="1.4"
                className="home-greeting-color-text"
              >
                {greetingEmoji ? (
                  <>
                    {greetingMain}
                    <span style={{ whiteSpace: "nowrap" }}>{greetingEmoji}</span>
                  </>
                ) : (
                  greeting
                )}
              </Text>
              {/* 编辑按钮：必须明显可见。
                  之前是 ghost + opacity 0.55 + 14px 图标，在亮色壁纸上几乎看不见，
                  用户会以为"没有加这个按钮"。改成深底胶囊 + 文字"编辑"。 */}
              <Button
                aria-label="编辑问候语"
                title="点击修改这句文字"
                size="xs"
                height="24px"
                px={2.5}
                borderRadius="full"
                leftIcon={<LuPencil size={11} />}
                bg={t.controlBg}
                color={t.controlText}
                border="1px solid"
                borderColor={t.controlBorder}
                backdropFilter={t.backdropFilter}
                fontSize="2xs"
                fontWeight="normal"
                flexShrink={0}
                _hover={{ bg: t.controlBgHover, borderColor: t.cardBorderHover }}
                _active={{ transform: "scale(0.96)" }}
                onClick={() => setIsEditing(true)}
              >
                编辑
              </Button>
            </HStack>
          )}
          {/* 展示自定义状态：有轮播时显示「第 N/M 条」，让用户知道正在轮播 */}
          {isHome && greetingList.length > 0 && !isEditing && (
            <Text fontSize="xs" color={subColor} mt={1} opacity={0.7}>
              自定义问候
              {greetingList.length > 1
                ? ` · 第 ${greetingIndex + 1}/${greetingList.length} 条`
                : ""}
            </Text>
          )}

          {/* 一键提权 + 音频播放控制：只在主页显示 */}
          <Box mt={3}>
            {isHome && (
              <HStack spacing={2} align="center">
                {adminLoading
                  ? null
                  : isAdminUser
                    ? (
                      <HStack spacing={1.5} opacity={0.75}>
                        <LuShieldCheck size={13} color="#38A169" />
                        <Text fontSize="xs" color={subColor}>
                          已以管理员权限运行
                        </Text>
                      </HStack>
                    )
                    : (
                      <Tooltip label="以管理员身份重新启动（会弹出 UAC 确认）" hasArrow>
                        <Button
                          size="xs"
                          borderRadius="full"
                          leftIcon={<LuShieldAlert size={13} />}
                          bg={t.controlBg}
                          color={t.controlText}
                          border="1px solid"
                          borderColor={t.controlBorder}
                          backdropFilter={t.backdropFilter}
                          _hover={{ bg: t.controlBgHover, borderColor: t.cardBorderHover }}
                          fontSize="xs"
                          fontWeight="normal"
                          isLoading={elevating}
                          loadingText="正在提权…"
                          onClick={handleElevate}
                        >
                          一键提权
                        </Button>
                      </Tooltip>
                    )}

                {/* 音频控制：候选音乐为空且来源不是 MP4 时只有播放按钮；有候选音乐时左右出现上一首/下一首 */}
                <HStack spacing={1.5} align="center">
                  {audioSourceMode !== "video" && audioTracks.length > 0 && (
                    <Tooltip label="上一首" hasArrow>
                      <IconButton
                        aria-label="上一首"
                        icon={<SkipBack size={13} />}
                        size="xs"
                        h="28px"
                        w="28px"
                        minW="28px"
                        borderRadius="full"
                        bg={t.controlBg}
                        color={t.controlText}
                        border="1px solid"
                        borderColor={t.controlBorder}
                        backdropFilter={t.backdropFilter}
                        _hover={{ bg: t.controlBgHover, borderColor: t.cardBorderHover }}
                        _active={{ transform: "scale(0.94)" }}
                        onClick={handleAudioPrev}
                      />
                    </Tooltip>
                  )}
                  <Tooltip
                    label={
                      audioSourceMode === "video"
                        ? "开关壁纸自带音乐"
                        : audioIsPlaying
                          ? "暂停"
                          : "播放"
                    }
                    hasArrow
                  >
                    <IconButton
                      aria-label={audioIsPlaying ? "暂停音乐" : "播放音乐"}
                      icon={audioIsPlaying ? <Pause size={13} /> : <Play size={13} />}
                      size="xs"
                      h="28px"
                      w="28px"
                      minW="28px"
                      borderRadius="full"
                      bg={t.controlBg}
                      color={t.controlText}
                      border="1px solid"
                      borderColor={t.controlBorder}
                      backdropFilter={t.backdropFilter}
                      _hover={{ bg: t.controlBgHover, borderColor: t.cardBorderHover }}
                      _active={{ transform: "scale(0.94)" }}
                      onClick={handleAudioPlayClick}
                    />
                  </Tooltip>
                  {audioSourceMode !== "video" && audioTracks.length > 0 && (
                    <Tooltip label="下一首" hasArrow>
                      <IconButton
                        aria-label="下一首"
                        icon={<SkipForward size={13} />}
                        size="xs"
                        h="28px"
                        w="28px"
                        minW="28px"
                        borderRadius="full"
                        bg={t.controlBg}
                        color={t.controlText}
                        border="1px solid"
                        borderColor={t.controlBorder}
                        backdropFilter={t.backdropFilter}
                        _hover={{ bg: t.controlBgHover, borderColor: t.cardBorderHover }}
                        _active={{ transform: "scale(0.94)" }}
                        onClick={handleAudioNext}
                      />
                    </Tooltip>
                  )}
                </HStack>
              </HStack>
            )}
          </Box>
        </Box>

        {/* 右上角：第一行 添加 / 添加分页 / 删除分页；第二行 搜索 / 体检 */}
        <VStack spacing={2} flexShrink={0} pt={1} align="flex-end">
          <HStack spacing={2}>
            {/*
              以前这里有 4 个按钮都在做"添加"（添加 / 复制程序 / 复制目录 / 导入目录），
              名字互相比不出来，用户原话「太麻烦了，一眼看不出来该点哪个」。
              现在合并成一个入口，点开是三张卡片式选项，每张写明"会建几张卡"。
              见 components/home/add-menu.tsx。
            */}
            <Button
              size="sm"
              h="36px"
              px={4}
              borderRadius="full"
              leftIcon={<Plus size={15} />}
              // 皮肤跟着「设置 → 外观 → 玻璃效果」走：玻璃模式半透明 + 模糊，
              // 纯色模式不透明；边框用主题色，不再写死紫色。
              bg={t.controlBg}
              color={t.controlText}
              fontSize="13px"
              fontWeight="medium"
              border="1px solid"
              borderColor={t.accentBorder}
              backdropFilter={t.backdropFilter}
              _hover={{
                bg: t.controlBgHover,
                color: t.controlTextHover,
                transform: "translateY(-1px)",
              }}
              _active={{ transform: "scale(0.97)" }}
              transition="transform 0.18s ease, background 0.18s ease"
              isDisabled={!activePage}
              onClick={() => setAddMenuOpen(true)}
              title="添加卡片：单个程序/文件、一整个文件夹、或者把文件夹里每个东西都建一张卡"
              data-add-btn="1"
            >
              添加
            </Button>
            <Button
              size="sm"
              h="36px"
              px={4}
              borderRadius="full"
              leftIcon={<FolderPlus size={15} />}
              // 和「添加」同一套主题皮肤：玻璃/纯色自动切换，字色跟明暗模式
              bg={t.controlBg}
              color={t.controlText}
              fontSize="13px"
              fontWeight="medium"
              border="1px solid"
              borderColor={t.controlBorder}
              backdropFilter={t.backdropFilter}
              _hover={{
                bg: t.controlBgHover,
                color: t.controlTextHover,
                transform: "translateY(-1px)",
              }}
              _active={{ transform: "scale(0.97)" }}
              transition="transform 0.18s ease, background 0.18s ease"
              onClick={() => setPageModal({ mode: "create", page: null })}
              title="新建分页（大分页进导航栏 / 小分页进标签条）"
            >
              添加分页
            </Button>
            <Button
              size="sm"
              h="36px"
              px={4}
              borderRadius="full"
              leftIcon={<Trash2 size={15} />}
              // 删除是危险操作：底色仍跟主题皮肤，只有描边/字保留红色语义
              bg={t.controlBg}
              color="#FFD7D7"
              fontSize="13px"
              fontWeight="medium"
              border="1px solid rgba(255,140,140,0.40)"
              backdropFilter={t.backdropFilter}
              _hover={{
                bg: "rgba(120,32,32,0.62)",
                color: "#fff",
                transform: "translateY(-1px)",
              }}
              _active={{ transform: "scale(0.97)" }}
              transition="transform 0.18s ease, background 0.18s ease"
              onClick={() => setDeletePageOpen(true)}
              title="删除一个分页（会连带删掉它复制的文件）"
            >
              删除分页
            </Button>
          </HStack>

          <HStack spacing={2}>
            <Button
              size="xs"
              h="30px"
              px={3.5}
              borderRadius="full"
              leftIcon={<Search size={13} />}
              {...homeControlStyle(t)}
              fontSize="12px"
              fontWeight="normal"
              onClick={() => setSearchOpen(true)}
              title="全局搜索（Ctrl+K）：按名字 / 路径 / 分页搜，回车直接启动"
            >
              搜索
            </Button>
            <Button
              size="xs"
              h="30px"
              px={3.5}
              borderRadius="full"
              leftIcon={<Stethoscope size={13} />}
              bg={t.controlBg}
              color={t.controlText}
              fontSize="12px"
              fontWeight="normal"
              border="1px solid"
              borderColor={t.controlBorder}
              backdropFilter={t.backdropFilter}
              _hover={{ bg: t.controlBgHover, color: t.controlTextHover }}
              onClick={() => void runHealthCheck()}
              title="全量体检：扫出失效路径、重复卡片"
            >
              体检
            </Button>
          </HStack>

          {/* 第三行：极简模式开关（首页禁用——首页不受极简模式影响） */}
          <HStack spacing={2}>
            <Button
              size="xs"
              h="30px"
              px={3.5}
              borderRadius="full"
              leftIcon={prefs.minimalMode ? <Rows3 size={13} /> : <Grid2X2 size={13} />}
              {...homeControlStyle(t)}
              fontSize="12px"
              fontWeight="normal"
              isDisabled={isHome}
              onClick={toggleMinimalMode}
              title={
                isHome
                  ? "极简模式只作用于其它分页，首页不受影响"
                  : prefs.minimalMode
                    ? "退出极简模式：卡片恢复图标 + 名字 + 路径 + 菜单按钮"
                    : "极简模式：卡片变成正方形（图标 + 名字），点卡片直接启动，右键出菜单"
              }
              data-minimal-toggle="1"
            >
              {prefs.minimalMode ? "退出极简" : "极简模式"}
            </Button>
            <Button size="xs" h="30px" px={3.5} borderRadius="full" {...homeControlStyle(t)} fontSize="12px" fontWeight="normal" onClick={()=>studio.show("library")}>工作台</Button>
            <button className="studio-resume ds-action" onClick={()=>quiet(false,"manual")}>恢复媒体</button>
          </HStack>
        </VStack>
      </Flex>
    </>
  );
}

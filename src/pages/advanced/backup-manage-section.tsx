// 从 src/pages/AdvancedPage.tsx 的 AdvancedPage 拆分：备份列表面板与删除确认弹窗
import {
  Box,
  Divider,
  HStack,
  VStack,
  Text,
  Badge,
  Button,
  Input,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalOverlay,
  Spinner,
  useColorModeValue,
} from "@chakra-ui/react";
import { BackupsPanel } from "@/components/home/launcher-tools";
import {
  setAlwaysOnTop,
  getAlwaysOnTop,
  listBackups,
  restoreBackup,
  deleteBackups,
  openFolder,
  extractProgramIcon,
  pickBackgroundFile,
  saveLauncherIcon,
  getThumbnailCacheInfo,
  clearThumbnailCache,
  getArchiveTools,
  installArchiveBackend,
  setGlobalHotkeys,
  setHotkeySuspended,
  readMainLog,
  clearMainLog,
  openMainLogFolder,
  openMainLogFile,
  type BackupItem,
  type ArchiveToolsStatus,
  type GlobalHotkeyResult,
} from "@/lib/native-bridge";

export function BackupManageSection(props: Record<string, any>) {
  const { backupBusyId, backups, backupsLoading, backupsOpen, dangerSoft, deleteConfirm, handleDeleteBackups, handleRestoreBackup, setBackupsOpen, setDeleteConfirm, toast } = props;
  return (
    <>
<BackupsPanel
        isOpen={backupsOpen}
        items={backups}
        loading={backupsLoading}
        busyId={backupBusyId}
        onClose={() => setBackupsOpen(false)}
        onOpenDir={(item) => {
          void openFolder(item.dir).then((r) => {
            if (!r.ok) {
              toast({
                title: "打不开文件夹",
                description: r.message || item.dir,
                status: "error",
                duration: 3600,
                isClosable: true,
              });
            } else if (r.degraded) {
              toast({
                title: "这个目录已经不存在了",
                description: r.message,
                status: "warning",
                duration: 4800,
                isClosable: true,
              });
            }
          });
        }}
        onRestore={(item) => void handleRestoreBackup(item)}
        onDelete={(ids) => setDeleteConfirm({ ids, scope: "selected" })}
        onDeleteAll={(ids) => setDeleteConfirm({ ids, scope: "all" })}
      />

      {/* 删备份的二次确认：删除不可逆，「删除选中」也必须先确认 */}
      <Modal
        isOpen={deleteConfirm !== null}
        onClose={() => setDeleteConfirm(null)}
        isCentered
        size="sm"
      >
        <ModalOverlay bg="var(--z-overlay)" backdropFilter="var(--z-backdrop)" />
        <ModalContent
          bg="var(--z-panel-bg)"
          border="1px solid var(--z-panel-border)"
          borderRadius="20px"
          color="var(--z-text)"
          backdropFilter="var(--z-backdrop)"
          mx={4}
        >
          <ModalHeader fontSize="15px">
            {deleteConfirm?.scope === "all"
              ? `把 ${deleteConfirm?.ids.length ?? 0} 份备份全删掉？`
              : `删除选中的 ${deleteConfirm?.ids.length ?? 0} 份备份？`}
          </ModalHeader>
          <ModalCloseButton color="var(--z-text-sub)" borderRadius="full" />
          <ModalBody pb={2}>
            <Text fontSize="12.5px" color="var(--z-text-sub)" lineHeight="tall">
              这些备份里的文件会被彻底删除，
              <Text as="span" color={dangerSoft} fontWeight="semibold">
                删了就找不回来
              </Text>
              。如果只是想清理磁盘，建议先点「管理备份」逐个打开看看再删。
            </Text>
          </ModalBody>
          <ModalFooter pt={3}>
            <Button
              size="sm"
              variant="ghost"
              mr={2}
              color="var(--z-text-sub)"
              _hover={{ bg: "var(--z-field-bg-hover)", color: "var(--z-text)" }}
              onClick={() => setDeleteConfirm(null)}
            >
              取消
            </Button>
            <Button
              size="sm"
              px={5}
              borderRadius="full"
              bg="linear-gradient(135deg, #FF6B6B 0%, #E03B3B 100%)"
              color="#fff"
              _hover={{ filter: "brightness(1.08)" }}
              onClick={() => {
                const ids = deleteConfirm?.ids ?? [];
                setDeleteConfirm(null);
                void handleDeleteBackups(ids);
              }}
            >
              {deleteConfirm?.scope === "all" ? "全部删除" : "删除选中"}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </>
  );
}

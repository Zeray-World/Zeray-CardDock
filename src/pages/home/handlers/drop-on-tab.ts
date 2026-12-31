// 从 src/pages/HomePage.tsx 的 HomePage 拆分：拖拽卡片到分页标签移动
import { GREETING_STORE_KEY, LAUNCH_DEDUPE_MS, backupArchiveOf, getItemAtSafe, getTabItemsSafe, isDirectoryItem, planLibraryRemoval, rememberTabDeletion, replaceTabItems, splitEmojiBlock } from "../home-utils";

export function DropOnTabLogic(deps: Record<string, any>, arg0: any, arg1: any) {
  const { data, dragging, persist, rememberSourceAfterMove, setDragging, toast } = deps;
  const pageId = arg0;
  const tabId = arg1;
if (!data || !dragging) return;
    const from = dragging.owner;
    if (from.pageId === pageId && from.tabId === tabId) {
      // 拖回自己原来的标签：不做事（避免误把卡片挪到末尾）
      setDragging(null);
      return;
    }
    const item = getItemAtSafe(data, from);
    if (!item) {
      setDragging(null);
      return;
    }
    const sourceItems = getTabItemsSafe(data, from);
    let nextData = replaceTabItems(
      data,
      from.pageId,
      from.tabId,
      sourceItems.filter((_, i) => i !== from.index)
    );
    const destItems = getTabItemsSafe(nextData, { pageId, tabId, index: 0 });
    nextData = replaceTabItems(nextData, pageId, tabId, [...destItems, item]);
    // 从原标签移走了自动卡片 → 记删除记忆，否则刷新会把它加回原标签造成重复
    nextData = rememberSourceAfterMove(nextData, from, item);
    void persist(nextData);
    setDragging(null);
    const page = data.pages.find((p) => p.id === pageId);
    const tab = page?.tabs.find((t) => t.id === tabId);
    toast({
      title: "已移动",
      description: `「${item.name}」→「${page?.name ?? ""} / ${tab?.name ?? ""}」`,
      status: "success",
      duration: 2200,
      isClosable: true,
    });
  
}

// 从 src/pages/HomePage.tsx 的 HomePage 拆分：添加卡片到当前分页
import { flog, flogAsync } from "@/lib/debug-log";

export function AddItemLogic(deps: Record<string, any>, arg0: any, arg1: any) {
  const { activePage, activeTab, data, patchTab, persist, toast } = deps;
  const item = arg0;
  const note = arg1;
if (!data || !activePage || !activeTab) return;
    flog("card:create", {
      name: item.name,
      path: item.path,
      kind: item.kind,
      isDir: !!item.isDir,
      copied: !!item.copied,
      containerPath: item.containerPath ?? null,
      icon: item.icon ?? null,
      originalPath: item.originalPath ?? null,
    });
    const next = patchTab(activeTab.id, (tab) => ({
      ...tab,
      items: [...tab.items, item],
    }));
    if (!next) {
      toast({
        title: "卡片没能添加",
        description: "当前分页已经不存在了（可能被删除或切换过），请重新选择分页后再试。",
        status: "warning",
        duration: 4200,
        isClosable: true,
      });
      return;
    }
    void persist(next);
    toast({
      title: "已添加",
      description: note ?? `「${item.name}」已放进「${activeTab.name}」`,
      status: "success",
      duration: 2200,
      isClosable: true,
    });
  
}

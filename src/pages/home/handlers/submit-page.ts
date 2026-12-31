// 从 src/pages/HomePage.tsx 的 HomePage 拆分：提交新增或编辑分页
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

export function submitPage(deps: Record<string, any>, arg0: any) {
  const { activePage, data, navigate, pageModal, patchPage, patchTab, persist, setActiveTabId, setPageModal, toast } = deps;
  const value = arg0;
if (!data) return;

    // 改名 / 换图标
    if (pageModal?.mode === "edit") {
      if (pageModal.scope === "big") {
        const target = pageModal.page;
        void persist({
          ...data,
          pages: data.pages.map((p) =>
            p.id === target.id
              ? { ...p, name: value.name.trim() || p.name, icon: value.icon }
              : p
          ),
        });
        toast({ title: "大分页已保存", status: "success", duration: 1800, isClosable: true });
      } else {
        const target = pageModal.tab;
        const next = patchTab(
          target.id,
          (tab) => ({ ...tab, name: value.name.trim() || tab.name, icon: value.icon }),
          pageModal.page.id
        );
        if (next) {
          void persist(next);
          toast({ title: "分页已保存", status: "success", duration: 1800, isClosable: true });
        } else {
          toast({
            title: "分页已经不在了",
            description: "这个分页在编辑期间被删除了，本次修改没有保存。",
            status: "warning",
            duration: 3600,
            isClosable: true,
          });
        }
      }
      setPageModal(null);
      return;
    }

    // 新建：大分页进导航栏，小分页进当前分页的标签条
    if (value.scope === "big") {
      const name = value.name.trim() || autoPageName(data.pages.map((p) => p.name));
      const page: LauncherPage = {
        id: createId("page"),
        name,
        icon: value.icon,
        tabs: [{ id: createId("tab"), name: "默认分页", icon: "preset:grid", items: [] }],
      };
      // 夹在主页和设置之间 = 排在现有大分页的最后（主页固定第一，设置不在 pages 里）
      void persist({
        ...data,
        pages: [...data.pages, page],
        lastPageId: page.id,
        lastTabId: page.tabs[0].id,
      });
      setPageModal(null);
      navigate(`/p/${page.id}`);
      toast({
        title: "添加成功",
        description: `大分页「${name}」已加到左侧导航栏`,
        status: "success",
        duration: 2600,
        isClosable: true,
      });
      return;
    }

    if (!activePage) return;
    const tabName = value.name.trim() || autoPageName(activePage.tabs.map((t) => t.name));
    const tab: LauncherTab = {
      id: createId("tab"),
      name: tabName,
      icon: value.icon,
      items: [],
    };
    const next = patchPage(activePage.id, (page) => ({ ...page, tabs: [...page.tabs, tab] }));
    if (next) void persist({ ...next, lastPageId: activePage.id, lastTabId: tab.id });
    setActiveTabId(tab.id);
    setPageModal(null);
    toast({
      title: "添加成功",
      description: `分页「${tabName}」已创建，可以直接往里放程序了`,
      status: "success",
      duration: 2600,
      isClosable: true,
    });
  
}

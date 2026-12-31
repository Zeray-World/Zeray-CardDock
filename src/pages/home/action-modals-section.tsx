// 从 src/pages/HomePage.tsx 的 HomePage 拆分：首页右键菜单、重定向与工具弹窗组
import {virtual,caption,allCards,launchKey} from "../../studio/model";
import { CardContextMenu } from "@/components/home/card-menu";
import { RedirectConfirmDialog, RedirectModal, type RedirectValue } from "@/components/home/redirect-modal";
import {
  HealthCheckModal,
  MoveToPageModal,
  SearchPalette,
  type HealthIssue,
  type MoveTarget,
  type SearchHit,
} from "@/components/home/launcher-tools";

export function HomeActionModalsSection(props: Record<string, any>) {
  const { applyHealthCleanup, applyRedirect, data, gotoSearchHit, handleCopyIntoLibrary, handleMoveItem, handleOpen, handleRedirectNext, handleReveal, healthChecked, healthIssues, healthOpen, healthRunning, menuState, moveTarget, moveTargets, redirectBusy, redirectConfirm, redirectError, redirectTarget, searchHits, searchOpen, setHealthOpen, setMenuState, setMoveTarget, setPendingDelete, setProgramModal, setRedirectConfirm, setRedirectError, setRedirectTarget, setSearchOpen, studio, toggleFavoriteAt } = props;
  return (
    <>
<CardContextMenu
        anchor={menuState?.anchor ?? null}
        item={menuState?.item ?? null}
        favoriteMode={menuState?.favoriteMode}
        onClose={() => setMenuState(null)}
        onMore={it=>studio.show("edit",it)}
        onEdit={(it) => virtual(it)?studio.show("edit",it):setProgramModal({ mode: "edit", item: it })}
        onRedirect={(it) => {
          if (!data || !menuState) return;
          setRedirectError("");
          setRedirectTarget({ item: it, owner: menuState.owner });
        }}
        onToggleFavorite={() => {
          if (menuState) toggleFavoriteAt(menuState.owner);
        }}
        onMove={(it) => {
          if (menuState) setMoveTarget({ item: it, owner: menuState.owner });
        }}
        onReveal={(it) => void handleReveal(it)}
        onLaunch={(it) => void handleOpen(it)}
        onDelete={(it) => setPendingDelete({ kind: "item", item: it })}
        onCopyIntoLibrary={(it) => void handleCopyIntoLibrary(it)}
      />

      {/* ============ 重定向 ============ */}
      <RedirectModal
        isOpen={redirectTarget !== null}
        item={redirectTarget?.item ?? null}
        busy={redirectBusy}
        error={redirectError}
        onClose={() => {
          if (redirectBusy) return;
          setRedirectTarget(null);
          setRedirectError("");
        }}
        onConfirm={handleRedirectNext}
      />

      <RedirectConfirmDialog
        isOpen={redirectConfirm !== null}
        item={redirectConfirm?.item ?? null}
        newPath={redirectConfirm?.value.sourcePath ?? ""}
        busy={redirectBusy}
        // 错误要显示在**这一层**：它是盖在 RedirectModal 上面的那个弹窗，
        // 只把错误写进底层弹窗等于用户什么都看不到
        error={redirectError}
        onClose={() => {
          if (redirectBusy) return;
          setRedirectConfirm(null);
          setRedirectError("");
        }}
        onConfirm={() => {
          if (!redirectConfirm) return;
          void applyRedirect(
            redirectConfirm.item,
            redirectConfirm.owner,
            redirectConfirm.value
          );
        }}
      />

      {/* ============ 移动到其它分页 ============ */}
      <MoveToPageModal
        isOpen={moveTarget !== null}
        item={moveTarget?.item ?? null}
        targets={moveTargets}
        onClose={() => setMoveTarget(null)}
        onMove={handleMoveItem}
      />

      {/* ============ 全量体检 ============ */}
      <HealthCheckModal
        isOpen={healthOpen}
        running={healthRunning}
        issues={healthIssues}
        checked={healthChecked}
        onClose={() => setHealthOpen(false)}
        onCleanup={applyHealthCleanup}
      />

      {/* ============ Ctrl+K 全局搜索 ============ */}
      <SearchPalette
        isOpen={searchOpen}
        hits={searchHits}
        onClose={() => setSearchOpen(false)}
        onLaunch={(hit,folder) => {
          setSearchOpen(false);
          if(folder){void handleReveal(hit.item);return}
          void handleOpen(hit.item);
        }}
        onReveal={gotoSearchHit}
      />
    </>
  );
}

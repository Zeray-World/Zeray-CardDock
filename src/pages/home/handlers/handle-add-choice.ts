// 从 src/pages/HomePage.tsx 的 HomePage 拆分：新增菜单选项分发处理
import { flog, flogAsync } from "@/lib/debug-log";

export function HandleAddChoiceLogic(deps: Record<string, any>, arg0: any, arg1: any) {
  const { addBusyRef, handleAddFolderLink, handleCopyFolder, handleCopyProgram, handleGameLink, handleImportFolder, setProgramModal } = deps;
  const choice = arg0;
  const storage = arg1;
flog("add:pick", { choice, storage });
    if (addBusyRef.current) {
      flog("add:blocked", { choice, storage, reason: "上一次添加还没走完" });
      return;
    }
    if (choice === "file") {
      if (storage === "copy") {
        void handleCopyProgram();
      } else {
        setProgramModal({ mode: "create", item: null });
      }
      return;
    }

    if (choice === "folder") {
      if (storage === "copy") {
        void handleCopyFolder();
      } else {
        void handleAddFolderLink();
      }
      return;
    }

    if (choice === "game") {
      // 游戏或项目：选目录 → 挑里面的启动脚本 → 给脚本建一张卡。
      // 复制 = 整个目录搬进 library（handleCopyFolder 正好就是这个流程）；
      // 引用 = 不复制，卡片指向原脚本，工作目录 = 脚本所在文件夹。
      if (storage === "copy") {
        void handleCopyFolder();
      } else {
        void handleGameLink();
      }
      return;
    }

    // contents：两种都进导入向导，由向导里的开关决定
    void handleImportFolder(storage === "copy");
  
}

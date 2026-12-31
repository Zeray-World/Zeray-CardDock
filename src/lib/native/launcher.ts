// 从 src/lib/native-bridge.ts 拆分：程序选择/启动、目录打开与启动器图标提取接口
import { native } from "./core";

/* ---- 首页「我的程序」：启动器相关 --------------------------------- */

export interface PickProgramResult {
  ok: boolean;
  path: string;
  /** 去掉扩展名的文件名，直接当默认显示名 */
  name: string;
  dir: string;
  message: string;
}

/** 弹原生对话框选一个要启动的程序 / 快捷方式；mode="any" 时放开所有文件类型 */
export async function pickProgramFile(mode: "program" | "any" = "program"): Promise<PickProgramResult> {
  const r = await native.call<PickProgramResult>("pick_program_file", mode);
  return r ?? { ok: false, path: "", name: "", dir: "", message: "当前不在桌面环境" };
}

export interface SavedIconResult {
  ok: boolean;
  /** 形如 /user-icons/xxx.png，可直接给 <img src> 用 */
  url: string;
  path: string;
  message: string;
}

/** 把选好的图片复制进程序目录 icons/，返回可在界面里加载的 URL */
export async function saveLauncherIcon(source: string): Promise<SavedIconResult> {
  const r = await native.call<SavedIconResult>("save_launcher_icon", source);
  return r ?? { ok: false, url: "", path: "", message: "当前不在桌面环境" };
}

/** 从 exe 里抽图标（后端用 PowerShell 缓存成 png）。抽不到不算错误。 */
export async function extractProgramIcon(
  program: string
): Promise<{ ok: boolean; url: string; message: string }> {
  const r = await native.call<{ ok: boolean; url: string; message: string }>(
    "extract_program_icon",
    program
  );
  return r ?? { ok: false, url: "", message: "当前不在桌面环境" };
}

/**
 * 删除 icons/ 里不再被任何卡片引用的图标文件。
 *
 * 从 exe 抽出来的图标会缓存成 `icons/exe_<hash>.png`；卡片删掉后没人引用，
 * 但文件会永远留在 icons/ 里。调用方负责先算出「删除后确实没人用」的那些 URL。
 */
export async function deleteIconAssets(
  urls: string[]
): Promise<{ ok: boolean; removed: string[]; failed: Array<{ url: string; message: string }>; message: string }> {
  const r = await native.call<{
    ok: boolean;
    removed: string[];
    failed: Array<{ url: string; message: string }>;
    message: string;
  }>("delete_icon_assets", urls);
  return r ?? { ok: false, removed: [], failed: [], message: "当前不在桌面环境" };
}

/** 启动程序（走 ShellExecute，.lnk / 带空格路径 / 需要 UAC 的 exe 都能起） */
export async function launchProgram(
  path: string,
  opts?: { args?: string; workDir?: string; admin?: boolean }
): Promise<{ ok: boolean; message: string }> {
  const r = await native.call<{ ok: boolean; message: string }>(
    "launch_program",
    path,
    opts?.args ?? "",
    opts?.workDir ?? "",
    opts?.admin === true
  );
  return r ?? { ok: false, message: "当前不在桌面环境，无法启动程序" };
}

/** 在资源管理器里打开所在文件夹并选中该文件 */
export interface RevealInFolderResult {
  ok: boolean;
  message: string;
  /** 目标不存在、已退化成打开父目录（界面必须提示，不能当成正常成功） */
  degraded?: boolean;
  /** 实际打开的目录 */
  opened?: string;
}

export async function revealInFolder(path: string): Promise<RevealInFolderResult> {
  const r = await native.call<RevealInFolderResult>("reveal_in_folder", path);
  return r ?? { ok: false, message: "当前不在桌面环境，无法打开文件夹" };
}

/** 直接在资源管理器里打开一个目录（备份面板的「打开路径」用） */
/**
 * 在资源管理器里打开一个**目录本身**（进去看到里面）。
 *
 * ⚠️ 和 `revealInFolder` 不是一回事，别混用：
 *   openFolder(dir)       → `explorer <dir>`      直接进入 dir
 *   revealInFolder(dir)   → `explorer /select,`   停在 dir 的**父目录**并选中 dir
 *
 * 点「文件夹卡片」必须用这个：用户要的是进到那个目录里去，
 * 不是回到它的上一层去选中它（那是"在文件夹中打开"的语义）。
 */
export interface OpenFolderResult {
  ok: boolean;
  message: string;
  /** 目标不存在、已退化成打开父目录（界面必须提示，不能当成正常成功） */
  degraded?: boolean;
  /** 实际打开的目录 */
  opened?: string;
}

export async function openFolder(path: string): Promise<OpenFolderResult> {
  const r = await native.call<OpenFolderResult>("open_folder", path);
  return r ?? { ok: false, message: "当前不在桌面环境，无法打开文件夹" };
}

/** 弹原生对话框选一个目录（「复制目录」用） */
export async function pickFolder(): Promise<{
  ok: boolean;
  path: string;
  name: string;
  message: string;
}> {
  const r = await native.call<{ ok: boolean; path: string; name: string; message: string }>(
    "pick_folder"
  );
  return r ?? { ok: false, path: "", name: "", message: "当前不在桌面环境" };
}

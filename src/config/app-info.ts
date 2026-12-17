/**
 * 应用信息（关于页 / 求 Star 弹窗共用）
 * ----------------------------------------
 * - APP_VERSION 由 vite.config.ts 在构建时从 package.json 的 version 注入，
 *   改版本号只改 package.json 一处（同时记得更新 CHANGELOG.md 和下面的
 *   APP_RELEASES，以及按维护文档要求把用户本机的 启动统计.json 清零）。
 * - APP_RELEASES[0] 是当前版本，APP_RELEASES[1] 是上一版本；关于页的
 *   「版本对比」展开的就是这两者的差异说明。
 */

declare const __APP_VERSION__: string;

export const APP_VERSION: string =
  typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "1.1.8";

export const APP_AUTHOR = "Zeray";
export const APP_REPO_URL = "https://github.com/Zeray-World/Zeray-CardDock";

export interface AppReleaseSection {
  title: string;
  items: string[];
}

export interface AppRelease {
  version: string;
  date: string;
  sections: AppReleaseSection[];
}

export const APP_RELEASES: AppRelease[] = [
  {
    version: "1.1.8",
    date: "2026-12-17",
    sections: [
      {
        title: "修复",
        items: [
          "library 为 junction 时，复制自身 / 上级目录会被正确拦截，不再把副本递归拷进自己。",
          "library 为 junction 时，复制目录选入口、嵌套路径备份还原都能保留正确相对路径。",
          "刷新 / 导入目录期间用户删卡、移动卡或换源产生的删除记忆与源绑定，不再被旧快照覆盖。",
          "程序列表写盘失败时回滚内存中的修改，卡片不会从界面消失却提示「没有删除 / 没有改动」。",
          "重定向目标选到程序目录内的路径时明确提示不支持，避免重复复制出 (2) 副本或写入绝对路径。",
          "重定向探测返回时不再覆盖用户手动填写的显示名称。",
        ],
      },
    ],
  },
  {
    version: "1.1.7",
    date: "2026-12-17",
    sections: [
      {
        title: "修复",
        items: [
          "设置页补全图标 / 清理缓存后同步常驻首页的内存数据，避免旧快照把刚改好的程序列表覆盖回去。",
          "目标分页或标签不存在时，待添加 / 导入的卡片不再静默丢失，并明确提示失败。",
          "重定向弹窗按探测结果同步目录 / 文件形态，磁盘空间不足时正确拦截；旧探测结果不再覆盖新输入。",
          "重定向落盘前按卡片 id 重新定位归属，弹窗打开期间卡片被移动或删除时不再误写或误报成功。",
          "压缩备份还原不再跳过名为 backup.json 的原文件 / 目录，避免还原失败或内容丢失。",
          "公告留空保存时恢复读取 公告.txt 默认内容，不再停在空白公告。",
          "备份还原、窗口聚焦 / 点击卡片时重新计算失效路径，文件恢复后不再继续描红或拦截启动。",
          "打包版「一键提权」直接以管理员身份启动程序自身，不再去找不存在的 main.py。",
        ],
      },
    ],
  },
  {
    version: "1.1.6",
    date: "2026-12-17",
    sections: [
      {
        title: "新增",
        items: [
          "关于页新增「项目作者：Zeray」、蓝色可点击的项目链接（点击用默认浏览器打开 GitHub）。",
          "关于页新增「当前版本」：点版本号打开 GitHub 项目，点旁边的展开按钮查看本版本对比上一版本的更新内容。",
          "启动次数统计与求 Star 弹窗：第 3 / 20 / 100 次启动时弹出「使用 N 次啦，要不要点个 star？求求！」。",
          "求 Star 弹窗：左边「下次再说」以后到 20 / 100 次仍会提醒；右边「点过啦」或点过蓝色项目链接后永久不再提醒。",
        ],
      },
      {
        title: "修复",
        items: [
          "压缩备份缺文件时中止并清理半成品，不再删源。",
          "批量队列不再复活旧任务；批量页连点「开始复制」只启动一次。",
          "文件夹引用卡重定向到文件后按新形态启动；写盘失败不再误报成功。",
          "添加进度不再卡在 100%；体检清理、删除分页副本去重与自动备份开关保持一致。",
          "开机自启写入失败时界面开关回滚，不再与注册表不一致。",
          "非法 Range 请求回落整文件 200，不再断连；退出确认弹窗派发失败后可再次派发。",
          "删除 / 打开目录退化时给出提示；缩略图清理写盘失败时提示卡片图标没清掉。",
        ],
      },
    ],
  },
  {
    version: "1.1.5",
    date: "2026-12-14",
    sections: [
      {
        title: "新增",
        items: [
          "无边框窗口：保留自绘的最小化 / 最大化 / 关闭，拖标题栏、双击最大化、边缘缩放照旧。",
          "跟随主题的退出确认弹窗：不再提醒 / 缩小到托盘。",
          "系统托盘：左键单击托盘图标直接打开主界面，右键菜单跟随主题。",
          "程序图标自定义：选一张图片自动转成 .ico 并应用到托盘与任务栏。",
          "添加进度上灵动岛；全界面统一跟随主题（液态玻璃 / 毛玻璃 / 纯色）。",
        ],
      },
      {
        title: "修复",
        items: [
          "液态玻璃下卡片整片发白、白字看不清。",
          "添加分页 / 编辑分页等弹窗仍是写死紫色。",
          "偶发启动后还带着系统标题栏且没有托盘图标。",
          "删除卡片 / 分页后「最近使用」里还留着已删除记录。",
        ],
      },
    ],
  },
];

/** 当前版本相对上一版本的更新内容（关于页展开面板用） */
export function currentRelease(): AppRelease {
  return APP_RELEASES[0];
}

/** 上一版本（没有则返回 null） */
export function previousRelease(): AppRelease | null {
  return APP_RELEASES[1] ?? null;
}

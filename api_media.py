"""背景图/视频与音频素材、Wallpaper Engine 壁纸、工坊下载与视频压缩接口（从 main.py 拆出的 Mixin，方法体保持原实现）。


main.py 在定义完全部模块级常量与工具函数之后才导入本模块的 Mixin。


"""


from __future__ import annotations


from pathlib import Path
import json
import os
import subprocess
import threading
import time

from main import (
    _AUDIO_EXTS,
    _MP4_VIDEO_CODECS_UNSUPPORTED,
    _VIDEO_COMPRESS_FPS_OPTIONS,
    _VIDEO_COMPRESS_TEMP_PREFIX,
    _WORKSHOP_VIDEO_EXTS,
    _WallpaperDownloadCancelled,
    _audio_filename_issue,
    _backgrounds_backup_dir,
    _collect_video_compress_candidates,
    _copy_atomic,
    _copy_audio_file_to_dir,
    _ensure_audio_dir_writable,
    _find_ffmpeg,
    _find_ffprobe,
    _mp4_video_codec,
    _resolve_audio_file,
    _resolve_background_video_for_compress,
    _resolve_downloaded_wallpaper_file,
    _resolve_workshop_wallpaper_file,
    _transcode_to_h264_mp4,
    _user_backgrounds_dir,
    _user_wallpapers_dir,
    _wallpaper_engine_workshop_dirs,
    log,
)

class ApiMediaMixin:
    """背景图/视频与音频素材、Wallpaper Engine 壁纸、工坊下载与视频压缩接口。"""

    def pick_background_file(self, kind: str = "image") -> dict:
        """弹出原生文件对话框选一张背景图 / 一个背景视频。

        返回 {"ok": bool, "path": str, "name": str, "size": int, "message": str}
        path 是**用户原始文件**路径；真正的复制由 copy_background_asset 做。
        为什么要拆两步：前端可以先把选中的文件名/大小显示出来，
        再决定要不要复制（也方便用户取消）。
        """
        if self._window is None:
            return {"ok": False, "path": "", "name": "", "size": 0, "message": "窗口未就绪"}
        try:
            import webview  # type: ignore

            # pywebview 的 file_types 格式有严格正则校验：
            #   '描述 (*.ext1;*.ext2)'   —— 描述里不能有括号，扩展名必须是 *.xxx，
            #   **不能带换行**（'xxx\n*.png' 会被判成非法过滤器，实测踩过）。
            # 最后一个 '所有文件 (*.*)' 让用户能绕过过滤（选非标准扩展名）。
            if kind == "video":
                file_types = (
                    "视频文件 (*.mp4;*.webm;*.mkv;*.mov;*.avi)",
                    "所有文件 (*.*)",
                )
            else:
                file_types = (
                    "图片文件 (*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp;*.avif)",
                    "所有文件 (*.*)",
                )

            # pywebview 新版本用 FileDialog.OPEN，旧的 OPEN_DIALOG 已弃用
            # （会打一条 deprecation 警告）。这里做兼容：有 FileDialog 用新的。
            dialog_type = getattr(
                getattr(webview, "FileDialog", None), "OPEN", None
            ) or webview.OPEN_DIALOG

            result = self._window.create_file_dialog(
                dialog_type, allow_multiple=False, file_types=file_types
            )
            if not result:
                return {"ok": False, "path": "", "name": "", "size": 0, "message": "已取消"}

            chosen = result[0] if isinstance(result, (list, tuple)) else result
            p = Path(chosen)
            try:
                size = p.stat().st_size
            except OSError:
                size = 0
            return {"ok": True, "path": str(p), "name": p.name, "size": size, "message": ""}
        except Exception as exc:
            log(f"[背景] 选择文件失败：{exc}")
            return {"ok": False, "path": "", "name": "", "size": 0, "message": f"选择文件失败：{exc}"}

    def pick_audio_file(self) -> dict:
        """弹出原生文件对话框选择候选音乐（MP3）。不复制，复制走 copy_audio_asset。"""
        if self._window is None:
            return {"ok": False, "path": "", "name": "", "size": 0, "message": "窗口未就绪"}
        try:
            import webview  # type: ignore

            file_types = (
                "音频文件 (*.mp3)",
                "所有文件 (*.*)",
            )
            dialog_type = getattr(
                getattr(webview, "FileDialog", None), "OPEN", None
            ) or webview.OPEN_DIALOG
            result = self._window.create_file_dialog(
                dialog_type, allow_multiple=False, file_types=file_types
            )
            if not result:
                return {"ok": False, "path": "", "name": "", "size": 0, "message": "已取消"}
            chosen = result[0] if isinstance(result, (list, tuple)) else result
            p = Path(chosen)
            try:
                size = p.stat().st_size
            except OSError:
                size = 0
            return {"ok": True, "path": str(p), "name": p.name, "size": size, "message": ""}
        except Exception as exc:  # noqa: BLE001
            log(f"[音频] 选择文件失败：{exc}")
            return {"ok": False, "path": "", "name": "", "size": 0, "message": f"选择音乐失败：{exc}"}

    def copy_audio_asset(self, source: str) -> dict:
        """把选中的 MP3 快速复制到程序根 audio/ 目录（换电脑也能用）。

        返回 {"ok", "code"?, "file": 相对文件名, "name": 原始文件名, "size", "message"}。
        目录不可写 / 非 MP3 / 文件名过于离谱 / 复制失败都返回明确中文原因，不崩溃。
        """
        try:
            src = Path(source)
        except (TypeError, ValueError):
            return {
                "ok": False,
                "code": "invalid_path",
                "file": "",
                "name": "",
                "size": 0,
                "message": "路径无效",
            }
        if not src.is_file():
            return {
                "ok": False,
                "code": "missing",
                "file": "",
                "name": src.name,
                "size": 0,
                "message": "文件不存在或无法访问",
            }
        if src.suffix.lower() not in _AUDIO_EXTS:
            return {
                "ok": False,
                "code": "not_mp3",
                "file": "",
                "name": src.name,
                "size": 0,
                "message": "只支持 MP3 格式的音乐文件",
            }
        issue = _audio_filename_issue(src.name)
        if issue:
            return {
                "ok": False,
                "code": "bad_name",
                "file": "",
                "name": src.name,
                "size": 0,
                "message": issue,
            }
        audio_dir, err = _ensure_audio_dir_writable()
        if audio_dir is None:
            return {
                "ok": False,
                "code": "not_writable",
                "file": "",
                "name": src.name,
                "size": 0,
                "message": err,
            }
        try:
            return _copy_audio_file_to_dir(src, audio_dir)
        except OSError as exc:
            log(f"[音频] 复制失败：{exc}")
            return {
                "ok": False,
                "code": "copy_failed",
                "file": "",
                "name": src.name,
                "size": 0,
                "message": f"复制音乐失败：{exc}",
            }

    def pick_and_copy_audio_file(self) -> dict:
        """一步完成：弹窗选 MP3 + 立即复制到 audio/（减少一次 IPC 往返，添加更快）。"""
        picked = self.pick_audio_file()
        if not picked.get("ok"):
            cancelled = picked.get("message") == "已取消"
            return {
                "ok": False,
                "cancelled": cancelled,
                "code": "cancelled" if cancelled else "pick_failed",
                "file": "",
                "name": picked.get("name", ""),
                "size": 0,
                "message": picked.get("message", ""),
            }
        return self.copy_audio_asset(str(picked.get("path", "")))

    def copy_audio_folder(self, folder: str) -> dict:
        """批量把文件夹（含子文件夹）里的所有 MP3 复制进 audio/，并统计跳过的非 MP3 / 异常文件名。

        返回 {"ok","items":[{file,name,size}],"added","skipped_non_mp3",
              "skipped_bad_name":[{name,reason}],"failed":[{name,message}],"message"}。
        一个 IPC 调用完成整批扫描+复制，比前端逐个调用快得多；同一文件已复制过直接复用。
        """
        empty = {
            "ok": False,
            "items": [],
            "added": 0,
            "skipped_non_mp3": 0,
            "skipped_bad_name": [],
            "failed": [],
            "message": "",
        }
        try:
            root = Path(folder)
        except (TypeError, ValueError):
            return {**empty, "message": "文件夹路径无效"}
        if not root.is_dir():
            return {**empty, "message": "文件夹不存在或无法访问"}
        audio_dir, err = _ensure_audio_dir_writable()
        if audio_dir is None:
            return {**empty, "message": err}

        items: list[dict] = []
        seen_files: set[str] = set()
        skipped_non_mp3 = 0
        skipped_bad_name: list[dict] = []
        failed: list[dict] = []
        try:
            audio_root = audio_dir.resolve()
        except OSError:
            audio_root = audio_dir
        for dirpath, dirnames, filenames in os.walk(root):
            # 跳过隐藏目录（.git 等）按名称排序保证结果稳定；同时剔除输出目录 audio/，
            # 防止用户选程序根目录或上级目录时把已入库歌曲当新源反复复制。
            kept_dirs: list[str] = []
            for d in sorted(d for d in dirnames if not d.startswith(".")):
                try:
                    if (Path(dirpath) / d).resolve() == audio_root:
                        continue
                except OSError:
                    pass
                kept_dirs.append(d)
            dirnames[:] = kept_dirs
            for fname in sorted(filenames):
                fpath = Path(dirpath) / fname
                try:
                    if not fpath.is_file():
                        continue
                except OSError:
                    continue
                if fpath.suffix.lower() not in _AUDIO_EXTS:
                    skipped_non_mp3 += 1
                    continue
                try:
                    res = _copy_audio_file_to_dir(fpath, audio_dir)
                except OSError as exc:
                    failed.append({"name": fname, "message": f"复制失败：{exc}"})
                    continue
                if res.get("ok"):
                    file_name = str(res.get("file") or "")
                    if file_name and file_name not in seen_files:
                        seen_files.add(file_name)
                        items.append(
                            {
                                "file": file_name,
                                "name": str(res.get("name") or fname),
                                "size": int(res.get("size") or 0),
                            }
                        )
                elif res.get("code") == "bad_name":
                    skipped_bad_name.append(
                        {"name": str(res.get("name") or fname), "reason": str(res.get("message") or "")}
                    )
                else:
                    failed.append(
                        {"name": str(res.get("name") or fname), "message": str(res.get("message") or "")}
                    )
        log(
            f"[音频] 批量添加完成：成功 {len(items)}，跳过非 MP3 {skipped_non_mp3}，"
            f"文件名异常 {len(skipped_bad_name)}，失败 {len(failed)}（目录：{root}）"
        )
        return {
            "ok": True,
            "items": items,
            "added": len(items),
            "skipped_non_mp3": skipped_non_mp3,
            "skipped_bad_name": skipped_bad_name,
            "failed": failed,
            "message": f"成功添加 {len(items)} 首",
        }

    def pick_and_copy_audio_folder(self) -> dict:
        """一步完成：弹窗选文件夹 + 批量复制里面所有 MP3 到 audio/。"""
        if self._window is None:
            return {
                "ok": False,
                "cancelled": False,
                "items": [],
                "added": 0,
                "skipped_non_mp3": 0,
                "skipped_bad_name": [],
                "failed": [],
                "message": "窗口未就绪",
            }
        try:
            import webview  # type: ignore

            dialog_type = (
                getattr(getattr(webview, "FileDialog", None), "FOLDER", None)
                or getattr(webview, "FOLDER_DIALOG", None)
            )
            result = self._window.create_file_dialog(dialog_type, allow_multiple=False)
            if not result:
                return {
                    "ok": False,
                    "cancelled": True,
                    "items": [],
                    "added": 0,
                    "skipped_non_mp3": 0,
                    "skipped_bad_name": [],
                    "failed": [],
                    "message": "已取消",
                }
            chosen = result[0] if isinstance(result, (list, tuple)) else result
            res = self.copy_audio_folder(str(chosen))
            res["folder"] = Path(chosen).name
            return res
        except Exception as exc:  # noqa: BLE001
            log(f"[音频] 选择文件夹失败：{exc}")
            return {
                "ok": False,
                "cancelled": False,
                "items": [],
                "added": 0,
                "skipped_non_mp3": 0,
                "skipped_bad_name": [],
                "failed": [],
                "message": f"选择文件夹失败：{exc}",
            }

    def delete_audio_asset(self, file_name: str) -> dict:
        """删除 audio/ 里的候选音乐文件（只允许 audio/ 目录内的文件）。"""
        target = _resolve_audio_file(file_name)
        if target is None:
            return {"ok": False, "message": "文件不存在或路径不合法"}
        try:
            try:
                os.chmod(target, 0o666)  # 只读 MP3 先去只读位，否则 Windows 下 unlink 抛 WinError 5
            except OSError:
                pass
            target.unlink()
            log(f"[音频] 已删除 {target}")
            return {"ok": True, "message": ""}
        except OSError as exc:
            log(f"[音频] 删除失败：{exc}")
            return {"ok": False, "message": f"删除失败：{exc}"}

    def validate_audio_tracks(self, items=None) -> dict:
        """启动时校验候选音乐文件是否仍存在（换电脑 / 手动删文件后的自愈）。"""
        if not isinstance(items, list):
            return {"ok": True, "items": []}
        kept: list[dict] = []
        seen: set[str] = set()
        for raw in items:
            if not isinstance(raw, dict):
                continue
            file_name = raw.get("file")
            target = _resolve_audio_file(file_name if isinstance(file_name, str) else "")
            if target is None:
                continue
            if target.name in seen:
                continue
            seen.add(target.name)
            name = raw.get("name")
            clean_name = name if isinstance(name, str) and name.strip() else target.stem
            track_id = raw.get("id")
            clean_id = track_id if isinstance(track_id, str) and track_id.strip() else target.name
            kept.append({"id": clean_id, "name": clean_name, "file": target.name})
        return {"ok": True, "items": kept}

    def copy_background_asset(self, source: str, kind: str = "image") -> dict:
        """把用户选中的背景文件复制到程序数据目录，返回可长期使用的本地路径。

        为什么必须复制：用户选完就把原文件删掉/移动/重命名是常事，
        直接引用原路径会导致「上次好好的壁纸这次打不开」。
        复制到**项目根目录的 backgrounds/** 之后，只有用户主动清数据才会消失。

        返回 {"ok": bool, "path": str, "name": str, "size": int, "converted": bool, "message": str}
        kind="video" 时：HEVC/H.265 会自动用 ffmpeg 转成 H.264（converted=True）；
        没有 ffmpeg 或转码失败则 ok=False 并说明原因（不能静默存一个 WebView2 放不出的视频）。
        """
        try:
            src = Path(source)
        except (TypeError, ValueError):
            return {"ok": False, "path": "", "name": "", "size": 0, "message": "路径无效"}

        if not src.is_file():
            return {"ok": False, "path": "", "name": "", "size": 0, "message": "文件不存在或无法访问"}

        # 体积无需设上限：这里只做文件复制，不进 localStorage、不做 base64，
        # 10MB 视频、甚至几 GB 的素材都只是磁盘拷贝，不受浏览器配额限制。
        try:
            dst_dir = _user_backgrounds_dir()
            dst_dir.mkdir(parents=True, exist_ok=True)

            # 文件名策略：**只用 ASCII 安全字符**。
            # 中文/emoji 文件名虽然能存，但要在「磁盘路径 → URL 编码 → HTTP 请求 →
            # urllib 解码 → 磁盘查表」这一整条链路上保证每一环都对，任何一环
            # 处理不好就是 404（实测踩过：中文名视频取不到）。
            # 用户看到的名字（在前端 toast 里）用的是原名，磁盘上用什么无所谓。
            import hashlib
            import re

            try:
                stat = src.stat()
                stem_hash = hashlib.sha1(
                    f"{src.resolve()}-{stat.st_size}-{stat.st_mtime_ns}".encode()
                ).hexdigest()[:10]
            except OSError:
                stem_hash = hashlib.sha1(str(src).encode()).hexdigest()[:10]

            # 只保留 ASCII 字母数字，其余一律丢掉（中文名会变成空 → 用 bg 兜底）
            ascii_stem = re.sub(r"[^A-Za-z0-9_-]", "", src.stem)[:40] or "bg"
            suffix = src.suffix.lower()
            # 后缀也限制成 ASCII 字母/数字，防止奇形怪状的后缀
            if not re.fullmatch(r"\.[A-Za-z0-9]{1,8}", suffix):
                suffix = ""
            dst = dst_dir / f"{ascii_stem}_{stem_hash}{suffix}"

            # ── 背景视频：HEVC/H.265 自动转成 H.264 再入库 ────────────────
            # WebView2 在没装「HEVC 视频扩展」的 Windows 上放不出 HEVC 视频，
            # 存进去只会让背景区一片空（用户实测的「静默失败」）。
            # 有 ffmpeg 就转成 H.264；没有就明确报错让用户自己转，绝不静默入库。
            converted = False
            if kind == "video":
                # WebView2（Chromium）原生只支持 MP4 / WebM 容器：MKV / AVI / MOV 等即便编码是
                # H.264 也放不出来（直接复制会报成功但背景黑屏/404）。非 MP4/WebM 统一转 H.264 MP4。
                container_unsupported = suffix not in (".mp4", ".webm")
                codec = _mp4_video_codec(src) if not container_unsupported else ""
                if container_unsupported or codec in _MP4_VIDEO_CODECS_UNSUPPORTED:
                    is_hevc = not container_unsupported and codec in _MP4_VIDEO_CODECS_UNSUPPORTED
                    reason_label = (
                        "HEVC（H.265）编码"
                        if is_hevc
                        else f"{suffix or '该'} 容器格式"
                    )
                    if not _find_ffmpeg():
                        if is_hevc:
                            msg = (
                                "这个视频是 HEVC（H.265）编码，Windows 自带的 WebView 无法解码播放。"
                                "请把它转成 H.264 编码的 MP4 再选（剪映 / 格式工厂 / HandBrake 都可以），"
                                "或安装微软「HEVC 视频扩展」后再试。"
                            )
                        else:
                            msg = (
                                f"这个视频是 {suffix} 容器格式，WebView 无法直接播放，需要 ffmpeg 自动转换（当前未检测到 ffmpeg）。"
                                "请手动转成 H.264 编码的 MP4 再选。"
                            )
                        log(f"[背景] 拒绝不兼容视频（没有 ffmpeg 可转码）：{src}（{reason_label}）")
                        return {"ok": False, "path": "", "name": src.name, "size": 0, "message": msg}
                    # 转码产物固定是 .mp4（H.264 + AAC），文件名带 _h264 后缀：
                    # 和历史上直接拷进来的 HEVC 同名副本区分开，前端靠路径变化重新加载 <video>。
                    dst = dst_dir / f"{ascii_stem}_{stem_hash}_h264.mp4"
                    ok_conv, conv_err = _transcode_to_h264_mp4(src, dst)
                    if not ok_conv:
                        msg = (
                            f"这个视频是{reason_label}，自动转成兼容格式失败：{conv_err}。"
                            "请手动转成 H.264 编码的 MP4 再选。"
                        )
                        log(f"[背景] 视频转码失败 {src}：{conv_err}")
                        return {"ok": False, "path": "", "name": src.name, "size": 0, "message": msg}
                    converted = True
                    log(f"[背景] 视频已自动转成兼容 H.264 MP4（{reason_label}）：{src} -> {dst}")

            # 内容文件名里带 hash（路径+大小+mtime），所以同名必然同内容。
            # 但**不能**因为 exists 就跳过：可能是上次复制中断留下的半截文件。
            # 用 _copy_atomic 覆盖它（原子替换，中途失败不会破坏已有文件）。
            if not converted:
                _copy_atomic(src, dst)

            # ── 隐藏备份：防外部删除的兜底 ─────────────────────────────
            # 实测 backgrounds/ 下的文件会被程序之外的进程反复删除（删除者身份
            # 未定，应用自身代码已全面排除）。这里在 backups/backgrounds_backup/
            # 留一份同名副本。备份失败绝不影响主流程（它只是保险）。
            try:
                bak = _backgrounds_backup_dir() / dst.name
                if not bak.exists() or bak.stat().st_size != dst.stat().st_size:
                    _copy_atomic(dst, bak)
                    log(f"[背景] 已留备份副本 {bak}")
            except OSError as exc:
                log(f"[背景] 备份副本失败（不影响使用）：{exc}")

            size = dst.stat().st_size if dst.exists() else 0
            log(f"[背景] 已复制 {src.name} -> {dst}（{size} 字节）")
            # name 必须是用户能看懂的原文件名（toast 直接展示它）；磁盘名是哈希
            return {"ok": True, "path": str(dst), "name": src.name, "size": size, "converted": converted, "message": ""}
        except OSError as exc:
            log(f"[背景] 复制失败：{exc}")
            return {"ok": False, "path": "", "name": "", "size": 0, "message": f"复制失败：{exc}"}
        except Exception as exc:
            log(f"[背景] 复制异常：{exc}")
            return {"ok": False, "path": "", "name": "", "size": 0, "message": f"复制失败：{exc}"}

    def delete_background_asset(self, path: str) -> dict:
        """删除之前复制到程序目录的背景文件（用户从列表里移除时调用）。

        只允许删程序自己的 backgrounds 目录下的文件，防止前端传个任意路径把用户文件删了。
        """
        try:
            target = Path(path)
        except (TypeError, ValueError):
            return {"ok": False, "message": "路径无效"}

        try:
            allowed_dir = _user_backgrounds_dir().resolve()
            resolved = target.resolve()
        except OSError as exc:
            return {"ok": False, "message": f"路径解析失败：{exc}"}

        # 必须严格位于 backgrounds/ 之内（resolve 后再比，防 ../ 逃逸）
        if allowed_dir != resolved.parent and allowed_dir not in resolved.parents:
            log(f"[背景] 拒绝删除越界路径：{resolved}")
            return {"ok": False, "message": "该文件不在程序数据目录内，已拒绝删除"}

        try:
            if resolved.exists():
                # <video> 经本地 HTTP 流式播放时后端仍持有文件句柄；替换/淡出期间立即删
                # 容易撞 PermissionError，这里做短重试（25×0.2s=5s，覆盖 1.5s 淡出与断流关闭）。
                last_unlink_exc: OSError | None = None
                for attempt in range(25):
                    try:
                        try:
                            os.chmod(resolved, 0o666)  # 只读文件先去掉只读位再删
                        except OSError:
                            pass
                        resolved.unlink()
                        last_unlink_exc = None
                        break
                    except OSError as exc:
                        last_unlink_exc = exc
                        time.sleep(0.2)
                if last_unlink_exc is not None:
                    raise last_unlink_exc
                log(f"[背景] 已删除 {resolved}")
            # 同步清理隐藏备份：否则用户删除的壁纸会永远残留在
            # backups/backgrounds_backup（界面不允许清理），且下次启动
            # resolve_background_assets 还会把它从备份自动复活。
            try:
                bak = _backgrounds_backup_dir() / resolved.name
                if bak.is_file():
                    try:
                        os.chmod(bak, 0o666)
                    except OSError:
                        pass
                    bak.unlink()
                    log(f"[背景] 已同步删除备份副本 {bak}")
            except OSError as exc:
                log(f"[背景] 备份副本删除失败（不影响移除）：{exc}")
            return {"ok": True, "message": ""}
        except OSError as exc:
            log(f"[背景] 删除失败：{exc}")
            return {"ok": False, "message": f"删除失败：{exc}"}

    def resolve_background_assets(self, stored_list=None) -> dict:
        """批量校验背景资源（图片/视频）是否真实存在，悬空路径尽力自愈。

        背景：dynamic-bg-video / custom-bg-images 存的是「复制进项目根 backgrounds/
        时的**绝对路径**」。项目文件夹改名 / 搬动 / 从旧项目继承设置之后，这些绝对
        路径会悬空 —— 前端只拿文件名走 /user-backgrounds/* 路由，文件不在当前项目
        的 backgrounds/ 里就 404，表现为「背景无声消失」。
        （2026-12-13 实测：设置.json 里留着已删除的
         Zeray-CardDock\\backgrounds\\Win11Pro_*.mp4，不管 exe 还是源码直启
         启动背景都是黑的，用户只能删掉重新上传。）

        返回 {"ok", "results": [{stored, exists, path, healed}]}：
          · data:URL / http(s)/blob/file: / /backgrounds/presetN.webp → 天然有效
            （builtin=True，前端不用转换也不用写回）
          · 本地路径存在 → exists=True，path=原路径
          · 本地路径不存在 → 拿 basename 到项目根 backgrounds/ 里找**同名文件**
            （自愈）：找到返回新绝对路径（healed=True，前端应把新路径写回设置）
          · backgrounds/ 里也没有 → **从 backups/backgrounds_backup/ 的隐藏副本
            自动还原**（防外部删除的兜底，还原成功同样算 healed）
          · 彻底找不到 → exists=False，前端清掉该项；动态背景丢失时回退预设壁纸

        安全：basename 查找严格限定在 _user_backgrounds_dir() 与备份目录内，
        还原也只写到 backgrounds/ 里，绝不触碰其它路径。
        """
        if not isinstance(stored_list, list):
            stored_list = []

        bg_files: dict[str, Path] = {}
        bg_dir: Path | None = None
        try:
            bg_dir = _user_backgrounds_dir().resolve()
            if bg_dir.is_dir():
                for f in bg_dir.iterdir():
                    if f.is_file():
                        # setdefault：同名多文件时保留第一个（Windows 不区分大小写，统一小写比较）
                        bg_files.setdefault(f.name.lower(), f)
        except OSError as exc:
            bg_dir = None
            log(f"[背景] backgrounds 目录不可用，跳过自愈：{exc}")

        # 隐藏备份清单（防外部删除的还原源）
        bak_files: dict[str, Path] = {}
        try:
            bak_dir = _backgrounds_backup_dir().resolve()
            if bak_dir.is_dir():
                for f in bak_dir.iterdir():
                    if f.is_file():
                        bak_files.setdefault(f.name.lower(), f)
        except OSError:
            pass

        results: list[dict] = []
        for raw in stored_list:
            item: dict = {"stored": raw, "exists": False, "path": None, "healed": False, "builtin": False}
            results.append(item)
            if not isinstance(raw, str) or not raw.strip():
                continue
            s = raw.strip()
            if s.startswith(("data:", "http://", "https://", "blob:", "file:", "/backgrounds/")):
                item["exists"] = True
                item["builtin"] = True
                continue
            try:
                p = Path(s)
                if p.exists() and bg_dir is not None and p.resolve().parent == bg_dir:
                    # 只有文件确实直接位于当前 backgrounds/ 根目录才能直接放行：
                    # 前端只取 basename 拼 /user-backgrounds/<name>，外部目录或子目录里的
                    # 文件即使 exists() 为 True 也会 404，必须走下面的同名自愈 / 判不存在。
                    item["exists"] = True
                    item["path"] = str(p.resolve())
                    continue
            except (OSError, ValueError):
                p = None  # 解析失败就当纯文本处理，下面用 basename 兜底
            # 路径悬空：尝试用项目 backgrounds/ 里的同名文件自愈
            # （basename 直接对字符串切，与 Path(s).name 等价，且不怕 Path 构造失败）
            name = s.replace("\\", "/").rstrip("/").rsplit("/", 1)[-1] if s else ""
            key = name.lower() if name else ""
            hit = bg_files.get(key) if key else None
            if hit is not None:
                item["exists"] = True
                item["healed"] = True
                item["path"] = str(hit)
                log(f"[背景] 悬空路径已自愈：{s} -> {hit}")
                continue
            # backgrounds/ 里也没有：从隐藏备份自动还原（防外部删除的兜底）
            # ⚠️ 先确保目录存在：极端情况下 backgrounds/ 整个目录被外部删掉时，
            #    不 mkdir 的话 copy 会报 WinError 3（找不到路径）。
            bak = bak_files.get(key) if key else None
            if bak is not None and bg_dir is not None:
                try:
                    bg_dir.mkdir(parents=True, exist_ok=True)
                    restored = bg_dir / name
                    _copy_atomic(bak, restored)
                    item["exists"] = True
                    item["healed"] = True
                    item["path"] = str(restored)
                    bg_files[key] = restored
                    log(f"[背景] 背景文件丢失，已从备份自动还原：{restored}")
                    continue
                except OSError as exc:
                    log(f"[背景] 从备份还原失败：{exc}")
            log(f"[背景] 背景文件已丢失且无备份（将回退）：{s}")
        return {"ok": True, "results": results}

    def check_local_wallpapers(self) -> dict:
        """快速检查作者自发布库 local-wallpapers 是否可用（启动时调用，不做扫描）。

        有些用户用 AI 直接构建、没跑 安装依赖.py；此时前端把 Wallpaper Engine
        启用开关置灰并显示红字提示，主程序其它功能不受影响。
        """
        try:
            import local_wallpapers

            version = str(getattr(local_wallpapers, "__version__", "") or "")
            return {"ok": True, "version": version, "message": ""}
        except Exception as exc:  # ImportError / 库自身异常
            log(f"[工坊壁纸] 检查 local-wallpapers 失败：{type(exc).__name__}: {exc}")
            return {
                "ok": False,
                "version": "",
                "message": "没有安装 local_wallpapers，请运行 安装依赖.py",
                "install": "pip install local-wallpapers",
            }

    def scan_wallpaper_engine(self) -> dict:
        """用作者自发布库 local-wallpapers 扫描本机 Wallpaper Engine 工坊视频壁纸。

        返回 {"ok", "items": [{name, path, size}], "skipped", "total", "message", "code"?}：
          · 库未安装 → ok=False / code="not_installed"（主程序照常运行，前端给安装提示）
          · 没 Steam / 没 Wallpaper Engine / 工坊为空 → ok=True / items=[] + 友好提示
          · 场景 / 网页类条目库里给的是预览图，不是视频，计入 skipped 并提示
        """
        try:
            from local_wallpapers import WallpaperOptions, get_wallpapers
        except Exception as exc:  # ImportError 或库自身导入异常
            log(f"[工坊壁纸] 未安装 local-wallpapers：{exc}")
            return {
                "ok": False,
                "code": "not_installed",
                "items": [],
                "skipped": 0,
                "total": 0,
                "message": (
                    "未安装 local-wallpapers 库，无法扫描 Wallpaper Engine 壁纸。"
                    "可运行 安装依赖.py，或手动执行：pip install local-wallpapers"
                ),
                "install": "pip install local-wallpapers",
            }
        try:
            workshop_dirs = _wallpaper_engine_workshop_dirs()
            options = WallpaperOptions(
                include_desktop=False,
                include_system=False,
                include_spotlight=False,
                include_workshop=True,
            )
            found = get_wallpapers(options)
            items: list[dict] = []
            skipped = 0
            for name, path in found.items():
                p = Path(path)
                if p.suffix.lower() in _WORKSHOP_VIDEO_EXTS and p.is_file():
                    try:
                        size = p.stat().st_size
                    except OSError:
                        size = 0
                    try:
                        resolved = str(p.resolve())
                    except (OSError, ValueError):
                        resolved = str(p)
                    items.append({"name": str(name), "path": resolved, "size": size})
                else:
                    skipped += 1
            items.sort(key=lambda it: it["name"].lower())

            if not workshop_dirs:
                message = "未检测到 Steam / Wallpaper Engine 工坊目录，请确认已安装 Steam 和 Wallpaper Engine。"
            elif not items:
                message = (
                    f"工坊里有 {skipped} 个条目，但没有可直接作为动态背景的视频壁纸（场景/网页类已跳过）。"
                    if skipped
                    else "已检测到 Wallpaper Engine 工坊目录，但里面还没有订阅壁纸。"
                )
            else:
                message = f"已扫描到 {len(items)} 个视频壁纸" + (
                    f"（已跳过 {skipped} 个场景/网页类条目）" if skipped else ""
                )
            log(
                f"[工坊壁纸] 扫描完成：视频 {len(items)}，跳过 {skipped}，工坊目录 {len(workshop_dirs)}"
            )
            return {
                "ok": True,
                "items": items,
                "skipped": skipped,
                "total": len(items) + skipped,
                "message": message,
            }
        except Exception as exc:  # noqa: BLE001 - 库/磁盘异常绝不能拖垮主程序
            log(f"[工坊壁纸] 扫描失败：{type(exc).__name__}: {exc}")
            return {
                "ok": False,
                "code": "scan_failed",
                "items": [],
                "skipped": 0,
                "total": 0,
                "message": f"扫描 Wallpaper Engine 壁纸失败：{exc}",
            }

    def validate_wallpaper_engine_items(self, items=None) -> dict:
        """过滤掉已不存在 / 不在工坊目录内的壁纸条目（取消订阅、Steam 卸载后的启动自愈）。"""
        if not isinstance(items, list):
            return {"ok": True, "items": []}
        kept: list[dict] = []
        seen: set[str] = set()
        for raw in items:
            if isinstance(raw, dict):
                name = raw.get("name")
                path = raw.get("path")
            else:
                name, path = "", raw
            target = _resolve_workshop_wallpaper_file(path if isinstance(path, str) else "")
            if target is None:
                continue
            marker = os.path.normcase(str(target))
            if marker in seen:
                continue
            seen.add(marker)
            clean_name = name if isinstance(name, str) and name.strip() else target.stem
            kept.append({"name": clean_name, "path": str(target)})
        return {"ok": True, "items": kept}

    def _prune_wallpaper_jobs_locked(self) -> None:
        """只保留最近 30 个已结束任务，避免长时间运行后任务表无限增长。"""
        finished = [
            jid
            for jid, j in self._wallpaper_jobs.items()
            if j.get("state") in ("done", "error", "cancelled")
        ]
        if len(finished) <= 30:
            return
        finished.sort(key=lambda jid: self._wallpaper_jobs[jid].get("created", 0))
        for jid in finished[: len(finished) - 30]:
            self._wallpaper_jobs.pop(jid, None)

    def start_wallpaper_download(self, source: str = "", name: str = "") -> dict:
        """把工坊视频壁纸复制进程序 wallpapers/（后台线程任务，前端轮询进度）。

        返回 {"ok", "job_id", "file", "name", "size", "reused", "message", "code"?}：
          · 源不在工坊目录 / 已消失 → ok=False / code="invalid_source"
          · 同一源已经下载过（内容哈希同名）→ reused=True 直接成功，不再复制
          · HEVC 且没装 ffmpeg 可转 → ok=False / code="unsupported_codec"
        """
        src = _resolve_workshop_wallpaper_file(source)
        if src is None:
            return {
                "ok": False,
                "code": "invalid_source",
                "job_id": "",
                "file": "",
                "name": "",
                "size": 0,
                "reused": False,
                "message": "源壁纸不存在或不在 Wallpaper Engine 工坊目录里（可能已取消订阅）",
            }
        display_name = name.strip() if isinstance(name, str) and name.strip() else src.stem
        try:
            dst_dir = _user_wallpapers_dir()
            dst_dir.mkdir(parents=True, exist_ok=True)
            stat = src.stat()
            import hashlib as _hashlib
            import re as _re

            digest = _hashlib.sha1(
                f"{src.resolve()}-{stat.st_size}-{stat.st_mtime_ns}".encode()
            ).hexdigest()[:10]
            ascii_stem = _re.sub(r"[^A-Za-z0-9_-]", "", src.stem)[:40] or "wallpaper"
            suffix = src.suffix.lower()
            if suffix not in _WORKSHOP_VIDEO_EXTS:
                suffix = ".mp4"
            dst = dst_dir / f"{ascii_stem}_{digest}{suffix}"
            converted = False
            if suffix == ".mp4":
                codec = _mp4_video_codec(src)
                if codec in _MP4_VIDEO_CODECS_UNSUPPORTED:
                    if not _find_ffmpeg():
                        return {
                            "ok": False,
                            "code": "unsupported_codec",
                            "job_id": "",
                            "file": "",
                            "name": display_name,
                            "size": 0,
                            "reused": False,
                            "message": (
                                "这个壁纸是 HEVC（H.265）编码，Windows 自带的 WebView 无法解码播放。"
                                "请安装 ffmpeg 后重试，或换一个 H.264 编码的壁纸。"
                            ),
                        }
                    dst = dst_dir / f"{ascii_stem}_{digest}_h264.mp4"
                    converted = True
            # 已经下载过（同内容哈希同名且文件存在）：直接复用
            if dst.is_file():
                try:
                    return {
                        "ok": True,
                        "job_id": "",
                        "file": dst.name,
                        "name": display_name,
                        "size": dst.stat().st_size,
                        "reused": True,
                        "message": "",
                    }
                except OSError:
                    pass

            job_id = f"wpdl-{int(time.time() * 1000)}-{os.urandom(3).hex()}"
            job: dict = {
                "job_id": job_id,
                "state": "copying",
                "stage": "copying",
                "percent": 0.0,
                "bytes": 0,
                "total": int(stat.st_size),
                "file": dst.name,
                "name": display_name,
                "source": str(src),
                "size": int(stat.st_size),
                "message": "",
                "cancel": False,
                "created": time.time(),
            }
            with self._wallpaper_jobs_lock:
                self._prune_wallpaper_jobs_locked()
                self._wallpaper_jobs[job_id] = job

            def _worker() -> None:
                try:
                    if job.get("cancel"):
                        raise _WallpaperDownloadCancelled()
                    if converted:
                        job["stage"] = "converting"
                        ok_c, err = _transcode_to_h264_mp4(src, dst)
                        if job.get("cancel"):
                            raise _WallpaperDownloadCancelled()
                        if not ok_c:
                            raise OSError(f"转码失败：{err}")
                        final_size = dst.stat().st_size if dst.is_file() else 0
                        job["bytes"] = final_size
                        job["total"] = final_size or job["total"]
                    else:
                        acc = 0
                        total = max(1, int(job["total"]))

                        def _on_progress(n: int) -> None:
                            nonlocal acc
                            if job.get("cancel"):
                                raise _WallpaperDownloadCancelled()
                            acc += n
                            job["bytes"] = acc
                            job["percent"] = min(99.0, round(acc * 100.0 / total, 1))

                        _copy_atomic(src, dst, on_progress=_on_progress)
                        if job.get("cancel"):
                            raise _WallpaperDownloadCancelled()
                        final_size = dst.stat().st_size if dst.is_file() else 0
                        job["bytes"] = final_size
                        job["total"] = final_size or job["total"]
                    job["percent"] = 100.0
                    job["size"] = final_size
                    job["state"] = "done"
                    log(f"[工坊壁纸] 下载完成：{dst.name}（{final_size} 字节）")
                except _WallpaperDownloadCancelled:
                    # 取消发生在原子替换之后：删掉刚写好的目标，不留半成品条目
                    try:
                        if dst.is_file():
                            dst.unlink()
                    except OSError:
                        pass
                    job["state"] = "cancelled"
                    job["message"] = "已取消下载"
                    log(f"[工坊壁纸] 已取消下载：{display_name}")
                except OSError as exc:
                    import errno as _errno

                    if exc.errno == _errno.ENOSPC:
                        msg = "磁盘空间不足，下载失败"
                    else:
                        msg = f"下载失败：{exc}"
                    job["state"] = "error"
                    job["message"] = msg
                    log(f"[工坊壁纸] 下载失败 {src}：{exc}")
                except Exception as exc:  # noqa: BLE001 - 后台线程异常必须落到任务状态里
                    job["state"] = "error"
                    job["message"] = f"下载失败：{exc}"
                    log(f"[工坊壁纸] 下载异常 {src}：{type(exc).__name__}: {exc}")

            threading.Thread(
                target=_worker, name=f"wallpaper-dl-{job_id}", daemon=True
            ).start()
            log(f"[工坊壁纸] 开始下载：{src.name} -> {dst.name}（{job['total']} 字节）")
            return {
                "ok": True,
                "job_id": job_id,
                "file": dst.name,
                "name": display_name,
                "size": job["total"],
                "reused": False,
                "message": "",
            }
        except OSError as exc:
            return {
                "ok": False,
                "code": "start_failed",
                "job_id": "",
                "file": "",
                "name": display_name,
                "size": 0,
                "reused": False,
                "message": f"无法开始下载：{exc}",
            }

    def get_wallpaper_download_progress(self, job_id: str = "") -> dict:
        """查询下载任务进度（前端约 300ms 轮询一次）。"""
        with self._wallpaper_jobs_lock:
            job = self._wallpaper_jobs.get(job_id)
            if not job:
                return {
                    "ok": False,
                    "job_id": job_id,
                    "state": "missing",
                    "stage": "",
                    "percent": 0,
                    "bytes": 0,
                    "total": 0,
                    "file": "",
                    "name": "",
                    "size": 0,
                    "message": "下载任务不存在（可能程序已重启）",
                }
            return {
                "ok": True,
                "job_id": job_id,
                "state": job["state"],
                "stage": job.get("stage", "copying"),
                "percent": job["percent"],
                "bytes": job["bytes"],
                "total": job["total"],
                "file": job["file"],
                "name": job["name"],
                "size": job.get("size", 0),
                "message": job["message"],
            }

    def cancel_wallpaper_download(self, job_id: str = "") -> dict:
        """取消下载任务：后台线程在下一个分块前发现标记后中止并清理 .part。"""
        with self._wallpaper_jobs_lock:
            job = self._wallpaper_jobs.get(job_id)
            if not job:
                return {"ok": False, "message": "下载任务不存在"}
            if job["state"] in ("done", "error", "cancelled"):
                return {"ok": True, "message": ""}
            job["cancel"] = True
            return {"ok": True, "message": ""}

    def delete_downloaded_wallpaper(self, file_name: str = "") -> dict:
        """删除 wallpapers/ 里的已下载壁纸（只允许该目录内的文件）。"""
        if not isinstance(file_name, str) or not file_name.strip():
            return {"ok": False, "message": "文件名无效"}
        if "/" in file_name or "\\" in file_name or ".." in file_name:
            return {"ok": False, "message": "文件名无效"}
        try:
            root = _user_wallpapers_dir().resolve()
            target = (root / file_name).resolve()
        except (OSError, ValueError) as exc:
            return {"ok": False, "message": f"路径解析失败：{exc}"}
        if target.parent != root:
            return {"ok": False, "message": "该文件不在已下载壁纸目录内，已拒绝删除"}
        if not target.exists():
            return {"ok": True, "message": ""}
        last_exc: OSError | None = None
        # 正在播放的 <video> 切走时 Windows 可能还没释放文件句柄：短重试几次
        for _ in range(10):
            try:
                target.unlink()
                log(f"[工坊壁纸] 已删除已下载壁纸：{target.name}")
                return {"ok": True, "message": ""}
            except FileNotFoundError:
                return {"ok": True, "message": ""}
            except OSError as exc:
                last_exc = exc
                time.sleep(0.15)
        return {"ok": False, "message": f"删除失败（文件可能正被占用）：{last_exc}"}

    def validate_downloaded_wallpapers(self, items=None) -> dict:
        """校验已下载壁纸列表：只保留 wallpapers/ 里真实存在的视频文件，字段规范化。"""
        if not isinstance(items, list):
            return {"ok": True, "items": []}
        kept: list[dict] = []
        seen: set[str] = set()
        for raw in items:
            if not isinstance(raw, dict):
                continue
            file_name = raw.get("file")
            if not isinstance(file_name, str):
                continue
            target = _resolve_downloaded_wallpaper_file(file_name)
            if target is None:
                continue
            marker = target.name.lower()
            if marker in seen:
                continue
            seen.add(marker)
            name = raw.get("name")
            clean_name = name if isinstance(name, str) and name.strip() else target.stem
            source_path = raw.get("sourcePath")
            size = raw.get("size")
            added_at = raw.get("addedAt")
            item_id = raw.get("id")
            try:
                actual_size = int(target.stat().st_size)
            except OSError:
                continue
            kept.append(
                {
                    "id": item_id if isinstance(item_id, str) and item_id.strip() else target.stem,
                    "name": clean_name,
                    "file": target.name,
                    "sourcePath": source_path if isinstance(source_path, str) else "",
                    "size": int(size) if isinstance(size, (int, float)) and size >= 0 else actual_size,
                    "addedAt": int(added_at) if isinstance(added_at, (int, float)) else 0,
                }
            )
        return {"ok": True, "items": kept}

    def _probe_video_meta(self, path: Path) -> dict:
        """ffprobe 读分辨率 / 帧率 / 时长（按路径+大小+mtime 缓存，扫描多次不重复起进程）。"""
        try:
            st = path.stat()
        except OSError:
            return {"width": 0, "height": 0, "fps": 0.0, "duration": 0.0}
        cache = getattr(self, "_video_probe_cache", None)
        if cache is None:
            self._video_probe_cache = {}
            cache = self._video_probe_cache
        key = (str(path), st.st_size, st.st_mtime_ns)
        if key in cache:
            return cache[key]
        meta = {"width": 0, "height": 0, "fps": 0.0, "duration": 0.0}
        ffprobe = _find_ffprobe()
        if ffprobe:
            try:
                flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
                proc = subprocess.run(
                    [
                        ffprobe, "-v", "error", "-select_streams", "v:0",
                        "-show_entries", "stream=width,height,avg_frame_rate,r_frame_rate",
                        "-show_entries", "format=duration", "-of", "json", str(path),
                    ],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    timeout=8,
                    creationflags=flags,
                )
                if proc.returncode == 0:
                    info = json.loads((proc.stdout or b"{}").decode("utf-8", "replace"))
                    streams = info.get("streams") or []
                    if streams:
                        s0 = streams[0]
                        meta["width"] = int(s0.get("width") or 0)
                        meta["height"] = int(s0.get("height") or 0)
                        rate = str(s0.get("avg_frame_rate") or s0.get("r_frame_rate") or "0/0")
                        try:
                            num, _, den = rate.partition("/")
                            f = float(num) / float(den or 1) if float(den or 1) else 0.0
                            meta["fps"] = round(f, 1) if f > 0 else 0.0
                        except Exception:
                            pass
                    try:
                        meta["duration"] = max(0.0, float((info.get("format") or {}).get("duration") or 0.0))
                    except Exception:
                        pass
            except Exception:
                pass
        cache[key] = meta
        return meta

    def scan_compressible_videos(self) -> dict:
        """扫描程序内可压缩视频并附大小 / 分辨率 / 帧率 / 是否支持压缩。"""
        ffmpeg = _find_ffmpeg()
        items: list[dict] = []
        for c in _collect_video_compress_candidates():
            p = Path(c["sourcePath"])
            try:
                size = p.stat().st_size
            except OSError:
                continue
            meta = self._probe_video_meta(p)
            compressible = p.suffix.lower() == ".mp4" and bool(ffmpeg)
            reason = ""
            if not ffmpeg:
                reason = "未检测到 ffmpeg，无法压缩"
            elif p.suffix.lower() != ".mp4":
                reason = "WebM 暂不支持压缩（请先转成 MP4）"
            items.append(
                {
                    "id": f"{c['kind']}:{c['target']}",
                    "kind": c["kind"],
                    "target": c["target"],
                    "name": c["name"],
                    "playingKey": c["playingKey"],
                    "size": int(size),
                    "ext": p.suffix.lower(),
                    "width": int(meta.get("width") or 0),
                    "height": int(meta.get("height") or 0),
                    "fps": float(meta.get("fps") or 0.0),
                    "duration": float(meta.get("duration") or 0.0),
                    "compressible": compressible,
                    "reason": reason,
                }
            )
        return {"ok": True, "ffmpeg": bool(ffmpeg), "items": items}

    def start_video_compress(self, kind: str = "", target: str = "", fps: int = 30) -> dict:
        """开始压缩一个视频（同一时间只允许一个任务）。

        1080P 上限（长边 ≤1920 等比缩小、不放大）+ 指定帧率（15/30/45/60）
        H.264 CRF23 veryfast + AAC 160k + faststart；先写 .zopt_ 临时文件，
        成功后校验并原子替换原文件；失败 / 取消原文件不动。
        """
        ffmpeg = _find_ffmpeg()
        if not ffmpeg:
            return {"ok": False, "job_id": "", "message": "未检测到 ffmpeg，无法压缩视频"}
        try:
            fps_int = int(fps)
        except (TypeError, ValueError):
            fps_int = 30
        if fps_int not in _VIDEO_COMPRESS_FPS_OPTIONS:
            fps_int = 30
        if kind == "background":
            src = _resolve_background_video_for_compress(target)
        elif kind == "wallpaper":
            src = _resolve_downloaded_wallpaper_file(target)
        else:
            src = None
        if src is None:
            return {"ok": False, "job_id": "", "message": "目标视频不存在或不在可压缩目录内（仅支持 backgrounds/ 的背景视频与 wallpapers/ 的已下载壁纸副本）"}
        if src.suffix.lower() != ".mp4":
            return {"ok": False, "job_id": "", "message": "WebM 暂不支持压缩（请先转成 MP4）"}
        with self._compress_lock:
            active_id = self._compress_active_job
            if active_id:
                ja = self._compress_jobs.get(active_id)
                if ja and ja.get("state") == "running":
                    return {"ok": False, "job_id": "", "message": "已有压缩任务在进行，请等它完成或先取消"}
            job_id = f"vopt-{int(time.time() * 1000)}-{os.urandom(3).hex()}"
            tmp = src.with_name(f"{_VIDEO_COMPRESS_TEMP_PREFIX}{src.stem}_{os.urandom(2).hex()}.mp4")
            try:
                old_size = src.stat().st_size
            except OSError as exc:
                return {"ok": False, "job_id": "", "message": f"读取视频失败：{exc}"}
            meta = self._probe_video_meta(src)
            job = {
                "job_id": job_id,
                "state": "running",
                "percent": 0.0,
                "kind": kind,
                "target": target,
                "name": src.name,
                "src": str(src),
                "tmp": str(tmp),
                "old_size": int(old_size),
                "new_size": 0,
                "fps": fps_int,
                "duration": float(meta.get("duration") or 0.0),
                "message": "",
                "cancel": False,
                "proc": None,
                "created": time.time(),
            }
            self._compress_jobs[job_id] = job
            self._compress_active_job = job_id
        threading.Thread(
            target=self._run_video_compress_job,
            args=(job, ffmpeg, src, tmp, fps_int),
            name=f"video-compress-{job_id}",
            daemon=True,
        ).start()
        log(f"[视频压缩] 开始：{src.name} → 1080P / {fps_int}fps（{old_size} 字节）")
        return {"ok": True, "job_id": job_id, "name": src.name, "old_size": int(old_size), "fps": fps_int, "message": ""}

    def _run_video_compress_job(self, job: dict, ffmpeg: str, src: Path, tmp: Path, fps: int) -> None:
        """后台线程：调 ffmpeg 转码，解析 -progress 更新百分比，成功原子替换原视频。"""
        duration = float(job.get("duration") or 0.0)
        # 两维都必须取偶：-2 只保证「-2 那一维」为偶数，另一维若原样保留 min(1920,iw)
        # 遇到奇数宽/高（如 1001x600）会配合 yuv420p 报 width/height not divisible by 2。
        vf = (
            "scale=w='if(gte(iw,ih),trunc(min(1920,iw)/2)*2,-2)':"
            "h='if(gte(iw,ih),-2,trunc(min(1920,ih)/2)*2)',"
            f"fps={fps}"
        )
        cmd = [
            ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-nostats",
            "-progress", "pipe:1",
            "-i", str(src),
            "-map", "0:v:0", "-map", "0:a:0?",
            "-vf", vf,
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "160k",
            "-movflags", "+faststart",
            str(tmp),
        ]
        try:
            flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                creationflags=flags,
            )
            job["proc"] = proc
            err_chunks: list[bytes] = []

            def _drain() -> None:
                try:
                    for line in proc.stderr:  # type: ignore[union-attr]
                        if len(err_chunks) < 40:
                            err_chunks.append(line)
                except Exception:
                    pass

            threading.Thread(target=_drain, daemon=True).start()
            try:
                for raw_line in proc.stdout:  # type: ignore[union-attr]
                    line = raw_line.decode("utf-8", "replace").strip()
                    if line.startswith("out_time_us=") or line.startswith("out_time_ms="):
                        try:
                            micros = float(line.split("=", 1)[1])
                            sec = micros / 1_000_000.0
                            if duration > 0 and sec >= 0:
                                job["percent"] = max(0.0, min(99.0, round(sec * 100.0 / duration, 1)))
                        except Exception:
                            pass
                    elif line == "progress=end":
                        job["percent"] = 99.0
            except Exception:
                pass
            proc.wait()
            if job.get("cancel"):
                job["state"] = "cancelled"
                job["message"] = "已取消压缩"
                try:
                    if tmp.exists():
                        tmp.unlink()
                except OSError:
                    pass
                log(f"[视频压缩] 已取消：{src.name}")
                return
            if proc.returncode != 0 or not tmp.is_file() or tmp.stat().st_size <= 0:
                err_lines = [
                    ln.strip()
                    for ln in b"".join(err_chunks).decode("utf-8", "replace").strip().splitlines()
                    if ln.strip()
                ]
                # 末尾几行常只是通用的「Nothing was written / Conversion failed」，优先露出真实报错行
                meaningful = [
                    ln for ln in err_lines
                    if not any(k in ln for k in ("Nothing was written", "Conversion failed", "Error opening output file"))
                ]
                tail = (meaningful or err_lines)[-2:]
                reason = " | ".join(tail)[:200] if tail else f"ffmpeg 退出码 {proc.returncode}"
                raise OSError(f"转码失败：{reason}")
            new_size = int(tmp.stat().st_size)
            # 原子替换：目标若还被 <video> 占用会 PermissionError，短重试（前端开始前已先释放播放）
            last_exc = None
            replaced = False
            for _ in range(15):
                try:
                    os.replace(tmp, src)
                    replaced = True
                    break
                except PermissionError as exc:
                    last_exc = exc
                    time.sleep(0.2)
            if not replaced:
                raise OSError(f"替换原视频失败（文件可能仍被占用）：{last_exc}")
            job["new_size"] = new_size
            job["percent"] = 100.0
            job["state"] = "done"
            log(f"[视频压缩] 完成：{src.name} {job['old_size']} → {new_size} 字节（1080P/{fps}fps）")
        except Exception as exc:
            job["state"] = "error"
            job["message"] = str(exc) or "压缩失败"
            try:
                if tmp.exists():
                    tmp.unlink()
            except OSError:
                pass
            log(f"[视频压缩] 失败 {src.name}：{exc}")
        finally:
            job["proc"] = None
            with self._compress_lock:
                if self._compress_active_job == job["job_id"]:
                    self._compress_active_job = ""
                finished = [kv for kv in self._compress_jobs.items() if kv[1].get("state") != "running"]
                if len(finished) > 20:
                    finished.sort(key=lambda kv: kv[1].get("created", 0))
                    for jid, _ in finished[: len(finished) - 20]:
                        self._compress_jobs.pop(jid, None)

    def get_video_compress_progress(self, job_id: str = "") -> dict:
        job = self._compress_jobs.get(job_id)
        if not job:
            return {
                "ok": False, "job_id": job_id, "state": "missing", "percent": 0,
                "name": "", "kind": "", "target": "", "old_size": 0, "new_size": 0,
                "fps": 0, "message": "压缩任务不存在（可能程序已重启）",
            }
        return {
            "ok": True,
            "job_id": job["job_id"],
            "state": job["state"],
            "percent": round(float(job.get("percent") or 0.0), 1),
            "name": job["name"],
            "kind": job["kind"],
            "target": job["target"],
            "old_size": int(job.get("old_size") or 0),
            "new_size": int(job.get("new_size") or 0),
            "fps": int(job.get("fps") or 0),
            "message": job.get("message") or "",
        }

    def cancel_video_compress(self, job_id: str = "") -> dict:
        job = self._compress_jobs.get(job_id)
        if not job:
            return {"ok": False, "message": "压缩任务不存在"}
        if job.get("state") != "running":
            return {"ok": True, "message": ""}
        job["cancel"] = True
        proc = job.get("proc")
        if proc is not None:
            try:
                proc.terminate()
            except Exception:
                pass
        return {"ok": True, "message": ""}

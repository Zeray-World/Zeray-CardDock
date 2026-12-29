# -*- coding: utf-8 -*-
"""一键修复并自检：15 压缩备份 backup.json 写失败仍删源且还原把 zip 当原程序。

放在项目根目录运行：python -B 一键修复.py
旧代码幂等补齐修复后自检；已修代码跳过修改直接自检。测试只用临时目录，不动仓库 library/backups。
"""
import ast
import importlib.util
import json
import os
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent
MAIN_FILE = ROOT / "main.py"
sys.path.insert(0, str(ROOT))

WRITE_META_NEW = r'''    def _backup_write_meta(self, dir_path: Path, meta: dict) -> bool:
        """把备份说明写进 backup.json。成功返回 True；失败返回 False，调用方绝不能再删源文件。"""
        try:
            (dir_path / "backup.json").write_text(
                json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8"
            )
            return True
        except (OSError, TypeError, ValueError) as exc:
            log(f"[备份] 写 meta 失败：{exc}")
            return False'''

ARCH_OLD = '''                # 压缩包已经落盘，这时才删源。删失败只记日志并提示用户手动清理，
                # 备份本身是完整的，不能因为源被占用就把整份备份判成失败。
                src_removed = True
                try:
                    if src_kind == "dir":
                        shutil.rmtree(src)
                    else:
                        src.unlink()
                except OSError as exc:
                    src_removed = False
                    log(f"[备份] 已压缩但清理源失败（备份完整，可手动删）：{exc}")

                arc_bytes = inner.stat().st_size
                self._backup_write_meta(
                    dest_dir,
                    {
                        "id": dest_dir.name,
                        "name": label or src.name,
                        "originalName": src.name,
                        "reason": reason,
                        "createdAt": int(time.time() * 1000),
                        "bytes": size,
                        "kind": src_kind,
                        "cards":cards or [],
                        "restoreRel": restore_rel,
                        "archive": True,
                        "archiveFormat": fmt,
                        "archiveName": inner_name,
                        "archiveBytes": arc_bytes,
                        "archiveTool": tool.get("label") or fmt,
                    },
                )'''

ARCH_NEW = '''                # ⚠️ 必须先把 backup.json 写好并确认成功，才能删源文件！
                #    以前先删源再写 meta，而 meta 写失败只记日志仍返回 ok=True，
                #    之后还原时找不到 backup.json，会把 .zip 压缩包原样当内容搬进 library。
                arc_bytes = inner.stat().st_size
                meta = {
                    "id": dest_dir.name,
                    "name": label or src.name,
                    "originalName": src.name,
                    "reason": reason,
                    "createdAt": int(time.time() * 1000),
                    "bytes": size,
                    "kind": src_kind,
                    "cards": cards or [],
                    "restoreRel": restore_rel,
                    "archive": True,
                    "archiveFormat": fmt,
                    "archiveName": inner_name,
                    "archiveBytes": arc_bytes,
                    "archiveTool": tool.get("label") or fmt,
                }
                try:
                    meta_ok = bool(self._backup_write_meta(dest_dir, meta))
                except Exception as exc:  # noqa: BLE001
                    log(f"[备份] 写 meta 异常：{exc}")
                    meta_ok = False
                if not meta_ok:
                    if claimed:
                        shutil.rmtree(dest_dir, ignore_errors=True)
                    return {
                        "ok": False, "id": "", "dir": "", "name": "", "bytes": 0,
                        "message": "备份说明文件（backup.json）写入失败，已中止备份并清理压缩包，原文件未动",
                    }

                # 压缩包与元数据都落盘后才删源。删失败只记日志并提示用户手动清理，
                # 备份本身是完整的，不能因为源被占用就把整份备份判成失败。
                src_removed = True
                try:
                    if src_kind == "dir":
                        shutil.rmtree(src)
                    else:
                        src.unlink()
                except OSError as exc:
                    src_removed = False
                    log(f"[备份] 已压缩但清理源失败（备份完整，可手动删）：{exc}")'''

PLAIN_OLD = '''                _move_with_progress(src, inner, label=f"备份 {src.name}")
            except (OSError, shutil.Error) as exc:
                log(f"[备份] 备份失败 {src} -> {dest_dir}：{exc}")
                # ⚠️ 只有 claimed 才能清理。claimed 为真 = 这个目录是我刚 mkdir
                #    出来的，里面只可能有我自己的半截数据，删它安全。
                #    （并发场景下如果这里误删，删的就是别人的完整备份 → 永久丢数据）
                if claimed:
                    shutil.rmtree(dest_dir, ignore_errors=True)
                return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0, "message": f"备份失败：{exc}"}

            self._backup_write_meta(
                dest_dir,
                {
                    "id": dest_dir.name,
                    "name": label or src.name,
                    "originalName": src.name,
                    "reason": reason,
                    "createdAt": int(time.time() * 1000),
                    "bytes": size,
                    "kind": "dir" if inner.is_dir() else "file",
                    "cards":cards or [],
                    # 还原时回到 library 下原来那一层
                    "restoreRel": restore_rel,
                },
            )'''

PLAIN_NEW = '''                # 普通移动备份同样先写好 backup.json 再搬源文件，避免源已搬走却无元数据可还原
                meta = {
                    "id": dest_dir.name,
                    "name": label or src.name,
                    "originalName": src.name,
                    "reason": reason,
                    "createdAt": int(time.time() * 1000),
                    "bytes": size,
                    "kind": src_kind,
                    "cards": cards or [],
                    "restoreRel": restore_rel,
                }
                try:
                    meta_ok = bool(self._backup_write_meta(dest_dir, meta))
                except Exception as exc:  # noqa: BLE001
                    log(f"[备份] 写 meta 异常：{exc}")
                    meta_ok = False
                if not meta_ok:
                    if claimed:
                        shutil.rmtree(dest_dir, ignore_errors=True)
                    return {
                        "ok": False, "id": "", "dir": "", "name": "", "bytes": 0,
                        "message": "备份说明文件（backup.json）写入失败，已中止备份，原文件未动",
                    }
                _move_with_progress(src, inner, label=f"备份 {src.name}")
            except (OSError, shutil.Error) as exc:
                log(f"[备份] 备份失败 {src} -> {dest_dir}：{exc}")
                # ⚠️ 只有 claimed 才能清理。claimed 为真 = 这个目录是我刚 mkdir
                #    出来的，里面只可能有我自己的半截数据，删它安全。
                #    （并发场景下如果这里误删，删的就是别人的完整备份 → 永久丢数据）
                if claimed:
                    shutil.rmtree(dest_dir, ignore_errors=True)
                return {"ok": False, "id": "", "dir": "", "name": "", "bytes": 0, "message": f"备份失败：{exc}"}'''

REST_OLD = '''            if meta.get("archive"):
                arc_fmt = str(meta.get("archiveFormat") or "")
                arc_name = str(meta.get("archiveName") or "")
                if not arc_fmt or not arc_name:'''

REST_NEW = '''            arc_fmt = str(meta.get("archiveFormat") or "")
            arc_name = str(meta.get("archiveName") or "")
            is_archive_backup = bool(meta.get("archive"))
            if not is_archive_backup:
                # 兼容旧版在元数据写失败后留下的坏备份（目录里没有有效 archive 记录、只剩一个
                # <原名>.zip/.7z）：自动识别为压缩备份解压还原，绝不把 .zip 当原程序搬进 library。
                try:
                    others = [p for p in src_dir.iterdir()
                              if p.name != "backup.json" and p.name != "__restore_tmp"]
                except OSError:
                    others = []
                if len(others) == 1 and others[0].is_file() and others[0].suffix.lower() in (".zip", ".7z"):
                    cand = others[0]
                    is_archive_backup = True
                    arc_fmt = cand.suffix.lstrip(".").lower()
                    arc_name = cand.name
                    if not original_name:
                        original_name = cand.name[: -len(cand.suffix)]
            if is_archive_backup:
                if not arc_fmt or not arc_name:'''


def _one(text, old, new, label):
    if text.count(old) != 1:
        raise RuntimeError(f"{label} 锚点数量异常：{text.count(old)}")
    return text.replace(old, new, 1)


def apply_fixes():
    src = MAIN_FILE.read_text(encoding="utf-8")
    if "is_archive_backup" in src and '"message": "备份说明文件（backup.json）写入失败' in src:
        print("[一键修复] 问题 15 修复已存在，跳过修改")
        return
    # 用 AST 替换 _backup_write_meta 方法体
    tree = ast.parse(src)
    cls = next(n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == "Api")
    mnode = next(n for n in cls.body if isinstance(n, ast.FunctionDef) and n.name == "_backup_write_meta")
    lines = src.splitlines(keepends=True)
    src = "".join(lines[:mnode.lineno - 1]) + WRITE_META_NEW + "\n\n" + "".join(lines[mnode.end_lineno:])
    src = _one(src, ARCH_OLD, ARCH_NEW, "压缩备份顺序")
    src = _one(src, PLAIN_OLD, PLAIN_NEW, "普通备份顺序")
    src = _one(src, REST_OLD, REST_NEW, "无元数据压缩备份兼容还原")
    ast.parse(src)
    MAIN_FILE.write_text(src, encoding="utf-8")
    print("[一键修复] 已应用：元数据先写成功后删源 + 失败回滚清理 + 坏备份兼容解压还原")


def run_checks():
    spec = importlib.util.spec_from_file_location("_zcd_main_fix_check", str(MAIN_FILE))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)

    with tempfile.TemporaryDirectory(prefix="zcd_fix15_check_") as td:
        base = Path(td)
        lib = base / "library"
        baks = base / "backups"
        lib.mkdir()
        baks.mkdir()
        m.APP_DIR = base
        m._user_library_dir = lambda: lib
        m._user_backup_dir = lambda: baks
        m.log = lambda *a, **k: None
        api = m.Api.__new__(m.Api)

        demo = lib / "demo.exe"
        content = b"MZ_ORIGINAL_DEMO_BYTES"
        demo.write_bytes(content)

        # 1) 审查复现：backup.json 写抛 OSError -> 备份必须 ok=False、原程序未被删、不留半截备份目录
        orig_wt = Path.write_text
        def failing_wt(self, *a, **kw):
            if self.name == "backup.json":
                raise OSError("模拟元数据写入失败")
            return orig_wt(self, *a, **kw)
        Path.write_text = failing_wt
        try:
            r1 = api.backup_path("library/demo.exe", "delete", archive="zip")
        finally:
            Path.write_text = orig_wt
        assert r1["ok"] is False, f"元数据写失败却返回成功：{r1}"
        assert demo.exists() and demo.read_bytes() == content, "元数据失败后原文件丢失/被改"
        assert not [p for p in baks.iterdir() if p.is_dir()], "失败后备份目录残留了坏备份"

        # _backup_write_meta 自身被外部模拟抛错也要安全拦住
        old_wmeta = api._backup_write_meta
        api._backup_write_meta = lambda *a, **k: (_ for _ in ()).throw(OSError("直接抛错"))
        try:
            r1b = api.backup_path("library/demo.exe", "delete", archive="zip")
        finally:
            api._backup_write_meta = old_wmeta
        assert r1b["ok"] is False and demo.read_bytes() == content

        # 2) 普通移动备份在元数据失败时也不丢源
        Path.write_text = failing_wt
        try:
            r1c = api.backup_path("library/demo.exe", "delete", archive="none")
        finally:
            Path.write_text = orig_wt
        assert r1c["ok"] is False and demo.read_bytes() == content

        # 3) 正常压缩备份 -> 删源 -> 还原：恢复出来的是 demo.exe 且内容正确
        rb = api.backup_path("library/demo.exe", "delete", archive="zip")
        assert rb["ok"] is True and not demo.exists(), f"正常备份失败：{rb}"
        rr = api.restore_backup(rb["id"])
        assert rr["ok"] is True, f"还原失败：{rr}"
        restored = Path(rr["path"])
        assert restored.name == "demo.exe" and restored.read_bytes() == content, f"还原目标错误：{restored}"

        # 4) 旧版已经产生的坏备份（只有 demo.exe.zip、没有 backup.json）也能解压还原成 demo.exe
        legacy_dir = baks / "legacy_broken_backup"
        legacy_dir.mkdir()
        with zipfile.ZipFile(legacy_dir / "demo.exe.zip", "w", zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("demo.exe", b"MZ_LEGACY_BACKUP_CONTENT")
        demo.unlink()  # 模拟原文件已被旧备份删走
        rleg = api.restore_backup(legacy_dir.name)
        assert rleg["ok"] is True, f"旧坏备份还原失败：{rleg}"
        leg_out = Path(rleg["path"])
        assert leg_out.name == "demo.exe" and leg_out.read_bytes() == b"MZ_LEGACY_BACKUP_CONTENT", (
            f"把压缩包当原程序了：{leg_out}"
        )
        assert not (lib / "demo.exe.zip").exists()

    print("[自检通过] 15 元数据写失败不删源且 ok=False、正常压缩还原正确、旧坏备份还原出原 exe 全部通过")


if __name__ == "__main__":
    apply_fixes()
    run_checks()

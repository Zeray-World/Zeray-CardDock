import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile
import main
import api_backup
import studio


class DockTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        for obj, k, value in [
            (main, "APP_DIR", self.root),
            (api_backup, "APP_DIR", self.root),
            (studio, "ROOT", self.root),
            (main, "LOG_FILE", self.root / "main.log"),
        ]:
            ctx = patch.object(obj, k, value)
            ctx.start()
            self.addCleanup(ctx.stop)
        self.api = main.Api()
        self.unit = self.root / "library" / "工具箱"
        self.unit.mkdir(parents=True)
        (self.unit / "入口.exe").write_text("stub")
        (self.unit / "存档.txt").write_text("ok")
        self.unit_rel = self.unit.relative_to(self.root).as_posix()
        self.card = dict(
            id="x",
            name="工具",
            path=self.unit_rel + "/入口.exe",
            args="--test",
            favorite=True,
        )
        self.meta = [dict(item=self.card, pageId="home", tabId="tab_default")]
        self.data = dict(
            version=2, pages=[dict(id="home", tabs=[dict(items=[self.card])])]
        )
        (self.root / "程序列表.json").write_text(json.dumps(self.data))

    def test_health(self):
        self.assertEqual(
            self.api.paths_exist(
                [self.card["path"], "carddock://launch/foo", "absent"]
            )["missing"],
            ["absent"],
        )
        self.assertFalse(
            self.api.studio_action("orphans", [self.card["path"]])["items"]
        )
        self.assertEqual(self.api.studio_action("orphans", [])["items"], ["工具箱"])
        with patch.object(studio, "offline", return_value=True):
            result = self.api.paths_exist(["E:/tool"])
            self.assertEqual(result["offline"], ["E:/tool"])
            self.assertFalse(result["missing"])

    def backup(self, archive):
        b = self.api.backup_path(self.unit_rel, "delete", "工具", archive, self.meta)
        self.assertTrue(b["ok"], b)
        self.assertFalse(self.unit.exists())
        self.assertEqual(self.api.list_backups()["items"][0]["cards"], self.meta)
        self.unit.mkdir()
        (self.unit / "存档.txt").write_text("keep")
        r = self.api.restore_backup(b["id"])
        self.assertTrue(r["ok"], r)
        self.assertEqual((self.unit / "存档.txt").read_text(), "keep")
        self.assertEqual((Path(r["path"]) / "存档.txt").read_text(), "ok")

    def test_backup(self):
        self.backup("none")

    def test_archive(self):
        self.backup("zip")

    def test_transfer(self):
        out = self.root / "backup.zip"
        studio.export_data(self.root, out, ["library"])
        dest = self.root / "new"
        self.assertEqual(studio.inspect_pack(out, dest)["data"], self.data)
        self.assertEqual((dest / self.unit_rel / "存档.txt").read_text(), "ok")
        with self.assertRaises(ValueError):
            studio.export_data(self.root, out, [])
        with zipfile.ZipFile(out, "a") as f:
            f.writestr("library/../foo", "x")
        with self.assertRaises(ValueError):
            studio.inspect_pack(out, self.root / "other")

    def test_candidates(self):
        result = self.api.studio_action(
            "candidates", dict(root=str(self.root), requests=[self.card])
        )
        self.assertIn(str(self.unit / "入口.exe"), result["items"]["x"])

    def test_recycle(self):
        self.data["pages"][0].update(name="主页")
        self.data["pages"][0]["tabs"][0].update(name="常用")
        self.api.save_app_data("launchers", json.dumps(self.data))
        self.data["pages"][0]["tabs"][0]["items"] = []
        self.api.save_app_data("launchers", json.dumps(self.data))
        results = self.api.studio_action("history", 30)
        self.assertEqual(results["deleted"][0]["item"], self.card)
        self.assertTrue(self.unit.exists())

    def test_history(self):
        for _ in range(2):
            self.assertTrue(
                self.api.save_app_data("launchers", json.dumps(self.data))["ok"]
            )
        entries = self.api.studio_action("history")["items"]
        self.assertEqual(len(entries), 2)
        self.assertEqual(
            self.api.studio_action("read_history", entries[0]["name"])["data"],
            self.data,
        )

    def test_hotkeys(self):
        self.assertIsNotNone(main.parse_global_hotkey("Ctrl+Alt+1"))
        self.assertIsNotNone(main.parse_global_hotkey("Alt+Space"))
        self.assertIsNone(main.parse_global_hotkey("X"))

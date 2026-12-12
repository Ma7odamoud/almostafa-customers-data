"""
اختبارات الربط مع السيستم على الكمبيوتر (من غير قاعدة بيانات حقيقية):
- صفحات /api/cloud/* بتشتغل من البرنامج بس (لازم الرأس X-Almostafa).
- البرنامج مش بيشغّل غير الجمل اللي بالاسم في cloud_sql.json.
- ملفات الشاشة المشتركة نفسها في نسخة الكمبيوتر والموبايل.
- العملاء الجايين من السيستم بيتحفظوا من غير ما معاملاتهم تتلمس.
"""

from __future__ import annotations

import json
import re
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from cloudlink import CloudLink, CloudLinkError  # noqa: E402
from server import create_server  # noqa: E402
from storage import SYSTEM_ID_BASE, LocalDataStore  # noqa: E402


class SharedFilesTests(unittest.TestCase):
    def test_desktop_and_android_use_the_same_shared_files(self) -> None:
        for name in ("picker.js", "cloudsync.js", "custform.js", "custform.css", "sales.js", "expenses.js", "cloud_sql.json"):
            web = (ROOT / "web" / name).read_bytes()
            android = (ROOT / "android-addition" / "www" / name).read_bytes()
            self.assertEqual(web, android, f"{name} لازم يبقى نفسه في web و android-addition/www")

    def test_bridge_script_is_plain_ascii(self) -> None:
        # Windows PowerShell 5.1 reads a script without a byte-order mark in the old Windows code page:
        # any Arabic letter inside it breaks the script ("Unexpected token").
        raw = (ROOT / "cloud_bridge.ps1").read_bytes()
        self.assertTrue(all(b < 128 for b in raw), "cloud_bridge.ps1 لازم يبقى حروف إنجليزي بس")

    def test_statements_only_touch_the_inbox_and_the_app_views(self) -> None:
        sql = json.loads((ROOT / "web" / "cloud_sql.json").read_text(encoding="utf-8"))
        self.assertEqual(
            set(k for k in sql if not k.startswith("_")),
            {"ping", "send", "results", "orders", "customer_orders", "fabrics", "fabrics_v2", "customers", "deleted", "sales", "expense_categories", "expenses"},
        )
        for name, text in sql.items():
            if name.startswith("_"):
                continue
            upper = text.upper()
            for word in ("DELETE", "UPDATE", "DROP", "ALTER", "EXEC", "TRUNCATE", "MERGE"):
                self.assertIsNone(re.search(rf"\b{word}\b", upper), f"{name} فيها {word}")
            if "INSERT" in upper:
                self.assertIn("INSERT INTO DBO.APP_INBOX", upper)


class CloudLinkTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.link = CloudLink(Path(self.tmp.name), ROOT / "web")
        self.calls: list[dict] = []
        self.link._call = lambda req: (self.calls.append(req), {"protected": "dpapi:xyz", "results": [[{"ok": 1}]]})[1]  # type: ignore[method-assign]

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_unknown_statement_is_refused_before_anything_runs(self) -> None:
        self.link.save_config({"server": "s", "database": "d", "user": "u", "password": "p"})
        self.calls.clear()
        with self.assertRaises(CloudLinkError):
            self.link.run([{"name": "DROP TABLE x"}])
        with self.assertRaises(CloudLinkError):
            self.link.run([{"name": "ping", "params": {"bad name": 1}}])
        self.assertEqual(self.calls, [])
        self.assertEqual(self.link.run([{"name": "ping"}]), [[{"ok": 1}]])
        self.assertEqual(self.calls[-1]["statements"][0]["sql"], self.link.statements()["ping"])

    def test_password_is_never_stored_plain_and_not_returned(self) -> None:
        cfg = self.link.save_config({"server": "s", "database": "d", "user": "u", "password": "SECRET-123", "trustServerCertificate": True})
        self.assertTrue(cfg["configured"])
        self.assertNotIn("password", cfg)
        raw = (Path(self.tmp.name) / "cloud_link.json").read_text(encoding="utf-8")
        self.assertNotIn("SECRET-123", raw)
        # saving again from the screen (no password, no certificate flag) keeps both
        self.link.save_config({"server": "s2", "database": "d", "user": "u", "password": ""})
        saved = json.loads((Path(self.tmp.name) / "cloud_link.json").read_text(encoding="utf-8"))
        self.assertEqual(saved["protected"], "dpapi:xyz")
        self.assertTrue(saved["trustServerCertificate"])
        self.link.forget()
        self.assertFalse(self.link.public_config()["configured"])


class CloudEndpointsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.httpd, self.ctx = create_server(data_dir=Path(self.tmp.name), host="127.0.0.1", port=0)
        self.base = f"http://127.0.0.1:{self.httpd.server_port}"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def tearDown(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()
        self.tmp.cleanup()

    def _req(self, path: str, method: str = "GET", body: dict | None = None, header: bool = True):
        headers = {"Content-Type": "application/json; charset=utf-8"}
        if header:
            headers["X-Almostafa"] = "1"
        data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
        req = urllib.request.Request(f"{self.base}{path}", data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8") or "{}")

    def test_cloud_pages_need_the_app_header(self) -> None:
        for path, method in (("/api/cloud/config", "GET"), ("/api/cloud/state", "GET"), ("/api/cloud/run", "POST")):
            status, _ = self._req(path, method, {} if method == "POST" else None, header=False)
            self.assertEqual(status, 403, path)
        status, cfg = self._req("/api/cloud/config")
        self.assertEqual(status, 200)
        self.assertFalse(cfg["configured"])

    def test_state_round_trip_and_not_configured_message(self) -> None:
        status, _ = self._req("/api/cloud/state", "PUT", {"state": {"outbox": [{"msgId": "a"}]}})
        self.assertEqual(status, 200)
        _, got = self._req("/api/cloud/state")
        self.assertEqual(got["state"]["outbox"], [{"msgId": "a"}])
        status, err = self._req("/api/cloud/run", "POST", {"requests": [{"name": "ping"}]})
        self.assertEqual(status, 502)
        self.assertIn("الاتصال بالسيستم", err["error"])

    def test_customers_from_the_system_keep_local_transactions(self) -> None:
        _, cust = self._req("/api/customers", "POST", {"name": "أحمد", "phone": "+201001112223"})
        self._req(f"/api/customers/{cust['id']}/transactions", "POST", {"date": "2026-12-01", "item": "جلابية", "total": 500, "paid": 100, "visitId": "v-1", "tailorFee": 120})
        sys_id = SYSTEM_ID_BASE + 7
        status, res = self._req(
            "/api/cloud/customers",
            "POST",
            {"customers": [
                {"id": cust["id"], "name": "أحمد محمد", "phone": "+201001112223", "sysId": 3, "sysUid": "U-3", "measurements": {"chest": "104"}},
                {"id": sys_id, "name": "من السيستم", "phone": "+201112223334", "sysId": 7, "sysUid": "U-7"},
            ]},
        )
        self.assertEqual(status, 200)
        self.assertEqual(len(res["customers"]), 2)
        store = LocalDataStore(Path(self.tmp.name))
        data = store.get_all() if hasattr(store, "get_all") else store.load()
        by_id = {c["id"]: c for c in data["customers"]}
        self.assertEqual(by_id[cust["id"]]["name"], "أحمد محمد")
        self.assertEqual(by_id[cust["id"]]["sysId"], 3)
        self.assertEqual(by_id[cust["id"]]["measurements"]["chest"], "104")
        tx = by_id[cust["id"]]["transactions"][0]
        self.assertEqual((tx["item"], tx["visitId"], tx["tailorFee"]), ("جلابية", "v-1", 120))
        self.assertIn(sys_id, by_id)
        # system ids don't push the local numbering up
        _, nxt = self._req("/api/customers", "POST", {"name": "جديد"})
        self.assertLess(nxt["id"], SYSTEM_ID_BASE)


if __name__ == "__main__":
    unittest.main()

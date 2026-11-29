"""
اختبارات آلية شاملة لبرنامج المصطفي (تستخدم بيانات تجريبية وهمية في مجلد مؤقت فقط).
"""

from __future__ import annotations

import json
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from server import create_server
from storage import LocalDataStore, ValidationError, merge_databases, validate_and_normalize_data


DUMMY_LEGACY_SCHEMA = {
    "customers": [
        {
            "id": 10,
            "name": "عميل تجريبي أول",
            "phone": "01000000001",
            "notes": "ملاحظة تجريبية",
            "createdAt": "2026-11-01",
            "measurements": {
                "jacketLen": "74",
                "shoulder": "46",
                "chest": "104",
                "waist": "92",
                "sleeve": "63",
                "neck": "40",
                "trouserLen": "105",
                "hip": "106",
            },
            "transactions": [
                {
                    "id": 11,
                    "date": "2026-11-02",
                    "item": "بدلة",
                    "fabric": "صوف تجريبي",
                    "meters": "3.5",
                    "total": 4500,
                    "paid": 2000,
                    "note": "دفعة مقدمة",
                }
            ],
        }
    ],
    "seq": 12,
}


class StorageAndApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.data_dir = Path(self.tmp_dir.name)
        self.httpd, self.ctx = create_server(data_dir=self.data_dir, host="127.0.0.1", port=0)
        self.port = self.httpd.server_port
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()
        self.tmp_dir.cleanup()

    def _req(self, path: str, method: str = "GET", body: dict | None = None):
        data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
        req = urllib.request.Request(
            f"{self.base_url}{path}",
            data=data,
            method=method,
            headers={"Content-Type": "application/json; charset=utf-8"},
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))

    def test_crud_and_disk_persistence(self) -> None:
        # 1. إضافة عميل
        status, cust = self._req(
            "/api/customers",
            method="POST",
            body={
                "name": "عميل اختبار",
                "phone": "01000000099",
                "notes": "بدون ملاحظات",
                "measurements": {
                    "jacketLen": "75",
                    "shoulder": "47",
                    "chest": "106",
                    "waist": "94",
                    "sleeve": "64",
                    "neck": "41",
                    "trouserLen": "106",
                    "hip": "108",
                },
            },
        )
        self.assertEqual(status, 201)
        cid = cust["id"]

        # 2. إضافة معاملة وحساب المتبقي
        status, tx = self._req(
            f"/api/customers/{cid}/transactions",
            method="POST",
            body={
                "date": "2026-11-25",
                "item": "بدلة",
                "fabric": "كشمير تجريبي",
                "meters": "3",
                "total": 3000,
                "paid": 1200,
                "note": "تجربة",
            },
        )
        self.assertEqual(status, 201)
        self.assertEqual(tx["total"] - tx["paid"], 1800)

        # 3. التحقق من الحفظ الفوري على القرص
        reloaded = LocalDataStore(self.data_dir).get_all()
        self.assertEqual(len(reloaded["customers"]), 1)
        self.assertEqual(reloaded["customers"][0]["name"], "عميل اختبار")
        self.assertEqual(len(reloaded["customers"][0]["transactions"]), 1)

        # 4. تعديل المعاملة وحذفها
        tid = tx["id"]
        status, updated_tx = self._req(
            f"/api/transactions/{tid}",
            method="PUT",
            body={
                "date": "2026-11-25",
                "item": "جاكيت",
                "fabric": "جوخ",
                "meters": "2",
                "total": 2000,
                "paid": 2000,
                "note": "مدفوع بالكامل",
            },
        )
        self.assertEqual(status, 200)
        self.assertEqual(updated_tx["item"], "جاكيت")

        status, _ = self._req(f"/api/transactions/{tid}", method="DELETE")
        self.assertEqual(status, 200)

        # 5. حذف العميل
        status, _ = self._req(f"/api/customers/{cid}", method="DELETE")
        self.assertEqual(status, 200)
        _, final_data = self._req("/api/data")
        self.assertEqual(final_data["customers"], [])

    def test_import_legacy_schema_and_reject_invalid(self) -> None:
        # استيراد ملف مطابق لبنية النسخة السابقة
        status, restored = self._req("/api/backup/import", method="POST", body=DUMMY_LEGACY_SCHEMA)
        self.assertEqual(status, 200)
        self.assertEqual(len(restored["customers"]), 1)
        self.assertEqual(restored["customers"][0]["name"], "عميل تجريبي أول")

        # رفض ملف غير صالح دون المساس بالبيانات الحالية
        bad_payload = {"customers": [{"id": "not-an-int", "name": ""}], "seq": 1}
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self._req("/api/backup/import", method="POST", body=bad_payload)
        self.assertEqual(ctx.exception.code, 400)

        # التأكد من بقاء البيانات الحالية سليمة
        _, current = self._req("/api/data")
        self.assertEqual(len(current["customers"]), 1)
        self.assertEqual(current["customers"][0]["id"], 10)

    def test_schema_validation_edge_cases(self) -> None:
        with self.assertRaises(ValidationError):
            validate_and_normalize_data({"customers": "bad", "seq": 1})
        with self.assertRaises(ValidationError):
            validate_and_normalize_data([])

    def test_two_way_sync_merge(self) -> None:
        win_db = {
            "customers": [
                {
                    "id": 1,
                    "name": "عميل ويندوز",
                    "phone": "0101",
                    "notes": "",
                    "createdAt": "2026-11-25",
                    "updatedAt": "2026-11-26T10:00:00Z",
                    "measurements": {"jacketLen": "75"},
                    "transactions": [],
                }
            ],
            "seq": 2,
            "syncMeta": {"updatedAt": "2026-11-26T10:00:00Z", "deletedCustomers": {}, "deletedTransactions": {}},
        }
        android_db = {
            "customers": [
                {
                    "id": 1,
                    "name": "عميل ويندوز - معدل من الموبايل",
                    "phone": "0101",
                    "notes": "",
                    "createdAt": "2026-11-25",
                    "updatedAt": "2026-11-26T11:00:00Z",
                    "measurements": {"jacketLen": "76"},
                    "transactions": [],
                },
                {
                    "id": 2,
                    "name": "عميل موبايل جديد",
                    "phone": "0102",
                    "notes": "",
                    "createdAt": "2026-11-26",
                    "updatedAt": "2026-11-26T11:05:00Z",
                    "measurements": {},
                    "transactions": [],
                },
            ],
            "seq": 3,
            "syncMeta": {"updatedAt": "2026-11-26T11:05:00Z", "deletedCustomers": {}, "deletedTransactions": {}},
        }
        merged = merge_databases(win_db, android_db)
        self.assertEqual(len(merged["customers"]), 2)
        self.assertEqual(merged["customers"][0]["name"], "عميل ويندوز - معدل من الموبايل")
        self.assertEqual(merged["customers"][1]["name"], "عميل موبايل جديد")
        self.assertEqual(merged["seq"], 3)


if __name__ == "__main__":
    unittest.main(verbosity=2)

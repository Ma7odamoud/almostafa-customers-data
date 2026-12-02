"""
اختبار جهازين أوفلاين بيضيفوا عملاء ومعاملات في نفس الوقت، وبعدين بيزامنوا عن طريق ملف المزامنة.
قبل الإصلاح الجهازين كانوا بيدوا نفس الأرقام، والدمج كان بيضيع عملاء ومعاملات.
"""

from __future__ import annotations

import sys
import tempfile
import threading
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import storage  # noqa: E402
from storage import LocalDataStore, merge_databases, new_record_id  # noqa: E402

JS_MAX_SAFE_INTEGER = 2**53 - 1

SYNCED_START = {
    "customers": [
        {
            "id": 1,
            "name": "عميل قديم",
            "phone": "01000000001",
            "notes": "",
            "createdAt": "2026-11-01",
            "updatedAt": "2026-11-01T10:00:00Z",
            "measurements": {"chest": "104"},
            "transactions": [
                {"id": 2, "date": "2026-11-01", "item": "بدلة", "fabric": "صوف", "meters": "3.2",
                 "total": 6000, "paid": 2000, "note": "", "updatedAt": "2026-11-01T10:00:00Z"}
            ],
        }
    ],
    "seq": 3,
    "syncMeta": {"updatedAt": "2026-11-01T10:00:00Z", "deletedCustomers": {}, "deletedTransactions": {}},
}


class FakeDrive:
    """ملف المزامنة المشترك على جوجل درايف، بنفس خطوات البرنامج: دمج مع الموجود ثم رفع الناتج."""

    def __init__(self) -> None:
        self.file: dict[str, Any] | None = None

    def sync(self, store: LocalDataStore) -> None:
        if self.file is None:
            self.file = store.get_all()
            return
        merged, _ = store.merge_with_remote(self.file)
        self.file = merged


def make_device(tmp: Path, name: str, lane: int) -> LocalDataStore:
    store = LocalDataStore(tmp / name)
    store._id_lane = lane  # in real use it is random each time the app opens
    store.replace_all(SYNCED_START)
    return store


def customer_payload(name: str, phone: str) -> dict[str, Any]:
    return {"name": name, "phone": phone, "measurements": {"chest": "100"}}


def tx_payload(total: int) -> dict[str, Any]:
    return {"date": "2026-12-01", "item": "بدلة", "fabric": "كتان", "meters": "3", "total": total, "paid": 0}


def summary(data: dict[str, Any]) -> list[tuple[str, list[float]]]:
    return sorted((c["name"], sorted(t["total"] for t in c["transactions"])) for c in data["customers"])


class OfflineTwoDeviceSyncTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def _offline_work(self, store: LocalDataStore, prefix: str, count: int) -> None:
        for i in range(count):
            c = store.add_customer(customer_payload(f"{prefix} {i}", f"010{i:08d}"))
            store.add_transaction(c["id"], tx_payload(1000 + i))

    def test_two_offline_devices_at_the_same_time_then_sync(self) -> None:
        """جهاز المحل وجهاز تاني أوفلاين، كل واحد بيضيف ٥٠ عميل بمعاملة في نفس اللحظة، وبعدين يزامنوا."""
        a = make_device(self.tmp, "windows", 123)
        b = make_device(self.tmp, "android", 456)
        drive = FakeDrive()
        drive.sync(a)
        drive.sync(b)

        ta = threading.Thread(target=self._offline_work, args=(a, "عميل جهاز أ", 50))
        tb = threading.Thread(target=self._offline_work, args=(b, "عميل جهاز ب", 50))
        ta.start(); tb.start(); ta.join(); tb.join()

        # back online: each device syncs, then once more so both see everything
        drive.sync(a); drive.sync(b); drive.sync(a)

        da, db = a.get_all(), b.get_all()
        self.assertEqual(len(da["customers"]), 101)
        self.assertEqual(summary(da), summary(db))
        all_ids = [c["id"] for c in da["customers"]] + [t["id"] for c in da["customers"] for t in c["transactions"]]
        self.assertEqual(len(all_ids), len(set(all_ids)), "كل الأرقام لازم تكون مختلفة")
        self.assertTrue(all(0 < i <= JS_MAX_SAFE_INTEGER for i in all_ids))
        self.assertIn(1, all_ids, "الأرقام القديمة بتفضل زي ما هي")

    def test_same_millisecond_on_both_devices(self) -> None:
        """أسوأ حالة: الجهازين في نفس المللي ثانية بالظبط، وكل واحد بيضيف كذا رقم ورا بعض. حارة كل جهاز هي اللي بتفرق بينهم."""
        a = make_device(self.tmp, "a", 111)
        b = make_device(self.tmp, "b", 222)
        fixed_s = 1_796_126_400.0  # 2026-12-01T12:00:00Z, frozen for both devices
        with mock.patch.object(storage.time, "time", return_value=fixed_s):
            for i in range(20):  # a burst inside the same millisecond on each device
                c1 = a.add_customer(customer_payload(f"عميل أ {i}", ""))
                a.add_transaction(c1["id"], tx_payload(100 + i))
                c2 = b.add_customer(customer_payload(f"عميل ب {i}", ""))
                b.add_transaction(c2["id"], tx_payload(200 + i))
        merged = merge_databases(a.get_all(), b.get_all())
        self.assertEqual(len(merged["customers"]), 41)
        ids = [c["id"] for c in merged["customers"]] + [t["id"] for c in merged["customers"] for t in c["transactions"]]
        self.assertEqual(len(ids), len(set(ids)))

    def test_ids_keep_increasing_on_one_device(self) -> None:
        store = make_device(self.tmp, "one", 5)
        ids = [store.add_customer(customer_payload(f"ع {i}", "")) ["id"] for i in range(200)]
        self.assertEqual(ids, sorted(ids))
        self.assertEqual(len(ids), len(set(ids)))
        self.assertGreater(ids[0], 2)
        self.assertTrue(all(i % 1000 == 5 for i in ids), "كل أرقام الجهاز بتنتهي بحارته")

    def test_device_with_old_numbers_keeps_working(self) -> None:
        """جهاز لسه عليه أرقام صغيرة متسلسلة من النسخة القديمة: الأرقام الجديدة بتبدأ بعدهم ومن غير تعارض."""
        self.assertGreater(new_record_id(5, 7), 5)
        # another device's newer number arrived through sync and pushed seq ahead of this device's clock
        ahead = 1_796_200_000_000_000_042
        nid = new_record_id(ahead, 7, now_ms=1_796_126_400_000)
        self.assertGreaterEqual(nid, ahead)
        self.assertEqual(nid % 1000, 7)


if __name__ == "__main__":
    unittest.main(verbosity=2)

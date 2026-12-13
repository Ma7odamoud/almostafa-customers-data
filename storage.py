"""
إدارة حفظ البيانات محلياً على القرص الصلب بصيغة JSON مع التحقق الكامل من البنية.
"""

from __future__ import annotations

import copy
import json
import os
import secrets
import threading
import time
from datetime import date, datetime
from pathlib import Path
from typing import Any

MEASUREMENT_KEYS = (
    "chest",
    "belly",
    "shoulder",
    "sleeve",
    "jacketLen",
    "neck",
    "waist",
    "seat",
    "thigh",
    "trouserLen",
    "leg",
    "fly",
)

# أرقام العملاء اللي جايين من السيستم بتبدأ من هنا (نفس الرقم على كل الأجهزة)، ومبتدخلش في حساب seq
SYSTEM_ID_BASE = 8_000_000_000_000_000

ALLOWED_ORDER_TYPES = ("بدلة", "جلابية", "قميص", "بنطلون", "جاكيت", "بليزر", "أخرى")

DEFAULT_TAILORING_PRODUCTS: tuple[dict[str, Any], ...] = (
    {"name": "بدلة", "fee": 0},
    {"name": "جلابية", "fee": 0},
    {"name": "بنطلون", "fee": 0},
    {"name": "جاكيت", "fee": 0},
    {"name": "قميص", "fee": 0},
    {"name": "بليزر", "fee": 0},
)


class StorageError(Exception):
    """خطأ في قراءة أو كتابة ملفات البيانات."""


class ValidationError(Exception):
    """خطأ في التحقق من صحة البيانات أو ملف الاستيراد."""


def new_record_id(seq: int, lane: int, now_ms: int | None = None) -> int:
    """
    رقم جديد لعميل أو معاملة، فريد على كل الأجهزة حتى لو اتعمل والجهاز أوفلاين.

    الرقم = الوقت بالمللي ثانية × ١٠٠٠ + "حارة" الجهاز (رقم عشوائي من ٠ لـ ٩٩٩ بيتختار مرة
    كل ما البرنامج يفتح). كل أرقام الجهاز بتنتهي بنفس الحارة، فجهازين بحارتين مختلفتين
    عمرهم ما يدوا نفس الرقم، حتى لو اشتغلوا في نفس المللي ثانية.
    على نفس الجهاز الرقم دايماً أكبر من اللي قبله (عن طريق seq)، فالترتيب بيفضل زي ما هو،
    والأرقام القديمة الصغيرة بتفضل زي ما هي.
    أكبر رقم ممكن أقل من الحد الآمن للأرقام في جافاسكريبت لحد سنة ٢٢٥٠ تقريباً.
    """
    if now_ms is None:
        now_ms = int(time.time() * 1000)
    candidate = int(now_ms) * 1000 + lane
    seq = int(seq)
    if candidate < seq:
        # أول رقم أكبر من أو يساوي seq وبينتهي بحارة الجهاز
        candidate = seq + ((lane - seq) % 1000)
    return candidate


def _normalize_settings(raw: Any) -> dict[str, Any]:
    src = raw if isinstance(raw, dict) else {}
    items: list[dict[str, Any]] = []
    raw_list = src.get("tailoringProducts")
    if isinstance(raw_list, list) and raw_list:
        seen: set[str] = set()
        for p in raw_list:
            if not isinstance(p, dict):
                continue
            name = _to_str(p.get("name", "")).strip()[:60]
            if not name or name in seen:
                continue
            seen.add(name)
            fee_raw = p.get("fee", 0)
            try:
                fee = _to_number(float(fee_raw) if isinstance(fee_raw, str) and fee_raw.strip() else (fee_raw or 0), "أجر الترزي")
            except Exception:
                fee = 0.0
            items.append({"name": name, "fee": fee})
    if not items:
        items = [dict(p) for p in DEFAULT_TAILORING_PRODUCTS]
    out: dict[str, Any] = {"tailoringProducts": items}
    if src.get("updatedAt"):
        out["updatedAt"] = _to_str(src.get("updatedAt"))
    return out


def empty_database() -> dict[str, Any]:
    """إنشاء قاعدة بيانات فارغة بالبنية القياسية."""
    return {
        "customers": [],
        "seq": 1,
        "settings": _normalize_settings(None),
        "syncMeta": {
            "updatedAt": datetime.utcnow().isoformat() + "Z",
            "deletedCustomers": {},
            "deletedTransactions": {},
        },
    }


def _to_str(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, (str, int, float)):
        return str(value)
    raise ValidationError("قيمة نصية غير صالحة في الملف.")


def _to_number(value: Any, field_name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValidationError(f"الحقل «{field_name}» يجب أن يكون رقماً.")
    num = float(value)
    if num < 0:
        raise ValidationError(f"الحقل «{field_name}» لا يمكن أن يكون سالباً.")
    return round(num, 2)


def _system_link_fields(cust: dict[str, Any]) -> dict[str, Any]:
    """ربط العميل بعميل السيستم (رقمه ومعرّفه العالمي)، لو موجود."""
    out: dict[str, Any] = {}
    sys_id = cust.get("sysId")
    if isinstance(sys_id, int) and not isinstance(sys_id, bool) and sys_id > 0:
        out["sysId"] = sys_id
    sys_uid = _to_str(cust.get("sysUid", "")).strip().lower()
    if sys_uid and len(sys_uid) <= 40:
        out["sysUid"] = sys_uid
    return out


def _normalize_items(raw_items: Any) -> list[dict[str, Any]] | None:
    if not isinstance(raw_items, list) or not raw_items:
        return None
    out: list[dict[str, Any]] = []
    for it in raw_items:
        if not isinstance(it, dict):
            continue
        item_type = _clean_item(it.get("itemType") or it.get("item") or "أخرى")
        src = _to_str(it.get("fabricSource", "")).strip().upper()
        fid = it.get("fabricId")
        out.append(
            {
                "itemType": item_type,
                "fabricSource": "CUSTOMER" if src == "CUSTOMER" else "STORE",
                "fabricId": fid if isinstance(fid, int) and not isinstance(fid, bool) and fid > 0 else None,
                "fabricName": _to_str(it.get("fabricName") or it.get("fabric") or "").strip()[:150],
                "meters": _to_str(it.get("meters", "")).strip(),
                "price": _to_number(it.get("price", it.get("total", 0)), "سعر القطعة"),
                "tailorFee": _to_number(it.get("tailorFee", 0), "تكلفة الترزي"),
                "notes": _to_str(it.get("notes") or it.get("note") or "").strip()[:500],
            }
        )
    return out or None


def _order_link_fields(tx: dict[str, Any]) -> dict[str, Any]:
    """بيانات القطعة/العملية اللي بتربطها بطلب السيستم: رقم الزيارة، القماش من المخزن، تكلفة الترزي، والقطع."""
    out: dict[str, Any] = {}
    visit = _to_str(tx.get("visitId", "")).strip().lower()
    if visit and len(visit) <= 40:
        out["visitId"] = visit
    sys_order_id = tx.get("sysOrderId")
    if isinstance(sys_order_id, int) and not isinstance(sys_order_id, bool) and sys_order_id > 0:
        out["sysOrderId"] = sys_order_id
    order_no = _to_str(tx.get("orderNo", "")).strip()[:40]
    if order_no:
        out["orderNo"] = order_no
    st = _to_str(tx.get("status", "")).strip().upper()
    if st in ("PENDING", "IN_PROGRESS", "COMPLETED", "DELIVERED", "CANCELLED"):
        out["status"] = st
    fabric_id = tx.get("fabricId")
    if isinstance(fabric_id, int) and not isinstance(fabric_id, bool) and fabric_id > 0:
        out["fabricId"] = fabric_id
    source = _to_str(tx.get("fabricSource", "")).strip().upper()
    if source in ("STORE", "CUSTOMER"):
        out["fabricSource"] = source
    fee = tx.get("tailorFee")
    if fee not in (None, ""):
        out["tailorFee"] = _to_number(fee, "تكلفة الترزي")
    due = _to_str(tx.get("dueDate", "")).strip()
    if due:
        out["dueDate"] = due
    items = _normalize_items(tx.get("items"))
    if items:
        out["items"] = items
    return out


def _clean_item(value: Any) -> str:
    """نوع القطعة: من القايمة أو أي نوع تاني بيكتبه المستخدم."""
    item = _to_str(value).strip()[:60]
    return item or "أخرى"


def validate_and_normalize_data(raw: Any) -> dict[str, Any]:
    """
    التحقق الصارم من بنية ملف البيانات (متوافق مع النسخة السابقة):
    {
      "customers": [{
        "id": int, "name": str, "phone": str, "notes": str, "createdAt": "YYYY-MM-DD",
        "measurements": {"jacketLen": str, ...},
        "transactions": [{"id": int, "date": "YYYY-MM-DD", "item": str, "fabric": str,
                          "meters": str, "total": number, "paid": number, "note": str}]
      }],
      "seq": int
    }
    """
    if not isinstance(raw, dict):
        raise ValidationError("الملف غير صالح: يجب أن يحتوي على كائن JSON رئيسي.")

    if "customers" not in raw or not isinstance(raw["customers"], list):
        raise ValidationError("الملف غير صالح: قائمة العملاء (customers) مفقودة أو غير صحيحة.")

    if "seq" not in raw or isinstance(raw["seq"], bool) or not isinstance(raw["seq"], int):
        raise ValidationError("الملف غير صالح: رقم التسلسل (seq) مفقود أو غير صحيح.")

    max_id = 0
    seen_customer_ids: set[int] = set()
    normalized_customers: list[dict[str, Any]] = []

    for idx, cust in enumerate(raw["customers"], start=1):
        if not isinstance(cust, dict):
            raise ValidationError(f"بيانات العميل رقم {idx} غير صالحة.")

        cid = cust.get("id")
        if isinstance(cid, bool) or not isinstance(cid, int) or cid <= 0:
            raise ValidationError(f"معرّف العميل رقم {idx} غير صالح.")
        if cid in seen_customer_ids:
            raise ValidationError(f"يوجد تكرار في معرّف العميل ({cid}).")
        seen_customer_ids.add(cid)
        if cid < SYSTEM_ID_BASE:
            max_id = max(max_id, cid)

        name = _to_str(cust.get("name")).strip()
        if not name:
            raise ValidationError(f"اسم العميل رقم {idx} مطلوب ولا يمكن أن يكون فارغاً.")

        phone = _to_str(cust.get("phone", "")).strip()
        notes = _to_str(cust.get("notes", ""))
        created_at = _to_str(cust.get("createdAt", date.today().isoformat())).strip() or date.today().isoformat()

        raw_meas = cust.get("measurements")
        if not isinstance(raw_meas, dict):
            raise ValidationError(f"مقاسات العميل «{name}» غير صالحة.")
        measurements = {k: _to_str(raw_meas.get(k, "")).strip() for k in MEASUREMENT_KEYS}

        raw_txs = cust.get("transactions")
        if not isinstance(raw_txs, list):
            raise ValidationError(f"سجل معاملات العميل «{name}» غير صالح.")

        normalized_txs: list[dict[str, Any]] = []
        seen_tx_ids: set[int] = set()
        for tidx, tx in enumerate(raw_txs, start=1):
            if not isinstance(tx, dict):
                raise ValidationError(f"المعاملة رقم {tidx} للعميل «{name}» غير صالحة.")
            tid = tx.get("id")
            if isinstance(tid, bool) or not isinstance(tid, int) or tid <= 0:
                raise ValidationError(f"معرّف المعاملة رقم {tidx} للعميل «{name}» غير صالح.")
            if tid in seen_tx_ids:
                raise ValidationError(f"يوجد تكرار في معرّف المعاملة ({tid}) للعميل «{name}».")
            seen_tx_ids.add(tid)
            if tid < SYSTEM_ID_BASE:
                max_id = max(max_id, tid)

            tx_date = _to_str(tx.get("date", date.today().isoformat())).strip() or date.today().isoformat()
            item = _clean_item(tx.get("item", "أخرى"))
            fabric = _to_str(tx.get("fabric", "")).strip()
            meters = _to_str(tx.get("meters", "")).strip()
            total = _to_number(tx.get("total", 0), "الإجمالي")
            paid = _to_number(tx.get("paid", 0), "المدفوع")
            note = _to_str(tx.get("note", ""))

            normalized_txs.append(
                {
                    "id": tid,
                    "date": tx_date,
                    "item": item,
                    "fabric": fabric,
                    "meters": meters,
                    "total": total,
                    "paid": paid,
                    "note": note,
                    "updatedAt": _to_str(tx.get("updatedAt", "")) or None,
                    **_order_link_fields(tx),
                }
            )
            if normalized_txs[-1]["updatedAt"] is None:
                del normalized_txs[-1]["updatedAt"]

        cust_obj: dict[str, Any] = {
            "id": cid,
            "name": name,
            "phone": phone,
            "notes": notes,
            "jacketNotes": _to_str(cust.get("jacketNotes", "")),
            "trouserNotes": _to_str(cust.get("trouserNotes", "")),
            "jacketTailor": _to_str(cust.get("jacketTailor", "")).strip(),
            "trouserTailor": _to_str(cust.get("trouserTailor", "")).strip(),
            "shirtTailor": _to_str(cust.get("shirtTailor", "")).strip(),
            "deliveryDate": _to_str(cust.get("deliveryDate", "")).strip(),
            "createdAt": created_at,
            "measurements": measurements,
            "transactions": normalized_txs,
            **_system_link_fields(cust),
        }
        if cust.get("updatedAt"):
            cust_obj["updatedAt"] = _to_str(cust.get("updatedAt"))
        normalized_customers.append(cust_obj)

    seq = max(raw["seq"], max_id + 1)
    result: dict[str, Any] = {
        "customers": normalized_customers,
        "seq": seq,
        "settings": _normalize_settings(raw.get("settings")),
    }
    if isinstance(raw.get("syncMeta"), dict):
        sm = raw["syncMeta"]
        result["syncMeta"] = {
            "updatedAt": _to_str(sm.get("updatedAt", "")),
            "deletedCustomers": sm.get("deletedCustomers") if isinstance(sm.get("deletedCustomers"), dict) else {},
            "deletedTransactions": sm.get("deletedTransactions") if isinstance(sm.get("deletedTransactions"), dict) else {},
        }
    return result


class LocalDataStore:
    """مخزن البيانات المحلي مع الحفظ التلقائي الفوري والكتابة الذرية الآمنة."""

    def __init__(self, data_dir: Path) -> None:
        self.data_dir = Path(data_dir)
        self.data_file = self.data_dir / "customers_data.json"
        self.backup_file = self.data_dir / "customers_data.bak.json"
        self._lock = threading.RLock()
        # حارة الجهاز للأرقام الجديدة: بتتختار عشوائي كل ما البرنامج يفتح (شوف new_record_id)
        self._id_lane = secrets.randbelow(1000)
        self._data: dict[str, Any] = empty_database()
        self._ensure_loaded()

    def _ensure_dir(self) -> None:
        try:
            self.data_dir.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            raise StorageError(f"تعذر إنشاء مجلد البيانات ({self.data_dir}): {exc}") from exc

    def _ensure_loaded(self) -> None:
        with self._lock:
            self._ensure_dir()
            if not self.data_file.exists():
                self._data = empty_database()
                self._write_to_disk(self._data)
                return

            try:
                raw_text = self.data_file.read_text(encoding="utf-8")
                parsed = json.loads(raw_text)
                self._data = validate_and_normalize_data(parsed)
            except Exception as exc:
                raise StorageError(
                    f"تعذر قراءة ملف البيانات ({self.data_file}): {exc}"
                ) from exc

    def _write_to_disk(self, data: dict[str, Any]) -> None:
        self._ensure_dir()
        serialized = json.dumps(data, ensure_ascii=False, indent=2)
        tmp_file = self.data_dir / "customers_data.tmp.json"
        try:
            if self.data_file.exists():
                try:
                    self.backup_file.write_text(
                        self.data_file.read_text(encoding="utf-8"), encoding="utf-8"
                    )
                except OSError:
                    pass
            tmp_file.write_text(serialized, encoding="utf-8")
            os.replace(tmp_file, self.data_file)
        except OSError as exc:
            raise StorageError(
                f"فشل حفظ البيانات على القرص ({self.data_file}). تأكد من مساحة القرص وصلاحيات الكتابة: {exc}"
            ) from exc

    def get_all(self) -> dict[str, Any]:
        with self._lock:
            return copy.deepcopy(self._data)

    def _next_id(self) -> int:
        nid = new_record_id(self._data["seq"], self._id_lane)
        self._data["seq"] = nid + 1
        return nid

    def add_customer(self, payload: dict[str, Any]) -> dict[str, Any]:
        name = _to_str(payload.get("name", "")).strip()
        if not name:
            raise ValidationError("اسم العميل مطلوب.")

        phone = _to_str(payload.get("phone", "")).strip()
        notes = _to_str(payload.get("notes", ""))
        jacket_notes = _to_str(payload.get("jacketNotes", ""))
        trouser_notes = _to_str(payload.get("trouserNotes", ""))
        jacket_tailor = _to_str(payload.get("jacketTailor", "")).strip()
        trouser_tailor = _to_str(payload.get("trouserTailor", "")).strip()
        shirt_tailor = _to_str(payload.get("shirtTailor", "")).strip()
        delivery_date = _to_str(payload.get("deliveryDate", "")).strip()
        raw_meas = payload.get("measurements") or {}
        if not isinstance(raw_meas, dict):
            raise ValidationError("بيانات المقاسات غير صالحة.")
        measurements = {k: _to_str(raw_meas.get(k, "")).strip() for k in MEASUREMENT_KEYS}

        with self._lock:
            snapshot = copy.deepcopy(self._data)
            now_iso = datetime.utcnow().isoformat() + "Z"
            customer = {
                "id": self._next_id(),
                "name": name,
                "phone": phone,
                "notes": notes,
                "jacketNotes": jacket_notes,
                "trouserNotes": trouser_notes,
                "jacketTailor": jacket_tailor,
                "trouserTailor": trouser_tailor,
                "shirtTailor": shirt_tailor,
                "deliveryDate": delivery_date,
                "createdAt": date.today().isoformat(),
                "updatedAt": now_iso,
                "measurements": measurements,
                "transactions": [],
            }
            self._data["customers"].append(customer)
            self._touch_sync_meta(now_iso)
            try:
                self._write_to_disk(self._data)
            except Exception:
                self._data = snapshot
                raise
            return copy.deepcopy(customer)

    def update_customer(self, customer_id: int, payload: dict[str, Any]) -> dict[str, Any]:
        name = _to_str(payload.get("name", "")).strip()
        if not name:
            raise ValidationError("اسم العميل مطلوب.")

        phone = _to_str(payload.get("phone", "")).strip()
        notes = _to_str(payload.get("notes", ""))
        jacket_notes = _to_str(payload.get("jacketNotes", ""))
        trouser_notes = _to_str(payload.get("trouserNotes", ""))
        jacket_tailor = _to_str(payload.get("jacketTailor", "")).strip()
        trouser_tailor = _to_str(payload.get("trouserTailor", "")).strip()
        shirt_tailor = _to_str(payload.get("shirtTailor", "")).strip()
        delivery_date = _to_str(payload.get("deliveryDate", "")).strip()
        raw_meas = payload.get("measurements") or {}
        if not isinstance(raw_meas, dict):
            raise ValidationError("بيانات المقاسات غير صالحة.")
        measurements = {k: _to_str(raw_meas.get(k, "")).strip() for k in MEASUREMENT_KEYS}

        with self._lock:
            snapshot = copy.deepcopy(self._data)
            now_iso = datetime.utcnow().isoformat() + "Z"
            target = self._find_customer(customer_id)
            target["name"] = name
            target["phone"] = phone
            target["notes"] = notes
            target["jacketNotes"] = jacket_notes
            target["trouserNotes"] = trouser_notes
            target["jacketTailor"] = jacket_tailor
            target["trouserTailor"] = trouser_tailor
            target["shirtTailor"] = shirt_tailor
            target["deliveryDate"] = delivery_date
            target["measurements"] = measurements
            target["updatedAt"] = now_iso
            self._touch_sync_meta(now_iso)
            try:
                self._write_to_disk(self._data)
            except Exception:
                self._data = snapshot
                raise
            return copy.deepcopy(target)

    def delete_customer(self, customer_id: int) -> None:
        with self._lock:
            snapshot = copy.deepcopy(self._data)
            before = len(self._data["customers"])
            self._data["customers"] = [
                c for c in self._data["customers"] if c["id"] != customer_id
            ]
            if len(self._data["customers"]) == before:
                raise ValidationError("العميل غير موجود.")
            now_iso = datetime.utcnow().isoformat() + "Z"
            meta = self._touch_sync_meta(now_iso)
            meta["deletedCustomers"][str(customer_id)] = now_iso
            try:
                self._write_to_disk(self._data)
            except Exception:
                self._data = snapshot
                raise

    def add_transaction(self, customer_id: int, payload: dict[str, Any]) -> dict[str, Any]:
        tx_data = self._validate_tx_payload(payload)
        with self._lock:
            snapshot = copy.deepcopy(self._data)
            customer = self._find_customer(customer_id)
            now_iso = datetime.utcnow().isoformat() + "Z"
            tx = {"id": self._next_id(), **tx_data, "updatedAt": now_iso}
            customer["transactions"].append(tx)
            customer["updatedAt"] = now_iso
            self._touch_sync_meta(now_iso)
            try:
                self._write_to_disk(self._data)
            except Exception:
                self._data = snapshot
                raise
            return copy.deepcopy(tx)

    def update_transaction(self, tx_id: int, payload: dict[str, Any]) -> dict[str, Any]:
        tx_data = self._validate_tx_payload(payload)
        with self._lock:
            snapshot = copy.deepcopy(self._data)
            now_iso = datetime.utcnow().isoformat() + "Z"
            for customer in self._data["customers"]:
                for idx, tx in enumerate(customer["transactions"]):
                    if tx["id"] == tx_id:
                        updated = {"id": tx_id, **tx_data, "updatedAt": now_iso}
                        customer["transactions"][idx] = updated
                        customer["updatedAt"] = now_iso
                        self._touch_sync_meta(now_iso)
                        try:
                            self._write_to_disk(self._data)
                        except Exception:
                            self._data = snapshot
                            raise
                        return copy.deepcopy(updated)
            raise ValidationError("المعاملة غير موجودة.")

    def delete_transaction(self, tx_id: int) -> None:
        with self._lock:
            snapshot = copy.deepcopy(self._data)
            for customer in self._data["customers"]:
                before = len(customer["transactions"])
                customer["transactions"] = [
                    tx for tx in customer["transactions"] if tx["id"] != tx_id
                ]
                if len(customer["transactions"]) < before:
                    now_iso = datetime.utcnow().isoformat() + "Z"
                    customer["updatedAt"] = now_iso
                    meta = self._touch_sync_meta(now_iso)
                    meta["deletedTransactions"][str(tx_id)] = now_iso
                    try:
                        self._write_to_disk(self._data)
                    except Exception:
                        self._data = snapshot
                        raise
                    return
            raise ValidationError("المعاملة غير موجودة.")

    def upsert_from_system(self, customers: Any) -> list[dict[str, Any]]:
        """
        عملاء جايين من السيستم (أو اتربطوا بيه): عميل موجود بنفس الرقم بتتحدث بياناته من غير ما معاملاته
        تتلمس، وعميل جديد بيتضاف بالرقم اللي جاي (نفس الرقم على كل الأجهزة).
        """
        if not isinstance(customers, list) or len(customers) > 5000:
            raise ValidationError("بيانات العملاء غير صالحة.")
        with self._lock:
            snapshot = copy.deepcopy(self._data)
            now_iso = datetime.utcnow().isoformat() + "Z"
            out: list[dict[str, Any]] = []
            by_id = {c["id"]: c for c in self._data["customers"]}
            for raw in customers:
                if not isinstance(raw, dict):
                    raise ValidationError("بيانات العميل غير صالحة.")
                cid = raw.get("id")
                if isinstance(cid, bool) or not isinstance(cid, int) or cid <= 0 or cid > 9007199254740991:
                    raise ValidationError("رقم العميل غير صالح.")
                name = _to_str(raw.get("name", "")).strip() or _to_str(raw.get("phone", "")).strip() or "عميل"
                raw_meas = raw.get("measurements") if isinstance(raw.get("measurements"), dict) else {}
                fields = {
                    "name": name,
                    "phone": _to_str(raw.get("phone", "")).strip(),
                    "notes": _to_str(raw.get("notes", "")),
                    "jacketNotes": _to_str(raw.get("jacketNotes", "")),
                    "trouserNotes": _to_str(raw.get("trouserNotes", "")),
                    "jacketTailor": _to_str(raw.get("jacketTailor", "")).strip(),
                    "trouserTailor": _to_str(raw.get("trouserTailor", "")).strip(),
                    "shirtTailor": _to_str(raw.get("shirtTailor", "")).strip(),
                    "measurements": {k: _to_str(raw_meas.get(k, "")).strip() for k in MEASUREMENT_KEYS},
                    **_system_link_fields(raw),
                }
                target = by_id.get(cid)
                if target is None:
                    target = {
                        "id": cid,
                        "createdAt": _to_str(raw.get("createdAt", "")).strip() or date.today().isoformat(),
                        "deliveryDate": "",
                        "transactions": [],
                    }
                    self._data["customers"].append(target)
                    by_id[cid] = target
                # عمرنا ما نمسح مقاس أو ملاحظة موجودة بقيمة فاضية
                prev_meas = target.get("measurements") if isinstance(target.get("measurements"), dict) else {}
                for k in MEASUREMENT_KEYS:
                    if not fields["measurements"].get(k) and prev_meas.get(k):
                        fields["measurements"][k] = _to_str(prev_meas[k]).strip()
                for fk in ("notes", "jacketNotes", "trouserNotes", "jacketTailor", "trouserTailor", "shirtTailor"):
                    if not fields.get(fk) and target.get(fk):
                        fields[fk] = target[fk]
                target.update(fields)
                # دمج المعاملات المتزامنة من السيستم (أو بعد دمج عميل مكرر) بدون مسح أي معاملة محلية
                drop_tx_ids = {int(x) for x in raw.get("_dropTxIds", []) if isinstance(x, int) and not isinstance(x, bool)} if isinstance(raw.get("_dropTxIds"), list) else set()
                if drop_tx_ids and isinstance(target.get("transactions"), list):
                    target["transactions"] = [t for t in target["transactions"] if t.get("id") not in drop_tx_ids]
                if isinstance(raw.get("transactions"), list):
                    existing_txs = target.get("transactions") if isinstance(target.get("transactions"), list) else []
                    merged_txs = list(existing_txs)
                    for rtx in raw["transactions"]:
                        if not isinstance(rtx, dict):
                            continue
                        tid = rtx.get("id")
                        if isinstance(tid, bool) or not isinstance(tid, int) or tid <= 0:
                            continue
                        clean_tx = {
                            "id": tid,
                            "date": _to_str(rtx.get("date", "")).strip() or date.today().isoformat(),
                            "item": _clean_item(rtx.get("item", "أخرى")),
                            "fabric": _to_str(rtx.get("fabric", "")).strip(),
                            "meters": _to_str(rtx.get("meters", "")).strip(),
                            "total": _to_number(rtx.get("total", 0), "الإجمالي"),
                            "paid": _to_number(rtx.get("paid", 0), "المدفوع"),
                            "note": _to_str(rtx.get("note", "")),
                            **_order_link_fields(rtx),
                        }
                        if rtx.get("updatedAt"):
                            clean_tx["updatedAt"] = _to_str(rtx["updatedAt"])
                        r_visit = clean_tx.get("visitId")
                        r_sys = clean_tx.get("sysOrderId")
                        match_idx = None
                        for idx_tx, cur_tx in enumerate(merged_txs):
                            if cur_tx.get("id") == tid:
                                match_idx = idx_tx
                                break
                            if r_sys and cur_tx.get("sysOrderId") == r_sys:
                                match_idx = idx_tx
                                break
                            if r_visit and _to_str(cur_tx.get("visitId", "")).strip().lower() == r_visit:
                                match_idx = idx_tx
                                break
                        if match_idx is None:
                            merged_txs.append(clean_tx)
                        else:
                            cur_tx = merged_txs[match_idx]
                            merged_txs[match_idx] = {**cur_tx, **clean_tx, "id": cur_tx["id"]}
                    target["transactions"] = merged_txs
                # اتفك من السيستم (العميل اتمسح أو اتدمج هناك وعليه معاملات هنا)
                if "sysId" in raw and raw.get("sysId") is None:
                    target.pop("sysId", None)
                    target.pop("sysUid", None)
                target["updatedAt"] = now_iso
                out.append(copy.deepcopy(target))
            if out:
                self._touch_sync_meta(now_iso)
                try:
                    self._write_to_disk(self._data)
                except Exception:
                    self._data = snapshot
                    raise
            return out

    def replace_all(self, raw_data: Any) -> dict[str, Any]:
        """التحقق من ملف مستورد واستبدال البيانات الحالية فقط بعد نجاح التحقق."""
        validated = validate_and_normalize_data(raw_data)
        with self._lock:
            snapshot = copy.deepcopy(self._data)
            self._data = validated
            try:
                self._write_to_disk(self._data)
            except Exception:
                self._data = snapshot
                raise
            return copy.deepcopy(self._data)

    def update_settings(self, payload: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            snapshot = copy.deepcopy(self._data)
            now_iso = datetime.utcnow().isoformat() + "Z"
            normalized = _normalize_settings(payload)
            normalized["updatedAt"] = now_iso
            self._data["settings"] = normalized
            self._touch_sync_meta(now_iso)
            try:
                self._write_to_disk(self._data)
            except Exception:
                self._data = snapshot
                raise
            return copy.deepcopy(normalized)

    def _touch_sync_meta(self, now_iso: str) -> dict[str, Any]:
        meta = self._data.setdefault(
            "syncMeta",
            {"updatedAt": now_iso, "deletedCustomers": {}, "deletedTransactions": {}},
        )
        meta["updatedAt"] = now_iso
        meta.setdefault("deletedCustomers", {})
        meta.setdefault("deletedTransactions", {})
        return meta

    def merge_with_remote(self, raw_remote: Any) -> tuple[dict[str, Any], bool]:
        """دمج البيانات المحلية مع بيانات Google Drive وإرجاع (البيانات المدمجة، هل تغيرت محلياً)."""
        remote = validate_and_normalize_data(raw_remote)
        with self._lock:
            local = copy.deepcopy(self._data)
            merged = merge_databases(local, remote)
            changed = json.dumps(merged, sort_keys=True, ensure_ascii=False) != json.dumps(
                local, sort_keys=True, ensure_ascii=False
            )
            if changed:
                snapshot = copy.deepcopy(self._data)
                self._data = merged
                try:
                    self._write_to_disk(self._data)
                except Exception:
                    self._data = snapshot
                    raise
            return copy.deepcopy(self._data), changed

    def export_json_bytes(self) -> tuple[str, bytes]:
        with self._lock:
            stamp = datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
            filename = f"almostafa-backup-{stamp}.json"
            payload = json.dumps(self._data, ensure_ascii=False, indent=2).encode("utf-8")
            return filename, payload

    def _find_customer(self, customer_id: int) -> dict[str, Any]:
        for customer in self._data["customers"]:
            if customer["id"] == customer_id:
                return customer
        raise ValidationError("العميل غير موجود.")

    @staticmethod
    def _validate_tx_payload(payload: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(payload, dict):
            raise ValidationError("بيانات المعاملة غير صالحة.")
        tx_date = _to_str(payload.get("date", date.today().isoformat())).strip() or date.today().isoformat()
        item = _to_str(payload.get("item", "")).strip()
        if not item:
            raise ValidationError("اكتب نوع القطعة.")
        if len(item) > 60:
            raise ValidationError("نوع القطعة أطول من اللازم.")
        fabric = _to_str(payload.get("fabric", "")).strip()
        meters = _to_str(payload.get("meters", "")).strip()
        total = _to_number(payload.get("total", 0), "الإجمالي")
        paid = _to_number(payload.get("paid", 0), "المدفوع")
        note = _to_str(payload.get("note", ""))
        return {
            "date": tx_date,
            "item": item,
            "fabric": fabric,
            "meters": meters,
            "total": total,
            "paid": paid,
            "note": note,
            **_order_link_fields(payload),
        }


def _rec_ts(record: dict[str, Any], fallback_key: str) -> str:
    return str(record.get("updatedAt") or record.get(fallback_key) or "")


def merge_databases(local: dict[str, Any], remote: dict[str, Any]) -> dict[str, Any]:
    """دمج قاعدتي بيانات (الويندوز والأندرويد) بحيث يفوز التعديل الأحدث وتُحترم عمليات الحذف."""
    l_meta = local.get("syncMeta") or {}
    r_meta = remote.get("syncMeta") or {}

    del_custs: dict[str, str] = {}
    for src in (l_meta.get("deletedCustomers") or {}, r_meta.get("deletedCustomers") or {}):
        for k, ts in src.items():
            if k not in del_custs or str(ts) > del_custs[k]:
                del_custs[k] = str(ts)

    del_txs: dict[str, str] = {}
    for src in (l_meta.get("deletedTransactions") or {}, r_meta.get("deletedTransactions") or {}):
        for k, ts in src.items():
            if k not in del_txs or str(ts) > del_txs[k]:
                del_txs[k] = str(ts)

    local_map = {c["id"]: c for c in local.get("customers", [])}
    remote_map = {c["id"]: c for c in remote.get("customers", [])}
    all_cids = sorted(set(local_map.keys()) | set(remote_map.keys()))

    merged_customers: list[dict[str, Any]] = []
    max_id = 0

    for cid in all_cids:
        if cid < SYSTEM_ID_BASE:
            max_id = max(max_id, cid)
        lc = local_map.get(cid)
        rc = remote_map.get(cid)
        del_ts = del_custs.get(str(cid), "")

        candidates = [c for c in (lc, rc) if c is not None]
        newest = max(candidates, key=lambda c: _rec_ts(c, "createdAt"))
        if del_ts and del_ts >= _rec_ts(newest, "createdAt"):
            continue

        tx_map: dict[int, dict[str, Any]] = {}
        for c in candidates:
            for tx in c.get("transactions", []):
                tid = tx["id"]
                max_id = max(max_id, tid)
                if tid not in tx_map or _rec_ts(tx, "date") > _rec_ts(tx_map[tid], "date"):
                    tx_map[tid] = copy.deepcopy(tx)

        merged_txs = []
        for tid in sorted(tx_map.keys()):
            tx = tx_map[tid]
            tx_del_ts = del_txs.get(str(tid), "")
            if tx_del_ts and tx_del_ts >= _rec_ts(tx, "date"):
                continue
            merged_txs.append(tx)

        merged_c = copy.deepcopy(newest)
        merged_c["transactions"] = merged_txs
        merged_customers.append(merged_c)

    seq = max(int(local.get("seq", 1)), int(remote.get("seq", 1)), max_id + 1)
    updated_at = max(
        str(l_meta.get("updatedAt") or ""),
        str(r_meta.get("updatedAt") or ""),
        datetime.utcnow().isoformat() + "Z",
    )
    l_set = _normalize_settings(local.get("settings"))
    r_set = _normalize_settings(remote.get("settings"))
    merged_settings = r_set if str(r_set.get("updatedAt") or "") > str(l_set.get("updatedAt") or "") else l_set
    return {
        "customers": merged_customers,
        "seq": seq,
        "settings": merged_settings,
        "syncMeta": {
            "updatedAt": updated_at,
            "deletedCustomers": del_custs,
            "deletedTransactions": del_txs,
        },
    }

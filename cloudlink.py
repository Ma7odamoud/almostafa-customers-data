"""
الاتصال المباشر بقاعدة بيانات السيستم في السحابة (نسخة الكمبيوتر).

البرنامج بيكلم القاعدة عن طريق ملف cloud_bridge.ps1 اللي بيشتغل بـ PowerShell الموجود في ويندوز
(مفيش أي حاجة تتنصب). كلمة السر بتتحفظ متشفّرة لمستخدم ويندوز ده بس، ومبتتكتبش في أي ملف كنص عادي.

البرنامج مسموح له يشغّل الجمل المكتوبة في web/cloud_sql.json بس (بالاسم)، يعني مفيش أي جملة تانية
ممكن تتبعت للقاعدة من الواجهة.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any

BRIDGE_NAME = "cloud_bridge.ps1"
CONFIG_NAME = "cloud_link.json"
STATE_NAME = "cloud_state.json"
MAX_STATE_BYTES = 8 * 1024 * 1024


def friendly_error(msg: str) -> str:
    """رسايل cloud_bridge.ps1 بالإنجليزي (الملف لازم يفضل حروف إنجليزي بس عشان ويندوز يقراه صح) بالعربي."""
    low = msg.lower()
    if "E_SECRET_UNREADABLE" in msg:
        return "كلمة السر المحفوظة مش مقروءة على الجهاز ده. اكتبها تاني من شاشة الاتصال."
    if "E_UNKNOWN_ACTION" in msg:
        return "طلب غير معروف."
    if "login failed" in low:
        return "اسم المستخدم أو كلمة السر غلط."
    if "cannot open database" in low:
        return "اسم القاعدة غلط، أو المستخدم ده مالوش صلاحية عليها."
    if "network-related" in low or "server was not found" in low or "timeout" in low or "could not open a connection" in low:
        return "مفيش اتصال بالسيرفر دلوقتي. اتأكد من النت ومن عنوان السيرفر، وهيتبعت لوحده أول ما يرجع."
    if "certificate" in low:
        return "شهادة الأمان بتاعة السيرفر مش موثوقة على الجهاز ده."
    return "حصلت مشكلة في الاتصال بالسيستم: " + (msg[:250] if msg else "سبب غير معروف")


class CloudLinkError(Exception):
    """خطأ في الاتصال بقاعدة البيانات في السحابة."""


def _base_dir() -> Path:
    return Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))


def _powershell() -> str | None:
    for name in ("powershell.exe", "powershell", "pwsh.exe", "pwsh"):
        found = shutil.which(name)
        if found:
            return found
    return None


class CloudLink:
    def __init__(self, data_dir: Path, web_dir: Path) -> None:
        self.data_dir = Path(data_dir)
        self.web_dir = Path(web_dir)
        self.config_file = self.data_dir / CONFIG_NAME
        self.state_file = self.data_dir / STATE_NAME
        self._lock = threading.Lock()
        self._statements: dict[str, str] | None = None

    # ------------------------------------------------------------ settings
    def statements(self) -> dict[str, str]:
        if self._statements is None:
            raw = json.loads((self.web_dir / "cloud_sql.json").read_text(encoding="utf-8"))
            self._statements = {k: v for k, v in raw.items() if not k.startswith("_") and isinstance(v, str)}
        return self._statements

    def _read_config(self) -> dict[str, Any]:
        try:
            data = json.loads(self.config_file.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def public_config(self) -> dict[str, Any]:
        """الإعدادات من غير كلمة السر (للعرض في الشاشة)."""
        c = self._read_config()
        return {
            "server": c.get("server", ""),
            "database": c.get("database", ""),
            "user": c.get("user", ""),
            "hasPassword": bool(c.get("protected")),
            "configured": bool(c.get("server") and c.get("database") and c.get("user") and c.get("protected")),
            "device": c.get("device", "الكمبيوتر"),
        }

    def save_config(self, payload: dict[str, Any]) -> dict[str, Any]:
        server = str(payload.get("server", "")).strip()
        database = str(payload.get("database", "")).strip()
        user = str(payload.get("user", "")).strip()
        password = str(payload.get("password", "") or "")
        device = str(payload.get("device", "") or "").strip()[:60] or "الكمبيوتر"
        if not server or not database or not user:
            raise CloudLinkError("اكتب عنوان السيرفر واسم القاعدة واسم المستخدم.")
        current = self._read_config()
        protected = current.get("protected") if not password else self._call({"action": "protect", "password": password})["protected"]
        if not protected:
            raise CloudLinkError("اكتب كلمة السر.")
        data = {"server": server, "database": database, "user": user, "protected": protected, "device": device}
        trust = payload.get("trustServerCertificate", current.get("trustServerCertificate"))
        if trust:
            data["trustServerCertificate"] = True
        self.data_dir.mkdir(parents=True, exist_ok=True)
        tmp = self.config_file.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, self.config_file)
        return self.public_config()

    def forget(self) -> None:
        try:
            self.config_file.unlink()
        except FileNotFoundError:
            pass

    # ------------------------------------------------------------ running statements
    def run(self, requests: Any) -> list[list[dict[str, Any]]]:
        """يشغّل جمل بالاسم من cloud_sql.json: [{"name": "...", "params": {...}}, ...]."""
        if not isinstance(requests, list) or not requests or len(requests) > 200:
            raise CloudLinkError("طلب غير صالح.")
        known = self.statements()
        statements = []
        for r in requests:
            if not isinstance(r, dict) or r.get("name") not in known:
                raise CloudLinkError("جملة غير مسموح بيها.")
            params = r.get("params") or {}
            if not isinstance(params, dict):
                raise CloudLinkError("طلب غير صالح.")
            clean: dict[str, Any] = {}
            for k, v in params.items():
                if not isinstance(k, str) or not k.isidentifier():
                    raise CloudLinkError("طلب غير صالح.")
                if v is not None and not isinstance(v, (str, int, float, bool)):
                    raise CloudLinkError("طلب غير صالح.")
                clean[k] = v
            statements.append({"sql": known[r["name"]], "params": clean})
        c = self._read_config()
        if not (c.get("server") and c.get("database") and c.get("user") and c.get("protected")):
            raise CloudLinkError("الاتصال بالسيستم لسه متظبطش. افتح شاشة «الاتصال بالسيستم» واكتب البيانات.")
        req = {
            "action": "run",
            "server": c["server"],
            "database": c["database"],
            "user": c["user"],
            "protected": c["protected"],
            "trustServerCertificate": bool(c.get("trustServerCertificate")),
            "statements": statements,
        }
        return self._call(req)["results"]

    def _call(self, request: dict[str, Any]) -> dict[str, Any]:
        exe = _powershell()
        if not exe:
            raise CloudLinkError("PowerShell مش موجود على الجهاز ده.")
        script = _base_dir() / BRIDGE_NAME
        if not script.is_file():
            raise CloudLinkError(f"الملف {BRIDGE_NAME} مش موجود جنب البرنامج.")
        flags = 0x08000000 if os.name == "nt" else 0  # من غير ما تظهر شاشة سودا
        with self._lock:
            try:
                proc = subprocess.run(
                    [exe, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", str(script)],
                    input=json.dumps(request, ensure_ascii=False).encode("utf-8"),
                    capture_output=True,
                    timeout=90,
                    creationflags=flags,
                )
            except subprocess.TimeoutExpired as exc:
                raise CloudLinkError("الاتصال بالسيستم أخد وقت طويل. اتأكد من النت وجرب تاني.") from exc
        out = proc.stdout.decode("utf-8", errors="replace").strip()
        try:
            answer = json.loads(out)
        except ValueError as exc:
            err = proc.stderr.decode("utf-8", errors="replace").strip()
            raise CloudLinkError(f"رد غير مفهوم من PowerShell: {(err or out)[:300]}") from exc
        if not answer.get("ok"):
            raise CloudLinkError(friendly_error(str(answer.get("error") or "")))
        return answer

    # ------------------------------------------------------------ the app's sync state (outbox, fabrics, marks)
    def load_state(self) -> Any:
        try:
            return json.loads(self.state_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None

    def save_state(self, state: Any) -> None:
        raw = json.dumps(state, ensure_ascii=False)
        if len(raw.encode("utf-8")) > MAX_STATE_BYTES:
            raise CloudLinkError("بيانات المزامنة أكبر من المسموح.")
        self.data_dir.mkdir(parents=True, exist_ok=True)
        tmp = self.state_file.with_suffix(".tmp")
        tmp.write_text(raw, encoding="utf-8")
        os.replace(tmp, self.state_file)

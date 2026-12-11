"""
خادم HTTP المحلي لبرنامج المصطفي: يخدم واجهة المستخدم وواجهات البرمجة (REST API).
"""

from __future__ import annotations

import json
import mimetypes
import re
import sys
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

try:
    import config
except ModuleNotFoundError:
    import config_defaults as config  # type: ignore[no-redef]
from cloudlink import CloudLink, CloudLinkError
from gdrive import GoogleDriveClient, GoogleDriveError
from storage import LocalDataStore, StorageError, ValidationError


def get_web_dir() -> Path:
    """تحديد مجلد ملفات الواجهة (يدعم التشغيل العادي والتغليف بـ PyInstaller)."""
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
    return base / "web"


class AppContext:
    def __init__(self, data_dir: Path | None = None) -> None:
        resolved_dir = Path(data_dir) if data_dir else config.get_data_dir()
        self.store = LocalDataStore(resolved_dir)
        self.gdrive = GoogleDriveClient(resolved_dir)
        self.web_dir = get_web_dir()
        self.cloud = CloudLink(resolved_dir, self.web_dir)
        self.shutdown_callback: Any = None


def make_handler(ctx: AppContext):
    class RequestHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.0"

        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_json(self, status: int, payload: Any) -> None:
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)

        def _send_bytes(
            self, status: int, content_type: str, data: bytes, filename: str | None = None
        ) -> None:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            if filename:
                self.send_header(
                    "Content-Disposition",
                    f'attachment; filename="{filename}"',
                )
            self.end_headers()
            self.wfile.write(data)

        def _read_json_body(self) -> Any:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0:
                return {}
            raw = self.rfile.read(length)
            try:
                return json.loads(raw.decode("utf-8"))
            except Exception as exc:
                raise ValidationError("صيغة البيانات المرسلة (JSON) غير صالحة.") from exc

        def _handle_error(self, exc: Exception) -> None:
            if isinstance(exc, ValidationError):
                self._send_json(400, {"error": str(exc)})
            elif isinstance(exc, StorageError):
                self._send_json(500, {"error": str(exc)})
            elif isinstance(exc, GoogleDriveError):
                self._send_json(502, {"error": str(exc)})
            elif isinstance(exc, CloudLinkError):
                self._send_json(502, {"error": str(exc)})
            else:
                self._send_json(500, {"error": f"حدث خطأ غير متوقع: {exc}"})

        def _cloud_allowed(self) -> bool:
            """
            مسارات الاتصال بالسيستم بتقبل الطلبات من شاشة البرنامج بس: لازم الطلب يكون فيه العلامة دي،
            وأي موقع تاني مفتوح في المتصفح مش هيقدر يبعتها.
            """
            if self.headers.get("X-Almostafa") != "1":
                self._send_json(403, {"error": "طلب غير مسموح."})
                return False
            return True

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path

            try:
                if path.startswith("/api/cloud/") and not self._cloud_allowed():
                    return

                if path == "/api/cloud/config":
                    self._send_json(200, ctx.cloud.public_config())
                    return

                if path == "/api/cloud/state":
                    self._send_json(200, {"state": ctx.cloud.load_state()})
                    return

                if path == "/api/status":
                    self._send_json(
                        200,
                        {
                            "appName": config.APP_NAME,
                            "dataDir": str(ctx.store.data_dir),
                            "dataFile": str(ctx.store.data_file),
                            "gdriveConfigured": ctx.gdrive.is_configured(),
                            "gdriveSignedIn": ctx.gdrive.is_signed_in(),
                            "gdriveFolder": config.GOOGLE_DRIVE_FOLDER_NAME,
                        },
                    )
                    return

                if path == "/api/data":
                    self._send_json(200, ctx.store.get_all())
                    return

                if path == "/api/backup/export":
                    filename, payload = ctx.store.export_json_bytes()
                    self._send_bytes(
                        200,
                        "application/json; charset=utf-8",
                        payload,
                        filename=filename,
                    )
                    return

                if path == "/api/gdrive/list":
                    files = ctx.gdrive.list_backups()
                    self._send_json(200, {"files": files})
                    return

                if not path.startswith("/api/"):
                    self._serve_static(path)
                    return

                self._send_json(404, {"error": "المسار غير موجود."})
            except Exception as exc:
                self._handle_error(exc)

        def do_POST(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path

            try:
                if path.startswith("/api/cloud/") and not self._cloud_allowed():
                    return

                if path == "/api/cloud/config":
                    body = self._read_json_body()
                    saved = ctx.cloud.save_config(body if isinstance(body, dict) else {})
                    self._send_json(200, saved)
                    return

                if path == "/api/cloud/forget":
                    ctx.cloud.forget()
                    self._send_json(200, ctx.cloud.public_config())
                    return

                if path == "/api/cloud/run":
                    body = self._read_json_body()
                    results = ctx.cloud.run(body.get("requests") if isinstance(body, dict) else None)
                    self._send_json(200, {"results": results})
                    return

                if path == "/api/cloud/customers":
                    body = self._read_json_body()
                    saved = ctx.store.upsert_from_system(body.get("customers") if isinstance(body, dict) else None)
                    self._send_json(200, {"customers": saved})
                    return

                if path == "/api/customers":
                    body = self._read_json_body()
                    created = ctx.store.add_customer(body)
                    self._send_json(201, created)
                    return

                m_tx = re.fullmatch(r"/api/customers/(\d+)/transactions", path)
                if m_tx:
                    cid = int(m_tx.group(1))
                    body = self._read_json_body()
                    created = ctx.store.add_transaction(cid, body)
                    self._send_json(201, created)
                    return

                if path == "/api/backup/import":
                    body = self._read_json_body()
                    restored = ctx.store.replace_all(body)
                    self._send_json(200, restored)
                    return

                if path == "/api/gdrive/upload":
                    filename, payload = ctx.store.export_json_bytes()
                    uploaded = ctx.gdrive.upload_backup(filename, payload)
                    self._send_json(200, {"uploaded": uploaded, "signedIn": True})
                    return

                if path == "/api/gdrive/restore":
                    body = self._read_json_body()
                    file_id = str(body.get("fileId", "")).strip()
                    if not file_id:
                        raise ValidationError("يرجى اختيار ملف النسخة الاحتياطية أولاً.")
                    raw_bytes = ctx.gdrive.download_backup(file_id)
                    try:
                        parsed_json = json.loads(raw_bytes.decode("utf-8"))
                    except Exception as exc:
                        raise ValidationError(
                            "ملف النسخة الاحتياطية على Google Drive ليس بصيغة JSON صالحة."
                        ) from exc
                    restored = ctx.store.replace_all(parsed_json)
                    self._send_json(200, restored)
                    return

                if path == "/api/gdrive/logout":
                    ctx.gdrive.logout()
                    self._send_json(200, {"ok": True, "signedIn": False})
                    return

                if path == "/api/gdrive/sync":
                    sync_file = ctx.gdrive.find_sync_file()
                    if sync_file:
                        raw_bytes = ctx.gdrive.download_backup(sync_file["id"])
                        try:
                            remote_json = json.loads(raw_bytes.decode("utf-8"))
                            merged, _ = ctx.store.merge_with_remote(remote_json)
                        except Exception:
                            merged = ctx.store.get_all()
                        payload = json.dumps(merged, ensure_ascii=False, indent=2).encode("utf-8")
                        if payload != raw_bytes:
                            ctx.gdrive.upsert_sync_file(payload, file_id=sync_file["id"])
                    else:
                        merged = ctx.store.get_all()
                        payload = json.dumps(merged, ensure_ascii=False, indent=2).encode("utf-8")
                        ctx.gdrive.upsert_sync_file(payload, file_id=None)
                    self._send_json(200, {"data": merged, "signedIn": True})
                    return

                if path == "/api/shutdown":
                    self._send_json(200, {"ok": True})
                    if ctx.shutdown_callback:
                        threading.Thread(target=ctx.shutdown_callback, daemon=True).start()
                    return

                self._send_json(404, {"error": "المسار غير موجود."})
            except Exception as exc:
                self._handle_error(exc)

        def do_PUT(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path

            try:
                if path == "/api/cloud/state":
                    if not self._cloud_allowed():
                        return
                    body = self._read_json_body()
                    ctx.cloud.save_state(body.get("state") if isinstance(body, dict) else None)
                    self._send_json(200, {"ok": True})
                    return

                if path == "/api/settings":
                    body = self._read_json_body()
                    saved = ctx.store.update_settings(body if isinstance(body, dict) else {})
                    self._send_json(200, saved)
                    return

                m_cust = re.fullmatch(r"/api/customers/(\d+)", path)
                if m_cust:
                    cid = int(m_cust.group(1))
                    body = self._read_json_body()
                    updated = ctx.store.update_customer(cid, body)
                    self._send_json(200, updated)
                    return

                m_tx = re.fullmatch(r"/api/transactions/(\d+)", path)
                if m_tx:
                    tid = int(m_tx.group(1))
                    body = self._read_json_body()
                    updated = ctx.store.update_transaction(tid, body)
                    self._send_json(200, updated)
                    return

                self._send_json(404, {"error": "المسار غير موجود."})
            except Exception as exc:
                self._handle_error(exc)

        def do_DELETE(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path

            try:
                m_cust = re.fullmatch(r"/api/customers/(\d+)", path)
                if m_cust:
                    cid = int(m_cust.group(1))
                    ctx.store.delete_customer(cid)
                    self._send_json(200, {"ok": True})
                    return

                m_tx = re.fullmatch(r"/api/transactions/(\d+)", path)
                if m_tx:
                    tid = int(m_tx.group(1))
                    ctx.store.delete_transaction(tid)
                    self._send_json(200, {"ok": True})
                    return

                self._send_json(404, {"error": "المسار غير موجود."})
            except Exception as exc:
                self._handle_error(exc)

        def _serve_static(self, req_path: str) -> None:
            clean = req_path.lstrip("/") or "index.html"
            target = (ctx.web_dir / clean).resolve()
            if not str(target).startswith(str(ctx.web_dir.resolve())) or not target.is_file():
                target = ctx.web_dir / "index.html"
            if not target.is_file():
                self._send_json(404, {"error": "ملفات الواجهة غير موجودة."})
                return

            ctype, _ = mimetypes.guess_type(str(target))
            if not ctype:
                ctype = "application/octet-stream"
            if ctype.startswith("text/") or ctype == "application/javascript":
                ctype += "; charset=utf-8"
            self._send_bytes(200, ctype, target.read_bytes())

    return RequestHandler


def create_server(
    data_dir: Path | None = None, host: str = "127.0.0.1", port: int = 0
) -> tuple[ThreadingHTTPServer, AppContext]:
    ctx = AppContext(data_dir=data_dir)
    httpd = ThreadingHTTPServer((host, port), make_handler(ctx))
    httpd.daemon_threads = True
    ctx.shutdown_callback = httpd.shutdown
    return httpd, ctx

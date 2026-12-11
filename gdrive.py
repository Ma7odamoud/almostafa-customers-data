"""
تكامل Google OAuth 2.0 + Google Drive API v3 باستخدام المكتبة القياسية في Python فقط.
"""

from __future__ import annotations

import base64
import hashlib
import json
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Any

try:
    import config
except ModuleNotFoundError:
    import config_defaults as config  # type: ignore[no-redef]

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files"
DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files"


class GoogleDriveError(Exception):
    """خطأ أثناء الاتصال بـ Google Drive أو المصادقة."""


class GoogleNetworkError(GoogleDriveError):
    """تعذر الوصول إلى خوادم Google (انقطاع الإنترنت أو DNS)."""


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _http_json(
    url: str,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    body: bytes | None = None,
    timeout: int = 30,
) -> dict[str, Any]:
    req = urllib.request.Request(url, data=body, method=method)
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        raise GoogleDriveError(f"خطأ من خادم Google ({exc.code}): {err_body}") from exc
    except urllib.error.URLError as exc:
        raise GoogleNetworkError(f"تعذر الاتصال بالإنترنت أو بخدمة Google: {exc.reason}") from exc
    except (TimeoutError, OSError) as exc:
        raise GoogleNetworkError(f"تعذر الاتصال بالإنترنت أو بخدمة Google: {exc}") from exc


class GoogleDriveClient:
    """عميل Google Drive للنسخ الاحتياطي والاسترجاع."""

    def __init__(self, data_dir: Path) -> None:
        self.token_file = Path(data_dir) / ".gdrive_token.json"
        self._lock = threading.Lock()

    def is_configured(self) -> bool:
        return config.is_gdrive_configured()

    def is_signed_in(self) -> bool:
        tok = self._load_token()
        return bool(tok and (tok.get("access_token") or tok.get("refresh_token")))

    def logout(self) -> None:
        with self._lock:
            if self.token_file.exists():
                self.token_file.unlink()

    def _load_token(self) -> dict[str, Any] | None:
        if not self.token_file.exists():
            return None
        try:
            return json.loads(self.token_file.read_text(encoding="utf-8"))
        except Exception:
            return None

    def _save_token(self, token_data: dict[str, Any]) -> None:
        self.token_file.parent.mkdir(parents=True, exist_ok=True)
        self.token_file.write_text(
            json.dumps(token_data, ensure_ascii=False, indent=2), encoding="utf-8"
        )

    def _get_access_token(self) -> str:
        if not self.is_configured():
            raise GoogleDriveError("إعدادات Google Drive غير مفعلة في ملف config.py.")

        with self._lock:
            tok = self._load_token()
            if tok and tok.get("access_token") and tok.get("expires_at", 0) > time.time() + 60:
                return tok["access_token"]

            if tok and tok.get("refresh_token"):
                try:
                    refreshed = self._refresh_token(tok["refresh_token"])
                    return refreshed["access_token"]
                except GoogleNetworkError:
                    # انقطاع الإنترنت لا يعني انتهاء الجلسة: لا نفتح صفحة تسجيل الدخول.
                    raise
                except GoogleDriveError:
                    pass

            fresh = self._interactive_oauth()
            return fresh["access_token"]

    def _refresh_token(self, refresh_token: str) -> dict[str, Any]:
        payload = {
            "client_id": config.GOOGLE_CLIENT_ID.strip(),
            "refresh_token": refresh_token,
            "grant_type": "refresh_token",
        }
        if config.GOOGLE_CLIENT_SECRET.strip():
            payload["client_secret"] = config.GOOGLE_CLIENT_SECRET.strip()

        encoded = urllib.parse.urlencode(payload).encode("utf-8")
        res = _http_json(
            TOKEN_URL,
            method="POST",
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            body=encoded,
        )
        tok = {
            "access_token": res["access_token"],
            "refresh_token": res.get("refresh_token", refresh_token),
            "expires_at": time.time() + int(res.get("expires_in", 3600)),
        }
        self._save_token(tok)
        return tok

    def _interactive_oauth(self) -> dict[str, Any]:
        verifier = _b64url(secrets.token_bytes(32))
        challenge = _b64url(hashlib.sha256(verifier.encode("ascii")).digest())
        state = _b64url(secrets.token_bytes(16))

        result: dict[str, str | None] = {"code": None, "error": None}
        done_event = threading.Event()

        class CallbackHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:
                return

            def do_GET(self) -> None:
                parsed = urllib.parse.urlparse(self.path)
                if parsed.path != "/oauth/callback":
                    self.send_response(404)
                    self.end_headers()
                    return

                qs = urllib.parse.parse_qs(parsed.query)
                if qs.get("state", [""])[0] != state:
                    result["error"] = "عدم تطابق رمز الأمان (state)."
                elif "error" in qs:
                    result["error"] = qs["error"][0]
                else:
                    result["code"] = qs.get("code", [None])[0]

                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.end_headers()
                msg = (
                    "تم تسجيل الدخول بنجاح! يمكنك إغلاق هذه النافذة والعودة إلى برنامج المصطفي."
                    if result["code"]
                    else "تعذر إتمام تسجيل الدخول. يمكنك إغلاق هذه النافذة والمحاولة مرة أخرى."
                )
                html = f"""<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
                <title>المصطفي - Google Drive</title></head>
                <body style="font-family:Segoe UI,Tahoma,sans-serif;background:#0e1a2b;color:#f8f5ec;
                display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
                <div style="background:#16263d;border:2px solid #c9a227;border-radius:14px;padding:32px;
                text-align:center;max-width:440px;">
                <h2 style="color:#c9a227;margin-top:0;">المصطفي</h2>
                <p style="font-size:18px;line-height:1.7;">{msg}</p>
                </div></body></html>"""
                self.wfile.write(html.encode("utf-8"))
                done_event.set()

        server = HTTPServer(("127.0.0.1", 0), CallbackHandler)
        port = server.server_port
        redirect_uri = f"http://127.0.0.1:{port}/oauth/callback"

        server_thread = threading.Thread(target=server.serve_forever, daemon=True)
        server_thread.start()

        try:
            params = {
                "client_id": config.GOOGLE_CLIENT_ID.strip(),
                "redirect_uri": redirect_uri,
                "response_type": "code",
                "scope": config.GOOGLE_DRIVE_SCOPE,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
                "access_type": "offline",
                "prompt": "consent",
                "state": state,
            }
            auth_uri = f"{AUTH_URL}?{urllib.parse.urlencode(params)}"
            webbrowser.open(auth_uri)

            if not done_event.wait(timeout=180):
                raise GoogleDriveError("انتهت مهلة تسجيل الدخول إلى Google (3 دقائق).")

            if result["error"] or not result["code"]:
                raise GoogleDriveError(f"فشل تسجيل الدخول إلى Google: {result['error'] or 'تم الإلغاء'}")

            token_payload = {
                "client_id": config.GOOGLE_CLIENT_ID.strip(),
                "code": result["code"],
                "code_verifier": verifier,
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
            }
            if config.GOOGLE_CLIENT_SECRET.strip():
                token_payload["client_secret"] = config.GOOGLE_CLIENT_SECRET.strip()

            encoded = urllib.parse.urlencode(token_payload).encode("utf-8")
            res = _http_json(
                TOKEN_URL,
                method="POST",
                headers={"Content-Type": "application/x-www-form-urlencoded"},
                body=encoded,
            )
            tok = {
                "access_token": res["access_token"],
                "refresh_token": res.get("refresh_token", ""),
                "expires_at": time.time() + int(res.get("expires_in", 3600)),
            }
            self._save_token(tok)
            return tok
        finally:
            server.shutdown()
            server.server_close()

    def _find_or_create_folder(self, access_token: str) -> str:
        folder_name = config.GOOGLE_DRIVE_FOLDER_NAME
        query = (
            f"name='{folder_name}' and "
            "mimeType='application/vnd.google-apps.folder' and trashed=false"
        )
        params = urllib.parse.urlencode({"q": query, "fields": "files(id,name)", "pageSize": 10})
        res = _http_json(
            f"{DRIVE_FILES_URL}?{params}",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        files = res.get("files", [])
        if files:
            return files[0]["id"]

        metadata = json.dumps(
            {
                "name": folder_name,
                "mimeType": "application/vnd.google-apps.folder",
            },
            ensure_ascii=False,
        ).encode("utf-8")
        created = _http_json(
            DRIVE_FILES_URL,
            method="POST",
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": "application/json; charset=utf-8",
            },
            body=metadata,
        )
        return created["id"]

    def upload_backup(self, filename: str, content_bytes: bytes) -> dict[str, Any]:
        access_token = self._get_access_token()
        folder_id = self._find_or_create_folder(access_token)

        boundary = f"almostafa_{secrets.token_hex(12)}"
        meta_json = json.dumps(
            {"name": filename, "parents": [folder_id]}, ensure_ascii=False
        ).encode("utf-8")

        body = (
            f"--{boundary}\r\n"
            "Content-Type: application/json; charset=UTF-8\r\n\r\n"
        ).encode("utf-8") + meta_json + (
            f"\r\n--{boundary}\r\n"
            "Content-Type: application/json; charset=UTF-8\r\n\r\n"
        ).encode("utf-8") + content_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")

        return _http_json(
            f"{DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id,name,modifiedTime,size",
            method="POST",
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": f"multipart/related; boundary={boundary}",
            },
            body=body,
        )

    def list_backups(self) -> list[dict[str, Any]]:
        access_token = self._get_access_token()
        folder_id = self._find_or_create_folder(access_token)
        query = f"'{folder_id}' in parents and trashed=false"
        params = urllib.parse.urlencode(
            {
                "q": query,
                "orderBy": "modifiedTime desc",
                "fields": "files(id,name,modifiedTime,size)",
                "pageSize": 50,
            }
        )
        res = _http_json(
            f"{DRIVE_FILES_URL}?{params}",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        return res.get("files", [])

    def download_backup(self, file_id: str) -> bytes:
        access_token = self._get_access_token()
        url = f"{DRIVE_FILES_URL}/{urllib.parse.quote(file_id)}?alt=media"
        req = urllib.request.Request(
            url, headers={"Authorization": f"Bearer {access_token}"}
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return resp.read()
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="replace")
            raise GoogleDriveError(f"فشل تحميل النسخة من Google Drive ({exc.code}): {err_body}") from exc
        except urllib.error.URLError as exc:
            raise GoogleNetworkError(f"تعذر الاتصال بـ Google Drive: {exc.reason}") from exc
        except (TimeoutError, OSError) as exc:
            raise GoogleNetworkError(f"تعذر الاتصال بـ Google Drive: {exc}") from exc

    def find_sync_file(self) -> dict[str, Any] | None:
        """البحث عن ملف المزامنة المشترك almostafa-sync.json داخل مجلد المصطفي."""
        access_token = self._get_access_token()
        folder_id = self._find_or_create_folder(access_token)
        query = f"name='almostafa-sync.json' and '{folder_id}' in parents and trashed=false"
        params = urllib.parse.urlencode(
            {"q": query, "fields": "files(id,name,modifiedTime)", "pageSize": 5}
        )
        res = _http_json(
            f"{DRIVE_FILES_URL}?{params}",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        files = res.get("files", [])
        return files[0] if files else None

    def upsert_sync_file(self, content_bytes: bytes, file_id: str | None = None) -> dict[str, Any]:
        """إنشاء أو تحديث ملف المزامنة المشترك almostafa-sync.json."""
        access_token = self._get_access_token()
        boundary = f"almostafa_sync_{secrets.token_hex(12)}"

        if file_id:
            meta_json = json.dumps({"name": "almostafa-sync.json"}, ensure_ascii=False).encode("utf-8")
            url = f"{DRIVE_UPLOAD_URL}/{urllib.parse.quote(file_id)}?uploadType=multipart&fields=id,name,modifiedTime"
            method = "PATCH"
        else:
            folder_id = self._find_or_create_folder(access_token)
            meta_json = json.dumps(
                {"name": "almostafa-sync.json", "parents": [folder_id]}, ensure_ascii=False
            ).encode("utf-8")
            url = f"{DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id,name,modifiedTime"
            method = "POST"

        body = (
            f"--{boundary}\r\n"
            "Content-Type: application/json; charset=UTF-8\r\n\r\n"
        ).encode("utf-8") + meta_json + (
            f"\r\n--{boundary}\r\n"
            "Content-Type: application/json; charset=UTF-8\r\n\r\n"
        ).encode("utf-8") + content_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")

        return _http_json(
            url,
            method=method,
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": f"multipart/related; boundary={boundary}",
            },
            body=body,
        )

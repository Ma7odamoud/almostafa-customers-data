"""
إعدادات افتراضية آمنة بدون أي مفاتيح سرية، عشان البرنامج والاختبارات يشتغلوا حتى لو ملف config.py مش موجود.
لو ملف config.py موجود جنب البرنامج، هو اللي بيتقرأ الأول.
"""

from __future__ import annotations

from pathlib import Path

APP_NAME = "المصطفي"
GOOGLE_CLIENT_ID = ""
GOOGLE_CLIENT_SECRET = ""
GOOGLE_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file"
GOOGLE_DRIVE_FOLDER_NAME = "المصطفي"


def get_data_dir() -> Path:
    docs = Path.home() / "Documents"
    base = docs if docs.exists() else Path.home()
    out = base / "المصطفي"
    out.mkdir(parents=True, exist_ok=True)
    return out


def is_gdrive_configured() -> bool:
    cid = GOOGLE_CLIENT_ID.strip()
    return bool(cid and not cid.startswith("ضع_هنا"))

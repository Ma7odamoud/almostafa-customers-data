"""
نقطة التشغيل الرئيسية لبرنامج المصطفي لإدارة العملاء.
يشغّل الخادم المحلي ويفتح الواجهة كبرنامج سطح مكتب مستقل عبر Microsoft Edge App Mode
أو المتصفح الافتراضي.
"""

from __future__ import annotations

import shutil
import subprocess
import sys
import webbrowser
from pathlib import Path

from server import create_server


def _find_edge_or_chrome() -> str | None:
    candidates = [
        shutil.which("msedge"),
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        shutil.which("chrome"),
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ]
    for path in candidates:
        if path and Path(path).is_file():
            return path
    return None


def open_desktop_window(url: str) -> None:
    browser_exe = _find_edge_or_chrome()
    if browser_exe:
        try:
            subprocess.Popen(
                [browser_exe, f"--app={url}", "--window-size=1280,820"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            return
        except OSError:
            pass
    webbrowser.open(url)


def main() -> None:
    httpd, ctx = create_server(host="127.0.0.1", port=0)
    port = httpd.server_address[1]
    url = f"http://127.0.0.1:{port}/"

    print("=========================================")
    print("   برنامج المصطفي لإدارة العملاء")
    print(f"   مجلد البيانات: {ctx.store.data_dir}")
    print(f"   الرابط المحلي: {url}")
    print("=========================================")

    if "--no-browser" not in sys.argv:
        open_desktop_window(url)

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()

"""One-shot diagnostic script: lists files on the Sciebo WebDAV share.

Run to verify credentials and confirm the remote directory is reachable
before troubleshooting sync issues:
    python check_webdav.py
"""

import requests, xml.etree.ElementTree as ET, os, sys
from dotenv import load_dotenv
from pathlib import Path

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

url  = "https://th-koeln.sciebo.de/remote.php/webdav/Power%20Quality%20-group%203-2026_27%20winter/"
user = os.getenv("WEBDAV_USER")
pw   = os.getenv("WEBDAV_PASSWORD")

r = requests.request("PROPFIND", url, auth=(user, pw), headers={"Depth": "1"}, timeout=30)
print("Status:", r.status_code)

if r.ok:
    root = ET.fromstring(r.content)
    ns = {"d": "DAV:"}
    for resp in root.findall("d:response", ns):
        href = resp.findtext("d:href", namespaces=ns)
        print(href)
else:
    print(r.text[:500])

#!/usr/bin/env python3
"""Upload iMessage app screenshots with the App Store Connect API.

fastlane deliver handles the regular app screenshots but doesn't recognise iMessage
screenshots at the newest iPhone and iPad sizes, so this script uploads
fastlane/screenshots/<lang>/iMessage/*.{jpg,png} itself. It runs after deliver (which
clears every screenshot set when overwriting), replaces the iMessage sets, and picks the
display type from the pixel size.

Usage: upload_imessage_screenshots.py <bundle-id> <version> [screenshots-dir]
Env:   ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8 (contents of the .p8 key)
Needs: pip install pyjwt cryptography requests pillow
"""
import glob
import hashlib
import os
import sys
import time

import jwt
import requests
from PIL import Image

API = "https://api.appstoreconnect.apple.com/v1"

# (width, height) in portrait -> iMessage display type
DISPLAY_TYPES = {
    (1320, 2868): "IMESSAGE_APP_IPHONE_67",  # 6.9"
    (1290, 2796): "IMESSAGE_APP_IPHONE_67",  # 6.7"
    (1260, 2736): "IMESSAGE_APP_IPHONE_67",
    (1206, 2622): "IMESSAGE_APP_IPHONE_61",  # 6.3" (Dynamic Island medium)
    (1179, 2556): "IMESSAGE_APP_IPHONE_61",  # 6.1"
    (1242, 2688): "IMESSAGE_APP_IPHONE_65",
    (1284, 2778): "IMESSAGE_APP_IPHONE_65",
    (1242, 2208): "IMESSAGE_APP_IPHONE_55",
    (2064, 2752): "IMESSAGE_APP_IPAD_PRO_3GEN_129",  # 13" iPad Pro
    (2048, 2732): "IMESSAGE_APP_IPAD_PRO_3GEN_129",  # 12.9" iPad Pro
    (1668, 2420): "IMESSAGE_APP_IPAD_PRO_3GEN_11",   # 11" iPad Pro
    (1668, 2388): "IMESSAGE_APP_IPAD_PRO_3GEN_11",   # 11" iPad Pro
}


def token():
    now = int(time.time())
    return jwt.encode(
        {"iss": os.environ["ASC_ISSUER_ID"], "iat": now, "exp": now + 15 * 60, "aud": "appstoreconnect-v1"},
        os.environ["ASC_KEY_P8"],
        algorithm="ES256",
        headers={"kid": os.environ["ASC_KEY_ID"], "typ": "JWT"},
    )


SESSION = requests.Session()


def call(method, path, **kwargs):
    url = path if path.startswith("http") else API + path
    SESSION.headers["Authorization"] = f"Bearer {token()}"
    response = SESSION.request(method, url, timeout=60, **kwargs)
    if response.status_code >= 400:
        sys.exit(f"{method} {path} failed ({response.status_code}): {response.text[:800]}")
    return response.json() if response.content else {}


def main():
    bundle_id, version = sys.argv[1], sys.argv[2]
    root = sys.argv[3] if len(sys.argv) > 3 else "fastlane/screenshots"

    app = call("GET", "/apps", params={"filter[bundleId]": bundle_id})["data"][0]
    versions = call(
        "GET",
        f"/apps/{app['id']}/appStoreVersions",
        params={"filter[versionString]": version, "filter[platform]": "IOS"},
    )["data"]
    if not versions:
        sys.exit(f"No App Store version {version} found")
    localizations = call("GET", f"/appStoreVersions/{versions[0]['id']}/appStoreVersionLocalizations")["data"]

    total = 0
    for localization in localizations:
        locale = localization["attributes"]["locale"]
        files = sorted(
            glob.glob(os.path.join(root, locale, "iMessage", "*.jpg"))
            + glob.glob(os.path.join(root, locale, "iMessage", "*.png"))
        )
        if not files:
            continue

        # Group files by display type
        groups = {}
        for path in files:
            with Image.open(path) as image:
                size = tuple(sorted(image.size))
            display_type = DISPLAY_TYPES.get(size)
            if not display_type:
                print(f"::warning::{path}: unsupported iMessage size {size[0]}x{size[1]}, skipping")
                continue
            groups.setdefault(display_type, []).append(path)

        if not groups:
            continue

        existing = {
            s["attributes"]["screenshotDisplayType"]: s
            for s in call("GET", f"/appStoreVersionLocalizations/{localization['id']}/appScreenshotSets")["data"]
        }

        for display_type, paths in groups.items():
            screenshot_set = existing.get(display_type)
            if screenshot_set:
                # Replace: delete what's there first
                for old in call("GET", f"/appScreenshotSets/{screenshot_set['id']}/appScreenshots")["data"]:
                    call("DELETE", f"/appScreenshots/{old['id']}")
            else:
                screenshot_set = call(
                    "POST",
                    "/appScreenshotSets",
                    json={
                        "data": {
                            "type": "appScreenshotSets",
                            "attributes": {"screenshotDisplayType": display_type},
                            "relationships": {
                                "appStoreVersionLocalization": {
                                    "data": {"type": "appStoreVersionLocalizations", "id": localization["id"]}
                                }
                            },
                        }
                    },
                )["data"]

            for path in paths:
                data = open(path, "rb").read()
                reservation = call(
                    "POST",
                    "/appScreenshots",
                    json={
                        "data": {
                            "type": "appScreenshots",
                            "attributes": {"fileName": os.path.basename(path), "fileSize": len(data)},
                            "relationships": {
                                "appScreenshotSet": {"data": {"type": "appScreenshotSets", "id": screenshot_set["id"]}}
                            },
                        }
                    },
                )["data"]
                for op in reservation["attributes"]["uploadOperations"]:
                    chunk = data[op["offset"] : op["offset"] + op["length"]]
                    headers = {h["name"]: h["value"] for h in op.get("requestHeaders", [])}
                    r = requests.request(op["method"], op["url"], data=chunk, headers=headers, timeout=120)
                    if r.status_code >= 400:
                        sys.exit(f"Uploading {path} failed ({r.status_code}): {r.text[:400]}")
                call(
                    "PATCH",
                    f"/appScreenshots/{reservation['id']}",
                    json={
                        "data": {
                            "type": "appScreenshots",
                            "id": reservation["id"],
                            "attributes": {"uploaded": True, "sourceFileChecksum": hashlib.md5(data).hexdigest()},
                        }
                    },
                )
                print(f"Uploaded {locale} {display_type}: {os.path.basename(path)}")
                total += 1

    if total == 0:
        print("No iMessage screenshots to upload")


if __name__ == "__main__":
    main()

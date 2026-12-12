#!/usr/bin/env python3
"""Copy screenshots exported from an .xcresult into fastlane's screenshots folder.

Usage: collect_screenshots.py <exported-attachments-dir> <device-label> <output-dir>

`xcrun xcresulttool export attachments` writes the image files plus a manifest.json
that maps each file to the attachment name given in the UI test ("01-Budget",
"iMessage-01-Bubbles", ...). Files are saved as JPEG (App Store screenshots can't have
an alpha channel) and named "<device>-<name>.jpg". fastlane deliver works out the
display size from the pixel dimensions; iMessage screenshots go in an "iMessage"
subfolder, which deliver uploads to the iMessage app section.
"""
import json
import os
import re
import subprocess
import sys


def attachments(node):
    """Yield (exported file, human name) pairs from anywhere in the manifest."""
    if isinstance(node, dict):
        if "exportedFileName" in node:
            yield node["exportedFileName"], node.get("suggestedHumanReadableName", "")
        for value in node.values():
            yield from attachments(value)
    elif isinstance(node, list):
        for value in node:
            yield from attachments(value)


def main():
    src, device, out = sys.argv[1], sys.argv[2], sys.argv[3]
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(src, "manifest.json")) as f:
        manifest = json.load(f)

    count = 0
    for exported, human in attachments(manifest):
        # "01-Budget_0_1A2B....png" -> "01-Budget"
        name = re.split(r"_\d+_", os.path.splitext(human)[0])[0] or os.path.splitext(exported)[0]
        # fastlane deliver uploads files in an "iMessage" subfolder as iMessage screenshots.
        folder = os.path.join(out, "iMessage") if "imessage" in name.lower() else out
        os.makedirs(folder, exist_ok=True)
        target = os.path.join(folder, f"{device}-{name}.jpg")
        subprocess.run(
            ["sips", "-s", "format", "jpeg", "-s", "formatOptions", "92",
             os.path.join(src, exported), "--out", target],
            check=True, stdout=subprocess.DEVNULL,
        )
        size = subprocess.run(["sips", "-g", "pixelWidth", "-g", "pixelHeight", target],
                              capture_output=True, text=True).stdout.split()
        print(f"{os.path.basename(target)}: {size[-3]}x{size[-1]}")
        count += 1

    if count == 0:
        sys.exit("No screenshots found in the test results")


if __name__ == "__main__":
    main()

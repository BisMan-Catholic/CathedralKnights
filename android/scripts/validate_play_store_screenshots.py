#!/usr/bin/env python3
"""Check Play Store screenshot count, format, dimensions, aspect ratios and size."""

import argparse
from fractions import Fraction
from pathlib import Path

from PIL import Image

MAX_BYTES = 8_000_000
PHONE_RATIOS = {Fraction(9, 16), Fraction(16, 9)}
FOLDABLE_RATIOS = {Fraction(1, 1), Fraction(4, 3), Fraction(10, 16)}
FILES = {
    "phone": ("phone", 4, 8, 320, 3840, PHONE_RATIOS),
    "foldable": ("foldable", 3, 8, 960, 3840, FOLDABLE_RATIOS),
    "tablet-7-inch": ("tablet-7-inch", 4, 8, 320, 3840, PHONE_RATIOS),
    "tablet-10-inch": ("tablet-10-inch", 4, 8, 1080, 7680, PHONE_RATIOS),
}


def validate_category(root: Path, folder: str, minimum: int, maximum: int, min_side: int, max_side: int, ratios: set[Fraction]) -> list[str]:
    directory = root / folder
    files = sorted(path for path in directory.iterdir() if path.suffix.lower() in {".png", ".jpg", ".jpeg"})
    errors = []
    if not minimum <= len(files) <= maximum:
        errors.append(f"{folder}: expected {minimum}-{maximum} images, found {len(files)}.")

    found_ratios = set()
    high_resolution_phone_images = 0
    for path in files:
        size = path.stat().st_size
        if size > MAX_BYTES:
            errors.append(f"{path}: {size} bytes exceeds the 8 MB limit.")
        try:
            with Image.open(path) as image:
                width, height = image.size
                image_format = image.format
                image.verify()
        except (OSError, Image.DecompressionBombError) as error:
            errors.append(f"{path}: unreadable image ({error}).")
            continue
        if image_format not in {"PNG", "JPEG"}:
            errors.append(f"{path}: expected PNG or JPEG, found {image_format}.")
        if not min_side <= min(width, height) <= max_side or max(width, height) > max_side:
            errors.append(f"{path}: {width}x{height} is outside the {min_side}-{max_side} px bounds.")
        ratio = Fraction(width, height)
        if ratio not in ratios:
            errors.append(f"{path}: {width}x{height} has unsupported aspect ratio {ratio}.")
        found_ratios.add(ratio)
        if folder == "phone" and min(width, height) >= 1080:
            high_resolution_phone_images += 1

    if folder == "phone" and high_resolution_phone_images < 4:
        errors.append("phone: need at least four screenshots with both sides at least 1080 px.")
    if folder == "foldable":
        for required in (Fraction(1, 1), Fraction(4, 3), Fraction(10, 16)):
            if required not in found_ratios:
                errors.append(f"foldable: missing required {required.numerator}:{required.denominator} screenshot.")
    return errors


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--assets-dir", type=Path, default=Path("play-store-assets"))
    args = parser.parse_args()

    errors = []
    for folder, minimum, maximum, min_side, max_side, ratios in FILES.values():
        errors.extend(validate_category(args.assets_dir, folder, minimum, maximum, min_side, max_side, ratios))
    if errors:
        raise SystemExit("\n".join(errors))
    print("All phone, foldable, 7-inch tablet, and 10-inch tablet screenshots meet Play Console limits.")


if __name__ == "__main__":
    main()

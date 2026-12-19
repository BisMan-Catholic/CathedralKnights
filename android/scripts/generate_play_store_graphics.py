#!/usr/bin/env python3
"""Render the Google Play icon and feature graphic from the app's existing branding."""

import argparse
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
NAVY = (11, 42, 85)
GOLD = (226, 179, 60)
WHITE = (255, 255, 255)
# Arial or a font with Arial's widths first, so the title fits the same on every machine; DejaVu Sans is wider.
FONT_CANDIDATES = {
    False: (
        Path("/System/Library/Fonts/Supplemental/Arial.ttf"),
        Path("/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"),
        Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
    ),
    True: (
        Path("/System/Library/Fonts/Supplemental/Arial Bold.ttf"),
        Path("/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"),
        Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
    ),
}


def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    for candidate in FONT_CANDIDATES[bold]:
        if candidate.is_file():
            return ImageFont.truetype(str(candidate), size=size)
    raise FileNotFoundError("Install Liberation Sans, Arial or DejaVu Sans to render Play graphics.")


def load_foreground(path: Path, size: tuple[int, int]) -> Image.Image:
    image = Image.open(path).convert("RGBA").resize(size, Image.Resampling.LANCZOS)
    pixels = image.load()
    for y in range(image.height):
        for x in range(image.width):
            red, green, blue, alpha = pixels[x, y]
            if max(abs(red - NAVY[0]), abs(green - NAVY[1]), abs(blue - NAVY[2])) <= 18:
                pixels[x, y] = (red, green, blue, 0)
    return image


def save_png(image: Image.Image, path: Path, size: tuple[int, int], max_bytes: int) -> None:
    if image.size != size:
        raise ValueError(f"{path.name} must be {size[0]}x{size[1]}.")
    image.save(path, format="PNG", optimize=True)
    if path.stat().st_size > max_bytes:
        raise ValueError(f"{path.name} exceeds the {max_bytes}-byte limit.")


def make_icon(foreground_path: Path, output_path: Path) -> None:
    foreground = load_foreground(foreground_path, (512, 512))
    icon = Image.new("RGBA", (512, 512), NAVY + (255,))
    icon.alpha_composite(foreground)
    save_png(icon.convert("RGB"), output_path, (512, 512), 1_000_000)


def make_feature_graphic(foreground_path: Path, output_path: Path) -> None:
    graphic = Image.new("RGB", (1024, 500), NAVY)
    foreground = load_foreground(foreground_path, (420, 420))
    graphic.paste(foreground, (36, 40), foreground)

    draw = ImageDraw.Draw(graphic)
    draw.rectangle((492, 72, 495, 428), fill=GOLD)
    draw.text((548, 145), "Cathedral Knights", font=load_font(45, bold=True), fill=WHITE)
    draw.text((551, 215), "Council 6540 for Android", font=load_font(25, bold=True), fill=GOLD)
    draw.rectangle((551, 260, 933, 261), fill=(165, 133, 57))
    draw.text((551, 285), "Calendar  •  Reminders  •  Messages", font=load_font(19), fill=WHITE)
    draw.text((551, 323), "Member card  •  Council news", font=load_font(19), fill=WHITE)
    save_png(graphic, output_path, (1024, 500), 15_000_000)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output-dir", type=Path, default=ROOT / "play-store-assets")
    args = parser.parse_args()
    args.output_dir.mkdir(parents=True, exist_ok=True)

    foreground = ROOT / "app/src/main/res/drawable-nodpi/ic_launcher_foreground.png"
    make_icon(foreground, args.output_dir / "app-icon-512.png")
    make_feature_graphic(foreground, args.output_dir / "feature-graphic-1024x500.png")


if __name__ == "__main__":
    main()

from __future__ import annotations

import math
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "site" / "img" / "share-card-20260425-v4.png"
DASHBOARD = ROOT / "output" / "playwright" / "visual-pass-core-surfaces" / "iphone-max" / "dashboard-top.png"
DASHBOARD_SITE = ROOT / "site" / "img" / "app-dashboard-raw.png"
ICON = ROOT / "ios" / "App" / "App" / "public" / "icon-512.png"
CANVAS = (1200, 630)
RNG = random.Random(6425)


def rgb(hex_value: str) -> tuple[int, int, int]:
    value = hex_value.lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))


def font(size: int, weight: str = "regular") -> ImageFont.FreeTypeFont:
    candidates = {
        "regular": [
            "/System/Library/Fonts/Avenir Next.ttc",
            "/System/Library/Fonts/SFNS.ttf",
            "/System/Library/Fonts/HelveticaNeue.ttc",
        ],
        "medium": [
            "/System/Library/Fonts/Avenir Next.ttc",
            "/System/Library/Fonts/SFNS.ttf",
            "/System/Library/Fonts/HelveticaNeue.ttc",
        ],
        "bold": [
            "/System/Library/Fonts/Avenir Next.ttc",
            "/System/Library/Fonts/SFNS.ttf",
            "/System/Library/Fonts/HelveticaNeue.ttc",
        ],
        "mono": [
            "/System/Library/Fonts/SFNSMono.ttf",
            "/System/Library/Fonts/Menlo.ttc",
        ],
    }[weight]
    for candidate in candidates:
        try:
            return ImageFont.truetype(candidate, size=size)
        except OSError:
            continue
    return ImageFont.load_default()


FONT_BRAND = font(29, "medium")
FONT_EYEBROW = font(19, "mono")
FONT_TITLE = font(64, "bold")
FONT_TITLE_SMALL = font(58, "bold")
FONT_BODY = font(24, "regular")
FONT_CHIP = font(24, "bold")


def rounded_mask(size: tuple[int, int], radius: int) -> Image.Image:
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size[0], size[1]), radius=radius, fill=255)
    return mask


def add_noise(img: Image.Image, alpha: int = 12) -> Image.Image:
    noise = Image.new("L", img.size)
    noise.putdata([RNG.randint(0, 255) for _ in range(img.size[0] * img.size[1])])
    grain = Image.merge("RGBA", (noise, noise, noise, Image.new("L", img.size, alpha)))
    return Image.alpha_composite(img.convert("RGBA"), grain)


def background() -> Image.Image:
    w, h = CANVAS
    c0 = rgb("#050914")
    c1 = rgb("#0d2f29")
    c2 = rgb("#132044")
    img = Image.new("RGB", CANVAS)
    px = img.load()
    for y in range(h):
        ty = y / (h - 1)
        for x in range(w):
            tx = x / (w - 1)
            base = tuple(int(c0[i] * (1 - tx) + c1[i] * tx) for i in range(3))
            base = tuple(int(base[i] * (1 - ty * 0.3) + c2[i] * ty * 0.3) for i in range(3))
            glow = math.exp(-(((tx - 0.83) / 0.22) ** 2 + ((ty - 0.52) / 0.34) ** 2))
            teal = rgb("#43f19a")
            purple = rgb("#9b6cff")
            px[x, y] = tuple(min(255, int(base[i] + teal[i] * glow * 0.16 + purple[i] * ty * 0.06)) for i in range(3))
    canvas = add_noise(img, 9)
    d = ImageDraw.Draw(canvas, "RGBA")

    # Fine perspective grid, clipped inside the share-card border so decorative lines do not leak.
    grid = Image.new("RGBA", CANVAS, (0, 0, 0, 0))
    gd = ImageDraw.Draw(grid, "RGBA")
    for x in range(-120, 1320, 190):
        gd.line((x, 0, x + 48, 630), fill=(205, 240, 255, 45), width=1)
    for y in range(28, 640, 91):
        gd.line((0, y, 1200, y + 18), fill=(205, 240, 255, 38), width=1)
    grid_mask = Image.new("L", CANVAS, 0)
    ImageDraw.Draw(grid_mask).rounded_rectangle((22, 22, 1178, 608), radius=32, fill=255)
    grid.putalpha(Image.composite(grid.getchannel("A"), Image.new("L", CANVAS, 0), grid_mask))
    canvas.alpha_composite(grid)

    # Border defines the share-card edge; no accent shapes extend past it.
    d.rounded_rectangle((22, 22, 1178, 608), radius=32, outline=(71, 241, 154, 210), width=2)
    d.rounded_rectangle((34, 34, 1166, 596), radius=28, outline=(255, 255, 255, 34), width=1)
    return canvas


def draw_text_wrap(draw: ImageDraw.ImageDraw, text: str, xy: tuple[int, int], fnt, fill, max_width: int, line_gap: int) -> int:
    words = text.split()
    lines: list[str] = []
    current = ""
    for word in words:
        trial = f"{current} {word}".strip()
        if draw.textbbox((0, 0), trial, font=fnt)[2] <= max_width:
            current = trial
        else:
            if current:
                lines.append(current)
            current = word
    if current:
        lines.append(current)
    x, y = xy
    for line in lines:
        draw.text((x, y), line, font=fnt, fill=fill)
        bbox = draw.textbbox((x, y), line, font=fnt)
        y += bbox[3] - bbox[1] + line_gap
    return y


def brand_pill() -> Image.Image:
    pill = Image.new("RGBA", (334, 82), (0, 0, 0, 0))
    d = ImageDraw.Draw(pill, "RGBA")
    d.rounded_rectangle((0, 0, 334, 82), radius=41, fill=(255, 255, 255, 24), outline=(255, 255, 255, 42), width=1)
    icon = Image.open(ICON).convert("RGBA").resize((58, 58), Image.Resampling.LANCZOS)
    pill.alpha_composite(icon, (21, 12))
    d.text((98, 27), "Catalyst Cash", font=FONT_BRAND, fill=(248, 252, 255, 245))
    return pill


def make_phone() -> Image.Image:
    # Copy the newest dashboard capture into the website raw asset for consistency, then compose the card from it.
    source = Image.open(DASHBOARD).convert("RGBA")
    DASHBOARD_SITE.parent.mkdir(parents=True, exist_ok=True)
    source.convert("RGB").save(DASHBOARD_SITE, "PNG", optimize=True)

    screen_w = 220
    screen_h = int(screen_w * source.height / source.width)
    bezel = 18
    top = 36
    bottom = 24
    phone_w = screen_w + bezel * 2
    phone_h = screen_h + top + bottom
    phone = Image.new("RGBA", (phone_w, phone_h), (0, 0, 0, 0))
    d = ImageDraw.Draw(phone, "RGBA")
    shadow = Image.new("RGBA", (phone_w + 70, phone_h + 70), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow, "RGBA")
    sd.rounded_rectangle((34, 34, 34 + phone_w, 34 + phone_h), radius=58, fill=(0, 0, 0, 175))
    shadow = shadow.filter(ImageFilter.GaussianBlur(18))

    d.rounded_rectangle((0, 0, phone_w, phone_h), radius=58, fill=(5, 8, 14, 255), outline=(121, 145, 164, 120), width=4)
    d.rounded_rectangle((8, 8, phone_w - 8, phone_h - 8), radius=51, outline=(255, 255, 255, 24), width=1)
    d.rounded_rectangle((phone_w // 2 - 41, 14, phone_w // 2 + 41, 27), radius=8, fill=(16, 18, 28, 255))
    screen = source.resize((screen_w, screen_h), Image.Resampling.LANCZOS)
    phone.paste(screen, (bezel, top), rounded_mask((screen_w, screen_h), 31))

    composed = Image.new("RGBA", shadow.size, (0, 0, 0, 0))
    composed.alpha_composite(shadow, (0, 0))
    composed.alpha_composite(phone, (34, 34))
    return composed.rotate(4.2, expand=True, resample=Image.Resampling.BICUBIC)


def chip(
    draw: ImageDraw.ImageDraw,
    xy: tuple[int, int],
    label: str,
    fill_hex: str,
    width: int,
    text_hex: str = "#081019",
) -> None:
    x, y = xy
    fill = rgb(fill_hex)
    text_fill = rgb(text_hex)
    draw.rounded_rectangle(
        (x, y + 4, x + width, y + 50),
        radius=23,
        fill=(4, 10, 20, 210),
        outline=(*fill, 210),
        width=2,
    )
    draw.rounded_rectangle(
        (x + 4, y + 8, x + width - 4, y + 46),
        radius=19,
        fill=(*fill, 248),
    )
    bbox = draw.textbbox((0, 0), label, font=FONT_CHIP)
    draw.text(
        (x + (width - (bbox[2] - bbox[0])) / 2, y + 11),
        label,
        font=FONT_CHIP,
        fill=(*text_fill, 255),
    )


def render() -> None:
    card = background()
    d = ImageDraw.Draw(card, "RGBA")

    # Content slab: enough right boundary so body copy cannot collide with the phone.
    slab = Image.new("RGBA", CANVAS, (0, 0, 0, 0))
    sd = ImageDraw.Draw(slab, "RGBA")
    sd.rounded_rectangle((52, 58, 720, 596), radius=38, fill=(2, 6, 15, 206), outline=(255, 255, 255, 30), width=1)
    slab = slab.filter(ImageFilter.GaussianBlur(0.35))
    card.alpha_composite(slab)

    card.alpha_composite(brand_pill(), (84, 85))
    d.text((88, 199), "DAILY MONEY BRIEF", font=FONT_EYEBROW, fill=(122, 223, 255, 245))

    title = "Know what you can spend today."
    title_bottom = draw_text_wrap(d, title, (86, 259), FONT_TITLE, (251, 253, 255, 255), 590, 2)
    # Accent underline is short and intentional; it no longer hides behind the phone.
    d.rounded_rectangle((88, title_bottom + 4, 260, title_bottom + 12), radius=4, fill=(*rgb("#43f19a"), 255))
    d.rounded_rectangle((274, title_bottom + 4, 378, title_bottom + 12), radius=4, fill=(*rgb("#9b6cff"), 240))

    body = "Bills, cash flow, and AI guardrails before every purchase."
    body_bottom = draw_text_wrap(d, body, (88, title_bottom + 38), FONT_BODY, (220, 230, 242, 245), 600, 8)

    chip_y = min(548, body_bottom + 18)
    chip(d, (84, chip_y), "Today Brief", "#6af4b1", 162)
    chip(d, (258, chip_y), "Spend Check", "#7ed9ff", 176)
    chip(d, (446, chip_y), "Weekly Audit", "#b18bff", 178)

    phone = make_phone()
    # Keep the phone fully inside the framed card with readable dashboard details.
    card.alpha_composite(phone, (846, 44))

    OUT.parent.mkdir(parents=True, exist_ok=True)
    card.convert("RGB").save(OUT, "PNG", optimize=True)
    print(OUT)
    print(DASHBOARD_SITE)


if __name__ == "__main__":
    render()

from __future__ import annotations

import math
import random
import sys
import shutil
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont


ROOT = Path(__file__).resolve().parents[1]
SOURCE_DIR = ROOT / "output" / "playwright" / "visual-pass-core-surfaces" / "iphone-max"
OUTPUT_ROOT = ROOT / "output" / "app-store-connect"
OUTPUT_DIR = OUTPUT_ROOT / "ios-6.5"
UPLOAD_DIR = OUTPUT_ROOT / "upload-ios-6.5"
ICON_PATH = ROOT / "ios" / "App" / "App" / "public" / "icon-512.png"

CANVAS = (1284, 2778)
RNG = random.Random(4900)

SIZE_PROFILES = {
    "6.5": {
        "canvas": (1284, 2778),
        "output_dir": OUTPUT_ROOT / "ios-6.5",
        "upload_dir": OUTPUT_ROOT / "upload-ios-6.5",
    },
    "6.9": {
        "canvas": (1320, 2868),
        "output_dir": OUTPUT_ROOT / "ios-6.9",
        "upload_dir": OUTPUT_ROOT / "upload-ios-6.9",
    },
}


@dataclass(frozen=True)
class Scene:
    slug: str
    source: str
    eyebrow: str
    title: str
    subtitle: str
    metric: str
    proof: str
    colors: tuple[str, str, str, str]
    rotation: float
    phone_y: int


SCENES = [
    # Lead with the differentiator: the weekly audit + Freedom Score is the hook
    # no competitor opens with. Order runs difference -> proof -> trust.
    Scene(
        "01-weekly-audit",
        "audit-result-top.png",
        "WEEKLY AUDIT",
        "Turn the week into a clear money plan",
        "Run a fast check-in, spot pressure points, and leave with one action worth taking.",
        "A+ RESULT",
        "Clear next move",
        ("#06080f", "#291842", "#9b6cff", "#43f19a"),
        3.2,
        820,
    ),
    Scene(
        "02-safe-to-spend",
        "dashboard-top.png",
        "SAFE-TO-SPEND",
        "Track net worth and month-end runway",
        "See net-worth trend, bills, buffers, and forecast pressure in one calm snapshot.",
        "LIVE SNAPSHOT",
        "Clear next move",
        ("#050812", "#10233f", "#43f19a", "#9b6cff"),
        -3.0,
        805,
    ),
    Scene(
        "03-best-card",
        "best-card-result-top.png",
        "BEST CARD",
        "Know the card to use before you pay",
        "Compare rewards, balances, and offers, then get the right card to swipe at checkout.",
        "BEST CARD",
        "Smarter checkout",
        ("#080711", "#2b1643", "#9b6cff", "#43f19a"),
        -3.4,
        835,
    ),
    Scene(
        "04-bills-renewals",
        "bills-top.png",
        "BILLS + RENEWALS",
        "Catch recurring spend before it catches you",
        "See subscriptions, due dates, and monthly load before the account balance surprises you.",
        "7 ACTIVE",
        "No surprise bills",
        ("#06110f", "#102f26", "#43f19a", "#72d7ff"),
        -2.2,
        820,
    ),
    Scene(
        "05-ask-ai",
        "chat-history-top.png",
        "ASK AI",
        "Ask sharper questions about your money",
        "Get follow-up answers grounded in your audit, cash flow, cards, and real constraints.",
        "PRIVATE AI",
        "Useful every week",
        ("#050a13", "#132c43", "#72d7ff", "#9b6cff"),
        2.8,
        815,
    ),
    Scene(
        "06-budget-buckets",
        "budget-top.png",
        "STARTER BUDGET",
        "Forecast the month before it surprises you",
        "Compare plan, actual spend, and forecast chips across every budget row.",
        "FORECAST",
        "Month-end view",
        ("#070b15", "#122a4b", "#72d7ff", "#9b6cff"),
        2.4,
        820,
    ),
    Scene(
        "07-ledger",
        "ledger-top.png",
        "REWARDS LEDGER",
        "Search spending and spot category trends",
        "Filter merchants, categories, accounts, and trend insights from the live ledger.",
        "SEARCH LEDGER",
        "Category trends",
        ("#050812", "#211736", "#9b6cff", "#43f19a"),
        3.1,
        825,
    ),
    Scene(
        "08-vault",
        "vault-middle.png",
        "CONNECTED VAULT",
        "Your rebuilt Vault, finally organized",
        "See cash, cards, investments, holdings, and backup status in the rebuilt portfolio view.",
        "NEW VAULT",
        "Portfolio clarity",
        ("#050812", "#10241b", "#43f19a", "#72d7ff"),
        2.6,
        825,
    ),
    Scene(
        "09-financial-profile",
        "financial-profile-top.png",
        "YOUR PROFILE",
        "Tuned to your real money life",
        "Set income, pay cadence, and goals so every audit and plan reflects your situation.",
        "PERSONAL",
        "Fits your life",
        ("#06080f", "#171f33", "#72d7ff", "#9b6cff"),
        -2.4,
        825,
    ),
    Scene(
        "10-private-backups",
        "backup-top.png",
        "PRIVATE BACKUPS",
        "Your data stays yours",
        "Local-first records with encrypted exports - no ad tracking, no selling your data.",
        "ENCRYPTED",
        "Private by design",
        ("#07090d", "#10241b", "#43f19a", "#72d7ff"),
        -2.7,
        830,
    ),
]


def hex_to_rgb(value: str) -> tuple[int, int, int]:
    value = value.lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))


def font(size: int, weight: str = "regular") -> ImageFont.FreeTypeFont:
    candidates = {
        "regular": [
            "/System/Library/Fonts/SF-Pro-Text-Regular.otf",
            "/System/Library/Fonts/Avenir Next.ttc",
            "/System/Library/Fonts/SFNS.ttf",
            "/System/Library/Fonts/HelveticaNeue.ttc",
            "/System/Library/Fonts/Helvetica.ttc",
        ],
        "bold": [
            "/System/Library/Fonts/SF-Pro-Display-Bold.otf",
            "/System/Library/Fonts/Avenir Next.ttc",
            "/System/Library/Fonts/SFNS.ttf",
            "/System/Library/Fonts/SFNSRounded.ttf",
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


FONT_EYEBROW = font(24, "mono")
FONT_TITLE = font(86, "bold")
FONT_TITLE_SMALL = font(78, "bold")
FONT_TITLE_TIGHT = font(70, "bold")
FONT_SUBTITLE = font(34)
FONT_METRIC = font(26, "bold")
FONT_PROOF = font(24, "bold")
FONT_BRAND = font(26, "bold")
FONT_BRAND_META = font(17, "mono")


def rounded_mask(size: tuple[int, int], radius: int) -> Image.Image:
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size[0], size[1]), radius=radius, fill=255)
    return mask


def gradient_background(size: tuple[int, int], colors: tuple[str, str, str, str]) -> Image.Image:
    w, h = size
    c0, c1, accent, warm = [hex_to_rgb(c) for c in colors]
    img = Image.new("RGB", size)
    pix = img.load()
    for y in range(h):
        t = y / max(h - 1, 1)
        for x in range(w):
            u = x / max(w - 1, 1)
            r = int(c0[0] * (1 - t) + c1[0] * t)
            g = int(c0[1] * (1 - t) + c1[1] * t)
            b = int(c0[2] * (1 - t) + c1[2] * t)

            glow1 = math.exp(-(((u - 0.18) / 0.36) ** 2 + ((t - 0.2) / 0.22) ** 2))
            glow2 = math.exp(-(((u - 0.88) / 0.35) ** 2 + ((t - 0.78) / 0.3) ** 2))
            r = min(255, int(r + accent[0] * 0.28 * glow1 + warm[0] * 0.18 * glow2))
            g = min(255, int(g + accent[1] * 0.28 * glow1 + warm[1] * 0.18 * glow2))
            b = min(255, int(b + accent[2] * 0.28 * glow1 + warm[2] * 0.18 * glow2))
            pix[x, y] = (r, g, b)
    return img


def add_grain(img: Image.Image, opacity: int = 16) -> Image.Image:
    noise = Image.new("L", img.size)
    noise.putdata([RNG.randint(0, 255) for _ in range(img.size[0] * img.size[1])])
    grain = Image.merge("RGBA", (noise, noise, noise, Image.new("L", img.size, opacity)))
    return Image.alpha_composite(img.convert("RGBA"), grain)


def add_atmosphere(canvas: Image.Image, scene: Scene) -> None:
    _, _, accent, warm = scene.colors
    layer = Image.new("RGBA", CANVAS, (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer)
    w, h = CANVAS

    ld.ellipse(
        (-int(w * 0.36), int(h * 0.08), int(w * 0.76), int(h * 0.58)),
        fill=(*hex_to_rgb(accent), 26),
    )
    ld.ellipse(
        (int(w * 0.38), int(h * 0.46), int(w * 1.18), int(h * 1.04)),
        fill=(*hex_to_rgb(warm), 18),
    )
    ld.ellipse(
        (int(w * 0.04), int(h * 0.58), int(w * 0.78), int(h * 1.12)),
        fill=(255, 255, 255, 8),
    )
    layer = layer.filter(ImageFilter.GaussianBlur(150))
    canvas.alpha_composite(layer)


def text_wrap(draw: ImageDraw.ImageDraw, text: str, fnt: ImageFont.ImageFont, max_width: int) -> list[str]:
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
    return lines


def draw_multiline(draw: ImageDraw.ImageDraw, xy: tuple[int, int], lines: list[str], fnt, fill, spacing: int) -> int:
    x, y = xy
    for line in lines:
        draw.text((x, y), line, font=fnt, fill=fill)
        y += draw.textbbox((x, y), line, font=fnt)[3] - draw.textbbox((x, y), line, font=fnt)[1] + spacing
    return y


def draw_tracked_text(
    draw: ImageDraw.ImageDraw,
    xy: tuple[int, int],
    text: str,
    fnt: ImageFont.ImageFont,
    fill,
    tracking: int = 0,
) -> int:
    x, y = xy
    for char in text:
        draw.text((x, y), char, font=fnt, fill=fill)
        bbox = draw.textbbox((x, y), char, font=fnt)
        x += bbox[2] - bbox[0] + tracking
    return x


def icon_badge() -> Image.Image:
    icon = Image.open(ICON_PATH).convert("RGBA").resize((58, 58), Image.Resampling.LANCZOS)
    badge = Image.new("RGBA", (364, 92), (0, 0, 0, 0))
    d = ImageDraw.Draw(badge)
    d.rounded_rectangle((0, 0, 92, 92), radius=28, fill=(255, 255, 255, 16), outline=(255, 255, 255, 36), width=2)
    badge.alpha_composite(icon, (17, 17))
    d.text((112, 21), "Catalyst Cash", font=FONT_BRAND, fill=(246, 250, 255, 250))
    draw_tracked_text(d, (114, 55), "PRIVATE MONEY OS", FONT_BRAND_META, (195, 209, 229, 210), 2)
    return badge


def make_phone(source: Path) -> Image.Image:
    screen_src = Image.open(source).convert("RGBA")
    screen_w = 746
    screen_h = int(screen_w * screen_src.height / screen_src.width)
    bezel = 44
    top = 82
    bottom = 44
    phone_w = screen_w + bezel * 2
    phone_h = screen_h + top + bottom

    phone = Image.new("RGBA", (phone_w, phone_h), (0, 0, 0, 0))
    d = ImageDraw.Draw(phone)
    d.rounded_rectangle((0, 0, phone_w, phone_h), radius=96, fill=(6, 8, 13, 255), outline=(124, 135, 160, 90), width=5)
    d.rounded_rectangle((10, 10, phone_w - 10, phone_h - 10), radius=88, outline=(255, 255, 255, 26), width=2)
    d.rounded_rectangle((phone_w // 2 - 84, 25, phone_w // 2 + 84, 53), radius=16, fill=(18, 20, 28, 255))

    screen = screen_src.resize((screen_w, screen_h), Image.Resampling.LANCZOS)
    screen_layer = Image.new("RGBA", (screen_w, screen_h), (0, 0, 0, 0))
    screen_layer.alpha_composite(screen)
    phone.alpha_composite(screen_layer, (bezel, top))
    phone.putalpha(Image.alpha_composite(Image.new("RGBA", phone.size, (0, 0, 0, 0)), phone).getchannel("A"))

    screen_mask = rounded_mask((screen_w, screen_h), 62)
    clipped = Image.new("RGBA", phone.size, (0, 0, 0, 0))
    clipped.paste(screen, (bezel, top), screen_mask)
    base = Image.new("RGBA", phone.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(base)
    d.rounded_rectangle((0, 0, phone_w, phone_h), radius=96, fill=(6, 8, 13, 255), outline=(124, 135, 160, 110), width=5)
    d.rounded_rectangle((10, 10, phone_w - 10, phone_h - 10), radius=88, outline=(255, 255, 255, 30), width=2)
    d.rounded_rectangle((phone_w // 2 - 84, 25, phone_w // 2 + 84, 53), radius=16, fill=(18, 20, 28, 255))
    base.alpha_composite(clipped)
    return base


def perspective_phone(phone: Image.Image, rotation: float) -> Image.Image:
    rotated = phone.rotate(rotation, expand=True, resample=Image.Resampling.BICUBIC)
    depth = Image.new("RGBA", (rotated.width + 34, rotated.height + 34), (0, 0, 0, 0))
    for offset, alpha in [(28, 56), (18, 62), (9, 70)]:
        layer = Image.new("RGBA", depth.size, (0, 0, 0, 0))
        layer.alpha_composite(rotated, (offset, offset))
        alpha_mask = layer.getchannel("A").point(lambda p: min(p, alpha))
        shadow_color = Image.new("RGBA", depth.size, (0, 0, 0, 255))
        shadow_color.putalpha(alpha_mask)
        shadow_color = shadow_color.filter(ImageFilter.GaussianBlur(14))
        depth.alpha_composite(shadow_color)
    depth.alpha_composite(rotated, (0, 0))
    return depth


def render_scene(scene: Scene) -> Path:
    canvas = add_grain(gradient_background(CANVAS, scene.colors), 12)
    draw = ImageDraw.Draw(canvas, "RGBA")
    add_atmosphere(canvas, scene)

    margin_x = 72
    canvas.alpha_composite(icon_badge(), (margin_x, 64))

    accent = hex_to_rgb(scene.colors[2])
    warm = hex_to_rgb(scene.colors[3])
    metric_text_w = draw.textbbox((0, 0), scene.metric, font=FONT_METRIC)[2]
    pill_w = max(248, metric_text_w + 74)
    pill_x = CANVAS[0] - margin_x - pill_w
    draw.rounded_rectangle((pill_x, 74, pill_x + pill_w, 152), radius=39, fill=(*accent, 42), outline=(*accent, 118), width=2)
    draw.ellipse((pill_x + 26, 104, pill_x + 42, 120), fill=(*warm, 245))
    draw.text((pill_x + 58, 101), scene.metric, font=FONT_METRIC, fill=(244, 255, 250, 248))

    copy_y = 228
    draw_tracked_text(draw, (margin_x, copy_y), scene.eyebrow, FONT_EYEBROW, (*warm, 250), 3)
    accent_line_y = copy_y + 46
    draw.rounded_rectangle((margin_x, accent_line_y, margin_x + 128, accent_line_y + 6), radius=3, fill=(*warm, 238))
    draw.rounded_rectangle((margin_x + 140, accent_line_y, margin_x + 238, accent_line_y + 6), radius=3, fill=(*accent, 238))

    title_font = FONT_TITLE if len(scene.title) <= 34 else FONT_TITLE_SMALL if len(scene.title) <= 43 else FONT_TITLE_TIGHT
    title_lines = text_wrap(draw, scene.title, title_font, 1110)
    title_bottom = draw_multiline(draw, (margin_x - 4, copy_y + 72), title_lines, title_font, (248, 250, 255, 255), 6)
    subtitle_lines = text_wrap(draw, scene.subtitle, FONT_SUBTITLE, 980)
    subtitle_bottom = draw_multiline(draw, (margin_x, title_bottom + 22), subtitle_lines, FONT_SUBTITLE, (213, 224, 239, 236), 9)

    proof_y = subtitle_bottom + 24
    proof_w = draw.textbbox((0, 0), scene.proof, font=FONT_PROOF)[2] + 58
    draw.rounded_rectangle((margin_x, proof_y, margin_x + proof_w, proof_y + 54), radius=18, fill=(7, 12, 22, 184), outline=(*warm, 118), width=2)
    draw.text((margin_x + 26, proof_y + 14), scene.proof, font=FONT_PROOF, fill=(*warm, 246))

    phone = perspective_phone(make_phone(SOURCE_DIR / scene.source), scene.rotation)
    x = (CANVAS[0] - phone.width) // 2
    canvas.alpha_composite(phone, (x, scene.phone_y))

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    target = OUTPUT_DIR / f"{scene.slug}.png"
    canvas.convert("RGB").save(target, "PNG", optimize=True)
    return target


def copy_upload_assets(paths: list[Path]) -> None:
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    for path in paths:
        shutil.copy2(path, UPLOAD_DIR / path.name)


def render_contact_sheet(paths: list[Path]) -> Path:
    thumb_w = 214
    thumb_h = int(thumb_w * CANVAS[1] / CANVAS[0])
    gutter = 28
    label_h = 54
    cols = 4
    rows = math.ceil(len(paths) / cols)
    sheet_w = gutter + cols * (thumb_w + gutter)
    sheet_h = gutter + rows * (thumb_h + label_h + gutter)
    sheet = Image.new("RGB", (sheet_w, sheet_h), (8, 12, 20))
    d = ImageDraw.Draw(sheet)
    for idx, path in enumerate(paths):
        row = idx // cols
        col = idx % cols
        x = gutter + col * (thumb_w + gutter)
        y = gutter + row * (thumb_h + label_h + gutter)
        thumb = Image.open(path).convert("RGB").resize((thumb_w, thumb_h), Image.Resampling.LANCZOS)
        sheet.paste(thumb, (x, y))
        d.text((x, y + thumb_h + 14), path.stem, font=FONT_METRIC, fill=(229, 238, 249))
    target = OUTPUT_DIR / "contact-sheet.jpg"
    sheet.save(target, "JPEG", quality=92, optimize=True)
    return target


def render_size(size_label: str) -> list[Path]:
    global CANVAS, OUTPUT_DIR, UPLOAD_DIR

    profile = SIZE_PROFILES[size_label]
    CANVAS = profile["canvas"]
    OUTPUT_DIR = profile["output_dir"]
    UPLOAD_DIR = profile["upload_dir"]

    for folder in (OUTPUT_DIR, UPLOAD_DIR):
        folder.mkdir(parents=True, exist_ok=True)
        for pattern in ("*.png", "*.jpg", "*.jpeg"):
            for stale in folder.glob(pattern):
                stale.unlink()

    generated = [render_scene(scene) for scene in SCENES]
    copy_upload_assets(generated)
    contact_sheet = render_contact_sheet(generated)
    return [*generated, contact_sheet]


def main() -> None:
    requested = []
    for arg in sys.argv[1:]:
        if arg.startswith("--sizes="):
            requested.extend(value.strip() for value in arg.split("=", 1)[1].split(",") if value.strip())
        elif arg.startswith("--size="):
            requested.append(arg.split("=", 1)[1].strip())

    sizes = requested or ["6.9"]
    unknown = [size for size in sizes if size not in SIZE_PROFILES]
    if unknown:
        raise SystemExit(f"Unsupported App Store screenshot size(s): {', '.join(unknown)}")

    paths: list[Path] = []
    for size in sizes:
        paths.extend(render_size(size))

    print("\n".join(str(path) for path in paths))


if __name__ == "__main__":
    main()

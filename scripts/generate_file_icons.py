"""
Generates clean, light-theme multi-resolution Windows .ico file-type icons for AgyDesk.
Uses a crisp warm-white paper document sheet, AgyDesk's signature amber/sage 'A' mark,
and understated matte classic file-type color badges tucked cleanly inside the page.
"""

import os
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "assets" / "file-icons"
FONT_BOLD = r"C:\Windows\Fonts\segoeuib.ttf"

# Understated matte classic file-type palette (calibrated for crisp light-paper contrast)
# (filename_stem, label, badge_top_hex, badge_bot_hex)
ICON_SPECS = [
    ("agydesk_pdf",  "PDF",  "#B84242", "#9A3030"),  # Matte Brick Red
    ("agydesk_md",   "MD",   "#6E5A9E", "#574484"),  # Muted Plum Violet
    ("agydesk_docx", "DOCX", "#3A6BA3", "#2A5487"),  # Muted Word Blue
    ("agydesk_pptx", "PPTX", "#BD6138", "#9E4C28"),  # Matte Terracotta
    ("agydesk_xlsx", "XLSX", "#368258", "#276944"),  # Muted Pine Green
    ("agydesk_csv",  "CSV",  "#307D77", "#23635E"),  # Matte Deep Teal
    ("agydesk_txt",  "TXT",  "#5C6773", "#46505A"),  # Calm Slate Gray
    ("agydesk_html", "HTML", "#B8573D", "#99432C"),  # Muted Rust Coral
    ("agydesk_json", "JSON", "#AB8232", "#8C6722"),  # Matte Antique Gold
    ("agydesk_png",  "PNG",  "#367C91", "#276173"),  # Muted Petrol Cyan
    ("agydesk_jpg",  "JPG",  "#A64E75", "#873B5C"),  # Dusty Rose
    ("agydesk_webp", "WEBP", "#545EA1", "#404985"),  # Muted Indigo
    ("agydesk_gif",  "GIF",  "#8F5099", "#723C7A"),  # Dusty Orchid
    ("agydesk_svg",  "SVG",  "#B37639", "#945E29"),  # Warm Ochre
]


def hex_to_rgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def make_vertical_gradient(w: int, h: int, top_hex: str, bot_hex: str) -> Image.Image:
    tr, tg, tb = hex_to_rgb(top_hex)
    br, bg, bb = hex_to_rgb(bot_hex)
    grad = Image.new("RGBA", (1, h))
    px = grad.load()
    denom = max(1, h - 1)
    for y in range(h):
        t = y / denom
        px[0, y] = (
            int(tr + (br - tr) * t),
            int(tg + (bg - tg) * t),
            int(tb + (bb - tb) * t),
            255,
        )
    return grad.resize((w, h), Image.Resampling.BILINEAR)


def rounded_doc_mask(size: int, x0: int, y0: int, x1: int, y1: int, r: int, fold: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle([x0, y0, x1, y1], radius=r, fill=255)
    d.polygon([(x1 - fold, y0 - 2), (x1 + 2, y0 - 2), (x1 + 2, y0 + fold)], fill=0)
    return mask


def draw_agydesk_emblem_light(canvas: Image.Image, cx: float, cy: float, scale: float) -> None:
    """Draw the exact AgyDesk 'A' logo mark calibrated for crisp contrast on light paper."""
    def pt(vx: float, vy: float) -> tuple[float, float]:
        return (cx + (vx - 50.0) * scale, cy + (vy - 48.0) * scale)

    layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)

    # Rich warm amber-copper A (slightly deeper than dark-mode #E0A458 for crisp contrast on paper)
    a_poly = [pt(50, 16), pt(18, 80), pt(32, 80), pt(50, 44), pt(68, 80), pt(82, 80)]
    d.polygon(a_poly, fill=(208, 138, 52, 255))

    # Light-paper cutout behind crossbar
    bx0, by0 = pt(21.0, 56.8)
    bx1, by1 = pt(79.0, 64.6)
    d.rounded_rectangle([bx0, by0, bx1, by1], radius=3.8 * scale, fill=(246, 245, 240, 255))

    # Crisp sage-forest green crossbar (calibrated from #7BC47F for light background)
    gx0, gy0 = pt(23.5, 58.4)
    gx1, gy1 = pt(76.5, 63.0)
    d.rounded_rectangle([gx0, gy0, gx1, gy1], radius=2.3 * scale, fill=(84, 164, 94, 255))

    canvas.alpha_composite(layer)


def render_icon_1024(label: str, top_hex: str, bot_hex: str) -> Image.Image:
    S = 1024
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))

    # Clean vertical document sheet geometry
    x0, y0, x1, y1 = 136, 48, 888, 976
    doc_r = 64
    fold = 196

    doc_mask = rounded_doc_mask(S, x0, y0, x1, y1, doc_r, fold)

    # 1. Soft drop shadow beneath document sheet
    shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    shadow.paste(Image.new("RGBA", (S, S), (0, 0, 0, 115)), (0, 16), doc_mask)
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=20))
    img.alpha_composite(shadow)

    # 2. Warm light-paper document body (AgyDesk light/e-ink paper tone)
    body_grad = make_vertical_gradient(S, S, "#FCFBF8", "#ECEAE2")
    doc_layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    doc_layer.paste(body_grad, (0, 0), doc_mask)

    # 3. Clean crisp paper border (#CBC7BC)
    border_outer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    bd = ImageDraw.Draw(border_outer)
    bd.rounded_rectangle([x0, y0, x1, y1], radius=doc_r, outline=(198, 194, 184, 255), width=14)
    bd.polygon([(x1 - fold, y0 - 8), (x1 + 8, y0 - 8), (x1 + 8, y0 + fold)], fill=(0, 0, 0, 0))
    border_clipped = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    border_clipped.paste(border_outer, (0, 0), doc_mask)
    doc_layer.alpha_composite(border_clipped)

    # 4. Soft neutral paper dog-ear fold in top-right corner
    fold_shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(fold_shadow).polygon(
        [(x1 - fold - 10, y0), (x1, y0 + fold + 14), (x1 - fold - 10, y0 + fold + 14)],
        fill=(0, 0, 0, 52),
    )
    fold_shadow = fold_shadow.filter(ImageFilter.GaussianBlur(radius=12))
    fs_clipped = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    fs_clipped.paste(fold_shadow, (0, 0), doc_mask)
    doc_layer.alpha_composite(fs_clipped)

    flap = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    flap_mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(flap_mask).polygon([(x1 - fold, y0), (x1, y0 + fold), (x1 - fold, y0 + fold)], fill=255)
    flap_grad = make_vertical_gradient(S, S, "#E3E0D6", "#D2CEC2")
    flap.paste(flap_grad, (0, 0), flap_mask)
    ImageDraw.Draw(flap).line([(x1 - fold, y0), (x1, y0 + fold)], fill=(182, 178, 168, 220), width=7)
    doc_layer.alpha_composite(flap)

    img.alpha_composite(doc_layer)

    # 5. AgyDesk 'A' logo mark cleanly centered on the upper paper area
    draw_agydesk_emblem_light(img, cx=486, cy=344, scale=4.25)

    # 6. Understated matte colored extension badge tucked neatly inside the light document
    rx0, ry0, rx1, ry1 = 198, 616, 826, 880
    rr = 50
    badge_mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(badge_mask).rounded_rectangle([rx0, ry0, rx1, ry1], radius=rr, fill=255)

    # Subtle elevation shadow on light paper
    b_shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    b_shadow.paste(Image.new("RGBA", (S, S), (0, 0, 0, 55)), (0, 8), badge_mask)
    b_shadow = b_shadow.filter(ImageFilter.GaussianBlur(radius=10))
    img.alpha_composite(b_shadow)

    b_grad = make_vertical_gradient(S, S, top_hex, bot_hex)
    badge = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    badge.paste(b_grad, (0, 0), badge_mask)
    img.alpha_composite(badge)

    # 7. Crisp white bold uppercase extension label
    font_size = 196 if len(label) <= 3 else 156
    font = ImageFont.truetype(FONT_BOLD, font_size)
    txt_layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    td = ImageDraw.Draw(txt_layer)

    bbox = td.textbbox((0, 0), label, font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    tx = (rx0 + rx1) / 2 - tw / 2 - bbox[0]
    ty = (ry0 + ry1) / 2 - th / 2 - bbox[1] - 4

    td.text((tx, ty + 4), label, font=font, fill=(0, 0, 0, 55))
    td.text((tx, ty), label, font=font, fill=(255, 255, 255, 255))
    img.alpha_composite(txt_layer)

    return img


def save_multi_res_ico(img_1024: Image.Image, out_path: Path) -> None:
    sizes = [(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (24, 24), (16, 16)]
    base_256 = img_1024.resize((256, 256), Image.Resampling.LANCZOS)
    base_256.save(out_path, format="ICO", sizes=sizes)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    rendered = []
    for stem, label, top_hex, bot_hex in ICON_SPECS:
        img = render_icon_1024(label, top_hex, bot_hex)
        ico_path = OUT_DIR / f"{stem}.ico"
        save_multi_res_ico(img, ico_path)
        rendered.append((label, img))
        print(f"Generated {ico_path.name}")

    preview_out = os.environ.get("AGYDESK_ICON_PREVIEW")
    if preview_out:
        cols = 7
        rows = 2
        pad = 24
        cell = 132
        w = cols * cell + pad * 2
        h = rows * cell + pad * 2 + 110
        sheet = Image.new("RGBA", (w, h), (15, 22, 38, 255))
        for idx, (label, img) in enumerate(rendered):
            r, c = divmod(idx, cols)
            thumb = img.resize((96, 96), Image.Resampling.LANCZOS)
            x = pad + c * cell + (cell - 96) // 2
            y = pad + r * cell + 14
            sheet.alpha_composite(thumb, (x, y))
        y48 = rows * cell + pad + 18
        for idx in range(7):
            t48 = rendered[idx][1].resize((48, 48), Image.Resampling.LANCZOS)
            sheet.alpha_composite(t48, (pad + idx * 72, y48))
        for idx in range(7):
            t32 = rendered[idx][1].resize((32, 32), Image.Resampling.LANCZOS)
            sheet.alpha_composite(t32, (pad + 540 + idx * 54, y48 + 8))
        Path(preview_out).parent.mkdir(parents=True, exist_ok=True)
        sheet.save(preview_out)
        print(f"Saved preview sheet to {preview_out}")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Parking Lotation 앱 아이콘 생성 (Pillow).

    python3 tools/make_icons.py

생성 파일:
    icons/icon-512.png           (512x512, any)
    icons/icon-192.png           (192x192, any)
    icons/icon-maskable-512.png  (512x512, maskable — 안전 영역 안에 축소 배치)
    icons/apple-touch-icon.png   (180x180)
"""
import math
import os
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, ".."))
ICONS = os.path.join(ROOT, "icons")
os.makedirs(ICONS, exist_ok=True)

SS = 2  # 슈퍼샘플링 배율
S = 1024  # 기본 작업 해상도 (최종 512 의 2배)

FONT_CANDIDATES = [
    "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf",
]


def find_font(size):
    for p in FONT_CANDIDATES:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def vgrad(size, top, bottom):
    """세로 그라데이션 이미지"""
    w, h = size
    img = Image.new("RGB", (w, h), top)
    d = ImageDraw.Draw(img)
    for y in range(h):
        t = y / max(1, h - 1)
        r = int(top[0] + (bottom[0] - top[0]) * t)
        g = int(top[1] + (bottom[1] - top[1]) * t)
        b = int(top[2] + (bottom[2] - top[2]) * t)
        d.line([(0, y), (w, y)], fill=(r, g, b))
    return img


def radial_bg(size, inner=(20, 42, 52), outer=(7, 11, 15)):
    w, h = size
    img = Image.new("RGB", (w, h), outer)
    px = img.load()
    cx, cy = w * 0.5, h * 0.42
    maxd = math.hypot(w, h) * 0.62
    for y in range(h):
        for x in range(w):
            t = min(1.0, math.hypot(x - cx, y - cy) / maxd)
            t = t * t * (3 - 2 * t)
            px[x, y] = (
                int(inner[0] + (outer[0] - inner[0]) * t),
                int(inner[1] + (outer[1] - inner[1]) * t),
                int(inner[2] + (outer[2] - inner[2]) * t),
            )
    return img


def draw_icon(base_size=1024, maskable=False):
    """1024x1024 RGBA 아이콘 이미지를 그린다."""
    W = base_size
    scale = W / 1024.0

    def sc(v):
        return int(round(v * scale))

    img = Image.new("RGBA", (W, W), (0, 0, 0, 0))

    # ── 배경 (둥근 사각형 / 마스커블은 꽉 찬 사각형) ──
    bg = radial_bg((W, W))
    if maskable:
        mask = Image.new("L", (W, W), 255)
        radius = 0
    else:
        radius = sc(215)
        mask = Image.new("L", (W, W), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, W - 1, W - 1], radius=radius, fill=255)
    img.paste(bg, (0, 0), mask)

    content_scale = 0.80 if maskable else 1.0
    off = (W - W * content_scale) / 2.0

    def cx(x):
        return off + x * scale * content_scale

    def cs(v):
        return v * scale * content_scale

    overlay = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)

    # ── 바닥 3D 그리드 (아래쪽 원근 격자) ──
    horizon_y = cx(0) + cs(650)
    vp_x = cx(512)
    # 수평선
    for i, yy in enumerate([690, 750, 836, 956, 1110, 1320]):
        y = cx(yy)
        if y > W:
            continue
        alpha = 58 if i < 5 else 30
        col = (34, 211, 238, alpha) if i % 2 == 0 else (16, 185, 129, alpha)
        d.line([(cx(30), y), (cx(994), y)], fill=col, width=max(2, sc(3)))
    # 소실점으로 모이는 선
    for k in range(-7, 8):
        bottom_x = cx(512 + k * 132)
        yy = cx(1024 + (0 if maskable else 0))
        col = (34, 211, 238, 44) if k % 2 == 0 else (16, 185, 129, 40)
        d.line([(vp_x, horizon_y), (bottom_x, cx(1130))], fill=col, width=max(2, sc(3)))

    # ── 이동 경로 라인 (시안 글로우) ──
    path_pts = [
        (cx(165), cx(905)), (cx(290), cx(842)), (cx(392), cx(860)),
        (cx(520), cx(788)), (cx(628), cx(806)), (cx(706), cx(742)),
    ]
    glow = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.line(path_pts, fill=(34, 211, 238, 130), width=max(4, sc(26)), joint="curve")
    glow = glow.filter(ImageFilter.GaussianBlur(sc(14)))
    overlay.alpha_composite(glow)
    d.line(path_pts, fill=(103, 232, 249, 235), width=max(3, sc(9)), joint="curve")
    # 경로 점
    for (px, py) in path_pts[:-1]:
        r = cs(8)
        d.ellipse([px - r, py - r, px + r, py + r], fill=(34, 211, 238, 230))

    # ── 주차 위치 (앰버 자동차 + 맥동 링) ──
    car_x, car_y = cx(706), cx(748)
    ring_r = cs(74)
    d.ellipse([car_x - ring_r, car_y - ring_r + cs(10), car_x + ring_r, car_y + ring_r + cs(10)],
              outline=(251, 191, 36, 150), width=max(3, sc(7)))
    car_w, car_h = cs(56), cs(88)
    # 그림자
    d.ellipse([car_x - car_w * 0.75, car_y + car_h * 0.12, car_x + car_w * 0.75, car_y + car_h * 0.62],
              fill=(0, 0, 0, 110))
    # 차체
    d.rounded_rectangle([car_x - car_w / 2, car_y - car_h / 2, car_x + car_w / 2, car_y + car_h / 2],
                        radius=cs(18), fill=(251, 191, 36, 255), outline=(120, 53, 15, 255), width=max(2, sc(4)))
    # 유리
    d.rounded_rectangle([car_x - car_w * 0.34, car_y - car_h * 0.34, car_x + car_w * 0.34, car_y - car_h * 0.12],
                        radius=cs(6), fill=(15, 23, 30, 220))
    d.rounded_rectangle([car_x - car_w * 0.34, car_y + car_h * 0.18, car_x + car_w * 0.34, car_y + car_h * 0.37],
                        radius=cs(6), fill=(15, 23, 30, 200))

    # 라운드 마스크 밖으로 격자/글로우가 새지 않도록 클립
    overlay.putalpha(ImageChops.multiply(overlay.getchannel("A"), mask))
    img.alpha_composite(overlay)

    # ── 위치 핀 (에메랄드→시안 그라데이션) ──
    pin_layer = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    pin_mask = Image.new("L", (W, W), 0)
    md = ImageDraw.Draw(pin_mask)
    px_c, py_c = cx(478), cx(398)
    R = cs(168)
    # 원
    md.ellipse([px_c - R, py_c - R, px_c + R, py_c + R], fill=255)
    # 아래 꼬리 (삼각형)
    tip = (cx(486), cx(690))
    md.polygon([(px_c - R * 0.80, py_c + R * 0.52), (px_c + R * 0.80, py_c + R * 0.52), tip], fill=255)
    # 핀 그림자
    shadow = pin_mask.filter(ImageFilter.GaussianBlur(sc(18)))
    sh = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    sh.paste((0, 0, 0, 130), (0, sc(10)), shadow)
    sh.putalpha(ImageChops.multiply(sh.getchannel("A"), mask))
    img.alpha_composite(sh)

    grad = vgrad((W, W), (52, 211, 153), (34, 211, 238))
    pin_img = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    pin_img.paste(grad, (0, 0), pin_mask)
    img.alpha_composite(pin_img)

    # 핀 하이라이트 링
    hl = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    hd = ImageDraw.Draw(hl)
    hd.ellipse([px_c - R, py_c - R, px_c + R, py_c + R], outline=(236, 254, 255, 170), width=max(2, sc(8)))
    img.alpha_composite(hl)

    # 핀 가운데 원 + P
    d2 = ImageDraw.Draw(img)
    inner_r = cs(98)
    d2.ellipse([px_c - inner_r, py_c - inner_r, px_c + inner_r, py_c + inner_r], fill=(9, 17, 23, 255))
    d2.ellipse([px_c - inner_r, py_c - inner_r, px_c + inner_r, py_c + inner_r],
               outline=(34, 211, 238, 190), width=max(2, sc(6)))
    font = find_font(cs(116))
    bbox = d2.textbbox((0, 0), "PL", font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    d2.text((px_c - tw / 2 - bbox[0], py_c - th / 2 - bbox[1] - cs(2)), "PL", font=font, fill=(209, 250, 229, 255))

    # ── 가장자리 광택 테두리 ──
    if not maskable:
        border = Image.new("RGBA", (W, W), (0, 0, 0, 0))
        bd = ImageDraw.Draw(border)
        bd.rounded_rectangle([sc(10), sc(10), W - sc(10) - 1, W - sc(10) - 1], radius=radius - sc(10),
                             outline=(34, 211, 238, 110), width=max(2, sc(6)))
        img.alpha_composite(border)
    else:
        border = Image.new("RGBA", (W, W), (0, 0, 0, 0))
        bd = ImageDraw.Draw(border)
        bd.rectangle([sc(6), sc(6), W - sc(6) - 1, W - sc(6) - 1], outline=(16, 185, 129, 70), width=max(2, sc(6)))
        img.alpha_composite(border)

    return img


def save_resized(img, path, size):
    out = img.resize((size, size), Image.LANCZOS)
    if out.mode != "RGBA":
        out = out.convert("RGBA")
    out.save(path, "PNG", optimize=True)
    print("저장:", os.path.relpath(path, ROOT), out.size)


def main():
    base = draw_icon(1024, maskable=False)
    base512 = base.resize((512, 512), Image.LANCZOS)
    base512.save(os.path.join(ICONS, "icon-512.png"), "PNG", optimize=True)
    print("저장: icons/icon-512.png", base512.size)
    save_resized(base, os.path.join(ICONS, "icon-192.png"), 192)

    maskable = draw_icon(1024, maskable=True)
    save_resized(maskable, os.path.join(ICONS, "icon-maskable-512.png"), 512)

    # apple-touch-icon: 꽉 찬 사각형(라운드는 iOS가 처리)
    apple = draw_icon(1024, maskable=True)
    save_resized(apple, os.path.join(ICONS, "apple-touch-icon.png"), 180)


if __name__ == "__main__":
    main()

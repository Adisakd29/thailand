"""Procedural foliage + bark textures for the detailed trees (project-original, CC0).

    python3 tools/textures/build_foliage.py public/textures/foliage

leaves.png  1024x1024 RGBA atlas (alpha = leaf cut-out):
    top-left  512x512  cluster of small paired leaflets (rain tree / จามจุรี type)
    top-right 512x512  cluster of larger simple leaves (mango / ประดู่ / หูกวาง type)
    bottom    1024x512 one pinnate palm frond, rachis along +x (base at x=0)
bark.png / bark_n.png  512x1024 bark colour + tangent-space normal map (from a height field)
"""
import math
import os
import random
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

out = sys.argv[1] if len(sys.argv) > 1 else 'public/textures/foliage'
os.makedirs(out, exist_ok=True)
R = random.Random(11)
S = 2  # supersampling


def leaf_poly(cx, cy, length, width, ang, tip=0.5):
    """lanceolate leaf outline as a polygon"""
    pts = []
    for k in range(25):
        t = k / 24
        w = width * math.sin(math.pi * t) ** (0.8 + tip)
        pts.append((t * length, w))
    for k in range(24, -1, -1):
        t = k / 24
        w = width * math.sin(math.pi * t) ** (0.8 + tip)
        pts.append((t * length, -w))
    ca, sa = math.cos(ang), math.sin(ang)
    return [(cx + x * ca - y * sa, cy + x * sa + y * ca) for x, y in pts]


def green(base, j=0.12):
    f = 1 + R.uniform(-j, j)
    h = R.uniform(-0.04, 0.04)
    return tuple(int(max(0, min(255, c * f + h * 255 * (i == 0)))) for i, c in enumerate(base)) + (255,)


def draw_leaf(d, cx, cy, L, W, ang, base, vein=True, tip=0.5):
    col = green(base)
    d.polygon(leaf_poly(cx, cy, L, W, ang, tip), fill=col)
    # lighter side towards the light (+y up in image = top), darker midrib
    if vein:
        ca, sa = math.cos(ang), math.sin(ang)
        d.line([(cx, cy), (cx + L * 0.95 * ca, cy + L * 0.95 * sa)], fill=tuple(int(c * 0.78) for c in col[:3]) + (255,), width=max(1, int(W * 0.12)))


def cluster(size, base, leaf_len, leaf_w, n_twigs, leaves_per, paired, seed):
    rr = random.Random(seed)
    im = Image.new('RGBA', (size * S, size * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    c = size * S / 2
    twig = (92, 74, 52, 255)
    for t in range(n_twigs):
        a = rr.uniform(0, 2 * math.pi)
        L = rr.uniform(0.3, 0.42) * size * S
        x0, y0 = c + rr.uniform(-0.06, 0.06) * size * S, c + rr.uniform(-0.06, 0.06) * size * S
        x1, y1 = x0 + math.cos(a) * L, y0 + math.sin(a) * L
        d.line([(x0, y0), (x1, y1)], fill=twig, width=2 * S)
        for k in range(leaves_per):
            f = (k + 1) / (leaves_per + 1)
            px, py = x0 + (x1 - x0) * f, y0 + (y1 - y0) * f
            ll = leaf_len * S * (0.75 + 0.5 * (1 - abs(f - 0.6))) * rr.uniform(0.85, 1.1)
            sides = (1, -1) if paired else ((1,) if k % 2 else (-1,))
            for s in sides:
                draw_leaf(d, px, py, ll, leaf_w * S * rr.uniform(0.85, 1.15), a + s * rr.uniform(0.7, 1.1), base)
        draw_leaf(d, x1, y1, leaf_len * S * 1.1, leaf_w * S, a + rr.uniform(-0.2, 0.2), base)
    return im.resize((size, size), Image.LANCZOS)


def frond(w, h, base):
    im = Image.new('RGBA', (w * S, h * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    cy = h * S / 2
    rach = (150, 140, 70, 255)
    d.line([(0, cy), (w * S, cy)], fill=rach, width=5 * S)
    n = 46
    for k in range(n):
        f = (k + 0.5) / n
        x = f * w * S * 0.97
        L = (0.12 + 0.78 * math.sin(math.pi * min(1, f * 1.15)) ** 0.7) * h * S * 0.47
        for s in (1, -1):
            a = s * (math.pi / 2 - 0.55 - 0.25 * f) + 0.0
            # leaflets droop: drawn as long narrow leaves angled towards the tip
            draw_leaf(d, x, cy, L, 6 * S * (1 - 0.4 * f), a if s > 0 else a, base, vein=False, tip=0.1)
    return im.resize((w, h), Image.LANCZOS)


atlas = Image.new('RGBA', (1024, 1024), (0, 0, 0, 0))
atlas.paste(cluster(512, (70, 118, 46), 30, 7, 17, 9, True, 1), (0, 0))          # rain tree: many small paired leaflets
atlas.paste(cluster(512, (58, 104, 42), 70, 21, 12, 5, False, 2), (512, 0))      # larger simple leaves
atlas.paste(frond(1024, 512, (84, 128, 52)), (0, 512))
# bleed colour into transparent pixels (avoids dark fringes with mipmaps), keep alpha
a = np.array(atlas).astype(np.float32)
alpha = a[..., 3:4] / 255
rgb = a[..., :3]
blur = np.array(Image.fromarray(np.uint8(rgb * alpha)).filter(ImageFilter.GaussianBlur(6))).astype(np.float32)
wts = np.array(Image.fromarray(np.uint8(alpha[..., 0] * 255)).filter(ImageFilter.GaussianBlur(6))).astype(np.float32)[..., None] / 255
fill = np.where(wts > 1e-3, blur / np.maximum(wts, 1e-3), np.array([70, 110, 45], np.float32))
rgb = np.where(alpha > 0.5, rgb, fill)
Image.fromarray(np.uint8(np.concatenate([np.clip(rgb, 0, 255), a[..., 3:4]], -1))).save(f'{out}/leaves.png', optimize=True)

# bark: vertical fissures + noise height field → colour and normal
W, H = 512, 1024
rng = np.random.default_rng(5)
def vnoise(sx, sy, oct_=4):
    acc = np.zeros((H, W), np.float32); amp = 1.0
    for o in range(oct_):
        gx, gy = sx * 2 ** o, sy * 2 ** o
        g = rng.random((gy + 1, gx + 1)).astype(np.float32); g[:, -1] = g[:, 0]; g[-1, :] = g[0, :]
        ys = np.linspace(0, gy, H, endpoint=False); xs = np.linspace(0, gx, W, endpoint=False)
        y0 = ys.astype(int); x0 = xs.astype(int); fy = (ys - y0)[:, None]; fx = (xs - x0)[None, :]
        fy = fy * fy * (3 - 2 * fy); fx = fx * fx * (3 - 2 * fx)
        v = (g[y0][:, x0] * (1 - fx) + g[y0][:, x0 + 1] * fx) * (1 - fy) + (g[y0 + 1][:, x0] * (1 - fx) + g[y0 + 1][:, x0 + 1] * fx) * fy
        acc += v * amp; amp *= 0.5
    return acc / acc.max()
fiss = vnoise(14, 3, 3)                  # elongated vertical plates
fine = vnoise(40, 60, 3)
h = np.clip(0.75 * fiss + 0.25 * fine, 0, 1)
h = h ** 1.4
base = np.array([128, 108, 88], np.float32)
col = base[None, None, :] * (0.55 + 0.7 * h[..., None]) + (fine[..., None] - 0.5) * 18
col = col * (1 + 0.15 * (vnoise(3, 6, 2)[..., None] - 0.5))           # lichen/grey patches
Image.fromarray(np.uint8(np.clip(col, 0, 255))).save(f'{out}/bark.png', optimize=True)
dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 3.0
dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 3.0
n = np.stack([-dx, dy, np.ones_like(h)], -1); n /= np.linalg.norm(n, axis=-1, keepdims=True)
Image.fromarray(np.uint8((n * 0.5 + 0.5) * 255)).save(f'{out}/bark_n.png', optimize=True)
print('ok', out)

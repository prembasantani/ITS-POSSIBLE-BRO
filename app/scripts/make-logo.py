from PIL import Image, ImageDraw, ImageFilter
import math

S = 1024  # master size, downscaled for each density

def gradient(size, c1, c2):
    img = Image.new('RGB', (size, size))
    px = img.load()
    for y in range(size):
        for x in range(size):
            t = (x * 0.45 + y * 0.55) / size  # diagonal, top-left -> bottom-right
            px[x, y] = tuple(int(c1[i] + (c2[i] - c1[i]) * t) for i in range(3))
    return img

def master():
    bg = gradient(S, (37, 52, 140), (124, 58, 237)).convert('RGBA')
    d = ImageDraw.Draw(bg, 'RGBA')
    # soft glow behind the summit
    glow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((640, 90, 980, 430), fill=(255, 214, 102, 110))
    bg = Image.alpha_composite(bg, glow.filter(ImageFilter.GaussianBlur(70)))
    d = ImageDraw.Draw(bg, 'RGBA')
    # three rising steps: translucent white, composited so the alpha is real
    layer = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer)
    bars = [(250, 660, 360, 800), (410, 580, 520, 800), (570, 500, 680, 800)]
    for i, (x0, y0, x1, y1) in enumerate(bars):
        ld.rounded_rectangle((x0, y0, x1, y1), radius=26, fill=(255, 255, 255, 60 + i * 35))
    bg = Image.alpha_composite(bg, layer)
    # the climb: rounded upward path; the line stops at the arrowhead base so they meet cleanly
    layer = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer)
    tip = (790, 250)
    prev = (560, 470)
    ang = math.atan2(tip[1] - prev[1], tip[0] - prev[0])
    L, W = 150, 95
    base = (tip[0] - math.cos(ang) * L, tip[1] - math.sin(ang) * L)
    pts = [(220, 560), (400, 430), (520, 480), base]
    ld.line(pts, fill=(255, 255, 255, 255), width=58, joint='curve')
    for (x, y) in pts:
        ld.ellipse((x - 29, y - 29, x + 29, y + 29), fill=(255, 255, 255, 255))
    left = (base[0] + math.sin(ang) * W, base[1] - math.cos(ang) * W)
    right = (base[0] - math.sin(ang) * W, base[1] + math.cos(ang) * W)
    ld.polygon([tip, left, right], fill=(255, 255, 255, 255))
    # draw at 2x-like smoothness: slight blur then sharpen edges via alpha threshold is overkill; keep crisp
    bg = Image.alpha_composite(bg, layer)
    d = ImageDraw.Draw(bg, 'RGBA')
    # summit star dot
    d.ellipse((820, 150, 900, 230), fill=(255, 214, 102, 255))
    return bg

def square(img):
    m = Image.new('L', (S, S), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, S - 1, S - 1), radius=230, fill=255)
    out = Image.new('RGBA', (S, S), (0, 0, 0, 0)); out.paste(img, (0, 0), m); return out

def round_(img):
    m = Image.new('L', (S, S), 0)
    ImageDraw.Draw(m).ellipse((0, 0, S - 1, S - 1), fill=255)
    out = Image.new('RGBA', (S, S), (0, 0, 0, 0)); out.paste(img, (0, 0), m); return out

base = master()
base.save('master.png')
sq, rd = square(base), round_(base)
sq.save('preview-square.png'); rd.save('preview-round.png')
res = "/home/prem/Documents/it's possible/app/android/app/src/main/res"
for folder, px in {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}.items():
    sq.resize((px, px), Image.LANCZOS).save(f'{res}/mipmap-{folder}/ic_launcher.png', optimize=True)
    rd.resize((px, px), Image.LANCZOS).save(f'{res}/mipmap-{folder}/ic_launcher_round.png', optimize=True)
# a small in-repo copy for the README
import os
os.makedirs("/home/prem/Documents/it's possible/docs/assets", exist_ok=True)
sq.resize((256, 256), Image.LANCZOS).save("/home/prem/Documents/it's possible/docs/assets/logo.png", optimize=True)
print('ok')

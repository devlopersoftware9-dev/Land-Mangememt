"""Draws the launcher icon: plots on a map with a pin. Run only when the icon changes."""
import os, sys
from PIL import Image, ImageDraw
res = sys.argv[1]
S = 1080
def art():
    im = Image.new('RGBA', (S, S)); d = ImageDraw.Draw(im)
    # the inner 66% of an adaptive icon is always visible
    x0, y0, w, h, g = 270, 330, 162, 190, 22
    for r in range(2):
        for c in range(3):
            x, y = x0 + c * (w + g), y0 + r * (h + g) + 60
            d.rounded_rectangle([x, y, x + w, y + h], 18, fill=(255, 255, 255, 255) if (r + c) % 2 else (153, 230, 219, 255))
    d.polygon([(425, 480), (655, 480), (540, 690)], fill='#F59E0B')
    d.ellipse([405, 285, 675, 555], fill='#F59E0B')
    d.ellipse([485, 365, 595, 475], fill='white')
    return im
fg = art()
fg.resize((432, 432), Image.LANCZOS).save(f'{res}/drawable-nodpi/ic_foreground.png')
bg = Image.new('RGBA', (S, S)); ImageDraw.Draw(bg).rounded_rectangle([150, 150, 930, 930], 170, fill='#0F766E')
bg.alpha_composite(fg)
for n, px in dict(mdpi=48, hdpi=72, xhdpi=96, xxhdpi=144, xxxhdpi=192).items():
    os.makedirs(f'{res}/mipmap-{n}', exist_ok=True)
    bg.crop((130, 130, 950, 950)).resize((px, px), Image.LANCZOS).save(f'{res}/mipmap-{n}/ic_launcher.png')

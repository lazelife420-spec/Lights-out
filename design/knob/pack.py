# Turns the rendered layers into the app's WebP files. python pack.py <renders> <assets dir> [preview.png]
import sys, numpy as np
from PIL import Image
src, dst = sys.argv[1:3]
L = {n: Image.open(f'{src}/{n}.png').convert('RGBA') for n in ('base', 'knob', 'sheen')}
W = L['base'].width
y, x = np.mgrid[0:W, 0:W]; u = (x - W / 2) / W * 250; v = (W / 2 - y) / W * 250; r = np.hypot(u, v)
# sheen: the key light's highlights as warm white with alpha, plus a soft shade on the side away from it
a = np.asarray(L['sheen']).astype(float) / 255; lum = a[..., :3].max(-1) * a[..., 3]
hi = np.clip(lum * 0.85, 0, .8); side = np.clip((u * .59 - v * .81) / 100, 0, 1) * .42 * a[..., 3]
alpha = hi + side * (1 - hi); rgb = np.where(lum[..., None] > 1e-4, a[..., :3] / np.maximum(a[..., :3].max(-1, keepdims=True), 1e-4), 0) * (hi / np.maximum(alpha, 1e-4))[..., None]
L['sheen'] = Image.fromarray((np.dstack([np.clip(rgb, 0, 1), alpha]) * 255).round().astype('uint8'), 'RGBA')
# base: add the shadow the whole instrument drops on the panel
d = np.hypot(u - 4, v + 11); sh = np.clip(1 - (d - 92) / 30, 0, 1) ** 2 * .78
b = np.asarray(L['base']).astype(float) / 255; ba = b[..., 3]; na = ba + sh * (1 - ba)
L['base'] = Image.fromarray((np.dstack([b[..., :3] * (ba / np.maximum(na, 1e-4))[..., None], na]) * 255).round().astype('uint8'), 'RGBA')
for n, im in L.items(): im.save(f'{dst}/knob-{n}.webp', quality=88, method=6)
if len(sys.argv) > 3:
    p = Image.new('RGBA', (W, W), '#0b0d14')
    for n in ('base', 'knob', 'sheen'): p = Image.alpha_composite(p, L[n])
    p.save(sys.argv[3])

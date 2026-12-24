"""Кляксы-кнопки афиши: python3 make_paint.py <папка>. Форма, объём и блики считаются, у каждой кляксы свои цвет и зерно.
b0…b7 — обычная кнопка (134×44 и поля 20/15), w0…w3 — широкая (358×52, поля те же)."""
import sys, numpy as np, cv2
OUT = sys.argv[1]; S = 6; FIN = 3; MX, MY = 20, 15
COL = ['E3202B', '1F55E0', 'FFC917', 'D61C86', '0E8241', 'FF7A1A', '14BDC4', '7434DB']  # красный, синий, жёлтый, малиновый, зелёный, оранжевый, бирюзовый, фиолетовый

def noise(rng, h, w, cell, n=1):
    g = rng.standard_normal((max(4, int(h / cell) + 4), max(4, int(w / cell) + 4))).astype(np.float32)
    big = cv2.resize(g, None, fx=cell, fy=cell, interpolation=cv2.INTER_CUBIC)
    return big[int(cell):int(cell) + h, int(cell):int(cell) + w] if big.shape[0] >= h + int(cell) else cv2.resize(big, (w, h))

def cone(X, Y, ax, ay, ra, bx, by, rb):  # сужающаяся «ножка» брызги
    dx, dy = bx - ax, by - ay; t = np.clip(((X - ax) * dx + (Y - ay) * dy) / (dx * dx + dy * dy + 1e-6), 0, 1)
    return np.hypot(X - ax - t * dx, Y - ay - t * dy) - (ra + (rb - ra) * t ** .7)

def blob(seed, bw, bh, color):
    rng = np.random.default_rng(seed); W, H = bw + 2 * MX, bh + 2 * MY
    Y, X = np.mgrid[0:H * S, 0:W * S].astype(np.float32) / S
    cx, cy = W / 2, H / 2; r = bh / 2; hx = bw / 2 - r
    d = np.hypot(np.maximum(np.abs(X - cx) - hx - 3, 0), Y - cy) - (r - 5)              # сердцевина под надписью
    parts = [d]; drops = []; lobes = []
    n = max(4, int(bw / 27)); xs = np.linspace(cx - bw / 2 + 13, cx + bw / 2 - 13, n) + rng.normal(0, 4, n)
    for x in xs:                                                                         # неровное тело из нескольких пятен
        a, b, oy = rng.uniform(13, 24), rng.uniform(14, 21) * bh / 44, rng.normal(0, 3.2)
        lobes.append((x, cy + oy, a, b)); q = np.hypot((X - x) / a, (Y - cy - oy) / b); parts.append((q - 1) * min(a, b))
    warp = noise(rng, H * S, W * S, 11 * S) * 1.1 + noise(rng, H * S, W * S, 5 * S) * .45
    parts = [q + warp for q in parts]
    want = int(rng.integers(4, 7) + bw / 45); used = []
    for _ in range(400):                                                                 # языки и брызги: где густо, где пусто
        if len(used) >= want: break
        end = rng.random() < .42 if bw < 200 else rng.random() < .2
        a = rng.normal(0, .75) + (0 if rng.random() < .5 else np.pi) if end else rng.choice([-1, 1]) * np.pi / 2 + rng.normal(0, .5)
        nx, ny = np.cos(a), np.sin(a); l = lobes[0 if nx < 0 else -1] if end else lobes[rng.integers(0, n)]
        e = 1 / np.hypot(nx / l[2], ny / l[3]); x, y = l[0] + nx * e, l[1] + ny * e
        if any(np.hypot(x - ux, y - uy) < ug for ux, uy, ug in used): continue
        used.append((x, y, rng.choice([7, 12, 20])))
        room = min((W - 5 - x) / nx if nx > .05 else (x - 5) / -nx if nx < -.05 else 99, (H - 5 - y) / ny if ny > .05 else (y - 5) / -ny if ny < -.05 else 99)
        if room < 3: continue
        L = min(rng.choice([2.5, 5, 9, 15], p=[.3, .3, .25, .15]) * rng.uniform(.8, 1.3), room)
        base = rng.uniform(2.2, 7.5); tip = rng.uniform(.7, 1.3) + max(0, 2.2 - L * .15) * rng.random()
        bend = rng.normal(0, .22); mx, my = x + nx * L * .5, y + ny * L * .5; ex, ey = mx + (nx - ny * bend) * L * .5, my + (ny + nx * bend) * L * .5
        neck = (base * .35 + tip * .5) * .6
        parts += [cone(X, Y, x - nx * 6, y - ny * 6, base, mx, my, neck), cone(X, Y, mx, my, neck, ex, ey, tip * .75), np.hypot(X - ex, Y - ey) - tip]
        t = L
        for _ in range(rng.integers(0, 4)):                                              # капли, сорвавшиеся с языка
            t += rng.uniform(2.2, 6); s = min(1.7, .35 + rng.exponential(.5)); w = rng.normal(0, .16)
            if t + s + .5 > room: break
            qx, qy = x + (nx - ny * w) * t, y + (ny + nx * w) * t; st = rng.uniform(1, 1.7)
            du, dv = (X - qx) * nx + (Y - qy) * ny, -(X - qx) * ny + (Y - qy) * nx; drops.append((np.hypot(du / st, dv) - s))
    k = 1.5; f = -k * np.log(sum(np.exp(-np.clip(p, -40, 40) / k) for p in parts))
    for q in drops: f = np.minimum(f, q)
    f = np.maximum(f, 2.6 - np.minimum(np.minimum(X, W - X), np.minimum(Y, H - Y)))  # край картинки всегда пустой
    m = np.clip(.5 - f * S, 0, 1)
    dist = cv2.distanceTransform((f < 0).astype(np.uint8), cv2.DIST_L2, 5) / S
    R = 6.5; t = np.clip(dist / R, 0, 1); h = R * .62 * np.sqrt(np.clip(1 - (1 - t) ** 2, 0, 1))  # выпуклый край, ровная середина
    h = cv2.GaussianBlur(h, (0, 0), .75 * S)
    h += (noise(rng, H * S, W * S, 13 * S) * .32 + noise(rng, H * S, W * S, 24 * S) * .5) * t
    gx, gy = cv2.Sobel(h, cv2.CV_32F, 1, 0, ksize=3) * S / 8, cv2.Sobel(h, cv2.CV_32F, 0, 1, ksize=3) * S / 8
    nz = 1 / np.sqrt(gx * gx + gy * gy + 1); nx, ny = -gx * nz, -gy * nz
    rx, ry, rz = 2 * nz * nx, 2 * nz * ny, 2 * nz * nz - 1                               # отражение взгляда
    ss = lambda a, b, v: np.clip((v - a) / (b - a), 0, 1) ** 2 * (3 - 2 * np.clip((v - a) / (b - a), 0, 1))
    u, v = rx * .8 - ry * .6, -(rx * .6 + ry * .8)
    win = ss(.52, .66, -ry * .85 - rx * .5) * (1 - ss(.9, .98, -ry * .85 - rx * .5)) * (1 - ss(.35, .5, np.abs(rx * .85 - ry * .5))) # окно сверху слева
    low = ss(.55, .95, ry * .9 + rx * .3) * .20                                         # слабый отсвет снизу
    dif = np.clip(nx * -.42 + ny * -.62 + nz * .66, 0, 1)
    c = np.array([int(color[i:i + 2], 16) for i in (0, 2, 4)], np.float32) / 255; lin = c ** 2.2
    shade = .50 + .76 * dif; edge = 1 - ss(0, 2.2, dist)
    rgb = lin[None, None] * shade[..., None]
    rgb = rgb * (1 - .30 * edge[..., None]) ; rgb = rgb + low[..., None] * (.4 + .6 * lin); rgb = rgb * (1 - win[..., None] * .93) + win[..., None] * .93
    sh = cv2.GaussianBlur(np.roll(m, (int(1.3 * S), int(.7 * S)), (0, 1)), (0, 0), 1.1 * S) * .30  # тень на бумаге
    a = m + sh * (1 - m); out = np.clip(rgb, 0, 1) ** (1 / 2.2) * m[..., None] / np.maximum(a, 1e-4)[..., None]
    im = np.dstack([out[..., ::-1] * a[..., None], a]); im = cv2.resize(im, (W * FIN, H * FIN), interpolation=cv2.INTER_AREA)
    al = im[..., 3:4]; im[..., :3] /= np.maximum(al, 1e-4)
    return (np.clip(im, 0, 1) * 255 + .5).astype(np.uint8)

SEED = [3, 11, 24, 37, 41, 58, 66, 72]
for i, c in enumerate(COL): cv2.imwrite(f'{OUT}/b{i}.webp', blob(SEED[i], 134, 44, c), [cv2.IMWRITE_WEBP_QUALITY, 88])
for i in range(4): cv2.imwrite(f'{OUT}/w{i}.webp', blob(100 + i, 358, 52, COL[i]), [cv2.IMWRITE_WEBP_QUALITY, 88])

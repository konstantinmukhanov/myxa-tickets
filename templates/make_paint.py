"""Мазки-кнопки афиши: python3 make_paint.py <папка>. Красная краска сухой кистью по бумаге, оба конца рваные, под надписью плотно.
b0…b7 — обычная кнопка (мазок 120×32 и поля 36/16), w0…w3 — длинная, в форме брони (200×38); на странице мазок растягивается по надписи. У каждого мазка своя форма и свой небольшой наклон."""
import sys, numpy as np, cv2
S = 6; FIN = 3; MX, MY = 36, 16
TILT = [-3.6, 2.2, -1.4, 3.4, -2.6, 1.2, -4.2, 2.8]; WIDE = [-2.0, 1.6, -1.2, 2.2]  # градусы; минус — правый конец выше
RED = np.array([.83, .075, .105], np.float32)
sm=lambda a,b,v:(lambda t:t*t*(3-2*t))(np.clip((v-a)/(b-a),0,1))
def nz(rng,h,w,ch,cw):
    g=rng.standard_normal((int(h/ch)+4,int(w/cw)+4)).astype(np.float32)
    M=np.float32([[cw,0,-cw*rng.uniform(1,2)],[0,ch,-ch*rng.uniform(1,2)]]); return cv2.warpAffine(g,M,(w,h),flags=cv2.INTER_CUBIC,borderMode=cv2.BORDER_REFLECT)
def lay(rng,W,H,x0,x1,yc,hw,curve=0,wave=0,tilt=0,dry=.3,rs=5,re=14,taper=(0,0),load=1.0,rev=False,paper=None,streak=1.0,late=.35,both=None):
    """один мазок: густота краски и рисунок щетины"""
    h,w=H*S,W*S; Y,X=np.mgrid[0:h,0:w].astype(np.float32)/S
    if rev: X=W-X; x0,x1=W-x1,W-x0; tilt=-tilt
    u=(X-x0)/(x1-x0); uc=np.clip(u,0,1)
    cy=yc+tilt*(uc-.5)+curve*(4*uc*(1-uc)-.5)+wave*np.sin(uc*np.pi*2.2+rng.uniform(0,1))
    wd=hw*(1-taper[0]*(1-uc.clip(0,.3)/.3)**2.2)*(1-taper[1]*((uc-.35).clip(0,1)/.65)**2.6); wd=wd+nz(rng,h,w,H*S*2,34*S)*.9
    t=(Y-cy)/wd
    # координаты вдоль щетины → рисунок полос тянется за мазком
    ti=((t*.5+.5)*400+60).astype(np.float32); ui=(X*S).astype(np.float32)
    def br(ct,cl):
        n=nz(rng,520,w,ct,cl*S); return cv2.remap(n,ui,ti,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REFLECT)
    k=400/(2*hw)
    fine,mid,big=br(.75*k,90),br(2.2*k,130),br(5*k,200)
    e0=br(.9*k,900)*.6+br(3*k,900)*.8; e1=br(.8*k,900)*.7+br(2.6*k,900)*.9
    ed=np.minimum((X-x0-e0*rs*.5)/(2.2 if both is None else 2.2+rs*.18),(x1-X-e1*re*.5)/(2.2+re*.18))             # рваные концы
    side=(1-np.abs(t))*wd/1.3+mid*.35+fine*.3
    end=sm(late,1.04,u) if both is None else np.maximum(sm(late,1.04,u),sm(both,1.04,1-u))
    fade=dry*(end*1.9+.12)
    D=load+.75-fade+streak*(fine*.34+mid*.30+big*.16)*(.35+fade)+paper*(.16+.36*fade)
    D=np.minimum(D,np.minimum(ed,side)+.4)
    return D.astype(np.float32),(fine*.5+mid*.6+big*.3).astype(np.float32)
def render(bw, bh, seed, deg, dry_from):
    rng = np.random.default_rng(seed); W, H = bw + 2 * MX, bh + 2 * MY; h, w = H * S, W * S
    R = lambda a, b: float(rng.uniform(a, b))
    paper = nz(rng, h, w, 1.0 * S, 1.0 * S) * .6 + nz(rng, h, w, 2.3 * S, 2.3 * S) * .55
    g = 14; x0, x1 = MX - g, W - MX + g; k = min(1, bh / 44)
    D, st = lay(rng, W, H, x0, x1, H / 2, bh / 2 + 2 + R(0, 2), curve=R(-1.5, 1.5), tilt=float(np.tan(np.radians(deg)) * (x1 - x0)),
                dry=.66, rs=15 * k, re=15 * k, streak=1.35, load=1.2, late=R(*dry_from), both=R(*dry_from), paper=paper)
    a = sm(.18, .62, D)
    hgt = cv2.GaussianBlur(st * .42 + np.clip(D, 0, 1.2) * .9, (0, 0), .33 * S)
    gy, gx = cv2.Sobel(hgt, cv2.CV_32F, 0, 1, ksize=3) * S / 8, cv2.Sobel(hgt, cv2.CV_32F, 1, 0, ksize=3) * S / 8
    lum = 1 + np.clip(gy * .30 + gx * .12, -.24, .20) + st * .030 + paper * .012                       # бороздки от щетины
    c = RED[None, None] * lum[..., None] + np.clip(lum - 1.06, 0, 1)[..., None] * .25
    im = np.dstack([c[..., ::-1] * a[..., None], a]).astype(np.float32); im = cv2.resize(im, (W * FIN, H * FIN), interpolation=cv2.INTER_AREA)
    im[..., :3] /= np.maximum(im[..., 3:], 1e-4)
    return (np.clip(im, 0, 1) * 255 + .5).astype(np.uint8)

if __name__ == '__main__':
    q = [cv2.IMWRITE_WEBP_QUALITY, 86]
    for i, d in enumerate(TILT): cv2.imwrite(f'{sys.argv[1]}/b{i}.webp', render(120, 32, 201 + i, d, (.80, .86)), q)
    for i, d in enumerate(WIDE): cv2.imwrite(f'{sys.argv[1]}/w{i}.webp', render(200, 38, 301 + i, d, (.82, .87)), q)

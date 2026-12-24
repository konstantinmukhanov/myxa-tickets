"""Макет билета для Telegram: вертикальная картинка 1080 × 1350, одна на билет.

Использование: python3 make_tg_template.py <картинка спектакля.jpg> <цвет акцента RRGGBB> <выход.pptx> [dark] [размер названия, px] [bg=RRGGBB]
dark — картинка тёмная, надписи на ней светлые. bg — фон под QR (по умолчанию кремовый); на белом у QR тонкая рамка.
Картинка — горизонтальная, размером с билет; она занимает верх. Ниже — QR и данные показа.
Метки для бота: {{QR}} (фигура, которую бот заменит на QR), {{СПЕКТАКЛЬ}}, {{ДАТА}}, {{ВРЕМЯ}},
{{БИЛЕТ}}, {{КОД}}, {{АДРЕС}}. Файл загружается на Диск с преобразованием в Google Презентацию.
"""
import sys
from PIL import Image
from pptx import Presentation
from pptx.util import Emu, Pt
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR

art, accent, out = sys.argv[1], RGBColor.from_string(sys.argv[2]), sys.argv[3]
dark = 'dark' in sys.argv[4:]
title_px = next((int(a) for a in sys.argv[4:] if a.isdigit()), 52)
page = next((a[3:] for a in sys.argv[4:] if a.startswith('bg=')), 'FBF3E8').upper()

PX = 6350  # EMU в одном пикселе при ширине 1080 px = 7,5 дюйма
W, H = 1080, 1350
prs = Presentation()
prs.slide_width, prs.slide_height = Emu(W * PX), Emu(H * PX)
slide = prs.slides.add_slide(prs.slide_layouts[6])

CREAM = RGBColor(0xFB, 0xF3, 0xE8)
INK = RGBColor(0x3B, 0x2A, 0x1E)
GREY = RGBColor(0x7A, 0x6A, 0x5C)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)


def px(v):
    return Emu(int(v * PX))


def rect(x, y, w, h, color, shape=MSO_SHAPE.RECTANGLE):
    s = slide.shapes.add_shape(shape, px(x), px(y), px(w), px(h))
    s.fill.solid()
    s.fill.fore_color.rgb = color
    s.line.fill.background()
    s.shadow.inherit = False
    return s


def text(x, y, w, h, s, size_px, bold=False, color=INK, align=PP_ALIGN.CENTER, font='Arial'):
    tb = slide.shapes.add_textbox(px(x), px(y), px(w), px(h))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
    tf.vertical_anchor = MSO_ANCHOR.MIDDLE
    p = tf.paragraphs[0]
    p.alignment = align
    r = p.add_run()
    r.text = s
    r.font.size = Pt(size_px / 2)  # 2 px в пункте
    r.font.bold = bold
    r.font.color.rgb = color
    r.font.name = font
    return tb


# фон
rect(0, 0, W, H, RGBColor.from_string(page))

# картинка спектакля сверху во всю ширину
iw, ih = Image.open(art).size
art_h = round(W * ih / iw)
slide.shapes.add_picture(art, px(0), px(0), px(W), px(art_h))

# название поверх свободной части картинки (справа)
text(560, 150, 480, 40, 'Studio MYXA', 26, color=RGBColor(0xC9, 0xBB, 0xAA) if dark else GREY)
text(540, 195, 520, 150, '{{СПЕКТАКЛЬ}}', title_px, bold=True, color=CREAM if dark else INK)
text(540, 350, 520, 50, '{{ДАТА}} · {{ВРЕМЯ}}', 36, bold=True, color=RGBColor(0xF0, 0xB8, 0x74) if dark else accent)

# QR на белой подложке
qr_box = 560
qx, qy = (W - qr_box) // 2, art_h + 40
frame = rect(qx, qy, qr_box, qr_box, WHITE, MSO_SHAPE.ROUNDED_RECTANGLE)
frame.adjustments[0] = 0.04
if page == 'FFFFFF':
    frame.line.color.rgb = RGBColor(0xD9, 0xD9, 0xD9)
    frame.line.width = Pt(1)
qr_size = 500
q = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, px((W - qr_size) // 2), px(qy + (qr_box - qr_size) // 2), px(qr_size), px(qr_size))
q.fill.solid()
q.fill.fore_color.rgb = RGBColor(0xEE, 0xEE, 0xEE)
q.line.fill.background()
q.shadow.inherit = False
q.text_frame.text = '{{QR}}'
q.text_frame.paragraphs[0].alignment = PP_ALIGN.CENTER
q.text_frame.paragraphs[0].runs[0].font.size = Pt(14)
q.text_frame.paragraphs[0].runs[0].font.color.rgb = GREY

y = qy + qr_box + 18
text(60, y, W - 120, 50, '{{КОД}}', 40, bold=True, color=INK, font='Courier New')
text(60, y + 56, W - 120, 44, '{{БИЛЕТ}}', 32, bold=True, color=accent)
text(60, y + 108, W - 120, 40, '{{АДРЕС}}', 24, color=GREY)
text(60, y + 150, W - 120, 36, 'Покажите этот QR на входе', 22, color=GREY)

prs.save(out)
print('ok', out, 'art height', art_h, 'bottom', y + 186)

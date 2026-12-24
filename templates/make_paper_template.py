"""Макет бумажных билетов: лист A4, 6 вертикальных билетов 66 × 143 мм (3 × 2), картинка сверху.

Использование: python3 make_paper_template.py <картинка 66:50.jpg> <цвет акцента RRGGBB> <выход.pptx> [размер названия, пт] [bg=RRGGBB]
Метки для бота: {{QR_n}} (фигура 42 × 42 мм), {{КОД_n}}, {{СПЕКТАКЛЬ}}, {{ДАТА}}, {{ВРЕМЯ}}, {{ВОЗРАСТ}}, {{ТИП}}, {{ЦЕНА}}, {{ПЛОЩАДКА}}, {{АДРЕС}}.
Файл загружается на Диск с преобразованием в Google Презентацию; ссылка — в колонку «Макет» листа «Показы».
"""
import sys
from pptx import Presentation
from pptx.util import Mm, Pt
from pptx.dml.color import RGBColor
from pptx.enum.dml import MSO_LINE_DASH_STYLE
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR

art, accent, out = sys.argv[1], RGBColor.from_string(sys.argv[2]), sys.argv[3]
title_pt = next((int(a) for a in sys.argv[4:] if a.isdigit()), 15)
page = next((a[3:] for a in sys.argv[4:] if a.startswith('bg=')), 'FFFFFF').upper()

W, H, MX, MY = 66, 143, 6, 5.5
ART, Q = 50, 42
INK, GREY, WHITE = RGBColor(0x2B, 0x22, 0x1C), RGBColor(0x5F, 0x55, 0x4C), RGBColor(0xFF, 0xFF, 0xFF)
prs = Presentation()
prs.slide_width, prs.slide_height = Mm(210), Mm(297)
slide = prs.slides.add_slide(prs.slide_layouts[6])


def text(x, y, w, h, s, size, bold=False, color=INK, align=PP_ALIGN.CENTER, font='Arial'):
    tb = slide.shapes.add_textbox(Mm(x), Mm(y), Mm(w), Mm(h))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
    tf.vertical_anchor = MSO_ANCHOR.MIDDLE
    for k, line in enumerate(s.split('\n')):
        p = tf.paragraphs[0] if not k else tf.add_paragraph()
        p.alignment = align
        r = p.add_run()
        r.text = line
        r.font.size, r.font.bold, r.font.color.rgb, r.font.name = Pt(size), bold, color, font


def rect(x, y, w, h, color):
    s = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Mm(x), Mm(y), Mm(w), Mm(h))
    s.shadow.inherit = False
    s.line.fill.background()
    if color is None:
        s.fill.background()
    else:
        s.fill.solid()
        s.fill.fore_color.rgb = color
    return s


for i in range(6):
    x, y, n = MX + i % 3 * W, MY + i // 3 * H, i + 1
    if page != 'FFFFFF':
        rect(x, y, W, H, RGBColor.from_string(page))
    slide.shapes.add_picture(art, Mm(x), Mm(y), Mm(W), Mm(ART))
    text(x + 4, y + 51.5, 30, 4.5, 'Studio MYXA', 8, color=GREY, align=PP_ALIGN.LEFT)
    text(x + 34, y + 51.5, 28, 4.5, '{{ВОЗРАСТ}}', 9, bold=True, color=accent, align=PP_ALIGN.RIGHT)
    text(x + 2, y + 56, W - 4, 8, '{{СПЕКТАКЛЬ}}', title_pt, bold=True)
    text(x + 3, y + 64, W - 6, 6, '{{ДАТА}} · {{ВРЕМЯ}}', 12, bold=True, color=accent)
    text(x + 3, y + 70, W - 6, 5.5, '{{ТИП}} · {{ЦЕНА}} дин.', 10)
    rect(x + (W - Q) / 2 - 1, y + 76, Q + 2, Q + 2, WHITE)
    # место под QR: фигура с меткой, бот заменит её картинкой того же размера
    qr = rect(x + (W - Q) / 2, y + 77, Q, Q, RGBColor(0xF0, 0xF0, 0xF0))
    p = qr.text_frame.paragraphs[0]
    p.alignment = PP_ALIGN.CENTER
    r = p.add_run()
    r.text = '{{QR_%d}}' % n
    r.font.size, r.font.color.rgb = Pt(9), GREY
    text(x + 4, y + 120.5, W - 8, 6, '{{КОД_%d}}' % n, 13, bold=True, font='Courier New')
    text(x + 4, y + 126.5, W - 8, 7, '{{ПЛОЩАДКА}}\n{{АДРЕС}}', 7.5, color=GREY)
    text(x + 4, y + 134, W - 8, 7, 'Билет действителен на один вход\nСохраните до конца спектакля', 7, color=GREY)
    cut = rect(x, y, W, H, None)
    cut.line.color.rgb = RGBColor(0xA8, 0xA8, 0xA8)
    cut.line.width = Pt(0.5)
    cut.line.dash_style = MSO_LINE_DASH_STYLE.DASH

prs.save(out)
print('ok', out)

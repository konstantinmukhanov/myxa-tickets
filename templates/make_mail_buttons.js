// Кнопки писем: мазок краски с надписью → app/mail/*.png (почтовые программы не умеют фон под текстом).
// Запуск: CHROMIUM=/путь node templates/make_mail_buttons.js. Размер в письме — в три раза меньше картинки, он записан в RB_MAIL_BTN («Бронь.gs»).
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const APP = path.join(__dirname, '..', 'app');
const BTN = { my: ['Моя бронь', 6], going: ['Мой билет · отменить', 5], afisha: ['Открыть афишу', 1] };
(async () => {
  const b = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  const p = await b.newPage({ viewport: { width: 420, height: 140 }, deviceScaleFactor: 3 });
  const css = fs.readFileSync(path.join(APP, 'app.css'), 'utf8');
  for (const [name, [text, n]] of Object.entries(BTN)) {
    const img = 'data:image/webp;base64,' + fs.readFileSync(path.join(APP, 'paint', 'b' + n + '.webp')).toString('base64');
    await p.setContent('<style>' + css + 'html,body{background:none!important}body{padding:40px 60px}</style><a class="btn paint blob" style="--blob:url(' + img + ')">' + text + '</a>');
    await p.waitForTimeout(300);
    const r = await p.evaluate(() => { const q = document.querySelector('.btn').getBoundingClientRect(); return { x: q.x, y: q.y, w: q.width, h: q.height }; });
    const over = Math.max(26, r.w * 0.2) - 9; // кисть выступает за кнопку, прозрачный край картинки мазка срезаем
    const clip = { x: Math.round(r.x - over), y: Math.round(r.y - 3), width: Math.round(r.w + 2 * over), height: Math.round(r.h + 6) };
    await p.screenshot({ path: path.join(APP, 'mail', name + '.png'), clip, omitBackground: true });
    console.log(name, clip.width + '×' + clip.height);
  }
  await b.close();
})();

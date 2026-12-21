// Сквозная проверка афиши (book/) и страницы студии (studio/) в Chromium; за API — настоящие Билеты.gs + Бронь.gs.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { install, initData } = require('./gas');

const S = install();
const src = ['Билеты.gs', 'Бронь.gs'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'apps-script', f), 'utf8')).join('\n');
vm.runInThisContext(src, { filename: 'Билеты.gs+Бронь.gs' });
let NOW = Utilities.parseDate('22.12.2026 12:00', 'Europe/Belgrade', 'dd.MM.yyyy HH:mm').getTime();
globalThis.rbNowMs_ = () => NOW;
globalThis.tkToday_ = () => 20261222;
const RB_TOKEN = '222:REMINDER';
Object.assign(S.props, { TK_BOT_TOKEN: '111:TICKETS', BOT_TOKEN: RB_TOKEN, WEBAPP_URL: 'https://script.google.com/macros/s/ABC/exec', TK_SCANNER_URL: 'https://example.github.io/' });
const link = tkSetup();
tkDoPost({ parameter: { tk: 'bot', key: S.props.TK_WEBHOOK_KEY }, postData: { contents: JSON.stringify({ update_id: 5, message: { chat: { id: 111, type: 'private' }, from: { id: 111, first_name: 'Константин' }, text: '/start inv_' + link.split('inv_')[1] } }) } });
const appUrl = rbSetup().replace('https://konstantinmukhanov.github.io/myxa-tickets/', 'https://pages.test/');
const sh = S.sheets['Показы'];
const studio = (code, date, time, cap) => [code, 'Финдус и Рождество', date, time, cap, 2000, 6400, 'Studio MYXA', '', 5100, 'Нови-Сад, Максима Горког 53, кв. 11', '4–8 лет', 3600, 'да', ''];
[studio('F-2812-16', '28.12.2026', '16:00', 26), studio('F-2812-18', '28.12.2026', '18:00', 26), studio('F-3012-16', '30.12.2026', '16:00', 26), studio('F-3012-18', '30.12.2026', '18:00', 26)].forEach((r) => sh.appendRow(r));
// часть мест уже занята: 22 продано на 30.12 18:00
const tk = S.sheets['Билеты'];
for (let i = 0; i < 22; i++) tk.appendRow(['X' + i, 'F-3012-18', 'обычный', 2000, 'продан', 'b', new Date(), new Date(), 'К', '', '', '']);

const ANNA = { id: 901, first_name: 'Анна', last_name: 'Петрова', username: 'anna_p' };

(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const root = path.join(__dirname, '..');
  await ctx.route('https://telegram.org/**', (r) => r.fulfill({ body: '' }));
  await ctx.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ body: '' }));
  await ctx.route('https://script.google.com/**', (r) => {
    const u = new URL(r.request().url());
    const out = tkDoPost({ parameter: { tk: u.searchParams.get('tk') }, postData: { contents: r.request().postData() } });
    r.fulfill({ contentType: 'application/json', body: out ? out.content : 'ok', headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await ctx.route('https://pages.test/**', (r) => {
    const p = new URL(r.request().url()).pathname.replace(/\/$/, '/index.html');
    const file = path.join(root, p);
    const type = p.endsWith('.jpg') ? 'image/jpeg' : 'text/html';
    r.fulfill({ contentType: type, body: fs.readFileSync(file) });
  });
  await page.addInitScript(({ initData }) => {
    const mb = { text: '', shown: false, enabled: true, cb: null };
    window.__mb = mb;
    window.Telegram = { WebApp: {
      initData, initDataUnsafe: {}, ready() {}, expand() {}, close() { window.__closed = true; },
      setHeaderColor() {}, setBackgroundColor() {}, isVersionAtLeast: () => true,
      requestWriteAccess(cb) { window.__asked = (window.__asked || 0) + 1; cb(true); },
      showConfirm(t, cb) { cb(true); }, showAlert(t) { window.__alert = t; },
      HapticFeedback: { notificationOccurred() {} },
      BackButton: { show() {}, hide() {}, onClick() {} },
      MainButton: {
        setParams() {}, setText(t) { mb.text = t; }, show() { mb.shown = true; }, hide() { mb.shown = false; },
        enable() { mb.enabled = true; }, disable() { mb.enabled = false; }, showProgress() {}, hideProgress() {},
        onClick(cb) { mb.cb = cb; },
      },
    } };
  }, { initData: initData(RB_TOKEN, ANNA) });

  const shots = path.join(__dirname, 'shots');
  fs.mkdirSync(shots, { recursive: true });
  const shot = (n) => page.screenshot({ path: path.join(shots, n + '.png'), fullPage: true });
  const check = (cond, msg) => { if (!cond) throw new Error(msg); };

  await page.goto(appUrl);
  await page.waitForSelector('#list:not(.hidden)');
  const list = await page.textContent('#shows');
  check(/пн, 28 декабря · 16:00/.test(list) && /Свободно 4 места из 26/.test(list), 'афиша: ' + list);
  await shot('b1-list');

  await page.click('button[data-book="F-2812-16"]');
  await page.waitForSelector('#form:not(.hidden)');
  check((await page.inputValue('#name')) === 'Анна Петрова', 'имя подставлено');
  check(/@anna_p/.test(await page.textContent('#nick')), 'ник');
  await page.click('button[data-k="3"][data-d="1"]');
  await page.click('button[data-k="1"][data-d="1"]');
  check(await page.isDisabled('button[data-k="4"][data-d="1"]'), '4 + 4 > 6 мест — «+» выключен');
  check((await page.textContent('#tSum')).replace(/\u00a0/g, ' ') === '7 100 дин.', 'сумма');
  check((await page.evaluate(() => window.__mb.text)).replace(/\u00a0/g, ' ') === 'Забронировать · 7 100 дин.', 'главная кнопка');
  await shot('b2-form');
  await page.evaluate(() => window.__mb.cb());
  await page.waitForSelector('#done:not(.hidden)');
  const done = await page.textContent('#dText');
  check(/до ср, 23 декабря в 12:00/.test(done), 'готово: ' + done);
  check(await page.evaluate(() => window.__asked) === 1, 'разрешение писать спрошено');
  await shot('b3-done');
  check(S.sheets['Брони'].rows.slice(1).filter((r) => r && r[0]).length === 1, 'бронь в таблице');

  await page.click('#moreBtn');
  await page.waitForSelector('#mine:not(.hidden)');
  const mine = await page.textContent('#mine');
  check(/Ждёт оплаты до ср, 23 декабря в 12:00/.test(mine), 'мои брони: ' + mine);
  await shot('b4-mine');
  await page.click('button[data-cancel]');
  await page.waitForFunction(() => document.querySelector('#mine').classList.contains('hidden'));
  check(S.sheets['Брони'].rows[1][12] === 'отменена', 'отменена в таблице');

  // показ, где мест меньше, чем просят
  await page.click('button[data-book="F-3012-18"]');
  await page.click('button[data-k="3"][data-d="1"]');
  check(await page.isDisabled('button[data-k="2"][data-d="1"]'), 'свободно 4: после 3 мест «на 2» уже нельзя');
  await page.click('#backBtn');

  // бронь закрыта за сутки
  NOW = Utilities.parseDate('27.12.2026 16:30', 'Europe/Belgrade', 'dd.MM.yyyy HH:mm').getTime();
  delete S.cache.rb_public;
  await page.reload();
  await page.waitForSelector('#list:not(.hidden)');
  check(/Бронь закрыта, билеты на входе/.test(await page.textContent('#shows')), 'закрыто');
  await shot('b5-closed');

  // страница студии для рекламы
  NOW = Utilities.parseDate('22.12.2026 12:00', 'Europe/Belgrade', 'dd.MM.yyyy HH:mm').getTime();
  delete S.cache.rb_public;
  const p2 = await ctx.newPage();
  await p2.goto('https://pages.test/studio/?src=meta');
  await p2.waitForSelector('a.btn[data-slot]');
  const hrefs = await p2.$$eval('a.btn[data-slot]', (as) => as.map((a) => a.href));
  check(hrefs[0] === 'https://t.me/myxa_reminder_bot/afisha?startapp=F-2812-16', 'ссылка в Telegram: ' + hrefs[0]);
  const txt = await p2.textContent('#days');
  check(/28 декабря/.test(txt) && /свободно 4 места/.test(txt), 'страница: ' + txt);
  await p2.screenshot({ path: path.join(shots, 's1-studio.png'), fullPage: true });
  const hits = S.sheets['Переходы'].rows.slice(1).filter((r) => r && r[0]);
  check(hits.some((r) => r[1] === 'открыл страницу' && r[2] === 'meta' && r[3] === 'findus-studio'), 'счётчик');
  await browser.close();
  console.info('UI брони: всё работает. Снимки — test/shots/b*.png, s1-studio.png');
})().catch((e) => { process.stderr.write(String(e.stack)); process.exit(1); });

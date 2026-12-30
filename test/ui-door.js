// «Продажа на входе» и «Контроль»: брони списком. Настоящая страница сканера в Chromium, Билеты.gs + Бронь.gs за API.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { install, initData } = require('./gas');

const S = install();
vm.runInThisContext(['Билеты.gs', 'Бронь.gs'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'apps-script', f), 'utf8')).join('\n'));
let NOW = Utilities.parseDate('29.12.2026 12:00', 'Europe/Belgrade', 'dd.MM.yyyy HH:mm').getTime();
globalThis.rbNowMs_ = () => NOW;
globalThis.tkToday_ = () => Number(Utilities.formatDate(new Date(NOW), 'Europe/Belgrade', 'yyyyMMdd'));
const TK = '111:TICKETS', RB_T = '222:REMINDER';
Object.assign(S.props, { TK_BOT_TOKEN: TK, BOT_TOKEN: RB_T, WEBAPP_URL: 'https://script.google.com/macros/s/ABC/exec', TK_SCANNER_URL: 'https://example.github.io/tickets.html' });
let upd = 1;
const post = (u) => tkDoPost({ parameter: { tk: 'bot', key: S.props.TK_WEBHOOK_KEY }, postData: { contents: JSON.stringify(Object.assign({ update_id: ++upd }, u)) } });
const btn = (from, data) => post({ callback_query: { id: 'q' + upd, from, data, message: { chat: { id: from.id }, message_id: 1 } } });
const ADMIN = { id: 111, first_name: 'Константин' };
const link = tkSetup();
S.sheets['Показы'].rows.length = 1;
S.sheets['Показы'].appendRow(['F-3112-18', 'Финдус', '31.12.2026', '18:00', 26, 2000, 6400, 'Studio MYXA', '', 5100, 'Нови-Сад', '4–8 лет', 3600, 'да', 'https://docs.google.com/presentation/d/' + __makeTgTemplate() + '/edit', '', '', '', '', '', '']);
post({ message: { chat: { id: 111, type: 'private' }, from: ADMIN, text: '/start inv_' + link.split('inv_')[1] } });
rbSetup();
const book = (id, name, n) => {
  const r = JSON.parse(tkDoPost({ parameter: { tk: 'rb' }, postData: { contents: JSON.stringify({ initData: initData(RB_T, { id, first_name: name, username: 'guest' + id }), v: 2, action: 'book', show: 'F-3112-18', name, n }) } }).content);
  assert(r.ok, JSON.stringify(r));
  return r.booking.id;
};
const ids = [book(1, 'Аля <b>', { 2: 1 }), book(2, 'Боря', { 1: 1, 3: 1 }), book(3, 'Вика', { 4: 1 })];
btn(ADMIN, 'rb|okok|' + ids[2]);
const booking = (id) => S.sheets['Брони'].rows.find((r) => r && r[0] === id);

(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  const menuUrl = S.tg.filter((c) => c.method === 'setChatMenuButton' && c.token === TK).pop().payload.menu_button.web_app.url;
  const api = new URL(menuUrl).searchParams.get('api');
  const page = await browser.newPage({ viewport: { width: 390, height: 1000 }, deviceScaleFactor: 2 });
  page.on('pageerror', (e) => { throw e; });
  await page.route('https://telegram.org/**', (r) => r.fulfill({ body: '' }));
  let cut = false;
  await page.route(api.split('?')[0] + '**', (r) => {
    const out = tkDoPost({ parameter: { tk: 'api' }, postData: { contents: r.request().postData() } });
    if (cut && r.request().postData().includes('door_booking')) { cut = false; return r.abort(); } // записалось, а ответ не дошёл
    r.fulfill({ contentType: 'application/json', body: out.content, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.route('https://example.github.io/**', (r) => r.fulfill({ contentType: 'text/html', body: fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8') }));
  await page.addInitScript(({ initData }) => {
    window.__ask = [];
    window.Telegram = { WebApp: { initData, ready() {}, expand() {}, HapticFeedback: { notificationOccurred() {} }, showConfirm(t, cb) { window.__ask.push(t); cb(true); }, showScanQrPopup() {} } };
  }, { initData: initData(TK, ADMIN) });
  await page.goto(menuUrl);
  const shot = (name) => page.screenshot({ path: path.join(__dirname, 'shots', name + '.png'), fullPage: true });
  fs.mkdirSync(path.join(__dirname, 'shots'), { recursive: true });
  const title = (re) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('#cT').textContent), re);

  await page.waitForSelector('#app:not(.hidden)');
  assert(!(await page.isVisible('#waitBox')) && !(await page.isVisible('#paidBox')), 'в «Продаже» списков нет');
  await page.click('#mDoor');
  await page.waitForSelector('#wait .bk');
  assert.strictEqual(await page.textContent('#waitT'), 'Брони, ждут оплаты: 2 (6 чел.)');
  assert.strictEqual(await page.textContent('#paidT'), 'Билет есть, ещё не пришли: 1 (4 чел.)');
  assert((await page.textContent('#wait .bk')).startsWith('Аля'));
  assert(!(await page.isVisible('#wait .a')), 'кнопки — после нажатия на бронь');
  await shot('20-door-bookings');
  await page.click('#wait .bk:nth-child(2) .h');
  assert.deepStrictEqual(await page.$$eval('#wait .bk.open .a button', (b) => b.map((x) => x.textContent)), ['✅ Оплатили, пропустить', '✖ Отменить']);
  await shot('21-door-booking-open');
  // ответ не дошёл — вторая попытка не продаёт ещё раз
  cut = true;
  await page.click('#wait .bk.open [data-a=pay]');
  await title('Нет связи');
  await page.click('#wait .bk.open [data-a=pay]');
  await title('Оплачено · 7 100 дин\\. · проходите');
  assert.strictEqual(S.sheets['Билеты'].rows.filter((r) => r && r[5] === ids[1]).length, 2);
  assert(/Прошло 4 из 8 чел\.Общий сбор 13 500 дин\.Наличными на входе 7 100 дин\.$/.test(await page.textContent('#stats')), await page.textContent('#stats'));
  assert.strictEqual(await page.textContent('#waitT'), 'Брони, ждут оплаты: 1 (2 чел.)');
  await shot('22-door-booking-paid');
  // отмена спрашивает подтверждение
  await page.click('#wait .bk .h');
  await page.click('#wait .bk.open [data-a=cancel]');
  await title('Бронь отменена');
  assert.strictEqual((await page.evaluate(() => window.__ask)).pop(), 'Отменить бронь: Аля b>, 2 чел.? Зритель получит сообщение.'.replace('Аля b>', booking(ids[0])[3]));
  assert.strictEqual(booking(ids[0])[12], 'отменена');
  assert(!(await page.isVisible('#waitBox')));
  // бронь сделали, пока сканер открыт: ↻ показывает её сразу
  book(4, 'Гоша', { 1: 1 });
  assert(!(await page.isVisible('#waitBox')));
  await page.click('#reload');
  await page.waitForSelector('#wait .bk');
  assert((await page.textContent('#wait')).includes('Гоша') && !(await page.isDisabled('#reload')));
  // и без нажатия — когда возвращаются в сканер
  book(5, 'Даша', { 1: 1 });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(() => /Даша/.test(document.querySelector('#wait').textContent));
  await shot('24-door-reload');
  // «Контроль»: только те, у кого билет уже есть
  await page.click('#mCheck');
  await page.waitForSelector('#paidBox:not(.hidden)');
  await page.click('#paidT');
  await page.click('#paid .bk .h');
  await shot('23-check-paid');
  await page.click('#paid .bk.open [data-a=in]');
  await title('Проходите · 4 чел\\.');
  assert(!(await page.isVisible('#paidBox')));
  assert.strictEqual(S.sheets['Билеты'].rows.find((r) => r && r[5] === ids[2])[4], 'прошёл');
  await browser.close();
  console.info('Брони на входе, страница: все проверки пройдены');
})().catch((e) => { process.stderr.write(String(e.stack)); process.exit(1); });

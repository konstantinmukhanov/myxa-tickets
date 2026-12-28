const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { install, initData } = require('./gas');

const S = install();
vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Билеты.gs'), 'utf8') + '\n;globalThis.tk = { tkDoPost, tkSetup, tkRunJobs, tkNormCode_, tkVerifyInitData_ };', { filename: 'Билеты.gs' });

// примеры показов — декабрь 2026: «сегодня» для тестов фиксируем на 1 декабря
globalThis.tkToday_ = () => 20261201;

const TOKEN = '123456:TEST-token';
S.props.TK_BOT_TOKEN = TOKEN;
S.props.WEBAPP_URL = 'https://script.google.com/macros/s/ABC/exec';
S.props.TK_SCANNER_URL = 'https://konstantinmukhanov.github.io/racuni-scan/tickets.html';

let upd = 1000;
const lastTg = (method) => S.tg.filter((c) => c.method === method).pop();
const tgSince = (n) => S.tg.slice(n);
function botMsg(from, text) {
  return tk.tkDoPost({ parameter: { tk: 'bot', key: S.props.TK_WEBHOOK_KEY }, postData: { contents: JSON.stringify({ update_id: ++upd, message: { chat: { id: from.id, type: 'private' }, from, text } }) } });
}
function botBtn(from, data) {
  return tk.tkDoPost({ parameter: { tk: 'bot', key: S.props.TK_WEBHOOK_KEY }, postData: { contents: JSON.stringify({ update_id: ++upd, callback_query: { id: 'q' + upd, from, data, message: { chat: { id: from.id }, message_id: 77 } } }) } });
}
function api(user, body) {
  const out = tk.tkDoPost({ parameter: { tk: 'api' }, postData: { contents: JSON.stringify(Object.assign({ initData: user ? initData(TOKEN, user) : '' }, body)) } });
  return JSON.parse(out.content);
}
const sheetRows = (n) => S.sheets[n].rows.slice(1).filter((r) => r && r.length);
let passed = 0;
const ok = (name, fn) => { fn(); passed++; console.info('✓ ' + name); };

const ADMIN = { id: 111, first_name: 'Константин', username: 'kmukhanov' };
const KSENIA = { id: 222, first_name: 'Ксения' };
const STRANGER = { id: 333, first_name: 'Чужой' };

ok('счётчик переходов: открытие и нажатие пишутся в «Переходы», мусор отбрасывается', () => {
  const hit = (q) => tk.tkDoPost({ parameter: Object.assign({ tk: 'hit' }, q) });
  assert.strictEqual(hit({ ev: 'view', src: 'meta', show: 'klaus', sid: 'ab12cd34', ref: 'l.facebook.com', fb: '1', dev: 'телефон' }).content, 'ok');
  hit({ ev: 'click', src: '', show: 'findus', slot: '19.12 16:00', sid: 'zz99', dev: 'компьютер' });
  hit({ ev: 'hack', sid: 'x1' });
  hit({ ev: 'view', sid: '' });
  hit({ ev: 'click', src: '=HYPERLINK(1)', sid: 'q1' });
  const rows = sheetRows('Переходы');
  assert.strictEqual(rows.length, 3);
  assert.deepStrictEqual(rows[0].slice(1), ['открыл страницу', 'meta', 'klaus', '', 'ab12cd34', 'l.facebook.com', 'да', 'телефон']);
  assert.deepStrictEqual(rows[1].slice(1, 5), ['нажал «Билеты»', 'без метки', 'findus', '19.12 16:00']);
  assert.strictEqual(rows[2][2], 'HYPERLINK(1)');
  for (let i = 0; i < 50; i++) hit({ ev: 'view', sid: 'spam' });
  assert.strictEqual(sheetRows('Переходы').length, 3 + 40);
  // как шлёт страница: в адресе только tk=hit, остальное — JSON в теле
  tk.tkDoPost({ parameter: { tk: 'hit' }, postData: { contents: JSON.stringify({ ev: 'click', src: 'meta', show: 'klaus', slot: '26.12 17:00', sid: 'body1', dev: 'телефон' }) } });
  const last = sheetRows('Переходы').pop();
  assert.deepStrictEqual(last.slice(1, 6), ['нажал «Билеты»', 'meta', 'klaus', '26.12 17:00', 'body1']);
  tk.tkDoPost({ parameter: { tk: 'hit' }, postData: { contents: 'не json' } });
  assert.strictEqual(sheetRows('Переходы').length, 3 + 40 + 1);
});

ok('setup: листы, вебхук, команды, меню, ссылка админа', () => {
  const link = tk.tkSetup();
  ['Показы', 'Билеты', 'Билеты · журнал', 'Билеты · команда'].forEach((n) => assert(S.sheets[n], n));
  assert.strictEqual(sheetRows('Показы').length, 6);
  const wh = lastTg('setWebhook');
  assert(wh.payload.url.startsWith(S.props.WEBAPP_URL + '?tk=bot&key='));
  const menu = lastTg('setChatMenuButton');
  assert(menu.payload.menu_button.web_app.url.includes('api=' + encodeURIComponent(S.props.WEBAPP_URL + '?tk=api')));
  assert(/^https:\/\/t\.me\/myxa_tickets_bot\?start=inv_[A-Z2-9]{16}$/.test(link), link);
  S.adminLink = link;
});

ok('повторный tkSetup не дублирует примеры показов', () => {
  tk.tkSetup();
  assert.strictEqual(sheetRows('Показы').length, 6);
});

ok('чужой человек не получает доступ', () => {
  botMsg(STRANGER, '/start');
  assert(lastTg('sendMessage').payload.text.includes('по приглашению'));
  assert.strictEqual(lastTg('sendMessage').payload.reply_markup.remove_keyboard, true);
});

ok('администратор входит по ссылке, ссылка одноразовая', () => {
  const token = S.adminLink.split('inv_')[1];
  botMsg(ADMIN, '/start inv_' + token);
  const team = sheetRows('Билеты · команда');
  assert.strictEqual(team.length, 1);
  assert.deepStrictEqual([team[0][0], team[0][3], team[0][5]], ['111', 'админ', 'да']);
  const kb = lastTg('sendMessage').payload.reply_markup;
  assert(kb.is_persistent && kb.keyboard.flat().map((b) => b.text).includes('📊 Отчёт'), 'у админа кнопки админа');
  botMsg(STRANGER, '/start inv_' + token);
  assert(lastTg('sendMessage').payload.text.includes('уже использована'));
  assert.strictEqual(sheetRows('Билеты · команда').length, 1);
});

ok('повтор вебхука от Телеграма обрабатывается один раз', () => {
  const n = S.tg.length;
  const body = { parameter: { tk: 'bot', key: S.props.TK_WEBHOOK_KEY }, postData: { contents: JSON.stringify({ update_id: 5555, message: { chat: { id: 111, type: 'private' }, from: ADMIN, text: '/help' } }) } };
  tk.tkDoPost(body); tk.tkDoPost(body);
  assert.strictEqual(tgSince(n).filter((c) => c.method === 'sendMessage').length, 1);
});

ok('чужой ключ вебхука отклоняется', () => {
  const n = S.tg.length;
  tk.tkDoPost({ parameter: { tk: 'bot', key: 'wrong' }, postData: { contents: JSON.stringify({ update_id: 1, message: { chat: { id: 111, type: 'private' }, from: ADMIN, text: '/help' } }) } });
  assert.strictEqual(S.tg.length, n);
});

ok('админ приглашает Ксению сотрудником', () => {
  botMsg(ADMIN, '/invite');
  botBtn(ADMIN, 'inv|staff');
  botBtn(ADMIN, 'aca');
  botBtn(ADMIN, 'acok');
  const text = lastTg('editMessageText').payload.text;
  const token = text.match(/inv_([A-Z2-9]+)/)[1];
  botMsg(KSENIA, '/start inv_' + token);
  const k = sheetRows('Билеты · команда').find((r) => r[0] === '222');
  assert.strictEqual(k[3], 'по показам');
  assert.deepStrictEqual(sheetRows('Билеты · доступ')[0].slice(0, 4), ['222', 'Ксения', 'сотрудник', 'все']);
  const kb = lastTg('sendMessage').payload.reply_markup.keyboard.flat().map((b) => b.text);
  assert.deepStrictEqual(kb, ['📋 Показы', '🎫 Брони', '🖨 Выпустить', '📊 Отчёт', '❓ Помощь'], 'у сотрудника только свои кнопки');
});

ok('кнопки меню работают как команды', () => {
  botMsg(KSENIA, '📷 Сканер');
  assert(lastTg('sendMessage').payload.reply_markup.inline_keyboard[0][0].web_app.url);
  botMsg(KSENIA, '📋 Показы');
  assert(lastTg('sendMessage').payload.text.startsWith('<b>Ваши показы</b>'));
  botMsg(KSENIA, '📊 Отчёт');
  assert(lastTg('sendMessage').payload.text.includes('У вас на руках'));
  botMsg(ADMIN, '🖨 Выпустить');
  assert(lastTg('sendMessage').payload.text.includes('На какой показ'));
  botMsg(ADMIN, '❓ Помощь');
  assert(lastTg('sendMessage').payload.text.includes('кнопках внизу'));
});

ok('сотрудник не может приглашать, смотреть команду и аннулировать', () => {
  ['/invite', '/team', '/void'].forEach((c) => {
    botMsg(KSENIA, c);
    assert(/администратор/.test(lastTg('sendMessage').payload.text), c);
  });
});

ok('без макета выпуск не начинается', () => {
  botBtn(ADMIN, 'nc|F-1912-13|regular|10');
  assert(lastTg('sendMessage').payload.text.includes('нет макета'));
});

// макет на 6 билетов + лишний слайд-инструкция
const tplId = __makeTemplate(6, 1);
S.sheets['Показы'].set(2, 9, 'https://docs.google.com/presentation/d/' + tplId + '/edit');
S.sheets['Показы'].set(6, 9, 'https://docs.google.com/presentation/d/' + tplId + '/edit');
S.sheets['Показы'].set(7, 9, 'https://docs.google.com/presentation/d/' + tplId + '/edit');

ok('выпуск: кнопки → задание → PDF, 10 округляется до 12', () => {
  botMsg(ADMIN, '/new');
  const kb = lastTg('sendMessage').payload.reply_markup.inline_keyboard;
  assert(kb.length >= 6 && kb[0][0].callback_data === 'n|F-1912-13');
  botBtn(ADMIN, 'n|F-1912-13');
  assert(lastTg('editMessageText').payload.text.includes('Какие билеты'));
  botBtn(ADMIN, 'nt|F-1912-13|regular');
  const counts = lastTg('editMessageText').payload.reply_markup.inline_keyboard[0].map((b) => b.text);
  assert.deepStrictEqual(counts, ['6', '12', '30', '60']);
  botMsg(ADMIN, '10'); // число текстом
  assert.strictEqual(S.triggers.length, 1);
  tk.tkRunJobs();
  assert.strictEqual(S.triggers.length, 0);
  const tickets = sheetRows('Билеты');
  assert.strictEqual(tickets.length, 12);
  assert(tickets.every((r) => r[1] === 'F-1912-13' && r[4] === 'создан' && r[3] === 2500 && /^[A-Z2-9]{8}$/.test(r[0])));
  assert.strictEqual(new Set(tickets.map((r) => r[0])).size, 12);
  const doc = lastTg('sendDocument');
  assert.strictEqual(doc.payload.document.kind, 'pdf');
  assert(doc.payload.caption.includes('12 билетов') && doc.payload.caption.includes('просили 10'));
  assert.strictEqual(S.fetchAll, 12);
  // в копии: 2 листа, все QR заменены, коды подставлены, образец и инструкция удалены, копия в корзине
  const copy = Object.values(S.files).find((f) => f.title && f.title.startsWith('Билеты'));
  assert.strictEqual(copy.pres.slides.length, 2);
  assert(copy.pres.saved && copy.trashed);
  const codesOnPages = copy.pres.slides.map((sl) => sl.shapes.map((s) => s.text).filter((t) => /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(t)));
  assert.deepStrictEqual(codesOnPages.flat(), tickets.map((r) => r[0].slice(0, 4) + '-' + r[0].slice(4)), 'порядок кодов на листах');
  assert(copy.pres.slides.every((sl) => sl.shapes.filter((s) => s.replacedWith).length === 6));
  assert(copy.pres.slides[0].shapes.some((s) => s.text === 'Финдус и Рождество'));
  assert(copy.pres.slides[0].shapes.some((s) => s.text === '19.12.2026 · 13:00'));
  assert(copy.pres.slides[0].shapes.some((s) => s.text === 'KC Grad · Braće Krsmanović 4, Beograd'));
  assert(copy.pres.slides[0].shapes.some((s) => s.text === '4–8 лет'));
  assert(copy.pres.slides[0].shapes.some((s) => s.text === 'обычный · 2 500 дин.'));
  assert(copy.pres.slides.every((sl) => sl.shapes.every((s) => !/\{\{/.test(s.text))), 'остались метки');
  const qrUrl = copy.pres.slides[0].shapes.find((s) => s.replacedWith).replacedWith.url;
  assert(qrUrl.includes(encodeURIComponent('MYXA-' + tickets[0][0])));
  assert.strictEqual(S.folder.created.length, 1);
});

ok('выпуск семейных на Клауса', () => {
  botBtn(ADMIN, 'nc|K-2612-13|family|6');
  tk.tkRunJobs();
  const fam = sheetRows('Билеты').filter((r) => r[1] === 'K-2612-13');
  assert.strictEqual(fam.length, 6);
  assert(fam.every((r) => r[2] === 'семейный (на 4)' && r[3] === 8000));
});

ok('семейные на 3: кнопка, выпуск, проход на 3 человек', () => {
  botBtn(ADMIN, 'n|K-2612-17');
  const kb = lastTg('editMessageText').payload.reply_markup.inline_keyboard.map((r) => r[0].text);
  assert.deepStrictEqual(kb, ['Обычные · 2 500 дин.', 'Семейные на 3 · 6 750 дин.', 'Семейные на 4 · 8 000 дин.']);
  botBtn(ADMIN, 'nc|K-2612-17|family3|6');
  tk.tkRunJobs();
  const f3 = sheetRows('Билеты').filter((r) => r[1] === 'K-2612-17');
  assert(f3.length === 6 && f3.every((r) => r[2] === 'семейный (на 3)' && r[3] === 6750));
  // пустой адрес: метка исчезает вместе с разделителем
  const f3copy = Object.values(S.files).filter((f) => f.title && f.title.includes('семейный (на 3)')).pop();
  assert(f3copy.pres.slides[0].shapes.some((s) => s.text === 'KC Grad · Braće Krsmanović 4, Beograd'));
  api(ADMIN, { action: 'scan', mode: 'sell', code: f3[0][0] });
  const r = api(ADMIN, { action: 'scan', mode: 'check', show: 'K-2612-17', code: f3[0][0] }).result;
  assert.strictEqual(r.title, 'Проходите · семейный, 3 чел.');
  // без цены на 3 кнопки нет
  S.sheets['Показы'].set(7, 10, '');
  botBtn(ADMIN, 'n|K-2612-17');
  assert.strictEqual(lastTg('editMessageText').payload.reply_markup.inline_keyboard.length, 2);
  S.sheets['Показы'].set(7, 10, 6750);
});

ok('пустой адрес — без разделителя', () => {
  S.sheets['Показы'].set(6, 11, '');
  botBtn(ADMIN, 'p|K-2612-13');
  tk.tkRunJobs();
  const copy = Object.values(S.files).filter((f) => f.title && f.title.startsWith('Образец')).pop();
  assert(copy.pres.slides[0].shapes.some((s) => s.text === 'KC Grad'));
  S.sheets['Показы'].set(6, 11, 'Braće Krsmanović 4, Beograd');
});

ok('образец не создаёт билеты', () => {
  const before = sheetRows('Билеты').length;
  botMsg(ADMIN, '/preview');
  botBtn(ADMIN, 'p|F-1912-13');
  tk.tkRunJobs();
  assert.strictEqual(sheetRows('Билеты').length, before);
  assert(lastTg('sendDocument').payload.caption.includes('Образец'));
});

const findus = sheetRows('Билеты').filter((r) => r[1] === 'F-1912-13').map((r) => r[0]);
const klausFam = sheetRows('Билеты').filter((r) => r[1] === 'K-2612-13').map((r) => r[0]);

ok('API: без подписи и без доступа — отказ', () => {
  assert.strictEqual(api(null, { action: 'init' }).error, 'auth');
  assert.strictEqual(api(STRANGER, { action: 'init' }).error, 'forbidden');
  const bad = initData(TOKEN, KSENIA).replace(/hash=[0-9a-f]+/, 'hash=' + '0'.repeat(64));
  assert.strictEqual(JSON.parse(tk.tkDoPost({ parameter: { tk: 'api' }, postData: { contents: JSON.stringify({ initData: bad, action: 'init' }) } }).content).error, 'auth');
  const old = initData(TOKEN, KSENIA, Math.floor(Date.now() / 1000) - 3 * 86400);
  assert.strictEqual(JSON.parse(tk.tkDoPost({ parameter: { tk: 'api' }, postData: { contents: JSON.stringify({ initData: old, action: 'init' }) } }).content).error, 'auth');
});

ok('API init: имя, роль, показы', () => {
  const r = api(KSENIA, { action: 'init' });
  assert(r.ok);
  assert.strictEqual(r.me.role, 'сотрудник');
  assert.strictEqual(r.shows[0].code, 'F-1912-13');
  assert.strictEqual(r.shows[0].label, 'Финдус и Рождество, 19.12 в 13:00');
});

ok('продажа, повторная продажа, чужой код, мусор', () => {
  let r = api(KSENIA, { action: 'scan', mode: 'sell', code: 'MYXA-' + findus[0] }).result;
  assert.strictEqual(r.level, 'ok');
  assert.strictEqual(r.title, 'Продан · 2 500 дин.');
  assert.strictEqual(r.stats.soldPersons, 1);
  r = api(ADMIN, { action: 'scan', mode: 'sell', code: findus[0] }).result;
  assert.strictEqual(r.level, 'warn');
  assert(r.sub.includes('Ксения'));
  r = api(KSENIA, { action: 'scan', mode: 'sell', code: 'MYXA-ABCDEFGH' }).result;
  assert.strictEqual(r.title, 'Билета нет в системе');
  r = api(KSENIA, { action: 'scan', mode: 'sell', code: 'https://suf.purs.gov.rs/v/?vl=xyz' }).result;
  assert.strictEqual(r.title, 'Это не наш билет');
});

ok('ручной ввод в любом виде', () => {
  const c = findus[1];
  const typed = (c.slice(0, 4) + '-' + c.slice(4)).toLowerCase();
  const r = api(KSENIA, { action: 'scan', mode: 'sell', code: ' ' + typed + ' ' }).result;
  assert.strictEqual(r.level, 'ok');
});

ok('контроль: не продан, другой показ, проход, повтор', () => {
  let r = api(KSENIA, { action: 'scan', mode: 'check', show: 'F-1912-13', code: findus[5] }).result;
  assert.strictEqual(r.title, 'Билет не продан');
  r = api(KSENIA, { action: 'scan', mode: 'check', show: 'F-1912-16', code: findus[0] }).result;
  assert.strictEqual(r.title, 'Билет на другой показ');
  assert(r.sub.includes('19.12 в 13:00'));
  r = api(KSENIA, { action: 'scan', mode: 'check', show: 'F-1912-13', code: findus[0] }).result;
  assert.strictEqual(r.level, 'ok');
  assert.strictEqual(r.title, 'Проходите');
  assert.deepStrictEqual([r.stats.inPersons, r.stats.soldPersons, r.stats.cap], [1, 2, 80]);
  r = api(ADMIN, { action: 'scan', mode: 'check', show: 'F-1912-13', code: findus[0] }).result;
  assert.strictEqual(r.title, 'Уже прошёл');
  assert(r.sub.includes('Ксения'));
});

ok('семейный билет проходит на 4 человек', () => {
  api(ADMIN, { action: 'scan', mode: 'sell', code: klausFam[0] });
  const r = api(KSENIA, { action: 'scan', mode: 'check', show: 'K-2612-13', code: klausFam[0] }).result;
  assert.strictEqual(r.title, 'Проходите · семейный, 4 чел.');
  assert.deepStrictEqual([r.stats.inPersons, r.stats.soldPersons], [4, 4]);
});

ok('отмена своего последнего действия', () => {
  // последнее успешное действие Ксении — проход семейного
  let r = api(KSENIA, { action: 'undo' }).result;
  assert.strictEqual(r.title, 'Проход отменён');
  let t = sheetRows('Билеты').find((x) => x[0] === klausFam[0]);
  assert.strictEqual(t[4], 'продан');
  assert.strictEqual(t[9], '');
  // второй раз подряд — уже нечего
  r = api(KSENIA, { action: 'undo' }).result;
  assert.strictEqual(r.title, 'Нечего отменять');
  // админ отменяет свою продажу
  r = api(ADMIN, { action: 'undo' }).result;
  assert.strictEqual(r.title, 'Продажа отменена');
  t = sheetRows('Билеты').find((x) => x[0] === klausFam[0]);
  assert.strictEqual(t[4], 'создан');
  assert.strictEqual(t[7], '');
});

ok('stats через API', () => {
  const r = api(ADMIN, { action: 'stats', show: 'F-1912-13' });
  assert.deepStrictEqual([r.stats.soldPersons, r.stats.inPersons, r.stats.cash], [2, 1, 5000]);
});

ok('/shows и /report', () => {
  botMsg(KSENIA, '/shows');
  const shows = lastTg('sendMessage').payload.text;
  assert(shows.includes('Продано мест: 2 из 80 · прошло: 1 · выпущено билетов: 12'));
  botMsg(ADMIN, '/report');
  const rep = lastTg('sendMessage').payload.text;
  assert(rep.includes('Всего за всё время: 11 750 дин.'));
  assert(rep.includes('Открытые продажи'));
  assert(rep.includes('Константин: 6 750 дин.'));
  assert(rep.includes('Ксения: 5 000 дин.'));
});

ok('/void: проданный аннулируется, прошедший нет', () => {
  botMsg(ADMIN, '/void ' + findus[1]);
  assert(lastTg('sendMessage').payload.text.includes('аннулирован'));
  const r = api(KSENIA, { action: 'scan', mode: 'check', show: 'F-1912-13', code: findus[1] }).result;
  assert.strictEqual(r.title, 'Билет аннулирован');
  botMsg(ADMIN, '/void ' + findus[0]);
  assert(lastTg('sendMessage').payload.text.includes('нельзя'));
  assert.strictEqual(api(ADMIN, { action: 'stats', show: 'F-1912-13' }).stats.cash, 2500);
});

ok('кнопка «Аннулировать»: спрашивает код, потом аннулирует', () => {
  const code = findus[7];
  botMsg(ADMIN, '🚫 Аннулировать');
  assert(lastTg('sendMessage').payload.text.includes('Пришлите код'));
  botMsg(ADMIN, 'не код');
  assert(lastTg('sendMessage').payload.text.includes('Не похоже'));
  botMsg(ADMIN, code.toLowerCase());
  assert(lastTg('sendMessage').payload.text.includes('аннулирован'));
  assert.strictEqual(sheetRows('Билеты').find((r) => r[0] === code)[4], 'аннулирован');
  // после этого обычный текст снова показывает помощь, а не аннулирует
  botMsg(ADMIN, findus[8]);
  assert.strictEqual(sheetRows('Билеты').find((r) => r[0] === findus[8])[4], 'создан');
});

ok('подарок: бесплатный билет занимает место, но не идёт в кассу', () => {
  assert.strictEqual(S.sheets['Билеты'].rows[0][11], 'Подарок');
  botMsg(ADMIN, '/report');
  const before = lastTg('sendMessage').payload.text.match(/Всего за всё время: [^<]+/)[0];
  const st0 = api(ADMIN, { action: 'stats', show: 'F-1912-13' }).stats;
  let r = api(KSENIA, { action: 'scan', mode: 'gift', code: findus[9] }).result;
  assert.strictEqual(r.level, 'ok');
  assert.strictEqual(r.title, '🎁 Подарен · бесплатно');
  assert.deepStrictEqual([r.stats.soldPersons, r.stats.giftPersons, r.stats.cash], [st0.soldPersons + 1, 1, st0.cash]);
  const row = sheetRows('Билеты').find((x) => x[0] === findus[9]);
  assert.deepStrictEqual([row[4], row[8], row[11]], ['продан', 'Ксения', 'да']);
  // повторно ни продать, ни подарить
  r = api(ADMIN, { action: 'scan', mode: 'sell', code: findus[9] }).result;
  assert.deepStrictEqual([r.level, r.title], ['warn', 'Уже подарен']);
  assert(r.sub.startsWith('Подарил(а) Ксения'));
  // на входе пропускается как обычный, с пометкой
  r = api(KSENIA, { action: 'scan', mode: 'check', show: 'F-1912-13', code: findus[9] }).result;
  assert.strictEqual(r.title, 'Проходите');
  assert(r.sub.includes('подарок'));
  // в отчёте касса та же, подарок посчитан отдельно
  botMsg(ADMIN, '/report');
  const rep = lastTg('sendMessage').payload.text;
  assert(rep.includes(before), rep);
  assert(rep.includes('подарено: 1 (1 мест)'));
  assert(rep.includes('🎁 Подарено билетов: 1') && rep.includes('• Ксения: 1'));
  botMsg(KSENIA, '/shows');
  assert(lastTg('sendMessage').payload.text.includes('+ подарено 1'));
});

ok('подарок можно отменить, подаренный — аннулировать', () => {
  let r = api(ADMIN, { action: 'scan', mode: 'gift', code: findus[10] }).result;
  assert.strictEqual(r.level, 'ok');
  r = api(ADMIN, { action: 'undo' }).result;
  assert.strictEqual(r.title, 'Подарок отменён');
  let row = sheetRows('Билеты').find((x) => x[0] === findus[10]);
  assert.deepStrictEqual([row[4], row[7], row[11]], ['создан', '', '']);
  // теперь его можно продать за деньги
  r = api(ADMIN, { action: 'scan', mode: 'sell', code: findus[10] }).result;
  assert.strictEqual(r.title, 'Продан · 2 500 дин.');
  api(ADMIN, { action: 'scan', mode: 'gift', code: findus[11] });
  botMsg(ADMIN, '/void ' + findus[11]);
  assert(lastTg('sendMessage').payload.text.includes('был подарен'));
});

ok('продажа на входе: один скан — продан и прошёл; повтор, другой показ, отмена', () => {
  const known = new Set(sheetRows('Билеты').map((x) => x[0]));
  botBtn(ADMIN, 'nc|F-1912-13|regular|6');
  tk.tkRunJobs();
  const fresh = sheetRows('Билеты').filter((x) => x[1] === 'F-1912-13' && !known.has(x[0])).map((x) => x[0]);
  assert.strictEqual(fresh.length, 6);
  const st0 = api(ADMIN, { action: 'stats', show: 'F-1912-13' }).stats;
  const c = fresh[0];
  let r = api(KSENIA, { action: 'scan', mode: 'door', show: 'F-1912-16', code: c }).result;
  assert.strictEqual(r.title, 'Билет на другой показ');
  assert.strictEqual(sheetRows('Билеты').find((x) => x[0] === c)[4], 'создан');
  r = api(KSENIA, { action: 'scan', mode: 'door', show: '', code: c }).result;
  assert.strictEqual(r.title, 'Выберите показ');
  r = api(KSENIA, { action: 'scan', mode: 'door', show: 'F-1912-13', code: 'MYXA-' + c }).result;
  assert.deepStrictEqual([r.level, r.title], ['ok', 'Продан · 2 500 дин. · проходите']);
  assert.deepStrictEqual([r.stats.inPersons, r.stats.soldPersons, r.stats.cash], [st0.inPersons + 1, st0.soldPersons + 1, st0.cash + 2500]);
  const row = sheetRows('Билеты').find((x) => x[0] === c);
  assert.deepStrictEqual([row[4], row[8], row[10]], ['прошёл', 'Ксения', 'Ксения']);
  assert(row[7] instanceof Date && row[9] instanceof Date);
  const log = sheetRows('Билеты · журнал').pop();
  assert.deepStrictEqual([log[3], log[6]], ['door', 'продан и прошёл']);
  // второй раз — уже прошёл, денег не берём
  r = api(ADMIN, { action: 'scan', mode: 'door', show: 'F-1912-13', code: c }).result;
  assert.deepStrictEqual([r.level, r.title], ['err', 'Уже прошёл']);
  // отмена возвращает билет в «создан» целиком
  r = api(KSENIA, { action: 'undo' }).result;
  assert.strictEqual(r.title, 'Продажа и проход отменены');
  const back = sheetRows('Билеты').find((x) => x[0] === c);
  assert.deepStrictEqual([back[4], back[7], back[8], back[9], back[10]], ['создан', '', '', '', '']);
  assert.strictEqual(api(ADMIN, { action: 'stats', show: 'F-1912-13' }).stats.cash, st0.cash);
  // проданный заранее — просто проходит, второй раз денег не берём
  api(ADMIN, { action: 'scan', mode: 'sell', code: fresh[1] });
  r = api(KSENIA, { action: 'scan', mode: 'door', show: 'F-1912-13', code: fresh[1] }).result;
  assert.deepStrictEqual([r.level, r.title], ['ok', 'Проходите']);
  assert(r.sub.startsWith('Уже был продан'));
  assert.strictEqual(sheetRows('Билеты').find((x) => x[0] === fresh[1])[8], 'Константин');
  // семейный — с числом людей
  const fam = klausFam[2];
  r = api(KSENIA, { action: 'scan', mode: 'door', show: 'K-2612-13', code: fam }).result;
  assert.strictEqual(r.title, 'Продан · 8 000 дин. · проходите');
  assert(r.sub.endsWith('семейный, 4 чел.'));
  // аннулированный не продаётся и на входе
  r = api(KSENIA, { action: 'scan', mode: 'door', show: 'F-1912-13', code: findus[7] }).result;
  assert.strictEqual(r.title, 'Билет аннулирован');
});

ok('продажа на входе кнопкой: без бумажного билета, повтор не удваивает, отмена аннулирует', () => {
  const S13 = 'F-1912-13';
  const show = () => api(ADMIN, { action: 'init' }).shows.find((s) => s.code === S13);
  // кнопки — по ценам из «Показов»: добавили цену на двоих — появилась кнопка
  const types = () => show().types.map((t) => [t.key, t.persons, t.price]);
  const before = types();
  assert(before.length && before.every((t) => t[2] > 0), JSON.stringify(before));
  const at = S.sheets['Показы'].rows.findIndex((r) => r && r[0] === S13);
  const old = S.sheets['Показы'].rows[at][12];
  S.sheets['Показы'].rows[at][12] = '';
  assert(!types().some((t) => t[0] === 'pair'));
  S.sheets['Показы'].rows[at][12] = 4500;
  assert.deepStrictEqual(types().find((t) => t[0] === 'pair'), ['pair', 2, 4500]);
  const st0 = api(ADMIN, { action: 'stats', show: S13 }).stats;
  const n = sheetRows('Билеты').length;
  const buy = (o) => api(KSENIA, Object.assign({ action: 'door_sale', show: S13, type: 'pair', gift: false }, o)).result;
  let r = buy({ rid: 'tap-1' });
  assert.deepStrictEqual([r.level, r.title], ['ok', 'Продан · 4 500 дин. · проходите']);
  assert.deepStrictEqual([r.stats.inPersons, r.stats.soldPersons, r.stats.cash], [st0.inPersons + 2, st0.soldPersons + 2, st0.cash + 4500]);
  const row = sheetRows('Билеты').pop();
  assert.deepStrictEqual([row[1], row[2], row[3], row[4], row[5], row[8], row[10], row[11] || ''], [S13, 'на двоих (на 2)', 4500, 'прошёл', 'вход', 'Ксения', 'Ксения', '']);
  assert(/^[A-Z2-9]{8}$/.test(row[0]) && row[6] instanceof Date && row[7] instanceof Date && row[9] instanceof Date);
  assert.deepStrictEqual(sheetRows('Билеты · журнал').pop().slice(3, 7), ['door', row[0], S13, 'продан и прошёл']);
  assert.strictEqual(r.stats.doorCash, st0.doorCash + 4500); // деньги на входе — отдельно от общего сбора
  // тот же номер нажатия (связь оборвалась, нажали ещё раз) — тот же билет; новое нажатие — новый
  assert.strictEqual(buy({ rid: 'tap-1' }).ticket.code, r.ticket.code);
  assert.strictEqual(sheetRows('Билеты').length, n + 1);
  // отмена: билет аннулирован, места и деньги возвращаются
  assert.strictEqual(api(KSENIA, { action: 'undo' }).result.title, 'Продажа и проход отменены');
  assert.strictEqual(sheetRows('Билеты').pop()[4], 'аннулирован');
  const st1 = api(ADMIN, { action: 'stats', show: S13 }).stats;
  assert.deepStrictEqual([st1.inPersons, st1.soldPersons, st1.cash], [st0.inPersons, st0.soldPersons, st0.cash]);
  // подарок — в кассу не идёт
  r = buy({ rid: 'tap-2', gift: true });
  assert.deepStrictEqual([r.title, r.stats.cash, r.stats.giftPersons], ['🎁 Подарен · проходите', st0.cash, st0.giftPersons + 2]);
  assert.strictEqual(sheetRows('Билеты').pop()[11], 'да');
  assert.strictEqual(api(KSENIA, { action: 'undo' }).result.title, 'Подарок и проход отменены');
  // отказы
  assert.strictEqual(buy({ rid: 'a', type: 'constructor' }).title, 'Нет такого билета');
  assert.strictEqual(buy({ rid: 'b', show: '' }).title, 'Выберите показ');
  S.sheets['Показы'].rows[at][15] = '19.12.2026';
  assert.deepStrictEqual(show().types, []);
  assert.strictEqual(buy({ rid: 'c' }).title, 'Продажи закрыты');
  S.sheets['Показы'].rows[at][15] = '';
  S.sheets['Показы'].rows[at][12] = old;
  assert.strictEqual(sheetRows('Билеты').length, n + 2);
});

ok('админ убирает Ксению — доступ пропадает', () => {
  botMsg(ADMIN, '/team');
  botBtn(ADMIN, 'rm|222');
  assert.strictEqual(api(KSENIA, { action: 'init' }).ok, true, 'сначала подтверждение');
  botBtn(ADMIN, 'rmx|222');
  assert.strictEqual(api(KSENIA, { action: 'init' }).error, 'forbidden');
  botBtn(ADMIN, 'rm|111');
  assert(lastTg('answerCallbackQuery').payload.text.includes('С собой так нельзя'));
});

ok('ошибка в задании приходит админу, очередь не застревает', () => {
  S.sheets['Показы'].set(3, 9, 'https://docs.google.com/presentation/d/' + 'NOPE'.repeat(6) + '/edit');
  botBtn(ADMIN, 'nc|F-1912-16|regular|6');
  botBtn(ADMIN, 'nc|F-1912-13|regular|6');
  tk.tkRunJobs();
  const msgs = S.tg.slice(-3).map((c) => c.method + ':' + (c.payload.text || c.payload.caption || ''));
  assert(msgs.some((m) => m.startsWith('sendMessage:⚠️ Не получилось')), msgs.join('\n'));
  assert(lastTg('sendDocument').payload.caption.includes('19.12 в 13:00'));
  assert.strictEqual(S.props.TK_JOBS, '[]');
});

console.info('\nВсе проверки пройдены: ' + passed);
const errs = S.logs.filter((l) => l.startsWith('ERR'));
console.info('Ошибок в журнале скрипта: ' + errs.length + (errs.length ? '\n' + errs.join('\n') : ''));

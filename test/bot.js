// Проверка бота-напоминалки (Бот.gs вместе с Билеты.gs и Бронь.gs) на имитации Apps Script: ответы Телеграму, /start, /my, брони.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { install } = require('./gas');

const S = install();
// методы таблицы, которые нужны только напоминалке
const ss = SpreadsheetApp.getActive();
ss.getSheets = () => Object.values(S.sheets);
const insert = ss.insertSheet;
let sheetSeq = 0;
ss.insertSheet = (n) => {
  const sh = insert(n);
  const id = ++sheetSeq;
  sh.getSheetId = () => id;
  sh.getFormUrl = () => null;
  sh.hideSheet = () => sh;
  Object.getPrototypeOf(sh.getRange(1, 1)).getDisplayValue = function () { return this.getDisplayValues()[0][0]; };
  return sh;
};
const load = (files) => vm.runInThisContext(files.map((f) => fs.readFileSync(path.join(__dirname, '..', 'apps-script', f), 'utf8')).join('\n'), { filename: files.join('+') });
load(['Бот.gs', 'Билеты.gs', 'Бронь.gs']);

// часы: бронь и напоминалка считают время от одного NOW
const RealDate = Date;
let NOW = 0;
globalThis.Date = class extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(NOW); }
  static now() { return NOW; }
};
const at = (s) => { NOW = Utilities.parseDate(s, 'Europe/Belgrade', 'dd.MM.yyyy HH:mm').getTime(); };
at('23.12.2026 16:00');

Object.assign(S.props, { BOT_TOKEN: '222:REMINDER', TK_BOT_TOKEN: '111:TICKETS', WEBHOOK_KEY: 'KEY', WEBAPP_URL: 'https://script.google.com/macros/s/ABC/exec' });
tkEnsureSheets_(ss);
const studio = (code, date, time) => [code, 'Финдус и Рождество', date, time, 26, 2000, 6400, 'Studio MYXA', '', 5100, 'Нови-Сад, Максима Горког 53, кв. 11', '4–8 лет', 3600, 'да', ''];
[studio('F-1912-16', '19.12.2026', '16:00'), studio('F-2812-16', '28.12.2026', '16:00'), studio('F-3012-18', '30.12.2026', '18:00')].forEach((r) => S.sheets['Показы'].appendRow(r));

const d = (s) => Utilities.parseDate(s, 'Europe/Belgrade', 'dd.MM.yyyy HH:mm');
const addBooking = (id, show, user, status, deadline, codes) => rbSheet_().appendRow([id, d('22.12.2026 12:00'), show, user.first_name, user.username ? '@' + user.username : '',
  String(user.id), 0, 1, 0, 0, 2, 3600, status, d(deadline), '', '', '', '', codes || '', '', '[]']);

const KOSTYA = { id: 111, first_name: 'Константин', username: 'hd_bonik' };
const WAIT = { id: 501, first_name: 'Ирина', username: 'irina_test' };
const PAID = { id: 502, first_name: 'Юлия', username: 'julia_test' };
const BOTH = { id: 503, first_name: 'Анна' }; // без @ника
const GONE = { id: 504, first_name: 'Пётр', username: 'petr_test' };

let upd = 0;
const post = (from, text, id) => doPost({ parameter: { key: 'KEY' }, postData: { contents: JSON.stringify({ update_id: id || ++upd, message: { chat: { id: from.id, type: 'private' }, from, text } }) } });
const say = (from, text) => {
  const n = S.tg.length;
  assert.strictEqual(post(from, text), undefined, 'Телеграму — пустой ответ, иначе он повторяет сообщение');
  return S.tg.slice(n).filter((c) => c.method === 'sendMessage' && String(c.payload.chat_id) === String(from.id)).map((c) => c.payload);
};
let passed = 0;
const ok = (name, fn) => { fn(); passed++; console.info('✓ ' + name); };

// кнопка «Открыть афишу» приходит отдельным сообщением; в проверках броней она не нужна
const AFISHA = 'Ближайшие спектакли, запись и билеты — в афише:';
const reply = (from, text) => say(from, text).filter((x) => x.text !== AFISHA);

const MENU = { keyboard: [[{ text: '🎟 Мои билеты' }]], resize_keyboard: true, is_persistent: true };
const photosTo = (n, u) => S.tg.slice(n).filter((c) => c.method === 'sendPhoto' && String(c.payload.chat_id) === String(u.id)).map((c) => c.payload);

ok('/start новичку: приветствие с постоянной кнопкой, за ним афиша; «Мои билеты» — «записей нет»', () => {
  const m = say(GONE, '/start');
  assert.deepStrictEqual(m.map((x) => x.text === AFISHA), [false, true], m.map((x) => x.text).join(' | '));
  assert(m[0].text.startsWith('🔔 Вы подключены к Studio MYXA. Билетов и записей'));
  assert.deepStrictEqual(m[0].reply_markup, MENU);
  assert(m[1].reply_markup.inline_keyboard[0][0].web_app.url.includes('/book/?api='));
  ['/my', '🎟 Мои билеты'].forEach((c) => {
    const my = say(GONE, c);
    assert(my[0].text.startsWith('Пока у вас нет билетов и записей') && my[1].text === AFISHA);
    assert.deepStrictEqual(my[0].reply_markup, MENU);
  });
  assert.deepStrictEqual(say(GONE, '/afisha').map((x) => x.text), [AFISHA]);
  const other = say(GONE, 'привет');
  assert(other.length === 1 && other[0].text.startsWith('Я бот Studio MYXA') && other[0].reply_markup.is_persistent);
});

ok('афиша пуста — так и говорим, кнопки афиши нет', () => {
  const real = globalThis.rbShows_;
  globalThis.rbShows_ = () => [];
  const m = say(GONE, '/start');
  assert(m.length === 1 && m[0].text.includes('Ближайших спектаклей в афише пока нет') && !m[0].reply_markup.inline_keyboard, JSON.stringify(m));
  assert.strictEqual(say(GONE, '/my').length, 1);
  assert.deepStrictEqual(say(GONE, '/afisha').map((x) => x.text), ['Ближайших спектаклей в афише пока нет.']);
  globalThis.rbShows_ = real;
});

ok('повтор того же сообщения пропускается; занято — просим Телеграм повторить', () => {
  const n = S.tg.length;
  assert.strictEqual(post(GONE, '/my', upd), undefined);
  assert.strictEqual(S.tg.length, n);
  const real = LockService.getScriptLock;
  LockService.getScriptLock = () => ({ tryLock: () => false, releaseLock() {} });
  const r = post(GONE, '/my', ++upd);
  LockService.getScriptLock = real;
  assert.strictEqual(r.content, 'busy');
  assert.strictEqual(S.tg.length, n);
  post(GONE, '/my', upd);
  assert.strictEqual(S.tg.length, n + 2);
});

const press = (from, data) => {
  const n = S.tg.length;
  assert.strictEqual(doPost({ parameter: { key: 'KEY' }, postData: { contents: JSON.stringify({ update_id: ++upd, callback_query: { id: 'q' + upd, from, data, message: { chat: { id: from.id }, message_id: 5 } } }) } }), undefined);
  return S.tg.slice(n);
};
const booking = (id) => S.sheets['Брони'].rows.find((r) => r && r[0] === id);

addBooking('RWAIT1', 'F-2812-16', WAIT, 'ждёт оплаты', '24.12.2026 12:00');
addBooking('RPAID1', 'F-3012-18', PAID, 'выкуплена', '23.12.2026 12:00', 'ZQ6EDLQ6');
addBooking('RBOTH1', 'F-3012-18', BOTH, 'выкуплена', '23.12.2026 12:00', 'AAAAAAAA');
addBooking('RBOTH2', 'F-2812-16', BOTH, 'ждёт оплаты', '24.12.2026 15:00');
addBooking('RGONE1', 'F-2812-16', GONE, 'отменена', '23.12.2026 12:00');
addBooking('RGONE2', 'F-2812-16', GONE, 'истекла', '23.12.2026 12:00');
addBooking('RGONE3', 'F-1912-16', GONE, 'выкуплена', '18.12.2026 12:00', 'BBBBBBBB');

ok('«Мои билеты»: одна бронь — сразу карточка: срок, контакт Анастасии и отмена', () => {
  // ещё не подписан: бронировал в мини-приложении, боту ничего не писал
  const m = reply(WAIT, '🎟 Мои билеты');
  assert.strictEqual(m.length, 1, m.map((x) => x.text).join(' | '));
  assert(m[0].text.startsWith('⏳ <b>Бронь, ждёт оплаты</b>\n\n«Финдус и Рождество» — пн, 28 декабря в 16:00\n1 билет на 2 человек — 2 места, <b>3 600 дин.</b>\nВыкупить до <b>чт, 24 декабря в 12:00</b>'), m[0].text);
  assert(m[0].text.includes('напишите Анастасии'));
  const kb = m[0].reply_markup.inline_keyboard.flat();
  assert.deepStrictEqual(kb.map((b) => b.text), ['Написать Анастасии', 'Отменить бронь']);
  assert.strictEqual(reply(WAIT, '/my').length, 1);
});

ok('«Мои билеты»: один билет — сразу картинка; без готовой — QR, с готовой — она же', () => {
  ['🎟 Мои билеты', '/my'].forEach((c) => {
    const n = S.tg.length;
    assert.deepStrictEqual(reply(PAID, c), [], 'без текста');
    const p = photosTo(n, PAID);
    assert.strictEqual(p.length, 1);
    assert.strictEqual(p[0].caption, 'Финдус и Рождество · 30.12, 18:00 · билет на 1 человека · код ZQ6E-DLQ6');
    assert(p[0].photo.kind === 'png' && p[0].photo.url.includes('ZQ6EDLQ6'), 'QR этого билета');
    assert.deepStrictEqual(JSON.parse(p[0].reply_markup).inline_keyboard.flat().map((b) => b.text), ['📍 Открыть на карте']);
  });
  const row = S.sheets['Брони'].rows.find((r) => r && r[0] === 'RPAID1');
  row[27] = JSON.stringify({ mark: rbPhotoMark_(tkShow_('F-3012-18')), ids: { ZQ6EDLQ6: 'FILE1' } });
  let n = S.tg.length;
  say(PAID, '/my');
  let p = photosTo(n, PAID);
  assert(p.length === 1 && p[0].photo === 'FILE1' && p[0].reply_markup.inline_keyboard.length === 1);
  // зрителя перенесли на другой показ: старую картинку с чужой датой не присылаем
  row[27] = JSON.stringify({ mark: 'F-2812-16 28.12.2026 16:00', ids: { ZQ6EDLQ6: 'FILE1' } });
  n = S.tg.length;
  say(PAID, '/my');
  p = photosTo(n, PAID);
  assert(p.length === 1 && p[0].photo.kind === 'png');
  // генератор QR не отвечает — приходит код словами
  const real = globalThis.tkQrBlobs_;
  globalThis.tkQrBlobs_ = () => { throw new Error('проверка сбоя'); };
  const t = reply(PAID, '/my');
  globalThis.tkQrBlobs_ = real;
  assert(t.length === 1 && t[0].text.includes('код ZQ6E-DLQ6') && t[0].text.includes('Назовите этот код на входе'));
  // /start: постоянная кнопка и билет
  n = S.tg.length;
  const m = say(PAID, '/start');
  assert(m.length === 1 && m[0].text.includes('кнопка «Мои билеты» внизу'));
  assert.deepStrictEqual(m[0].reply_markup, MENU);
  assert.strictEqual(photosTo(n, PAID).length, 1);
});

ok('билет и бронь: список, оплаченное сверху; кнопка открывает своё, чужое — нет', () => {
  const m = reply(BOTH, '/my');
  assert.strictEqual(m.length, 1);
  const t = m[0].text;
  assert.strictEqual(t, '🎟 <b>Ваши билеты</b>\n\n«Финдус и Рождество» — ср, 30 декабря в 18:00\n1 билет на 2 человек, 3 600 дин.\n\n' +
    '⏳ <b>Брони, ждут оплаты</b>\n\n«Финдус и Рождество» — пн, 28 декабря в 16:00\n1 билет на 2 человек, 3 600 дин.\nвыкупить до <b>чт, 24 декабря в 15:00</b>\n\n' +
    'Нажмите на кнопку ниже — пришлю билет с QR или бронь.');
  assert.deepStrictEqual(m[0].reply_markup.inline_keyboard.map((r) => [r[0].text, r[0].callback_data]), [
    ['🎟 30.12 18:00 · Финдус и Рождество · 2 места', 'rb|v|RBOTH1'], ['⏳ 28.12 16:00 · Финдус и Рождество · 2 места', 'rb|v|RBOTH2']]);
  let c = press(BOTH, 'rb|v|RBOTH1');
  assert.deepStrictEqual(c.map((x) => x.method), ['answerCallbackQuery', 'sendPhoto']);
  c = press(BOTH, 'rb|v|RBOTH2');
  assert.deepStrictEqual(c.map((x) => x.method), ['answerCallbackQuery', 'sendMessage'], 'список остаётся на месте');
  assert(c[1].payload.text.includes('не указано имя пользователя'), 'без @ника — просьба написать самому');
  c = press(GONE, 'rb|v|RBOTH1');
  assert(c.length === 2 && c[1].payload.text === 'Эта бронь уже не действует.', 'чужую бронь не открыть');
});

ok('отмена брони из карточки: с подтверждением; выкупленную так не отменить', () => {
  const u = { id: 509, first_name: 'Зоя', username: 'zoya_test' };
  addBooking('RZOYA1', 'F-3012-18', u, 'ждёт оплаты', '24.12.2026 12:00');
  let c = press(u, 'rb|no|RZOYA1');
  assert.deepStrictEqual(c[1].payload.reply_markup.inline_keyboard.flat().map((b) => b.text), ['Да, отменить бронь', 'Нет, оставить']);
  c = press(u, 'rb|stay|RZOYA1');
  assert.deepStrictEqual(c[1].payload.reply_markup.inline_keyboard.flat().map((b) => b.text), ['Написать Анастасии', 'Отменить бронь']);
  assert.strictEqual(booking('RZOYA1')[12], 'ждёт оплаты');
  c = press(u, 'rb|noo|RZOYA1');
  assert.strictEqual(booking('RZOYA1')[12], 'отменена');
  assert(c.some((x) => x.method === 'sendMessage' && x.payload.text.startsWith('Бронь на «Финдус и Рождество»') && x.payload.text.includes('отменена')));
  c = press(PAID, 'rb|noo|RPAID1');
  assert.strictEqual(booking('RPAID1')[12], 'выкуплена');
  assert.strictEqual(c.pop().payload.text, 'Бронь уже выкуплена — по возврату напишите нам.');
});

ok('подарок в списке — без суммы', () => {
  const u = { id: 506, first_name: 'Вера', username: 'vera_test' };
  addBooking('RGIFT1', 'F-2812-16', u, 'выкуплена', '23.12.2026 12:00', 'DDDDDDDD');
  const sh = S.sheets['Брони'];
  sh.getRange(sh.getLastRow(), 22).setValue('да');
  addBooking('RGIFT2', 'F-3012-18', u, 'выкуплена', '23.12.2026 12:00', 'FFFFFFFF');
  const t = reply(u, '/my')[0].text;
  assert(t.includes('28 декабря в 16:00\n1 билет на 2 человек, 🎁 подарок\n\n') && t.endsWith('пришлю билет с QR.') && !t.includes('ждут оплаты'), t);
});

ok('отменённые, истёкшие и прошедшие не показываются', () => {
  assert(reply(GONE, '/my')[0].text.startsWith('Пока у вас нет билетов и записей'));
});

ok('продажи на показ закрыты — билет в /my остаётся', () => {
  const rows = S.sheets['Показы'].rows;
  const r = rows.find((x) => x[0] === 'F-3012-18');
  r[15] = '23.12.2026';
  const n = S.tg.length;
  say(PAID, '/my');
  assert(photosTo(n, PAID)[0].caption.includes('30.12, 18:00'));
  r[15] = '';
});

ok('организатор — обычный зритель: без приветствия и /cancel; старое меню снимается один раз', () => {
  addBooking('RKOST1', 'F-2812-16', KOSTYA, 'ждёт оплаты', '24.12.2026 12:00');
  S.props.ADMIN_CHATS = '["111","112"]';
  const n = S.tg.length;
  const m = reply(KOSTYA, '/start');
  assert(m.length === 2 && m[1].text.includes('Бронь, ждёт оплаты'), JSON.stringify(m.map((x) => x.text)));
  say(KOSTYA, '/start');
  assert.deepStrictEqual(S.tg.slice(n).filter((c) => c.method.endsWith('MyCommands')).map((c) => [c.method, c.payload.scope]), [['deleteMyCommands', { type: 'chat', chat_id: 111 }]]);
  assert.strictEqual(S.props.ADMIN_CHATS, '["112"]');
  assert(say(KOSTYA, '/cancel @maria_test')[0].text.startsWith('Я бот Studio MYXA'));
});

const active = (u) => { const r = S.sheets['Бот · подписчики'].rows.filter((x) => x && String(x[0]) === String(u.id)); assert.strictEqual(r.length, 1, 'одна строка на человека'); return r[0][5]; };
const tick = (user) => { const n = S.tg.length; rbTick(); return S.tg.slice(n).filter((c) => c.method === 'sendMessage' && String(c.payload.chat_id) === String(user.id)).map((c) => c.payload.text); };
const LEO = { id: 507, first_name: 'Лев', username: 'leo_test' };
const MIA = { id: 508, first_name: 'Мия', username: 'mia_test' };

ok('/stop: напоминаний о сроке и накануне нет, снятие по сроку приходит; вернул — напоминание придёт', () => {
  addBooking('RLEO1', 'F-3012-18', LEO, 'выкуплена', '24.12.2026 12:00', 'EEEEEEEE');
  addBooking('RMIA1', 'F-3012-18', MIA, 'ждёт оплаты', '24.12.2026 12:00');
  const m = say(LEO, '/stop');
  assert(m.length === 1 && m[0].text.startsWith('Хорошо, больше не буду напоминать'));
  assert.deepStrictEqual(m[0].reply_markup.inline_keyboard, [[{ text: '🔔 Вернуть напоминания', callback_data: 'on' }]]);
  say(MIA, '/stop');
  assert.deepStrictEqual([active(LEO), active(MIA)], ['нет', 'нет']);
  // обещаний напомнить больше нет
  addBooking('RLEO2', 'F-2812-16', LEO, 'выкуплена', '24.12.2026 12:00', 'GGGGGGGG');
  const my = reply(LEO, '/my')[0].text;
  assert(my.startsWith('🎟 <b>Ваши билеты</b>') && my.endsWith('Напоминания у вас выключены. Включить — /start.'), my);
  booking('RLEO2')[12] = 'отменена';
  const mw = reply(MIA, '/my')[0].text;
  assert(mw.includes('Чтобы выкупить') && mw.includes('Напоминания у вас выключены'), mw);
  const b = rbBooking_('RLEO1');
  const show = tkShow_(b.show);
  [rbTextPaid_(b, show, rbStart_(show), false), rbTextGoing_(b, show, rbStart_(show))].forEach((t) => assert(t.includes('Напоминания у вас выключены') && !/пришлём напоминание/.test(t), t));
  assert(rbTextPaid_(rbBooking_('RPAID1'), show, rbStart_(show), false).includes('Накануне пришлём напоминание.'), 'у остальных — как было');
  const mail = Object.assign({}, b, { channel: 'email' });
  assert(rbTextPaid_(mail, show, rbStart_(show), false).includes('Накануне пришлём напоминание.'), 'на письма /stop не действует');
  // срок выкупа близко: напоминания нет, а о снятии сообщаем
  at('24.12.2026 10:00');
  assert.deepStrictEqual(tick(MIA), []);
  assert.strictEqual(booking('RMIA1')[14], '');
  at('24.12.2026 12:01');
  const gone = tick(MIA);
  assert(gone.length === 1 && gone[0].includes('снята'), gone.join('|'));
  // за сутки: молчим, отметку не ставим; остальным приходит
  at('29.12.2026 18:01');
  const n = S.tg.length;
  assert.deepStrictEqual(tick(LEO), []);
  assert(S.tg.slice(n).some((c) => String(c.payload.chat_id) === '502' && c.payload.text.includes('Напоминаем')), 'у кого включено — пришло');
  assert.strictEqual(booking('RLEO1')[15], '');
  // вернул кнопкой — напоминание приходит на ближайшей проверке, один раз
  const c = press(LEO, 'on');
  assert.deepStrictEqual(c.map((x) => x.method), ['answerCallbackQuery', 'editMessageReplyMarkup', 'sendMessage']);
  assert.strictEqual(c[2].payload.text, '🔔 Напоминания снова включены.');
  assert.strictEqual(active(LEO), 'да');
  assert(tick(LEO)[0].includes('Напоминаем'));
  assert.deepStrictEqual(tick(LEO), []);
  // вернул командой /start
  assert.strictEqual(say(MIA, '/start')[0].text.split('.')[0], '🔔 Напоминания снова включены');
  assert.strictEqual(active(MIA), 'да');
  assert(!say(MIA, '/start').some((x) => x.text.includes('снова включены')));
  at('23.12.2026 16:00');
});

ok('кнопки прежней версии под записями через формы — вежливый ответ и афиша', () => {
  const c = press(GONE, 'x|12|2312202616').filter((x) => x.method === 'sendMessage');
  assert(c[0].payload.text.startsWith('Эта кнопка больше не работает') && c[1].payload.text === AFISHA);
});

ok('setup: вебхук и команды; таймеры версии с формами убираются, в том числе сами', () => {
  const make = () => ['sendReminders', 'onNewRegistration', 'pollTelegram', 'rbTick'].map((f) => ({ getHandlerFunction: () => f }));
  let list = make();
  const real = [ScriptApp.getProjectTriggers, ScriptApp.deleteTrigger];
  ScriptApp.getProjectTriggers = () => list.slice();
  ScriptApp.deleteTrigger = (t) => { list = list.filter((x) => x !== t); };
  sendReminders();
  assert.deepStrictEqual(list.map((t) => t.getHandlerFunction()), ['rbTick']);
  list = make();
  const n = S.tg.length;
  setup();
  assert.deepStrictEqual(list.map((t) => t.getHandlerFunction()), ['rbTick']);
  const c = S.tg.slice(n);
  assert.strictEqual(c.find((x) => x.method === 'setWebhook').payload.url, 'https://script.google.com/macros/s/ABC/exec?key=KEY');
  assert.deepStrictEqual(c.find((x) => x.method === 'setMyCommands').payload.commands.map((x) => x.command), ['afisha', 'my', 'stop']);
  [ScriptApp.getProjectTriggers, ScriptApp.deleteTrigger] = real;
});

ok('сбой в брони не ломает ответ бота', () => {
  const real = globalThis.rbSendMine_;
  globalThis.rbSendMine_ = () => { throw new Error('проверка сбоя'); };
  assert(reply(PAID, '/my')[0].text.startsWith('Пока у вас нет билетов и записей'));
  globalThis.rbSendMine_ = undefined; // «Бронь.gs» ещё старая
  assert(reply(PAID, '/my')[0].text.startsWith('Пока у вас нет билетов и записей'));
  globalThis.rbSendMine_ = real;
});

console.info('\nБот-напоминалка: все проверки пройдены: ' + passed);
const errs = S.logs.filter((l) => l.startsWith('ERR') && !l.includes('проверка сбоя'));
assert.deepStrictEqual(errs, [], 'ошибки в журнале');

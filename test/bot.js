// Проверка бота-напоминалки (Бот.gs вместе с Билеты.gs и Бронь.gs) на имитации Apps Script: ответы Телеграму, /start, /my, брони.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { install } = require('./gas');

const S = install();
Utilities.sleep = () => {};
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
const form = ss.insertSheet('Именинный пирог');
form.appendRow(['Отметка времени', 'Телеграм', 'Дети', 'Взрослые', 'Дата']);

const d = (s) => Utilities.parseDate(s, 'Europe/Belgrade', 'dd.MM.yyyy HH:mm');
const addBooking = (id, show, user, status, deadline, codes) => rbSheet_().appendRow([id, d('22.12.2026 12:00'), show, user.first_name, user.username ? '@' + user.username : '',
  String(user.id), 0, 1, 0, 0, 2, 3600, status, d(deadline), '', '', '', '', codes || '', '', '[]']);

const KOSTYA = { id: 111, first_name: 'Константин', username: 'hd_bonik' };
const WAIT = { id: 501, first_name: 'Ирина', username: 'irina_test' };
const PAID = { id: 502, first_name: 'Юлия', username: 'julia_test' };
const BOTH = { id: 503, first_name: 'Анна' }; // без @ника
const GONE = { id: 504, first_name: 'Пётр', username: 'petr_test' };
const FORM = { id: 505, first_name: 'Мария', username: 'maria_test' };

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

ok('/start новичку: одно приветствие с кнопкой афиши; /my — «записей нет» и кнопка', () => {
  const m = say(GONE, '/start');
  assert.strictEqual(m.length, 1, m.map((x) => x.text).join(' | '));
  assert(m[0].text.startsWith('🔔 Вы подключены к Studio MYXA. Билетов и записей'));
  assert(m[0].reply_markup.inline_keyboard[0][0].web_app.url.includes('/book/?api='));
  const my = say(GONE, '/my');
  assert(my[0].text.startsWith('Пока у вас нет записей') && my[1].text === AFISHA);
  assert.deepStrictEqual(say(GONE, '/afisha').map((x) => x.text), [AFISHA]);
});

ok('афиша пуста — ответы как в первой версии', () => {
  const real = globalThis.rbShows_;
  globalThis.rbShows_ = () => [];
  const m = say(GONE, '/start');
  assert(m[0].text.includes('Сейчас у вас нет записей') && !m.some((x) => x.text === AFISHA));
  assert.strictEqual(say(GONE, '/my').length, 1);
  assert(say(GONE, '/afisha')[0].text.startsWith('Уже записались, а я вас не вижу?'));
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

addBooking('RWAIT1', 'F-2812-16', WAIT, 'ждёт оплаты', '24.12.2026 12:00');
addBooking('RPAID1', 'F-3012-18', PAID, 'выкуплена', '23.12.2026 12:00', 'ZQ6EDLQ6');
addBooking('RBOTH1', 'F-3012-18', BOTH, 'выкуплена', '23.12.2026 12:00', 'AAAAAAAA');
addBooking('RBOTH2', 'F-2812-16', BOTH, 'ждёт оплаты', '24.12.2026 15:00');
addBooking('RGONE1', 'F-2812-16', GONE, 'отменена', '23.12.2026 12:00');
addBooking('RGONE2', 'F-2812-16', GONE, 'истекла', '23.12.2026 12:00');
addBooking('RGONE3', 'F-1912-16', GONE, 'выкуплена', '18.12.2026 12:00', 'BBBBBBBB');

ok('/my: бронь ждёт выкупа — срок, контакт Анастасии и отмена', () => {
  // ещё не подписан: бронировал в мини-приложении, боту ничего не писал
  const m = reply(WAIT, '/my');
  assert.strictEqual(m.length, 1, 'только брони, без «записей нет»: ' + m.map((x) => x.text).join(' | '));
  assert(m[0].text.includes('«Финдус и Рождество» — пн, 28 декабря в 16:00\n1 билет на 2 человек, 3 600 дин.\n⏳ Забронировано, выкупить до <b>чт, 24 декабря в 12:00</b>.'), m[0].text);
  assert(m[0].text.includes('напишите Анастасии') && !m[0].text.includes('Выкуплено'));
  const kb = m[0].reply_markup.inline_keyboard.flat();
  assert.deepStrictEqual(kb.map((b) => b.text), ['Написать Анастасии', 'Мои брони · отменить']);
  assert(kb[1].web_app.url.endsWith('&view=my'));
  assert.strictEqual(reply(WAIT, '/my').length, 1);
});

ok('/my и /start: выкупленные билеты — без просьбы выкупить', () => {
  ['/start', '/my'].forEach((c) => {
    const m = reply(PAID, c);
    assert.strictEqual(m.length, 1);
    assert(m[0].text.includes('✅ Выкуплено') && m[0].text.includes('ср, 30 декабря в 18:00') && !m[0].text.includes('Чтобы выкупить'), m[0].text);
    assert.deepStrictEqual(m[0].reply_markup.inline_keyboard.flat().map((b) => b.text), ['📍 Открыть на карте']);
  });
});

ok('подарок в /my — без суммы', () => {
  const u = { id: 506, first_name: 'Вера', username: 'vera_test' };
  addBooking('RGIFT1', 'F-2812-16', u, 'выкуплена', '23.12.2026 12:00', 'DDDDDDDD');
  const sh = S.sheets['Брони'];
  sh.getRange(sh.getLastRow(), 22).setValue('да');
  const t = reply(u, '/my')[0].text;
  assert(t.includes('1 билет на 2 человек\n🎁 Подарок. Билет с QR — в этом чате') && !t.includes('дин.') && !t.includes('Выкуплено'), t);
});

ok('две брони: по порядку показов; без @ника — просьба написать самому', () => {
  const t = reply(BOTH, '/my')[0].text;
  assert(t.indexOf('28 декабря') < t.indexOf('30 декабря') && t.includes('не указано имя пользователя'), t);
});

ok('отменённые, истёкшие и прошедшие не показываются', () => {
  assert(reply(GONE, '/my')[0].text.startsWith('Пока у вас нет записей'));
});

ok('продажи на показ закрыты — билет в /my остаётся', () => {
  const rows = S.sheets['Показы'].rows;
  const r = rows.find((x) => x[0] === 'F-3012-18');
  r[15] = '23.12.2026';
  assert(reply(PAID, '/my')[0].text.includes('30 декабря'));
  r[15] = '';
});

ok('бронь и запись через форму вместе: приходят оба сообщения', () => {
  form.appendRow(['20.12.2026 10:00:00', '@maria_test', '1', '1', '17 января 2027 в 16:00']);
  addBooking('RFORM1', 'F-2812-16', FORM, 'выкуплена', '23.12.2026 12:00', 'CCCCCCCC');
  let m = reply(FORM, '/start');
  assert(m.length === 2 && m[0].text.includes('Ваши билеты') && m[1].text.startsWith('Нашёл вашу запись'), JSON.stringify(m.map((x) => x.text)));
  m = reply(FORM, '/my');
  assert(m.length === 2 && m[1].text.startsWith('Ваши записи:\n• «Именинный пирог»'));
});

ok('организатор — обычный зритель: без приветствия, /cancel и уведомлений; старое меню снимается один раз', () => {
  addBooking('RKOST1', 'F-2812-16', KOSTYA, 'ждёт оплаты', '24.12.2026 12:00');
  S.props.ADMIN_CHATS = '["111","112"]';
  const n = S.tg.length;
  const m = reply(KOSTYA, '/start');
  assert(m.length === 1 && m[0].text.includes('Ваши билеты'), JSON.stringify(m.map((x) => x.text)));
  say(KOSTYA, '/start');
  assert.deepStrictEqual(S.tg.slice(n).filter((c) => c.method.endsWith('MyCommands')).map((c) => [c.method, c.payload.scope]), [['deleteMyCommands', { type: 'chat', chat_id: 111 }]]);
  assert.strictEqual(S.props.ADMIN_CHATS, '["112"]');
  assert(say(KOSTYA, '/cancel @maria_test')[0].text.startsWith('Я бот-напоминалка'));
  // новая запись через форму организаторам не приходит
  const k = S.tg.length;
  onNewRegistration({ range: { getSheet: () => form, getRow: () => 2 } });
  assert.deepStrictEqual(S.tg.slice(k).filter((c) => c.method === 'sendMessage').map((c) => String(c.payload.chat_id)), ['505'], 'только подтверждение зрителю');
});

ok('напоминание и «Не приду» по записи через форму — без сообщений организаторам', () => {
  at('16.01.2027 16:05');
  let n = S.tg.length;
  sendReminders();
  const r = S.tg.slice(n).filter((c) => c.method === 'sendMessage');
  assert.deepStrictEqual(r.map((c) => String(c.payload.chat_id)), ['505']);
  const data = r[0].payload.reply_markup.inline_keyboard[0][0].callback_data;
  n = S.tg.length;
  doPost({ parameter: { key: 'KEY' }, postData: { contents: JSON.stringify({ update_id: ++upd, callback_query: { id: 'q', from: FORM, data: data.replace(/^x/, 'X'), message: { chat: { id: FORM.id }, message_id: 5, reply_markup: r[0].payload.reply_markup } } }) } });
  const c = S.tg.slice(n).filter((x) => x.method === 'sendMessage');
  assert(c.length === 1 && String(c[0].payload.chat_id) === '505' && c[0].payload.text.startsWith('Спасибо, что предупредили!') && !c[0].payload.text.includes('организатор'), JSON.stringify(c.map((x) => x.payload)));
  at('23.12.2026 16:00');
});

ok('сбой в брони не ломает ответ бота', () => {
  const real = globalThis.rbSendMine_;
  globalThis.rbSendMine_ = () => { throw new Error('проверка сбоя'); };
  assert(reply(PAID, '/my')[0].text.startsWith('Пока у вас нет записей'));
  globalThis.rbSendMine_ = undefined; // «Бронь.gs» ещё старая
  assert(reply(PAID, '/my')[0].text.startsWith('Пока у вас нет записей'));
  globalThis.rbSendMine_ = real;
});

console.info('\nБот-напоминалка: все проверки пройдены: ' + passed);
const errs = S.logs.filter((l) => l.startsWith('ERR') && !l.includes('проверка сбоя'));
assert.deepStrictEqual(errs, [], 'ошибки в журнале');

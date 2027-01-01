// Проверка брони (Бронь.gs вместе с Билеты.gs) на имитации Apps Script.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { install, initData } = require('./gas');

const S = install();
const src = ['Билеты.gs', 'Бронь.gs'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'apps-script', f), 'utf8')).join('\n');
vm.runInThisContext(src, { filename: 'Билеты.gs+Бронь.gs' });

// часы под управлением теста (время Белграда, декабрь = UTC+1)
let NOW = 0;
const at = (s) => { NOW = Utilities.parseDate(s, 'Europe/Belgrade', 'dd.MM.yyyy HH:mm').getTime(); };
globalThis.rbNowMs_ = () => NOW;
globalThis.tkToday_ = () => Number(Utilities.formatDate(new Date(NOW), 'Europe/Belgrade', 'yyyyMMdd'));

const TK_TOKEN = '111:TICKETS';
const RB_TOKEN = '222:REMINDER';
S.props.TK_BOT_TOKEN = TK_TOKEN;
S.props.BOT_TOKEN = RB_TOKEN;
S.props.WEBAPP_URL = 'https://script.google.com/macros/s/ABC/exec';
S.props.TK_SCANNER_URL = 'https://konstantinmukhanov.github.io/myxa-tickets/';

let upd = 1;
const tg = (token, method) => S.tg.filter((c) => c.token === token && (!method || c.method === method));
const lastTo = (token, method, chat) => tg(token, method).filter((c) => !chat || String(c.payload.chat_id) === String(chat)).pop();
const mark = () => S.tg.length;
const since = (n, token, method) => S.tg.slice(n).filter((c) => c.token === token && (!method || c.method === method));
function botMsg(from, text) {
  return tkDoPost({ parameter: { tk: 'bot', key: S.props.TK_WEBHOOK_KEY }, postData: { contents: JSON.stringify({ update_id: ++upd, message: { chat: { id: from.id, type: 'private' }, from, text } }) } });
}
function botBtn(from, data, mid) {
  return tkDoPost({ parameter: { tk: 'bot', key: S.props.TK_WEBHOOK_KEY }, postData: { contents: JSON.stringify({ update_id: ++upd, callback_query: { id: 'q' + upd, from, data, message: { chat: { id: from.id }, message_id: mid || 77 } } }) } });
}
function rb(user, body, token) {
  // срок подписи проверяется по настоящим часам, поэтому initData — с текущей датой
  const init = user ? initData(token || RB_TOKEN, user) : '';
  const out = tkDoPost({ parameter: { tk: 'rb' }, postData: { contents: JSON.stringify(Object.assign({ initData: init }, body)) } });
  return JSON.parse(out.content);
}
const rows = (n) => S.sheets[n].rows.slice(1).filter((r) => r && r.length && r[0] !== '' && r[0] !== undefined);
const booking = (id) => rows('Брони').find((r) => r[0] === id);
const answerText = () => tg(TK_TOKEN, 'answerCallbackQuery').pop().payload.text;
let passed = 0;
const ok = (name, fn) => {
  Object.keys(S.cache).forEach((k) => { if (k === 'rb_public' || k === 'rb_public2' || k.startsWith('rb_rl_')) delete S.cache[k]; });
  fn(); passed++; console.info('✓ ' + name);
};

const KOSTYA = { id: 111, first_name: 'Константин', username: 'hd_bonik' };
const NASTYA = { id: 112, first_name: 'Настя', username: 'mukhanova_illustrator' };
const KSENIA = { id: 222, first_name: 'Ксения' };
const ANNA = { id: 901, first_name: 'Анна', last_name: 'Петрова', username: 'anna_p' };
const IVAN = { id: 902, first_name: 'Иван' }; // без ника
const OLGA = { id: 903, first_name: 'Ольга', username: 'olga' };
const BLOCKED = { id: 904, first_name: 'Закрытый', username: 'closed' };

at('20.12.2026 10:00');
let tgTpl;

ok('настройка: tkSetup + rbSetup — лист «Брони», колонки в «Показах», таймер раз в 10 минут', () => {
  const admLink = tkSetup();
  botMsg(KOSTYA, '/start inv_' + admLink.split('inv_')[1]);
  const staffInvite = (role) => {
    botMsg(KOSTYA, '/invite');
    botBtn(KOSTYA, 'inv|' + role);
    botBtn(KOSTYA, 'aca'); // все показы, и будущие
    botBtn(KOSTYA, 'acok');
    return tg(TK_TOKEN, 'editMessageText').pop().payload.text.match(/inv_([A-Z2-9]+)/)[1];
  };
  botMsg(NASTYA, '/start inv_' + staffInvite('staff')); // сотрудник ведёт брони, контролёр — нет
  const kbN = lastTo(TK_TOKEN, 'sendMessage', 112).payload.reply_markup.keyboard.flat().map((b) => b.text);
  assert.deepStrictEqual(kbN, ['📋 Показы', '🎫 Брони', '🖨 Выпустить', '📊 Отчёт', '❓ Помощь']);
  botMsg(KSENIA, '/start inv_' + staffInvite('door'));
  // /version: какой код опубликован — только админу
  botMsg(KOSTYA, '/version');
  const ver = lastTo(TK_TOKEN, 'sendMessage', 111).payload.text;
  assert(/^<b>Опубликованный код<\/b>\nБилеты — версия 2 от \d\d\.\d\d\.\d{4}, \d\d:\d\d\nБронь — версия 2 от /.test(ver) && !ver.includes('⚠️'), ver);
  botMsg(KSENIA, '/version');
  assert.strictEqual(lastTo(TK_TOKEN, 'sendMessage', KSENIA.id).payload.text, 'Это для администратора.');
  const url = rbSetup();
  assert(S.sheets['Брони']);
  assert.deepStrictEqual(S.sheets['Брони'].rows[0].slice(0, 3), ['ID', 'Создана', 'Показ']);
  assert.deepStrictEqual(S.sheets['Показы'].rows[0].slice(12, 15), ['На двоих, дин.', 'Бронь', 'Макет Telegram']);
  const trig = S.triggers.filter((x) => x.getHandlerFunction() === 'rbTick');
  assert.strictEqual(trig.length, 1);
  assert.strictEqual(trig[0].every, 10);
  rbSetup();
  assert.strictEqual(S.triggers.filter((x) => x.getHandlerFunction() === 'rbTick').length, 1, 'повторный rbSetup не плодит таймеры');
  assert.strictEqual(S.props.RB_BOT_USERNAME, 'myxa_reminder_bot');
  assert.strictEqual(url, 'https://konstantinmukhanov.github.io/myxa-tickets/book/?api=' + encodeURIComponent(S.props.WEBAPP_URL + '?tk=rb'));
  // показы в студии
  tgTpl = __makeTgTemplate();
  const tpl = 'https://docs.google.com/presentation/d/' + tgTpl + '/edit';
  const studio = (code, date, time) => [code, 'Финдус и Рождество', date, time, 26, 2000, 6400, 'Studio MYXA', '', 5100, 'Нови-Сад, Максима Горког 53, кв. 11', '4–8 лет', 3600, 'да', tpl];
  const sh = S.sheets['Показы'];
  [studio('F-2812-16', '28.12.2026', '16:00'), studio('F-2812-18', '28.12.2026', '18:00'), studio('F-3012-16', '30.12.2026', '16:00'), studio('F-3012-18', '30.12.2026', '18:00')]
    .forEach((r) => sh.appendRow(r));
});

ok('публичный список: только показы с бронью, свободные места, цены, без имён', () => {
  const r = rb(null, { action: 'public' });
  assert(r.ok);
  assert.strictEqual(r.bot, 'myxa_reminder_bot');
  assert.strictEqual(r.app, 'afisha');
  assert.deepStrictEqual(r.shows.map((s) => s.code), ['F-2812-16', 'F-2812-18', 'F-3012-16', 'F-3012-18']);
  const s = r.shows[0];
  assert.deepStrictEqual([s.free, s.cap, s.open, s.day, s.weekday, s.time], [26, 26, true, 'пн, 28 декабря', 'понедельник', '16:00']);
  assert.deepStrictEqual(s.prices, { 1: 2000, 2: 3600, 3: 5100, 4: 6400 });
  assert.strictEqual(s.closesAt, 'вс, 27 декабря в 16:00');
  assert(!JSON.stringify(r).includes('Анна'));
});

ok('без подписи или с подписью чужого бота — отказ', () => {
  assert.strictEqual(rb(null, { action: 'init' }).error, 'auth');
  assert.strictEqual(rb(ANNA, { action: 'init' }, TK_TOKEN).error, 'auth');
  const r = rb(ANNA, { action: 'init' });
  assert(r.ok);
  assert.deepStrictEqual(r.me, { name: 'Анна Петрова', nick: '@anna_p' });
  assert.deepStrictEqual(r.mine, []);
  assert.deepStrictEqual(r.contacts.map((c) => c.url), ['https://t.me/mukhanova_illustrator']);
});

let annaId;
ok('бронь: зрителю подтверждение от напоминалки, Константину и Насте — сообщение с кнопками', () => {
  at('22.12.2026 12:00');
  const n = mark();
  const r = rb(ANNA, { action: 'book', show: 'F-2812-16', name: '  Анна ', n: { 1: 1, 3: 1 }, src: 'meta' });
  assert(r.ok, JSON.stringify(r));
  annaId = r.booking.id;
  assert(/^R[A-Z2-9]{5}$/.test(annaId));
  assert.deepStrictEqual([r.booking.seats, r.booking.sum, r.booking.list], [4, 7100, '1 билет на 1 человека, 1 билет на 3 человек']);
  assert.strictEqual(r.booking.deadline, 'ср, 23 декабря в 12:00');
  const row = booking(annaId);
  assert.deepStrictEqual([row[2], row[3], row[4], row[5], row[6], row[8], row[10], row[11], row[12], row[19]],
    ['F-2812-16', 'Анна', '@anna_p', '901', 1, 1, 4, 7100, 'ждёт оплаты', 'meta']);
  const toViewer = since(n, RB_TOKEN, 'sendMessage');
  assert.strictEqual(toViewer.length, 2);
  const msg = toViewer[0].payload;
  assert.strictEqual(toViewer[1].payload.text, 'Все ваши билеты и брони — по кнопке «🎟 Мои билеты» внизу.');
  assert.deepStrictEqual(toViewer[1].payload.reply_markup, { keyboard: [[{ text: '🎟 Мои билеты' }]], resize_keyboard: true, is_persistent: true });
  assert.strictEqual(String(msg.chat_id), '901');
  assert(msg.text.startsWith('Здравствуйте, Анна! Вы забронировали билеты на «Финдус и Рождество», понедельник, 28 декабря, в 16:00.'), msg.text);
  assert(msg.text.includes('4 места, <b>7 100 дин.</b>') && msg.text.includes('до <b>ср, 23 декабря в 12:00</b>'));
  const kb = msg.reply_markup.inline_keyboard;
  assert.deepStrictEqual(kb.slice(0, 1).map((x) => x[0].url), ['https://t.me/mukhanova_illustrator'], 'зрителю — только контакт Насти');
  assert(msg.text.includes('напишите Анастасии') && kb[0][0].text === 'Написать Анастасии' && !msg.text.includes('Константин'));
  assert(kb[1][0].web_app.url.endsWith('&view=my'));
  const team = since(n, TK_TOKEN, 'sendMessage');
  assert.deepStrictEqual(team.map((c) => String(c.payload.chat_id)).sort(), ['111', '112'], 'Константин и Настя, без Ксении');
  assert(team[0].payload.text.includes('Анна @anna_p') && team[0].payload.text.includes('Свободно ещё: 22 из 26'));
  assert.deepStrictEqual(team[0].payload.reply_markup.inline_keyboard.slice(0, 2).map((r) => r.map((b) => b.callback_data)), [['rb|ok|' + annaId, 'rb|g|' + annaId], ['rb|e|' + annaId, 'rb|x|' + annaId]]);
  assert.strictEqual(team[0].payload.reply_markup.inline_keyboard[2][0].url, 'https://t.me/anna_p');
  assert.strictEqual(team[0].payload.text.split('\n')[0], '<b>🎫 Бронь · Финдус и Рождество, пн, 28 декабря в 16:00</b>', 'первая строка целиком жирная');
  assert.deepStrictEqual(team[0].payload.text.split('\n').map((l) => (l ? 1 : 0)), [1, 1, 0, 1, 1, 0, 1], 'показ и зритель, билеты и срок, свободные места — через пустую строку');
  assert.strictEqual(JSON.parse(booking(annaId)[20]).length, 2, 'сообщения команде запомнены');
  assert.strictEqual(rb(null, { action: 'public' }).shows[0].free, 22);
});

ok('вторая бронь на тот же показ, больше 6 мест, пустая — отказ', () => {
  assert.strictEqual(rb(ANNA, { action: 'book', show: 'F-2812-16', name: 'Анна', n: { 1: 1 } }).error, 'exists');
  assert.strictEqual(rb(IVAN, { action: 'book', show: 'F-2812-16', name: 'Иван', n: { 4: 1, 3: 1 } }).error, 'count');
  assert.strictEqual(rb(IVAN, { action: 'book', show: 'F-2812-16', name: 'Иван', n: {} }).error, 'count');
  assert.strictEqual(rb(IVAN, { action: 'book', show: 'F-2812-16', name: '', n: { 1: 1 } }).error, 'name');
  assert.strictEqual(rb(IVAN, { action: 'book', show: 'F-1912-16', name: 'Иван', n: { 1: 1 } }).error, 'show', 'белградский показ без брони');
  // на другой показ Анна бронировать может
  assert(rb(ANNA, { action: 'book', show: 'F-3012-18', name: 'Анна', n: { 2: 1 } }).ok);
});

ok('формула в имени обезвреживается; зритель без ника — сообщение команде всё равно приходит', () => {
  const n = mark();
  const r = rb(IVAN, { action: 'book', show: 'F-2812-16', name: '=HYPERLINK("x")', n: { 2: 1 } });
  assert(r.ok);
  const row = booking(r.booking.id);
  assert.strictEqual(row[3], 'HYPERLINK("x")');
  assert.strictEqual(row[4], '');
  const team = since(n, TK_TOKEN, 'sendMessage');
  assert.deepStrictEqual(team.map((c) => String(c.payload.chat_id)).sort(), ['111', '112'], 'оба администратора получили бронь');
  assert.strictEqual(team[0].payload.reply_markup.inline_keyboard.length, 2, 'только кнопки действий, без кнопки по id');
  assert(team[0].payload.text.includes('без ника в Telegram'));
  assert.strictEqual(JSON.parse(row[20]).length, 2, 'сообщения команде запомнены');
  const v = since(n, RB_TOKEN, 'sendMessage')[0].payload.text;
  assert(v.includes('не указано имя пользователя') && v.includes('напишите Анастасии сами'));
  // отмена зрителем меняет оба сообщения команды
  const m2 = mark();
  assert(rb(IVAN, { action: 'cancel', id: r.booking.id }).ok);
  assert.strictEqual(since(m2, TK_TOKEN, 'editMessageText').length, 2);
});

ok('бот не может написать зрителю — бронь не держим', () => {
  S.blockedChats = ['904'];
  const r = rb(BLOCKED, { action: 'book', show: 'F-2812-16', name: 'Закрытый', n: { 1: 2 } });
  assert.strictEqual(r.error, 'write');
  const row = rows('Брони').filter((x) => x[5] === '904').pop();
  assert.strictEqual(row[12], 'отменена');
  assert.strictEqual(rb(null, { action: 'public' }).shows[0].free, 22);
  S.blockedChats = [];
});

ok('мест не хватает — честный ответ, сколько осталось', () => {
  // Ольга берёт 6, ещё четверо по 3 — остаётся 22 − 6 − 12 = 4
  assert(rb(OLGA, { action: 'book', show: 'F-2812-16', name: 'Ольга', n: { 3: 2 } }).ok);
  for (let i = 0; i < 4; i++) {
    assert(rb({ id: 950 + i, first_name: 'Гость' + i }, { action: 'book', show: 'F-2812-16', name: 'Гость ' + i, n: { 3: 1 } }).ok);
  }
  const r = rb({ id: 960, first_name: 'Пётр' }, { action: 'book', show: 'F-2812-16', name: 'Пётр', n: { 3: 1, 2: 1 } });
  assert.deepStrictEqual([r.error, r.free, r.message], ['seats', 4, 'Осталось только 4 места.']);
});

ok('частые попытки с одного аккаунта ограничены', () => {
  const u = { id: 970, first_name: 'Спешащий' };
  let last;
  for (let i = 0; i < 7; i++) last = rb(u, { action: 'book', show: 'F-3012-16', name: 'x', n: {} });
  assert.strictEqual(last.error, 'rate');
});

ok('Ксения не может выкупать, Настя — да: билеты «продан» в «Билетах», зрителю — картинки', () => {
  botBtn(KSENIA, 'rb|ok|' + annaId);
  assert.strictEqual(answerText(), 'Это не ваш показ');
  const n = mark();
  // первое нажатие только переспрашивает: статус и билеты прежние
  botBtn(NASTYA, 'rb|ok|' + annaId, 503);
  const ask = since(n, TK_TOKEN, 'editMessageReplyMarkup').pop().payload;
  assert.strictEqual(ask.message_id, 503);
  assert.deepStrictEqual(ask.reply_markup.inline_keyboard.map((r) => [r[0].text.replace(/\s/g, ' '), r[0].callback_data]), [['Да, деньги получены: 7 100 дин.', 'rb|okok|' + annaId], ['← Назад', 'rb|back|' + annaId]]);
  assert.strictEqual(booking(annaId)[12], 'ждёт оплаты');
  assert.strictEqual(rows('Билеты').filter((t) => t[5] === annaId).length, 0);
  assert.strictEqual(since(n, TK_TOKEN, 'editMessageText').length, 0);
  // «Назад» возвращает прежние кнопки
  botBtn(NASTYA, 'rb|back|' + annaId, 503);
  assert.strictEqual(tg(TK_TOKEN, 'editMessageReplyMarkup').pop().payload.reply_markup.inline_keyboard[0][0].callback_data, 'rb|ok|' + annaId);
  assert.strictEqual(booking(annaId)[12], 'ждёт оплаты');
  botBtn(KSENIA, 'rb|okok|' + annaId);
  assert.strictEqual(booking(annaId)[12], 'ждёт оплаты', 'без прав не помогает и подтверждение');
  botBtn(NASTYA, 'rb|okok|' + annaId);
  assert.strictEqual(answerText(), 'Выкуплено, отправляю билеты');
  const row = booking(annaId);
  assert.deepStrictEqual([row[12], row[16]], ['выкуплена', 'Настя']);
  const codes = row[18].split(' ');
  assert.strictEqual(codes.length, 2);
  const tickets = rows('Билеты').filter((t) => t[5] === annaId);
  assert.deepStrictEqual(tickets.map((t) => [t[1], t[2], t[3], t[4], t[8]]), [
    ['F-2812-16', 'обычный', 2000, 'продан', 'Настя'],
    ['F-2812-16', 'семейный (на 3)', 5100, 'продан', 'Настя'],
  ]);
  // у обоих администраторов сообщение поменялось
  const edits = since(n, TK_TOKEN, 'editMessageText');
  assert.strictEqual(edits.length, 2);
  assert(edits[0].payload.text.includes('✅ Выкуплено — Настя'));
  assert.deepStrictEqual(edits[0].payload.reply_markup.inline_keyboard.map((r) => r[0].text), ['🎁 Это был подарок', 'Написать зрителю'], 'остаётся только «подарок»');
  // повторное нажатие
  botBtn(KOSTYA, 'rb|ok|' + annaId);
  assert(answerText().startsWith('Уже выкуплена'));
  botBtn(KOSTYA, 'rb|okok|' + annaId);
  assert(answerText().startsWith('Уже выкуплена'));
  assert.strictEqual(rows('Билеты').filter((t) => t[5] === annaId).length, 2);
  // задание: сообщение и две картинки
  tkRunJobs();
  const paid = lastTo(RB_TOKEN, 'sendMessage', 901).payload;
  assert(paid.text.startsWith('Спасибо! Билеты на «Финдус и Рождество» пн, 28 декабря в 16:00 выкуплены.'));
  assert(paid.text.includes('Нови-Сад, Максима Горког 53, кв. 11 — на домофоне MUKHANOV, поднимайтесь на последний этаж'));
  assert(paid.text.includes('Накануне пришлём напоминание'));
  assert(paid.reply_markup.inline_keyboard[0][0].url.includes('google.com/maps'));
  const photos = since(n, RB_TOKEN, 'sendPhoto');
  assert.strictEqual(photos.length, 2);
  assert.strictEqual(photos[0].payload.photo.kind, 'png-ticket');
  assert(photos.every((p) => JSON.parse(p.payload.reply_markup).is_persistent), 'с билетом приходит постоянная кнопка');
  // «Мои билеты» присылает те же картинки сразу, без новой сборки; перенесли показ — старые картинки не годятся
  const saved = JSON.parse(booking(annaId)[27]);
  assert.deepStrictEqual(Object.keys(saved.ids), codes);
  assert(Object.values(saved.ids).every((x) => x.startsWith('big')), 'крупный размер');
  const again = mark();
  assert(rbSendTicketsAgain_(rbBooking_(annaId), tkShow_('F-2812-16'), rbStart_(tkShow_('F-2812-16')), '901'));
  assert.deepStrictEqual(since(again, RB_TOKEN, 'sendPhoto').map((p) => p.payload.photo), codes.map((c) => saved.ids[c]));
  assert.deepStrictEqual(since(again, RB_TOKEN, 'sendPhoto').map((p) => !!p.payload.reply_markup), [false, true], 'карта — под последним');
  assert.deepStrictEqual(rbPhotoIds_(rbBooking_(annaId), tkShow_('F-3012-16')), {});
  assert.strictEqual(photos[1].payload.caption, 'Финдус и Рождество · 28.12, 16:00 · билет на 3 человек · код ' + codes[1].slice(0, 4) + '-' + codes[1].slice(4));
  // в копии макета: два слайда, метки заменены, QR вставлен, копия в корзине
  const copy = Object.values(S.files).find((f) => f.title && f.title.startsWith('Билеты Telegram'));
  assert.strictEqual(copy.pres.slides.length, 2);
  assert(copy.trashed);
  const texts = copy.pres.slides[1].shapes.map((s) => s.text);
  assert(texts.includes('Финдус и Рождество') && texts.includes('пн, 28 декабря · 16:00') && texts.includes('Билет на 3 человек'));
  assert(texts.includes(codes[1].slice(0, 4) + '-' + codes[1].slice(4)));
  assert(copy.pres.slides.every((sl) => sl.shapes.some((s) => s.replacedWith && s.replacedWith.url.includes('MYXA-'))));
  const sentText = lastTo(TK_TOKEN, 'sendMessage', 112).payload.text;
  assert(/^🎟 Билеты отправлены на сумму \d[\d ]* дин\. · Анна/.test(sentText), sentText);
  assert.deepStrictEqual(since(n, TK_TOKEN, 'sendMessage').filter((c) => c.payload.text.startsWith('🎟 Билеты отправлены')).map((c) => String(c.payload.chat_id)).sort(), ['111', '112'], 'второму админу тоже, каждому один раз');
  // билет проходит на входе обычным сканером
  const r = JSON.parse(tkDoPost({ parameter: { tk: 'api' }, postData: { contents: JSON.stringify({ initData: initData(TK_TOKEN, KSENIA), action: 'scan', mode: 'check', show: 'F-2812-16', code: 'MYXA-' + codes[1] }) } }).content).result;
  assert.strictEqual(r.title, 'Проходите · семейный, 3 чел.');
  assert.strictEqual(r.stats.soldPersons, 4);
});

ok('мои брони: выкупленная и ждущая видны, выкупленную отменить нельзя', () => {
  const r = rb(ANNA, { action: 'init' });
  assert.deepStrictEqual(r.mine.map((b) => [b.show, b.status, b.paid]), [['F-2812-16', 'выкуплена', true], ['F-3012-18', 'ждёт оплаты', false]]);
  const c = rb(ANNA, { action: 'cancel', id: annaId });
  assert.strictEqual(c.error, 'state');
  assert.strictEqual(rb(OLGA, { action: 'cancel', id: r.mine[1].id }).error, 'not_found', 'чужую бронь отменить нельзя');
});

ok('Slides API закрыт (403) — картинка берётся экспортом презентации', () => {
  const gid = rows('Брони').find((x) => x[3] === 'Гость 3')[0];
  S.failThumbs = true;
  botBtn(KOSTYA, 'rb|okok|' + gid);
  const n = mark();
  tkRunJobs();
  S.failThumbs = false;
  const photo = since(n, RB_TOKEN, 'sendPhoto');
  assert.strictEqual(photo.length, 1);
  assert.strictEqual(photo[0].payload.photo.kind, 'png-export');
  assert(lastTo(TK_TOKEN, 'sendMessage', 111).payload.text.startsWith('🎟 Билеты отправлены'));
  assert(!lastTo(TK_TOKEN, 'sendMessage', 111).payload.text.includes('не собралась'));
});

ok('если картинка не собралась никак — простой QR и предупреждение команде', () => {
  const gid = rows('Брони').find((x) => x[3] === 'Гость 0')[0];
  S.failThumbs = true;
  S.failExport = true;
  botBtn(KOSTYA, 'rb|okok|' + gid);
  const n = mark();
  tkRunJobs();
  S.failThumbs = false;
  S.failExport = false;
  const photo = since(n, RB_TOKEN, 'sendPhoto');
  assert.strictEqual(photo.length, 1);
  assert.strictEqual(photo[0].payload.photo.kind, 'png');
  assert(lastTo(TK_TOKEN, 'sendMessage', 111).payload.text.includes('Картинка билета не собралась'));
  const other = lastTo(TK_TOKEN, 'sendMessage', 112).payload.text;
  assert(other.startsWith('🎟 Билеты отправлены') && !other.includes('не собралась'), 'предупреждение — только тому, кто нажал');
});

ok('подарок: с подтверждением, билет приходит, место занято, денег нет', () => {
  const GIFT = { id: 960, first_name: 'Вера', username: 'vera_test' };
  const b = rb(GIFT, { action: 'book', show: 'F-3012-16', name: 'Вера', n: { 2: 1 } }).booking;
  const before = tkStats_('F-3012-16');
  const free = rb(null, { action: 'public' }).shows.find((x) => x.code === 'F-3012-16').free;
  botBtn(KSENIA, 'rb|g|' + b.id);
  assert.strictEqual(answerText(), 'Это не ваш показ');
  botBtn(NASTYA, 'rb|g|' + b.id, 601);
  const conf = tg(TK_TOKEN, 'editMessageReplyMarkup').pop().payload.reply_markup.inline_keyboard;
  assert.deepStrictEqual(conf.map((r) => r[0].text), ['Да, подарить 2 места бесплатно', '← Назад']);
  assert.strictEqual(booking(b.id)[12], 'ждёт оплаты', 'без подтверждения ничего не происходит');
  const n = mark();
  botBtn(NASTYA, 'rb|gg|' + b.id, 601);
  assert.strictEqual(answerText(), 'Подарено, отправляю билеты');
  const row = booking(b.id);
  assert.deepStrictEqual([row[12], row[16], row[21]], ['выкуплена', 'Настя', 'да']);
  const t = rows('Билеты').filter((x) => x[5] === b.id);
  assert.deepStrictEqual(t.map((x) => [x[2], x[4], x[8], x[11]]), [['на двоих (на 2)', 'продан', 'Настя', 'да']]);
  const st = tkStats_('F-3012-16');
  assert.deepStrictEqual([st.cash - before.cash, st.giftPersons - before.giftPersons, st.byGiver['Настя']], [0, 2, 1]);
  assert.strictEqual(rb(null, { action: 'public' }).shows.find((x) => x.code === 'F-3012-16').free, free, 'место остаётся занятым');
  tkRunJobs();
  const told = since(n, TK_TOKEN, 'sendMessage').filter((c) => c.payload.text.startsWith('🎁 Билеты отправлены (подарок): ')).map((c) => String(c.payload.chat_id)).sort();
  assert.deepStrictEqual(told, ['111', '112'], 'в сообщении видно, что это подарок');
  const msg = since(n, RB_TOKEN, 'sendMessage').pop().payload;
  assert(msg.text.startsWith('🎁 Вам подарили билеты на спектакль «Финдус и Рождество», ср, 30 декабря в 16:00. Ниже ваши билеты'), msg.text);
  assert(!/дин\.|выкуплен/.test(msg.text));
  assert.strictEqual(since(n, RB_TOKEN, 'sendPhoto').length, 1);
  const team = tg(TK_TOKEN, 'editMessageText').pop().payload;
  assert(team.text.includes('🎁 подарок') && team.text.includes('🎁 Подарено — Настя · билеты отправлены') && !team.text.includes('дин.'), team.text);
  assert.deepStrictEqual(team.reply_markup.inline_keyboard.map((r) => r[0].text), ['Написать зрителю']);
  botBtn(KOSTYA, 'rb|ok|' + b.id);
  assert.strictEqual(answerText(), 'Уже подарена (Настя)');
  const mine = rb(GIFT, { action: 'init' }).mine[0];
  assert(mine.gift && mine.paid);
  const chk = JSON.parse(tkDoPost({ parameter: { tk: 'api' }, postData: { contents: JSON.stringify({ initData: initData(TK_TOKEN, KSENIA), action: 'scan', mode: 'check', show: 'F-3012-16', code: t[0][0] }) } }).content).result;
  assert(chk.title.startsWith('Проходите') && chk.sub.includes('подарок'), JSON.stringify(chk));
});

ok('«Это был подарок»: выкупленная бронь становится подарком, зрителю ничего не приходит', () => {
  const U = { id: 961, first_name: 'Лев', username: 'lev_test' };
  const b = rb(U, { action: 'book', show: 'F-3012-16', name: 'Лев', n: { 1: 1, 2: 1 } }).booking;
  const before = tkStats_('F-3012-16').cash;
  botBtn(NASTYA, 'rb|p|' + b.id);
  assert.strictEqual(answerText(), 'Бронь не выкуплена: ждёт оплаты');
  botBtn(NASTYA, 'rb|okok|' + b.id);
  tkRunJobs();
  assert.strictEqual(tkStats_('F-3012-16').cash - before, 5600);
  const last = tg(TK_TOKEN, 'editMessageText').pop().payload;
  assert.strictEqual(last.reply_markup.inline_keyboard[0][0].callback_data, 'rb|p|' + b.id, 'кнопка остаётся и после отправки билетов');
  botBtn(NASTYA, 'rb|p|' + b.id, 602);
  assert.strictEqual(tg(TK_TOKEN, 'editMessageReplyMarkup').pop().payload.reply_markup.inline_keyboard[0][0].text, 'Да, подарок: убрать 5 600 дин. из отчёта');
  botBtn(NASTYA, 'rb|back|' + b.id, 602);
  assert.strictEqual(tg(TK_TOKEN, 'editMessageReplyMarkup').pop().payload.reply_markup.inline_keyboard[0][0].callback_data, 'rb|p|' + b.id);
  // продажи закрыты — деньги сверены, менять нельзя
  const show = S.sheets['Показы'].rows.find((x) => x[0] === 'F-3012-16');
  show[15] = '23.12.2026';
  botBtn(NASTYA, 'rb|pp|' + b.id, 602);
  assert(answerText().startsWith('Продажи на этот показ закрыты'));
  assert.strictEqual(booking(b.id)[21], '');
  show[15] = '';
  const n = mark();
  botBtn(NASTYA, 'rb|pp|' + b.id, 602);
  assert.strictEqual(tkStats_('F-3012-16').cash, before);
  assert.deepStrictEqual(rows('Билеты').filter((x) => x[5] === b.id).map((x) => x[11]), ['да', 'да']);
  assert.strictEqual(since(n, RB_TOKEN).length, 0, 'зрителю ничего не приходит');
  const ed = since(n, TK_TOKEN, 'editMessageText');
  assert(ed.length === 2 && ed.every((c) => c.payload.text.includes('🎁 Подарок, денег нет — Настя') && c.payload.reply_markup.inline_keyboard.length === 1));
  botBtn(KOSTYA, 'rb|pp|' + b.id, 602);
  assert.strictEqual(answerText(), 'Уже отмечена подарком');
});

ok('отмена командой — с подтверждением', () => {
  const gid = rows('Брони').find((x) => x[3] === 'Гость 1')[0];
  botBtn(KOSTYA, 'rb|x|' + gid, 501);
  const conf = tg(TK_TOKEN, 'editMessageReplyMarkup').pop().payload;
  assert.deepStrictEqual(conf.reply_markup.inline_keyboard[0].map((b) => b.callback_data), ['rb|xx|' + gid, 'rb|back|' + gid]);
  assert.strictEqual(booking(gid)[12], 'ждёт оплаты', 'без подтверждения ничего не происходит');
  botBtn(KOSTYA, 'rb|back|' + gid, 501);
  assert.strictEqual(tg(TK_TOKEN, 'editMessageReplyMarkup').pop().payload.reply_markup.inline_keyboard[0][0].callback_data, 'rb|ok|' + gid);
  botBtn(KOSTYA, 'rb|xx|' + gid, 501);
  assert.strictEqual(booking(gid)[12], 'отменена');
  assert(lastTo(RB_TOKEN, 'sendMessage', 951).payload.text.includes('отменена'));
});

ok('зритель отменяет сам — места возвращаются, команде сообщение', () => {
  const gid = rows('Брони').find((x) => x[3] === 'Гость 2')[0];
  const before = rb(null, { action: 'public' }).shows[0].free;
  delete S.cache.rb_public;
  const n = mark();
  assert(rb({ id: 952, first_name: 'Гость2' }, { action: 'cancel', id: gid }).ok);
  assert.strictEqual(booking(gid)[12], 'отменена');
  assert.strictEqual(rb(null, { action: 'public' }).shows[0].free, before + 3);
  assert(since(n, TK_TOKEN, 'sendMessage').some((c) => c.payload.text.startsWith('✖ Зритель отменил бронь')));
  assert(since(n, TK_TOKEN, 'editMessageText').length === 2);
});

ok('таймер: напоминание о сроке за 3 часа один раз, потом бронь снимается', () => {
  const oid = rows('Брони').find((x) => x[3] === 'Ольга')[0];
  at('23.12.2026 08:00');
  let n = mark();
  rbTick();
  assert.strictEqual(since(n, RB_TOKEN, 'sendMessage').length, 0, 'рано');
  at('23.12.2026 09:05');
  rbTick();
  const rem = since(n, RB_TOKEN, 'sendMessage');
  assert(rem.length >= 1 && rem.every((c) => c.payload.text.includes('действует до <b>ср, 23 декабря в 12:00</b>')));
  assert(rem.some((c) => String(c.payload.chat_id) === '903'));
  n = mark();
  rbTick();
  assert.strictEqual(since(n, RB_TOKEN, 'sendMessage').length, 0, 'второй раз не напоминает');
  at('23.12.2026 12:00');
  rbTick();
  assert.strictEqual(booking(oid)[12], 'истекла');
  const exp = since(n, RB_TOKEN, 'sendMessage').find((c) => String(c.payload.chat_id) === '903').payload;
  assert(exp.text.includes('снята') && exp.text.includes('забронируйте заново'));
  assert(exp.reply_markup.inline_keyboard[0][0].web_app.url.includes('book/'));
  assert(since(n, TK_TOKEN, 'sendMessage').some((c) => c.payload.text.startsWith('⌛ Бронь снята по сроку') && c.payload.text.includes('Ольга')));
  // снятую по сроку выкупить нельзя
  botBtn(KOSTYA, 'rb|ok|' + oid);
  assert(answerText().includes('снята по сроку'));
});

ok('бронь закрывается за 24 часа, срок выкупа — не позже чем за 2 часа до начала', () => {
  at('27.12.2026 15:00');
  const r = rb(OLGA, { action: 'book', show: 'F-2812-16', name: 'Ольга', n: { 1: 1 } });
  assert(r.ok);
  assert.strictEqual(r.booking.deadline, 'пн, 28 декабря в 14:00');
  at('27.12.2026 16:00');
  assert.strictEqual(rb(IVAN, { action: 'book', show: 'F-2812-16', name: 'Иван', n: { 1: 1 } }).error, 'closed');
  const pub = rb(null, { action: 'public' }).shows;
  assert.deepStrictEqual(pub.map((s) => s.open), [false, true, true, true]); // 18:00 закрывается в 18:00 накануне
});

ok('/bron — сводка по показам студии', () => {
  botMsg(KOSTYA, '🎫 Брони');
  const t = lastTo(TK_TOKEN, 'sendMessage', 111).payload.text;
  assert(t.startsWith('<b>Брони и записи</b>'));
  assert(t.includes('Финдус и Рождество, пн, 28 декабря в 16:00'));
  assert(/Продано мест: 10 · ждут оплаты: 1 · свободно: 15 из 26 · бронь закрыта/.test(t), t);
  assert(t.includes('• Ольга, Telegram @olga — 1 место, 2 000 дин., до пн, 28 декабря в 14:00'));
  botMsg(KSENIA, '/bron');
  assert(lastTo(TK_TOKEN, 'sendMessage', 222).payload.text.includes('брони ведут другие'));
});

ok('напоминание ровно за сутки до начала: «завтра», адрес, опоздания; один раз', () => {
  assert.strictEqual(rbWhen_(rbDayBeforeAt_(rbStart_(tkShow_('F-2812-18')))), 'вс, 27 декабря в 18:00'); // у каждого показа своё время
  at('27.12.2026 15:50');
  let n = mark();
  rbTick();
  assert(!since(n, RB_TOKEN, 'sendMessage').some((c) => c.payload.text.includes('Напоминаем')));
  at('27.12.2026 16:00');
  rbTick();
  const day = since(n, RB_TOKEN, 'sendMessage').filter((c) => c.payload.text.includes('Напоминаем'));
  assert.deepStrictEqual(day.map((c) => String(c.payload.chat_id)).sort(), ['901', '950', '953']);
  const t = day.find((c) => String(c.payload.chat_id) === '901').payload;
  assert(t.text.startsWith('Здравствуйте, Анна! Напоминаем, что завтра, пн, 28 декабря, в 16:00 ждём вас на спектакль «Финдус и Рождество» в студии МУХА.'));
  assert(t.text.includes('ВНИМАНИЕ: не опаздывайте!') && t.text.includes('не сможем вас впустить'));
  assert(t.reply_markup.inline_keyboard[0][0].url.includes('Maksima%20Gorkog'));
  n = mark();
  rbTick();
  assert.strictEqual(since(n, RB_TOKEN, 'sendMessage').filter((c) => c.payload.text.includes('Напоминаем')).length, 0);
});

ok('выкуп меньше чем за сутки до начала: правила сразу в сообщении, отдельного напоминания нет', () => {
  const oid = rows('Брони').filter((x) => x[3] === 'Ольга').pop()[0];
  at('27.12.2026 21:00');
  botBtn(KOSTYA, 'rb|okok|' + oid);
  const n = mark();
  tkRunJobs();
  const paid = since(n, RB_TOKEN, 'sendMessage').find((c) => String(c.payload.chat_id) === '903').payload;
  assert(paid.text.includes('после начала спектакля мы уже не сможем вас впустить') && !paid.text.includes('Накануне пришлём'));
  rbTick();
  assert.strictEqual(since(n, RB_TOKEN, 'sendMessage').filter((c) => c.payload.text.includes('Напоминаем')).length, 0);
  // в день спектакля напоминание говорит «сегодня»
  const tx = rbTextDayBefore_({ name: 'Ольга' }, tkShow_('F-2812-16'), rbStart_(tkShow_('F-2812-16')));
  assert(tx.includes('завтра'));
  at('28.12.2026 09:00');
  assert(rbTextDayBefore_({ name: 'Ольга' }, tkShow_('F-2812-16'), rbStart_(tkShow_('F-2812-16'))).includes('сегодня'));
});

ok('прошедшие показы пропадают из афиши; билеты «на двоих» выпускаются и бумажными', () => {
  at('28.12.2026 16:00');
  assert.deepStrictEqual(rb(null, { action: 'public' }).shows.map((s) => s.code), ['F-2812-18', 'F-3012-16', 'F-3012-18']);
  S.sheets['Показы'].rows.forEach((r, i) => { if (i && String(r[0]).startsWith('F-2812')) r[8] = 'https://docs.google.com/presentation/d/' + __makeTemplate(6) + '/edit'; });
  botBtn(KOSTYA, 'n|F-2812-18');
  const kb = tg(TK_TOKEN, 'editMessageText').pop().payload.reply_markup.inline_keyboard.map((r) => r[0].text);
  assert.deepStrictEqual(kb, ['Обычные · 2 000 дин.', 'На двоих · 3 600 дин.', 'Семейные на 3 · 5 100 дин.', 'Семейные на 4 · 6 400 дин.']);
  botBtn(KOSTYA, 'nc|F-2812-18|pair|6');
  tkRunJobs();
  const pair = rows('Билеты').filter((t) => t[1] === 'F-2812-18' && t[2] === 'на двоих (на 2)');
  assert.strictEqual(pair.length, 6);
  const r = JSON.parse(tkDoPost({ parameter: { tk: 'api' }, postData: { contents: JSON.stringify({ initData: initData(TK_TOKEN, KSENIA), action: 'scan', mode: 'door', show: 'F-2812-18', code: pair[0][0] }) } }).content).result;
  assert.strictEqual(r.title, 'Продан · 3 600 дин. · проходите');
  assert(r.sub.endsWith('семейный, 2 чел.'));
});

ok('закрытие продаж: отчёт по открытым, подтверждение, стоп продаж, проверка на входе работает, открыть снова', () => {
  at('29.12.2026 09:00');
  botMsg(KOSTYA, '/report');
  let m = lastTo(TK_TOKEN, 'sendMessage', 111).payload;
  assert(m.text.includes('🟢 <b>Открытые продажи</b>'));
  assert(/На руках по открытым продажам: [\d ]+ дин\./.test(m.text));
  assert(m.text.includes('Всего за всё время'));
  const btn = m.reply_markup.inline_keyboard.map((r) => r[0]).find((b) => b.callback_data === 'cl|F-2812-18');
  assert(btn && btn.text.startsWith('🔒 Закрыть: 28.12 18:00'));
  // напоминание наутро после показа — с 10:00, один раз
  let n = mark();
  rbTick();
  assert(!since(n, TK_TOKEN, 'sendMessage').some((c) => c.payload.text.includes('закройте продажи')), 'до 10:00 молчит');
  at('29.12.2026 10:05');
  rbTick();
  const rem = since(n, TK_TOKEN, 'sendMessage').filter((c) => c.payload.text.includes('закройте продажи'));
  assert(rem.some((c) => c.payload.text.includes('28.12 в 18:00')) && rem.every((c) => String(c.payload.chat_id) === '111'), 'только админам');
  n = mark();
  rbTick();
  assert(!since(n, TK_TOKEN, 'sendMessage').some((c) => c.payload.text.includes('закройте продажи')), 'второй раз не напоминает');
  // закрытие с подтверждением
  botBtn(NASTYA, 'cl|F-3012-18');
  assert.strictEqual(answerText(), 'Только для администраторов');
  botBtn(KOSTYA, 'cl|F-3012-18', 700);
  m = lastTo(TK_TOKEN, 'sendMessage', 111).payload;
  assert(m.text.includes('Закрыть продажи') && m.reply_markup.inline_keyboard[0][0].callback_data === 'clx|F-3012-18');
  assert(!tkShow_('F-3012-18').closed, 'без подтверждения не закрыто');
  botBtn(KOSTYA, 'clx|F-3012-18', 700);
  const sh = tkShow_('F-3012-18');
  assert(sh.closed && sh.closedBy === 'Константин');
  // бронь и афиша
  assert(!rb(null, { action: 'public' }).shows.some((x) => x.code === 'F-3012-18'));
  assert.strictEqual(rb({ id: 990, first_name: 'Поздний' }, { action: 'book', show: 'F-3012-18', name: 'Поздний', n: { 1: 1 } }).error, 'show');
  // продажа на входе остановлена, проверка работает
  const freshAll = rows('Билеты').filter((t) => t[1] === 'F-2812-18' && t[4] === 'создан');
  const fresh = freshAll[0];
  const scanApi = (mode, code) => JSON.parse(tkDoPost({ parameter: { tk: 'api' }, postData: { contents: JSON.stringify({ initData: initData(TK_TOKEN, NASTYA), action: 'scan', mode, show: 'F-2812-18', code }) } }).content).result;
  assert.strictEqual(scanApi('sell', freshAll[1][0]).level, 'ok', 'до закрытия продаётся');
  S.sheets['Показы'].rows.forEach((r) => { if (r[0] === 'F-2812-18') { r[15] = '29.12.2026 10:10:00'; r[16] = 'Константин'; } });
  const door = JSON.parse(tkDoPost({ parameter: { tk: 'api' }, postData: { contents: JSON.stringify({ initData: initData(TK_TOKEN, KSENIA), action: 'scan', mode: 'door', show: 'F-2812-18', code: fresh[0] }) } }).content).result;
  assert.strictEqual(door.title, 'Продажи закрыты');
  assert.strictEqual(scanApi('gift', freshAll[2][0]).title, 'Продажи закрыты');
  const chk = scanApi('check', freshAll[1][0]);
  assert(chk.title.startsWith('Проходите'), 'на входе QR проверяется: ' + chk.title);
  // выпуск новых бумажных — нельзя
  botBtn(KOSTYA, 'n|F-2812-18');
  assert.strictEqual(answerText(), 'Продажи на этот показ закрыты');
  // отчёт: закрытые отдельно, деньги ушли из «на руках»
  botMsg(KOSTYA, '📊 Отчёт');
  m = lastTo(TK_TOKEN, 'sendMessage', 111).payload;
  assert(m.text.includes('🔒 <b>Закрытые</b>') && m.text.includes('Финдус и Рождество, 30.12 в 18:00 — '));
  assert(m.reply_markup.inline_keyboard.some((r) => r[0].callback_data === 'op|F-3012-18'));
  botBtn(KOSTYA, 'op|F-3012-18', 701);
  assert(!tkShow_('F-3012-18').closed);
});

ok('rbCheckTicketImage: пробный билет администратору от напоминалки', () => {
  at('28.12.2026 10:00');
  const n = mark();
  rbCheckTicketImage();
  const p = since(n, RB_TOKEN, 'sendPhoto');
  assert.deepStrictEqual(p.map((c) => String(c.payload.chat_id)), ['111']);
  assert(p[0].payload.caption.startsWith('Пробный билет (не настоящий) · Финдус и Рождество'));
  assert.strictEqual(p[0].payload.photo.kind, 'png-ticket');
});

ok('«🎫 Брони» кнопками: копия брони, выкуп из неё обновляет все сообщения, выкупленные — отдельно', () => {
  at('28.12.2026 11:00');
  const PETR = { id: 981, first_name: 'Пётр', username: 'petr' };
  const p = rb(PETR, { action: 'book', show: 'F-3012-16', name: 'Пётр', n: { 2: 1 } });
  at('28.12.2026 11:30');
  const l = rb({ id: 982, first_name: 'Лида' }, { action: 'book', show: 'F-3012-16', name: 'Лида', n: { 1: 1 } });
  assert(p.ok && l.ok, JSON.stringify([p, l]));
  const list = () => { botMsg(KOSTYA, '🎫 Брони'); return lastTo(TK_TOKEN, 'sendMessage', 111).payload; };
  let v = list();
  let kb = v.reply_markup.inline_keyboard.map((r) => r[0]);
  const paidBtn = kb.pop();
  assert(/^✅ Выкупленные: \d+$/.test(paidBtn.text) && paidBtn.callback_data === 'rb|paid', JSON.stringify(paidBtn));
  assert(v.text.endsWith('Нажмите на бронь — пришлю её с кнопками.'), v.text);
  const mine = kb.filter((b) => [p, l].some((x) => b.callback_data === 'rb|o|' + x.booking.id)).map((b) => b.text);
  assert.deepStrictEqual(mine, ['30.12 16:00 · Пётр @petr · 2 места', '30.12 16:00 · Лида · 1 место'], 'раньше срок — выше');
  assert.strictEqual(kb.length, rows('Брони').filter((r) => r[12] === 'ждёт оплаты').length);
  // копия: тот же текст и кнопки, что в первом сообщении
  const pid = p.booking.id;
  const msgs = () => JSON.parse(booking(pid)[20]);
  const first = msgs();
  assert.strictEqual(first.length, 2);
  botBtn(KOSTYA, 'rb|o|' + pid);
  const copy = lastTo(TK_TOKEN, 'sendMessage', 111).payload;
  assert(copy.text.startsWith('<b>🎫 Бронь · Финдус и Рождество, ср, 30 декабря в 16:00</b>\nПётр @petr') && /Свободно ещё: \d+ из 26$/.test(copy.text), copy.text);
  assert.deepStrictEqual(copy.reply_markup.inline_keyboard.flat().map((b) => b.text), ['✅ Выкуплено', '🎁 Подарить', '⏳ Продлить', '✖ Отменить', 'Написать зрителю']);
  const one = msgs();
  assert.strictEqual(one.length, 3);
  // ещё раз — прежняя копия удаляется, первые сообщения остаются
  let n = mark();
  botBtn(KOSTYA, 'rb|o|' + pid);
  assert.deepStrictEqual(since(n, TK_TOKEN, 'deleteMessage').map((c) => [String(c.payload.chat_id), c.payload.message_id]), [[String(one[2][0]), one[2][1]]]);
  assert.deepStrictEqual(msgs().slice(0, 2), first);
  assert.strictEqual(msgs().length, 3);
  // выкуп из копии: обновились все три сообщения, второй раз выкупить нельзя
  n = mark();
  botBtn(KOSTYA, 'rb|okok|' + pid, msgs()[2][1]);
  assert.strictEqual(since(n, TK_TOKEN, 'editMessageText').filter((c) => c.payload.text.includes('✅ Выкуплено — Константин')).length, 3);
  assert.strictEqual(rows('Билеты').filter((t) => t[5] === pid).length, 1);
  botBtn(NASTYA, 'rb|okok|' + pid);
  assert.strictEqual(answerText(), 'Уже выкуплена (Константин)');
  assert.strictEqual(rows('Билеты').filter((t) => t[5] === pid).length, 1);
  tkRunJobs();
  // теперь она среди выкупленных: список открывается в том же сообщении, копия — с «Это был подарок»
  kb = list().reply_markup.inline_keyboard.flat();
  assert(!kb.some((b) => b.callback_data === 'rb|o|' + pid));
  botBtn(KOSTYA, 'rb|paid', 800);
  v = tg(TK_TOKEN, 'editMessageText').pop().payload;
  assert(v.message_id === 800 && v.text.startsWith('<b>Выкупленные брони</b>'));
  kb = v.reply_markup.inline_keyboard.flat();
  assert(kb.some((b) => b.callback_data === 'rb|o|' + pid) && !kb.some((b) => b.callback_data === 'rb|o|' + l.booking.id));
  assert.strictEqual(kb[kb.length - 1].callback_data, 'rb|wait');
  botBtn(KOSTYA, 'rb|o|' + pid);
  const paid = lastTo(TK_TOKEN, 'sendMessage', 111).payload;
  assert(paid.text.endsWith('<b>✅ Выкуплено — Константин</b>'), paid.text);
  assert.deepStrictEqual(paid.reply_markup.inline_keyboard.flat().map((b) => b.text), ['🎁 Это был подарок', 'Написать зрителю']);
  botBtn(KOSTYA, 'rb|wait', 800);
  assert(tg(TK_TOKEN, 'editMessageText').pop().payload.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === 'rb|o|' + l.booking.id));
  // бронь закрыли, а список старый: копия приходит без кнопок выкупа
  botBtn(NASTYA, 'rb|xx|' + l.booking.id);
  botBtn(KOSTYA, 'rb|o|' + l.booking.id);
  const gone = lastTo(TK_TOKEN, 'sendMessage', 111).payload;
  assert(gone.text.endsWith('<b>✖ Отменена — Настя</b>') && !gone.reply_markup.inline_keyboard.length, gone.text);
  botBtn(KSENIA, 'rb|o|' + pid);
  assert.strictEqual(answerText(), 'Это не ваш показ');
});

ok('продлить бронь: админ и сотрудник, новый срок зрителю и команде, напоминание заново, двойное нажатие не продлевает дважды', () => {
  at('28.12.2026 12:00');
  const VERA = { id: 983, first_name: 'Вера', username: 'vera_v' };
  const r = rb(VERA, { action: 'book', show: 'F-3012-16', name: 'Вера', n: { 1: 1 } });
  assert(r.ok, JSON.stringify(r));
  const id = r.booking.id;
  const buttons = (chat) => lastTo(TK_TOKEN, 'sendMessage', chat).payload.reply_markup.inline_keyboard.flat().map((b) => b.text);
  assert(buttons(111).includes('⏳ Продлить') && buttons(112).includes('⏳ Продлить'), 'кнопка у всех, кто ведёт брони');
  botBtn(KSENIA, 'rb|e|' + id);
  assert.strictEqual(answerText(), 'Это не ваш показ');
  botBtn(KSENIA, 'rb|ee|' + id + '|' + Math.floor(rbStart_(tkShow_('F-3012-16')).getTime() / 60e3));
  assert.strictEqual(answerText(), 'Это не ваш показ', 'кто броней не ведёт, тот и не продлевает');
  const till = () => rbWhen_(rbBooking_(id).deadline);
  assert.strictEqual(till(), 'вт, 29 декабря в 12:00');
  // сработало напоминание о сроке, после него продлеваем
  at('29.12.2026 09:30');
  rbTick();
  assert.strictEqual(booking(id)[14], 'да');
  const menu = () => { botBtn(KOSTYA, 'rb|e|' + id, 900); return tg(TK_TOKEN, 'editMessageReplyMarkup').pop().payload.reply_markup.inline_keyboard.map((x) => x[0]); };
  let m = menu();
  assert.deepStrictEqual(m.map((b) => b.text), ['На 3 часа — до вт, 29 декабря в 15:00', 'На сутки — до ср, 30 декабря в 12:00',
    'За 2 часа до показа — до ср, 30 декабря в 14:00', 'До начала показа — до ср, 30 декабря в 16:00', '← Назад']);
  assert(m.every((b) => Buffer.byteLength(b.callback_data) <= 64));
  let n = mark();
  botBtn(NASTYA, m[1].callback_data, 900);
  assert.strictEqual(answerText(), 'Продлена до ср, 30 декабря в 12:00');
  assert.strictEqual(till(), 'ср, 30 декабря в 12:00');
  const told = since(n, RB_TOKEN, 'sendMessage');
  assert.deepStrictEqual(told.map((c) => String(c.payload.chat_id)), ['983']);
  assert(told[0].payload.text.startsWith('Мы продлили вашу бронь на «Финдус и Рождество» ср, 30 декабря в 16:00. Теперь она действует до <b>ср, 30 декабря в 12:00</b>.'), told[0].payload.text);
  const edits = since(n, TK_TOKEN, 'editMessageText').map((c) => c.payload);
  assert(edits.length === 2 && edits.every((e) => e.text.includes('Выкупить до ср, 30 декабря в 12:00') && e.text.includes('⏳ Продлена до ср, 30 декабря в 12:00 — Настя')));
  const has = (e) => e.reply_markup.inline_keyboard.flat().some((b) => b.text === '⏳ Продлить');
  assert.deepStrictEqual(edits.map((e) => [String(e.chat_id), has(e)]).sort(), [['111', true], ['112', true]]);
  assert.deepStrictEqual(rows('Билеты · журнал').pop().slice(3, 7), ['бронь', id, 'F-3012-16', 'продлена']);
  // та же кнопка ещё раз — срок не меняется, зрителю второй раз не пишем
  n = mark();
  botBtn(KOSTYA, m[1].callback_data, 900);
  assert.strictEqual(answerText(), 'Бронь уже действует до ср, 30 декабря в 12:00');
  assert.strictEqual(since(n, RB_TOKEN, 'sendMessage').length, 0);
  // прежний срок прошёл — бронь на месте; перед новым напоминаем снова
  at('29.12.2026 12:10');
  rbTick();
  assert.strictEqual(booking(id)[12], 'ждёт оплаты');
  at('30.12.2026 09:10');
  n = mark();
  rbTick();
  assert(since(n, RB_TOKEN, 'sendMessage').some((c) => String(c.payload.chat_id) === '983' && c.payload.text.includes('действует до <b>ср, 30 декабря в 12:00</b>')));
  // до начала показа: дальше продлевать некуда, в момент начала бронь снимается без «купите на входе»
  m = menu();
  assert.deepStrictEqual(m.map((b) => b.text.split(' — ')[0]), ['На 3 часа', 'За 2 часа до показа', 'До начала показа', '← Назад']);
  botBtn(KOSTYA, m[2].callback_data, 900);
  assert.strictEqual(till(), 'ср, 30 декабря в 16:00');
  botBtn(KOSTYA, 'rb|e|' + id, 900);
  assert.strictEqual(answerText(), 'Продлить некуда: бронь уже действует до начала показа');
  botBtn(KOSTYA, 'rb|ee|' + id + '|' + (Math.floor(NOW / 60e3) + 9999));
  assert.strictEqual(answerText(), 'Этот срок уже не подходит, откройте «Продлить» заново');
  // продлённая до начала держится ещё час: зрители опаздывают; потом снимается без сообщения
  at('30.12.2026 16:50');
  rbTick();
  assert.strictEqual(booking(id)[12], 'ждёт оплаты');
  at('30.12.2026 17:00');
  n = mark();
  rbTick();
  assert.strictEqual(booking(id)[12], 'истекла');
  assert.strictEqual(since(n, RB_TOKEN, 'sendMessage').filter((c) => String(c.payload.chat_id) === '983').length, 0);
  botBtn(KOSTYA, 'rb|e|' + id);
  assert.strictEqual(answerText(), 'Бронь уже снята по сроку');
});

ok('бронь закрыта по времени: команда бронирует до начала показа, зрители — нет', () => {
  at('30.12.2026 11:40');
  const GUEST = { id: 984, first_name: 'Гость', username: 'guest_g' };
  const one = (u) => rb(u, { action: 'init' }).shows.find((s) => s.code === 'F-3012-16');
  assert.strictEqual(one(GUEST).open, false);
  assert(one(NASTYA).open && one(KOSTYA).open);
  assert.strictEqual(one(KOSTYA).closesAt, 'ср, 30 декабря в 16:00');
  assert.strictEqual(one(KSENIA).open, false, 'кто броней не ведёт — как зритель');
  CacheService.getScriptCache().remove('rb_public');
  assert.strictEqual(rbPublic_().shows.find((s) => s.code === 'F-3012-16').open, false, 'на сайте закрыта');
  assert.strictEqual(rb(GUEST, { action: 'book', show: 'F-3012-16', name: 'Гость', n: { 1: 1 } }).error, 'closed');
  assert.strictEqual(rb(KSENIA, { action: 'book', show: 'F-3012-16', name: 'Ксения', n: { 1: 1 } }).error, 'closed');
  // администратор: срок — за 2 часа до показа, напоминания сразу после брони нет
  const r = rb(NASTYA, { action: 'book', show: 'F-3012-16', name: 'Для Марии', n: { 1: 1 } });
  assert(r.ok, JSON.stringify(r));
  assert.strictEqual(r.booking.deadline, 'ср, 30 декабря в 14:00');
  assert.strictEqual(booking(r.booking.id)[14], 'да');
  let n = mark();
  rbTick();
  assert.strictEqual(since(n, RB_TOKEN, 'sendMessage').filter((c) => String(c.payload.chat_id) === String(NASTYA.id)).length, 0);
  // выкуп: билет приходит тому, кто бронировал; отдельного напоминания накануне нет
  n = mark();
  botBtn(NASTYA, 'rb|okok|' + r.booking.id);
  tkRunJobs();
  assert.strictEqual(since(n, RB_TOKEN, 'sendPhoto').filter((c) => String(c.payload.chat_id) === String(NASTYA.id)).length, 1);
  assert.strictEqual(booking(r.booking.id)[15], 'да');
  // меньше трёх часов до начала: бронь действует до начала показа
  at('30.12.2026 13:30');
  const k = rb(KOSTYA, { action: 'book', show: 'F-3012-16', name: 'Для Петра', n: { 1: 1 } });
  assert(k.ok, JSON.stringify(k));
  assert.strictEqual(k.booking.deadline, 'ср, 30 декабря в 16:00');
  botBtn(KOSTYA, 'rb|xx|' + k.booking.id);
  at('30.12.2026 16:00');
  assert.strictEqual(rb(KOSTYA, { action: 'book', show: 'F-3012-16', name: 'Поздно', n: { 1: 1 } }).ok, false);
});

ok('на входе: брони списком — оплатили, подарили, отменили, пропустили без QR; отмена последнего', () => {
  at('30.12.2026 13:40');
  const scanner = (u, b) => JSON.parse(tkDoPost({ parameter: { tk: 'api' }, postData: { contents: JSON.stringify(Object.assign({ initData: initData(TK_TOKEN, u), show: 'F-3012-18' }, b)) } }).content);
  const list = () => scanner(KOSTYA, { action: 'stats', list: 1 });
  const door = (id, act, o) => scanner(KOSTYA, Object.assign({ action: 'door_booking', id, act }, o));
  const undo = () => scanner(KOSTYA, { action: 'undo' }).result;
  const tickets = (id) => rows('Билеты').filter((t) => t[5] === id);
  const people = ['Аля', 'Боря', 'Вика', 'Гоша'].map((name, i) => ({ id: 990 + i, first_name: name, username: 'door_' + i }));
  at('29.12.2026 12:00');
  const ids = people.map((u) => { const r = rb(u, { action: 'book', show: 'F-3012-18', name: u.first_name, n: { 1: 1, 2: 1 } }); assert(r.ok, JSON.stringify(r)); return r.booking.id; });
  const start = rbStart_(tkShow_('F-3012-18')).getTime() / 60e3;
  ids.forEach((id) => botBtn(KOSTYA, 'rb|ee|' + id + '|' + start));
  at('30.12.2026 17:50');
  assert(!scanner(KOSTYA, { action: 'stats' }).list, 'старая страница списка не просит');
  const before = list();
  const mine = before.list.wait.filter((b) => ids.includes(b.id));
  assert.deepStrictEqual(mine.map((b) => b.name), ['Аля', 'Боря', 'Вика', 'Гоша']);
  assert.deepStrictEqual([mine[0].nick, mine[0].seats, mine[0].sum, mine[0].cancel, mine[0].what], ['@door_0', 3, 5600, true, '1 билет на 1 человека, 1 билет на 2 человек · 5 600 дин.']);
  // оплатили: два билета сразу прошли, деньги — «на входе», зрителю ничего не пишем
  let n = mark();
  let r = door(ids[0], 'pay', { rid: 'p1' });
  assert.deepStrictEqual([r.result.level, r.result.title], ['ok', 'Оплачено · 5 600 дин. · проходите']);
  assert.deepStrictEqual([r.stats.inPersons - before.stats.inPersons, r.stats.cash - before.stats.cash, r.stats.doorCash - before.stats.doorCash], [3, 5600, 5600]);
  assert(!r.list.wait.some((b) => b.id === ids[0]) && !r.list.paid.some((b) => b.id === ids[0]));
  assert.deepStrictEqual(tickets(ids[0]).map((t) => [t[4], t[8], t[10]]), [['прошёл', 'Константин', 'Константин'], ['прошёл', 'Константин', 'Константин']]);
  assert.strictEqual(booking(ids[0])[12], 'выкуплена');
  assert.strictEqual(since(n, RB_TOKEN).length, 0);
  assert(since(n, TK_TOKEN, 'editMessageText').length >= 2 && since(n, TK_TOKEN, 'editMessageText').every((c) => c.payload.text.includes('✅ Оплачено на входе — Константин')));
  // повтор после обрыва связи и нажатие с другого телефона — второй раз не продаём
  assert.strictEqual(door(ids[0], 'pay', { rid: 'p1' }).result.level, 'ok');
  assert.strictEqual(door(ids[0], 'pay', { rid: 'p2' }).result.title, 'Уже выкуплена');
  assert.strictEqual(tickets(ids[0]).length, 2);
  rbTick();
  assert(!since(n, RB_TOKEN, 'sendMessage').some((c) => String(c.payload.chat_id) === '990'), 'кто уже вошёл, тому не напоминаем');
  // «Отменить последнее» возвращает бронь в ожидание
  assert.strictEqual(undo().title, 'Оплата отменена');
  assert(tickets(ids[0]).every((t) => t[4] === 'аннулирован'));
  assert.deepStrictEqual([booking(ids[0])[12], booking(ids[0])[18], booking(ids[0])[15]], ['ждёт оплаты', '', '']);
  assert.strictEqual(list().stats.cash, before.stats.cash);
  assert.strictEqual(undo().title, 'Нечего отменять');
  // подарок
  r = door(ids[1], 'pay', { gift: true });
  assert.strictEqual(r.result.title, '🎁 Подарен · проходите');
  assert.strictEqual(r.stats.cash, before.stats.cash);
  assert.strictEqual(booking(ids[1])[21], 'да');
  // отмена: зрителю сообщение, места свободны, «Отменить последнее» её не возвращает и не трогает подарок
  n = mark();
  assert.strictEqual(door(ids[2], 'cancel').result.title, 'Бронь отменена');
  assert.strictEqual(since(n, RB_TOKEN, 'sendMessage').length, 1);
  assert.strictEqual(undo().title, 'Отмену брони не вернуть');
  assert(tickets(ids[1]).every((t) => t[4] === 'прошёл'));
  // оплачено заранее: пропускаем по имени, без QR
  botBtn(KOSTYA, 'rb|okok|' + ids[3]);
  tkRunJobs();
  const paid = list().list.paid.find((b) => b.id === ids[3]);
  assert.deepStrictEqual([paid.name, paid.seats, paid.what], ['Гоша', 3, '3 чел.']);
  assert.strictEqual(door(ids[3], 'pay').result.title, 'Уже выкуплена');
  r = door(ids[3], 'in');
  assert.strictEqual(r.result.title, 'Проходите · 3 чел.');
  assert(tickets(ids[3]).every((t) => t[4] === 'прошёл') && !r.list.paid.some((b) => b.id === ids[3]));
  assert.strictEqual(door(ids[3], 'in').result.title, 'Уже прошли');
  assert.strictEqual(undo().title, 'Проход отменён');
  assert(tickets(ids[3]).every((t) => t[4] === 'продан' && !t[9]));
  // опоздавшие: бронь, продлённая до начала, держится ещё час и видна в «Бронях», потом снимается молча
  at('30.12.2026 18:40');
  rbTick();
  assert.strictEqual(booking(ids[0])[12], 'ждёт оплаты');
  botMsg(KOSTYA, '🎫 Брони');
  assert(lastTo(TK_TOKEN, 'sendMessage', 111).payload.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === 'rb|o|' + ids[0]));
  assert(list().list.wait.some((b) => b.id === ids[0]));
  at('30.12.2026 19:00');
  n = mark();
  rbTick();
  assert.strictEqual(booking(ids[0])[12], 'истекла');
  assert(!since(n, RB_TOKEN, 'sendMessage').some((c) => String(c.payload.chat_id) === '990') && !since(n, TK_TOKEN, 'sendMessage').some((c) => c.payload.text.includes('Бронь снята')));
  assert.strictEqual(door(ids[0], 'pay').result.title, 'Бронь уже не действует');
});

ok('«Мои билеты» без готовой картинки: сразу QR, потом на его месте билет; дальше — сразу билет', () => {
  at('29.12.2026 10:00');
  const ZOYA = { id: 995, first_name: 'Зоя', username: 'zoya_img' };
  const r = rb(ZOYA, { action: 'book', show: 'F-3012-18', name: 'Зоя', n: { 1: 1, 2: 1 } });
  assert(r.ok, JSON.stringify(r));
  const id = r.booking.id;
  botBtn(KOSTYA, 'rb|okok|' + id);
  tkRunJobs();
  rbSet_(rbBooking_(id), 'photos', JSON.stringify({ mark: 'другой показ', ids: {} })); // как после переноса
  const mine = (n) => S.tg.slice(n).filter((c) => c.token === RB_TOKEN && String(c.payload.chat_id) === '995');
  const again = () => { const n = mark(); assert(rbSendMine_(995)); return n; };
  let n = again();
  assert.deepStrictEqual(mine(n).map((c) => [c.method, c.payload.photo.kind]), [['sendPhoto', 'png'], ['sendPhoto', 'png']]);
  // нажали второй раз, не дождавшись: собираем один раз, заменяем в обоих местах
  again();
  const before = mark();
  tkRunJobs();
  const swaps = mine(before);
  assert.deepStrictEqual(swaps.map((c) => c.method), Array(4).fill('editMessageMedia'));
  const media = swaps.map((c) => JSON.parse(c.payload.media));
  assert.deepStrictEqual(swaps.map((c) => !!c.payload.pic), [true, true, false, false], 'второй раз — уже готовые картинки');
  assert(media[0].media === 'attach://pic' && swaps[0].payload.pic.kind === 'png-ticket' && media[0].caption.includes('30.12, 18:00'));
  assert.deepStrictEqual(swaps.map((c) => !!c.payload.reply_markup), [false, true, false, true], 'карта остаётся под последним');
  assert.deepStrictEqual(swaps.map((c) => Number(c.payload.message_id)).sort((a, b) => a - b).length, new Set(swaps.map((c) => c.payload.message_id)).size);
  // дальше — сразу билет, без очереди
  n = again();
  assert(mine(n).every((c) => c.method === 'sendPhoto' && /^swap/.test(c.payload.photo)));
  assert.strictEqual(JSON.parse(S.props.TK_JOBS || '[]').length, 0);
  // макет не открывается: остаётся QR, команде и зрителю ничего не пишем, каждое нажатие заново не собирает
  rbSet_(rbBooking_(id), 'photos', '');
  const real = globalThis.rbTicketImages_;
  let tries = 0;
  globalThis.rbTicketImages_ = () => { tries++; throw new Error('проверка сбоя'); };
  again();
  n = mark();
  tkRunJobs();
  assert.strictEqual(S.tg.length, n);
  again();
  tkRunJobs();
  globalThis.rbTicketImages_ = real;
  assert.strictEqual(tries, 1);
});

console.info('\nБронь: все проверки пройдены: ' + passed);
const errs = S.logs.filter((l) => l.startsWith('ERR'));
console.info('Ошибок в журнале скрипта: ' + errs.length + (errs.length ? '\n' + errs.join('\n') : ''));

// Версия 2: показы за донат, ссылки на онлайн-продажу, бронь через email. Билеты.gs + Бронь.gs + Почтальон.gs на имитации Apps Script.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { install, installMail, initData } = require('./gas');

const S = install();
const src = ['Билеты.gs', 'Бронь.gs'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'apps-script', f), 'utf8')).join('\n');
vm.runInThisContext(src, { filename: 'Билеты.gs+Бронь.gs' });
let NOW = 0;
const at = (s) => { NOW = Utilities.parseDate(s, 'Europe/Belgrade', 'dd.MM.yyyy HH:mm').getTime(); };
globalThis.rbNowMs_ = () => NOW;
globalThis.tkToday_ = () => Number(Utilities.formatDate(new Date(NOW), 'Europe/Belgrade', 'yyyyMMdd'));
const TK_TOKEN = '111:TICKETS';
const RB_TOKEN = '222:REMINDER';
Object.assign(S.props, { TK_BOT_TOKEN: TK_TOKEN, BOT_TOKEN: RB_TOKEN, WEBAPP_URL: 'https://script.google.com/macros/s/ABC/exec', TK_SCANNER_URL: 'https://example.github.io/' });

let upd = 1;
const mark = () => S.tg.length;
const since = (n, token, method, chat) => S.tg.slice(n).filter((c) => c.token === token && (!method || c.method === method) && (!chat || String(c.payload.chat_id) === String(chat)));
const botMsg = (from, text) => tkDoPost({ parameter: { tk: 'bot', key: S.props.TK_WEBHOOK_KEY }, postData: { contents: JSON.stringify({ update_id: ++upd, message: { chat: { id: from.id, type: 'private' }, from, text } }) } });
const botBtn = (from, data) => tkDoPost({ parameter: { tk: 'bot', key: S.props.TK_WEBHOOK_KEY }, postData: { contents: JSON.stringify({ update_id: ++upd, callback_query: { id: 'q' + upd, from, data, message: { chat: { id: from.id }, message_id: 77 } } }) } });
const viewerBtn = (from, data) => rbViewerCallback_({ data, from, message: { chat: { id: from.id }, message_id: 5 } });
function rb(user, body) {
  const out = tkDoPost({ parameter: { tk: 'rb' }, postData: { contents: JSON.stringify(Object.assign({ initData: user ? initData(RB_TOKEN, user) : '', v: 2 }, body)) } });
  return JSON.parse(out.content);
}
const rows = (n) => S.sheets[n].rows.slice(1).filter((r) => r && r.length && r[0] !== '' && r[0] !== undefined);
const booking = (id) => rows('Брони').find((r) => r[0] === id);
const ticket = (code) => rows('Билеты').find((r) => r[0] === code);
const showOf = (r, code) => r.shows.find((s) => s.code === code);
const fresh = () => Object.keys(S.cache).forEach((k) => { if (/^rb_(public|rl_|codes_)/.test(k)) delete S.cache[k]; });
let passed = 0;
const ok = (name, fn) => { fresh(); fn(); passed++; console.info('✓ ' + name); };

const KOSTYA = { id: 111, first_name: 'Константин', username: 'org' };
const ANNA = { id: 901, first_name: 'Анна', username: 'anna_p' };
const IVAN = { id: 902, first_name: 'Иван' };
const OLGA = { id: 903, first_name: 'Ольга', username: 'olga' };

at('10.01.2027 12:00');
ok('настройка: «Спектакли», новые колонки, кнопка «Афиша» и команды', () => {
  const link = tkSetup();
  botMsg(KOSTYA, '/start inv_' + link.split('inv_')[1]);
  const tpl = 'https://docs.google.com/presentation/d/' + __makeTgTemplate() + '/edit';
  const show = (code, title, date, time, cap, kind, o) => {
    const r = [code, title, date, time, cap, 2000, 6400, 'Studio MYXA', '', 5100, 'Нови-Сад, Максима Горког 53', '4–8 лет', 3600, kind, tpl, '', ''];
    r[17] = (o && o.close) || ''; r[18] = (o && o.link) || ''; r[19] = '';
    return r;
  };
  tkEnsureSheets_(SpreadsheetApp.getActive());
  [show('D-2001-18', 'Соловей', '20.01.2027', '18:00', 10, 'донат'),
    show('B-2101-16', 'Финдус и Рождество', '21.01.2027', '16:00', 26, 'да', { link: 'https://tickets.example/findus' }),
    show('L-2201-15', 'Почтальон для Клауса', '22.01.2027', '15:00', 0, 'онлайн', { link: 'https://tickets.example/klaus' }),
    show('N-2301-15', 'Без брони', '23.01.2027', '15:00', 50, ''),
  ].forEach((r) => S.sheets['Показы'].appendRow(r));
  const n = mark();
  rbSetup();
  assert.strictEqual(S.sheets['Брони'].getMaxColumns(), 28);
  assert.deepStrictEqual(S.sheets['Брони'].rows[0].slice(21), ['Подарок', 'Тип', 'Канал', 'Email', 'Телефон или ник', 'Ключ ссылки', 'Картинки билетов']);
  const menu = since(n, RB_TOKEN, 'setChatMenuButton')[0].payload;
  assert(menu.menu_button.text === 'Афиша' && menu.menu_button.web_app.url.includes('/book/?api=') && !menu.chat_id);
  assert(since(n, RB_TOKEN, 'setMyCommands')[0].payload.commands.some((c) => c.command === 'afisha'));
  assert.deepStrictEqual(rows('Спектакли').map((r) => r[0]).sort(), ['Без брони', 'Почтальон для Клауса', 'Соловей', 'Финдус и Рождество'], 'по строке на название');
  assert(S.logs.join('\n').includes('Бронь через email: выключена'));
});

ok('афиша: три типа показов, ссылка на онлайн-продажу, описания; старая страница видит только выкуп', () => {
  const r = rb(null, { action: 'public' });
  assert.deepStrictEqual(r.shows.map((s) => [s.code, s.kind]), [['D-2001-18', 'donate'], ['B-2101-16', 'buy'], ['L-2201-15', 'link']]);
  assert.strictEqual(showOf(r, 'B-2101-16').link, 'https://tickets.example/findus');
  assert.deepStrictEqual(showOf(r, 'D-2001-18').prices, {});
  assert.strictEqual(showOf(r, 'D-2001-18').closesAt, 'ср, 20 января в 16:00');
  assert.strictEqual(showOf(r, 'L-2201-15').open, false);
  assert(r.plays['Финдус и Рождество'].img.endsWith('/studio/findus.jpg') && r.plays['Соловей'].img === '');
  assert.strictEqual(r.email, false);
  const old = rb(null, { action: 'public', v: undefined });
  assert.deepStrictEqual(old.shows.map((s) => s.code), ['B-2101-16']);
  assert(!('kind' in old.shows[0]) && !('plays' in old) && !('email' in old));
  assert.deepStrictEqual(rb(ANNA, { action: 'init', v: undefined }).shows.map((s) => s.code), ['B-2101-16']);
});

ok('только онлайн: слова «онлайн» и «ссылка», цены видны, забронировать нельзя, без ссылки в афишу не попадает', () => {
  ['онлайн', 'Онлайн', 'только через ссылку', 'ссылка', 'online'].forEach((v, i) => assert.strictEqual(tkKind_(v), i === 2 ? '' : 'link', v));
  const l = showOf(rb(null, { action: 'public' }), 'L-2201-15');
  assert.deepStrictEqual([l.kind, l.open, l.free, l.link], ['link', false, 0, 'https://tickets.example/klaus']);
  assert.deepStrictEqual(l.prices, { 1: 2000, 2: 3600, 3: 5100, 4: 6400 });
  const before = rows('Брони').length;
  const r = rb(ANNA, { action: 'book', show: 'L-2201-15', name: 'Анна', n: { 1: 1 } });
  assert(!r.ok && rows('Брони').length === before, JSON.stringify(r));
  const row = S.sheets['Показы'].rows.find((x) => x[0] === 'L-2201-15');
  const link = row[18];
  row[18] = '';
  assert(tkCheckShowText_(tkShow_('L-2201-15')).includes('без неё он не попадёт в афишу'));
  rbCacheClear_();
  assert(!showOf(rb(null, { action: 'public' }), 'L-2201-15'));
  row[18] = link;
  rbCacheClear_();
  assert(tkCheckShowText_(tkShow_('L-2201-15')).includes('Только онлайн-продажа, брони за наличные нет'));
});

ok('показ на чужой площадке: её адрес и карта, без домофона студии', () => {
  const kc = { addr: 'Braće Krsmanović 4, Beograd', venue: 'KC Grad' };
  assert.strictEqual(rbAddress_(kc), 'KC Grad, Braće Krsmanović 4, Beograd');
  assert(decodeURIComponent(rbMapUrl_(kc)).includes('KC Grad, Braće'));
  assert(rbAddress_({ addr: '' }).includes('домофон') && rbMapUrl_({ addr: '' }).includes('Gorkog'));
  assert.strictEqual(rbMapKeyboard_([kc, { addr: '' }, { addr: '' }]).inline_keyboard.length, 2);
});

ok('картинка спектакля: файл сайта, https, ссылка Диска; остальное отбрасываем', () => {
  assert(rbImageUrl_('studio/findus.jpg').startsWith('https://konstantinmukhanov.github.io/myxa-tickets/studio/'));
  assert.strictEqual(rbImageUrl_('https://a.example/x.jpg'), 'https://a.example/x.jpg');
  assert(rbImageUrl_('https://drive.google.com/file/d/' + 'A'.repeat(33) + '/view?usp=sharing').startsWith('https://drive.google.com/thumbnail?id=AAA'));
  ['javascript:alert(1)', '../secret', '"><script>', 'http://a.example/x.jpg'].forEach((v) => assert.strictEqual(rbImageUrl_(v), '', v));
});

let going;
ok('запись за донат: места заняты сразу, один билет на компанию, билет и сообщения уходят', () => {
  const n = mark();
  assert.strictEqual(rb(ANNA, { action: 'book', show: 'D-2001-18', name: 'Анна', seats: 0 }).error, 'count');
  assert.strictEqual(rb(ANNA, { action: 'book', show: 'D-2001-18', name: 'Анна', seats: 7 }).error, 'count');
  const r = rb(ANNA, { action: 'book', show: 'D-2001-18', name: 'Анна', seats: 4 });
  assert(r.ok, JSON.stringify(r));
  going = r.booking.id;
  const b = booking(going);
  assert.deepStrictEqual([b[10], b[11], b[12], b[22], b[23]], [4, 0, 'записан', 'донат', 'telegram']);
  assert(!b[13], 'срока выкупа нет');
  const t = ticket(b[18]);
  assert.deepStrictEqual([t[1], t[2], t[3], t[4]], ['D-2001-18', 'донат (на 4)', 0, 'продан']);
  const m = since(n, RB_TOKEN, 'sendMessage', 901);
  assert.strictEqual(m.length, 1);
  assert(m[0].payload.text.includes('Вход за донат') && !/выкуп|Анастас|дин\./.test(m[0].payload.text), m[0].payload.text);
  assert.strictEqual(m[0].payload.reply_markup.inline_keyboard[0][0].callback_data, 'rb|no|' + going);
  const team = since(n, TK_TOKEN, 'sendMessage', 111)[0].payload;
  assert(team.text.includes('Запись за донат'));
  const btns = JSON.stringify(team.reply_markup);
  assert(btns.includes('rb|x|') && !btns.includes('Подарить') && !btns.includes('Выкуплено'), btns);
  const k = mark();
  tkRunJobs();
  assert.strictEqual(S.tg.slice(k).filter((c) => c.token === RB_TOKEN && c.method === 'sendPhoto').length, 1, 'одна картинка');
  assert.strictEqual(since(k, TK_TOKEN, 'sendMessage').length, 0, 'команде лишних сообщений нет');
  assert.strictEqual(showOf(rb(null, { action: 'public' }), 'D-2001-18').free, 6);
});

ok('донат: вторую запись на тот же показ и записи сверх мест не принимаем', () => {
  assert.strictEqual(rb(ANNA, { action: 'book', show: 'D-2001-18', name: 'Анна', seats: 1 }).error, 'exists');
  assert(rb(IVAN, { action: 'book', show: 'D-2001-18', name: 'Иван', seats: 6 }).ok, 'ник для доната не нужен');
  const r = rb(OLGA, { action: 'book', show: 'D-2001-18', name: 'Ольга', seats: 1 });
  assert.deepStrictEqual([r.error, r.free], ['seats', 0]);
  tkRunJobs();
});

ok('«Не приду»: вопрос, отмена, билет аннулирован, место вернулось; чужой человек отменить не может', () => {
  const id = rows('Брони').find((r) => r[5] === '902')[0];
  let n = mark();
  viewerBtn(IVAN, 'rb|no|' + id);
  assert.strictEqual(since(n, RB_TOKEN, 'editMessageReplyMarkup')[0].payload.reply_markup.inline_keyboard[0][0].callback_data, 'rb|noo|' + id);
  viewerBtn(OLGA, 'rb|noo|' + id);
  assert.strictEqual(booking(id)[12], 'записан');
  viewerBtn(IVAN, 'rb|stay|' + id);
  assert.strictEqual(booking(id)[12], 'записан');
  n = mark();
  viewerBtn(IVAN, 'rb|noo|' + id);
  assert.strictEqual(booking(id)[12], 'отменена');
  assert.strictEqual(ticket(booking(id)[18])[4], 'аннулирован');
  assert(since(n, RB_TOKEN, 'sendMessage', 902)[0].payload.text.includes('Запись на «Соловей»'));
  assert.strictEqual(showOf(rb(null, { action: 'public' }), 'D-2001-18').free, 6);
  viewerBtn(IVAN, 'rb|noo|' + id);
  assert.strictEqual(booking(id)[12], 'отменена');
});

ok('донат: отменили раньше, чем собралась картинка, — билет не отправляем', () => {
  const r = rb(IVAN, { action: 'book', show: 'D-2001-18', name: 'Иван', seats: 1 });
  assert(rb(IVAN, { action: 'cancel', id: r.booking.id }).ok);
  const n = mark();
  tkRunJobs();
  assert.strictEqual(S.tg.slice(n).filter((c) => c.method === 'sendPhoto').length, 0);
});

ok('команда может отменить запись; отметить выкуп или подарок по ней нельзя', () => {
  const r = rb(IVAN, { action: 'book', show: 'D-2001-18', name: 'Иван', seats: 2 });
  tkRunJobs();
  ['ok', 'okok', 'g', 'gg', 'p', 'pp'].forEach((act) => {
    botBtn(KOSTYA, 'rb|' + act + '|' + r.booking.id);
    assert.deepStrictEqual([booking(r.booking.id)[12], booking(r.booking.id)[21] || ''], ['записан', ''], act);
  });
  // в «Брони» запись видна кнопкой вместе с ожидающими; в копии можно только отменить
  botMsg(KOSTYA, '/bron');
  const list = S.tg.filter((c) => c.token === TK_TOKEN && c.method === 'sendMessage').pop().payload;
  const row = list.reply_markup.inline_keyboard.flat().find((b) => b.callback_data === 'rb|o|' + r.booking.id);
  assert(row && /^💛 20\.01 18:00 · Иван · 2 места$/.test(row.text), JSON.stringify(row));
  botBtn(KOSTYA, row.callback_data);
  const copy = S.tg.filter((c) => c.token === TK_TOKEN && c.method === 'sendMessage').pop().payload;
  assert(copy.text.includes('💛 Запись за донат') && copy.text.endsWith('<b>🎟 Записан, билет у зрителя</b>'), copy.text);
  assert.deepStrictEqual(copy.reply_markup.inline_keyboard.flat().map((b) => b.text), ['✖ Отменить']);
  botBtn(KOSTYA, 'rb|xx|' + r.booking.id);
  assert.strictEqual(booking(r.booking.id)[12], 'отменена');
});

ok('напоминание за сутки: адрес и «Не приду»; второй раз не приходит', () => {
  at('19.01.2027 17:50');
  let n = mark();
  rbTick();
  assert.strictEqual(since(n, RB_TOKEN, 'sendMessage', 901).length, 0);
  at('19.01.2027 18:05');
  n = mark();
  rbTick();
  const m = since(n, RB_TOKEN, 'sendMessage', 901);
  assert.strictEqual(m.length, 1);
  assert(m[0].payload.text.includes('«Не приду»') && JSON.stringify(m[0].payload.reply_markup).includes('rb|no|'));
  n = mark();
  rbTick();
  assert.strictEqual(since(n, RB_TOKEN, 'sendMessage', 901).length, 0);
});

ok('за сутки до показа можно записаться: сразу адрес, отдельного напоминания нет; за 2 часа запись закрыта', () => {
  at('20.01.2027 15:00');
  const n = mark();
  const r = rb(OLGA, { action: 'book', show: 'D-2001-18', name: 'Ольга', seats: 1 });
  assert(r.ok);
  assert(since(n, RB_TOKEN, 'sendMessage', 903)[0].payload.text.includes('Приходите за 10–15 минут'));
  tkRunJobs();
  const k = mark();
  rbTick();
  assert.strictEqual(since(k, RB_TOKEN, 'sendMessage', 903).length, 0);
  at('20.01.2027 16:01');
  assert.strictEqual(rb(IVAN, { action: 'book', show: 'D-2001-18', name: 'Иван', seats: 1 }).error, 'closed');
});

const scan = (body) => JSON.parse(tkDoPost({ parameter: { tk: 'api' }, postData: { contents: JSON.stringify(Object.assign({ initData: initData(TK_TOKEN, KOSTYA), action: 'scan' }, body)) } }).content).result;
ok('сканер: продать билет за донат нельзя, на входе — «Проходите · донат, 4 чел.»', () => {
  at('20.01.2027 17:40');
  const code = booking(going)[18];
  const sell = scan({ mode: 'sell', code });
  assert(sell.level === 'warn' && sell.title === 'Это запись за донат');
  assert.strictEqual(ticket(code)[4], 'продан');
  const inn = scan({ mode: 'check', show: 'D-2001-18', code });
  assert.deepStrictEqual([inn.level, inn.title], ['ok', 'Проходите · донат, 4 чел.']);
  assert.strictEqual(ticket(code)[4], 'прошёл');
  assert.notStrictEqual(scan({ mode: 'check', show: 'D-2001-18', code }).level, 'ok', 'второй раз — нет');
});

ok('прошли по билету — отменить запись уже нельзя', () => {
  at('20.01.2027 17:50');
  const r = rb(ANNA, { action: 'cancel', id: going });
  assert.strictEqual(r.error, 'state');
  assert.strictEqual(booking(going)[12], 'записан');
});

ok('«Мои билеты»: запись за донат — сразу билет с «Не приду»', () => {
  at('20.01.2027 17:55');
  const n = mark();
  assert(rbSendMine_('903'));
  assert.strictEqual(since(n, RB_TOKEN, 'sendMessage').length, 0);
  const p = since(n, RB_TOKEN, 'sendPhoto').pop().payload;
  const own = rows('Брони').find((r) => String(r[5]) === '903' && r[12] === 'записан');
  const type = ticket(own[18])[2]; // «донат (на N)»
  assert(p.photo.startsWith('big') && p.caption.includes('билет на ' + type.match(/\d+/)[0] + ' человек') && Number(own[10]) === Number(type.match(/\d+/)[0]), p.caption + ' / ' + type + ' / ' + own[10]);
  assert.strictEqual(p.reply_markup.inline_keyboard[0][0].text, 'Не приду');
});

ok('после показа: закрыли — бот спросил сумму донатов, записал её и показал в отчёте', () => {
  at('20.01.2027 21:00');
  let n = mark();
  botBtn(KOSTYA, 'clx|D-2001-18');
  assert(since(n, TK_TOKEN, 'sendMessage', 111).some((c) => c.payload.text.includes('Сколько собрали донатов')));
  botMsg(KOSTYA, 'много');
  botMsg(KOSTYA, '12 500 дин.');
  const row = rows('Показы').find((r) => r[0] === 'D-2001-18');
  assert.strictEqual(row[19], 12500);
  n = mark();
  botMsg(KOSTYA, '/report');
  const text = since(n, TK_TOKEN, 'sendMessage', 111).map((c) => c.payload.text).join('\n');
  assert(/12 500/.test(text.replace(/\u00a0/g, ' ')) && text.includes('Донатами за всё время'), text);
  botBtn(KOSTYA, 'op|D-2001-18'); // дальше показ снова нужен открытым
  assert.strictEqual(tkShow_('D-2001-18').closed, false);
});

ok('email выключен без почтальона', () => {
  at('10.01.2027 12:00');
  assert.strictEqual(rb(null, { action: 'mail_code', email: 'a@b.rs', name: 'А', show: 'B-2101-16', n: { 1: 1 } }).error, 'mail_off');
});

installMail(S, 100);
S.props.RB_PHONE = '+381 00 000 000';
const codeOf = (m) => m.subject.match(/^(\d{6})/)[1];
let key;
ok('email: код → бронь с выкупом → письмо с телефоном и личной ссылкой; команде — запись с адресом', () => {
  assert.strictEqual(rb(null, { action: 'public' }).email, true);
  const body = { email: ' Maria@Example.com ', name: 'Мария', contact: '+381 11 222 333', show: 'B-2101-16', n: { 2: 1 } };
  assert.strictEqual(rb(null, Object.assign({ action: 'mail_code' }, body, { email: 'не адрес' })).error, 'email');
  assert.strictEqual(rb(null, Object.assign({ action: 'mail_code' }, body, { n: {} })).error, 'count');
  const c = rb(null, Object.assign({ action: 'mail_code' }, body));
  assert(c.ok && !JSON.stringify(c).match(/\d{6}/), JSON.stringify(c));
  assert.strictEqual(S.mails.length, 1);
  assert.strictEqual(S.mails[0].to, 'maria@example.com');
  const code = codeOf(S.mails[0]);
  const wrong = code === '111111' ? '222222' : '111111';
  assert.strictEqual(rb(null, Object.assign({ action: 'mail_book', code: wrong }, body)).error, 'code');
  const n = mark();
  const r = rb(null, Object.assign({ action: 'mail_book', code }, body));
  assert(r.ok, JSON.stringify(r));
  key = r.key;
  assert(key.length >= 20);
  const b = booking(r.booking.id);
  assert.deepStrictEqual([b[5], b[11], b[12], b[22], b[23], b[24], b[25]], ['', 3600, 'ждёт оплаты', 'выкуп', 'email', 'maria@example.com', 'тел. +381 11 222 333']);
  const m = S.mails[1];
  assert(m.subject.startsWith('Бронь принята: «Финдус и Рождество»'), m.subject);
  assert(m.htmlBody.includes('/app/mail/my.png') && /\nМоя бронь: https:/.test(m.body) && /^STUDIO MYXA Бронь\n/.test(m.body), m.body);
  Object.values(Object.fromEntries([...m.htmlBody.matchAll(/app\/mail\/(\w+\.png)/g)].map((x) => [x[1], x[1]]))).forEach((f) => assert(require('fs').existsSync(require('path').join(__dirname, '../app/mail', f)), f));
  assert(m.htmlBody.includes('+381 00 000 000') && m.htmlBody.includes('Viber') && m.htmlBody.includes('afisha/?my=' + key));
  assert(!/Telegram|чат/.test(m.body), m.body);
  assert(m.body.includes('afisha/?my=' + key));
  assert.strictEqual(since(n, RB_TOKEN, 'sendMessage').length, 0, 'напоминалка не пишет в пустой чат');
  const team = since(n, TK_TOKEN, 'sendMessage', 111)[0].payload;
  assert(team.text.includes('maria@example.com') && team.text.includes('+381 11 222 333') && team.reply_markup);
  assert.strictEqual(rb(null, Object.assign({ action: 'mail_book', code }, body)).error, 'code_old', 'код одноразовый');
});

ok('email: «Моя бронь» — срок и отмена; неверный ключ ничего не показывает', () => {
  const v = rb(null, { action: 'view', key });
  assert(v.ok && v.booking.wait && v.booking.canCancel && v.booking.tickets.length === 0);
  assert.strictEqual(v.contact.phone, '+381 00 000 000');
  assert(!JSON.stringify(v).includes('maria@example.com'));
  ['', 'A', 'A'.repeat(24), key.slice(0, -1)].forEach((k) => assert.strictEqual(rb(null, { action: 'view', key: k }).error, 'not_found'));
});

ok('email: выкуп отметили — письмо с билетами и QR; «Моя бронь» показывает билет', () => {
  const id = rows('Брони').find((r) => r[26] === key)[0];
  botBtn(KOSTYA, 'rb|okok|' + id);
  assert.strictEqual(booking(id)[12], 'выкуплена');
  const n = S.mails.length;
  tkRunJobs();
  assert.strictEqual(S.mails.length, n + 1);
  const sentTo = S.tg.filter((c) => c.token === TK_TOKEN && c.method === 'sendMessage' && c.payload.text.includes('Билеты отправлены')).pop().payload.text;
  assert(sentTo.includes('Мария, email maria@example.com, тел. +381 11 222 333'), sentTo);
  assert.strictEqual(rbViewer_({ channel: 'tg', name: 'Анна', nick: '@anna_p' }), 'Анна, Telegram @anna_p');
  assert.strictEqual(rbViewer_({ channel: 'tg', name: 'Иван', nick: '', id: 'RABCDE' }), 'Иван, Telegram без ника (бронь RABCDE)');
  const m = S.mails[n];
  assert(m.subject.startsWith('Ваши билеты:') && m.htmlBody.includes('cid:t0'));
  assert(m.inlineImages.t0 && m.attachments.length === 1 && /^MYXA-.*\.png$/.test(m.attachments[0].name));
  const v = rb(null, { action: 'view', key });
  assert(v.booking.ready && !v.booking.canCancel && v.booking.tickets[0].persons === 2 && /MYXA/.test(decodeURIComponent(v.booking.tickets[0].qr)));
  assert.strictEqual(rb(null, { action: 'view_cancel', key }).error, 'state');
});

ok('email: напоминания выключаются по ссылке из письма и включаются обратно; билеты и отмена приходят', () => {
  const sheet = () => (S.sheets['Бот · подписчики'] ? rows('Бот · подписчики').filter((r) => String(r[0]).startsWith('email:')) : []);
  const b = rbBooking_(rows('Брони').find((r) => r[26] === key)[0]);
  const show = tkShow_(b.show);
  const start = rbStart_(show);
  const last = S.mails[S.mails.length - 1];
  assert(last.htmlBody.includes('afisha/?my=' + key + '#remind') && last.htmlBody.includes('Не присылать напоминания'), 'ссылка внизу письма');
  assert(!rbLetter_(b, 'cancelled', 'x', show).includes('#remind') && !rbLetter_(null, 'code', 'x').includes('#remind'), 'в письмах об отмене и с кодом её нет');
  assert.strictEqual(rb(null, { action: 'view', key }).remind, true);
  assert.strictEqual(rb(null, { action: 'view_remind', key: 'A'.repeat(24), on: false }).error, 'not_found');
  assert.deepStrictEqual(sheet(), []);
  assert.deepStrictEqual(rb(null, { action: 'view_remind', key, on: false }), { ok: true, remind: false });
  rb(null, { action: 'view_remind', key, on: false });
  assert.strictEqual(sheet().length, 1, 'одна строка на адрес');
  assert(!JSON.stringify(sheet()).includes('maria') && sheet()[0][5] === 'нет', 'самого адреса в листе нет');
  assert.strictEqual(rb(null, { action: 'view', key }).remind, false);
  const t = rbTextPaid_(b, show, start, false);
  assert(t.includes('Напоминания у вас выключены. Включить можно по ссылке внизу письма.') && !t.includes('Накануне пришлём'), t);
  assert(rbLetter_(b, 'tickets', t, show).includes('Включить напоминания'));
  assert(!rbMuted_(Object.assign({}, b, { email: 'other@example.com' })) && !rbMuted_(Object.assign({}, b, { email: '' })), 'другие адреса не задеты');
  // за сутки: письма нет и отметки нет; включил — придёт
  const back = NOW;
  NOW = start.getTime() - 23 * 3600e3;
  const n = S.mails.length;
  const reminders = () => S.mails.slice(n).filter((m) => m.to === 'maria@example.com' && m.subject.startsWith('Скоро спектакль'));
  rbTick();
  assert.strictEqual(reminders().length, 0);
  assert(!rbBooking_(b.id).remDay);
  assert.deepStrictEqual(rb(null, { action: 'view_remind', key, on: true }), { ok: true, remind: true });
  assert.strictEqual(sheet().length, 1);
  rbTick();
  rbTick();
  assert.strictEqual(reminders().length, 1);
  assert(reminders()[0].htmlBody.includes('Не присылать напоминания'));
  NOW = back;
});

let dkey;
ok('email + донат: одно письмо сразу с билетом, отмена по личной ссылке', () => {
  const body = { email: 'oleg@example.com', name: 'Олег', show: 'D-2001-18', seats: 2 };
  assert(rb(null, Object.assign({ action: 'mail_code' }, body)).ok);
  const n = S.mails.length;
  const r = rb(null, Object.assign({ action: 'mail_book', code: codeOf(S.mails[n - 1]) }, body));
  assert(r.ok, JSON.stringify(r));
  dkey = r.key;
  assert.strictEqual(S.mails.length, n);
  tkRunJobs();
  assert.strictEqual(S.mails.length, n + 1);
  assert(S.mails[n].subject.startsWith('Билет: «Соловей»') && S.mails[n].htmlBody.includes('cid:t0') && S.mails[n].htmlBody.includes('Адрес:'));
  assert(!/Telegram|чат/.test(S.mails[n].body), S.mails[n].body);
  assert(rb(null, { action: 'view_cancel', key: dkey }).ok);
  assert(S.mails[n + 1].subject.startsWith('Запись отменена'));
  assert.strictEqual(rb(null, { action: 'view', key: dkey }).booking.status, 'отменена');
});

ok('email: не больше 3 кодов в час на адрес, 5 неверных попыток, код живёт 15 минут', () => {
  const body = { email: 'spam@example.com', name: 'С', show: 'D-2001-18', seats: 1 };
  for (let i = 0; i < 3; i++) assert(rb(null, Object.assign({ action: 'mail_code' }, body)).ok);
  assert.strictEqual(rb(null, Object.assign({ action: 'mail_code' }, body)).error, 'rate');
  const code = codeOf(S.mails[S.mails.length - 1]);
  const wrong = code === '000000' ? '000001' : '000000';
  for (let i = 0; i < 4; i++) assert.strictEqual(rb(null, Object.assign({ action: 'mail_book', code: wrong }, body)).error, 'code');
  assert.strictEqual(rb(null, Object.assign({ action: 'mail_book', code: wrong }, body)).error, 'code_old');
  assert.strictEqual(rb(null, Object.assign({ action: 'mail_book', code }, body)).error, 'code_old', 'после пяти ошибок не подходит и верный');
  fresh();
  assert(rb(null, Object.assign({ action: 'mail_code' }, body)).ok);
  at('10.01.2027 12:16');
  assert.strictEqual(rb(null, Object.assign({ action: 'mail_book', code: codeOf(S.mails[S.mails.length - 1]) }, body)).error, 'code_old');
});

ok('email: подтверждённый адрес может бронировать показ за показом; вторая бронь на тот же показ — понятный отказ', () => {
  at('10.01.2027 12:20');
  const book = (body) => {
    const c = rb(null, Object.assign({ action: 'mail_code', email: 'fam@example.com', name: 'Семья' }, body));
    assert(c.ok, JSON.stringify(c));
    return rb(null, Object.assign({ action: 'mail_book', email: 'fam@example.com', name: 'Семья', code: codeOf(S.mails[S.mails.length - 1]) }, body));
  };
  assert(book({ show: 'B-2101-16', n: { 1: 1 } }).ok);
  for (let i = 0; i < 4; i++) {
    const r = book({ show: 'B-2101-16', n: { 2: 1 } });
    assert(r.error === 'exists' && r.message.includes('по кнопке в письме с бронью'), JSON.stringify(r));
  }
  assert(book({ show: 'D-2001-18', seats: 1 }).ok);
  ['B-2101-16', 'D-2001-18'].forEach((code) => assert(rb(null, { action: 'view_cancel', key: rows('Брони').find((r) => r[24] === 'fam@example.com' && r[2] === code)[26] }).ok));
  S.props.RB_CODES = '';
});

ok('email: писем мало — сайт предлагает только Telegram; лимит вернулся — снова предлагает', () => {
  S.mailQuota = 31;
  assert(rb(null, { action: 'mail_code', email: 'q@example.com', name: 'К', show: 'D-2001-18', seats: 1 }).ok);
  assert.strictEqual(rb(null, { action: 'public' }).email, false);
  S.mailQuota = 100;
  at('10.01.2027 13:00');
  assert.strictEqual(rb(null, { action: 'public' }).email, true);
  S.props.RB_CODES = '20270110|40';
  assert.strictEqual(rb(null, { action: 'mail_code', email: 'q2@example.com', name: 'К', show: 'D-2001-18', seats: 1 }).error, 'mail_off');
  delete S.props.RB_CODES;
  S.props.RB_EMAIL = 'нет';
  assert.strictEqual(rb(null, { action: 'public' }).email, false);
  delete S.props.RB_EMAIL;
});

ok('email: письмо с подтверждением не ушло — бронь не держим', () => {
  const body = { email: 'fail@example.com', name: 'Ф', show: 'B-2101-16', n: { 1: 1 } };
  rb(null, Object.assign({ action: 'mail_code' }, body));
  const code = codeOf(S.mails[S.mails.length - 1]);
  S.mailFail = true;
  assert.strictEqual(rb(null, Object.assign({ action: 'mail_book', code }, body)).error, 'mail');
  S.mailFail = false;
  assert.strictEqual(rows('Брони').find((r) => r[24] === 'fail@example.com')[12], 'отменена');
});

ok('email: срок выкупа истёк — письма о сроке и о снятии', () => {
  const body = { email: 'late@example.com', name: 'Л', show: 'B-2101-16', n: { 1: 1 } };
  rb(null, Object.assign({ action: 'mail_code' }, body));
  assert(rb(null, Object.assign({ action: 'mail_book', code: codeOf(S.mails[S.mails.length - 1]) }, body)).ok);
  // продлили — письмо с новым сроком и кнопкой на страницу брони, дальше срок считается от нового
  const lb = rbBooking_(rows('Брони').find((r) => r[24] === 'late@example.com')[0]);
  const old = lb.deadline.getTime();
  const k = S.mails.length;
  botBtn(KOSTYA, 'rb|ee|' + lb.id + '|' + (old / 60e3 + 60));
  const ext = S.mails[S.mails.length - 1];
  assert.strictEqual(S.mails.length, k + 1);
  assert(ext.to === 'late@example.com' && ext.subject.startsWith('Бронь продлена: ') && ext.htmlBody.includes('Мы продлили вашу бронь') && ext.htmlBody.includes('my=' + lb.key), ext.htmlBody);
  rbSet_(rbBooking_(lb.id), 'deadline', new Date(old));
  rbSet_(rbBooking_(lb.id), 'remDeadline', '');
  const n = S.mails.length;
  at('11.01.2027 11:30');
  rbTick();
  at('11.01.2027 13:10');
  rbTick();
  const subj = S.mails.slice(n).filter((m) => m.to === 'late@example.com').map((m) => m.subject.split(':')[0]);
  assert.deepStrictEqual(subj, ['Бронь скоро снимется', 'Бронь снята']);
});

ok('почтальон: без ключа, на несколько адресов и с чужим действием — отказ', () => {
  const ask = (b) => JSON.parse(S.mailFetch(JSON.stringify(b)));
  const n = S.mails.length;
  assert.strictEqual(ask({ action: 'send', to: 'a@b.rs' }).ok, false);
  assert.strictEqual(ask({ key: 'нет', action: 'quota' }).ok, false);
  assert.strictEqual(ask({ key: S.props.MAIL_KEY, action: 'send', to: 'a@b.rs,c@d.rs', html: 'x' }).ok, false);
  assert.strictEqual(ask({ key: S.props.MAIL_KEY, action: 'другое' }).ok, false);
  assert.strictEqual(S.mails.length, n);
});

ok('телефон и ник зрителя: в таблицу не попадает ничего похожего на формулу', () => {
  assert.strictEqual(rbContact_('+381 11 222 333'), 'тел. +381 11 222 333');
  assert.strictEqual(rbContact_('https://t.me/anna_p'), '@anna_p');
  ['=IMPORTXML("x")', '+cmd|x', '-1', '<b>'].forEach((v) => assert.strictEqual(rbContact_(v), '', v));
  ['=a@b.rs', '+a@b.rs', 'a@b', 'a b@c.rs', 'a@b.rs,c@d.rs'].forEach((v) => assert.strictEqual(rbEmail_(v), '', v));
});

ok('через 30 дней после показа email, телефон и ключ стираются', () => {
  at('19.02.2027 12:00');
  rbTick();
  assert(rows('Брони').some((r) => r[24] === 'maria@example.com'), 'ещё рано');
  at('22.02.2027 12:00');
  rbTick();
  assert(!rows('Брони').some((r) => r[24] || r[25] || r[26]));
  assert.strictEqual(rb(null, { action: 'view', key }).error, 'not_found');
});

const errs = S.logs.filter((l) => l.startsWith('ERR'));
console.info('\nВерсия 2: все проверки пройдены: ' + passed + '\nОшибок в журнале скрипта: ' + errs.length);
errs.forEach((l) => console.info(l.split('\n').slice(0, 3).join('\n')));

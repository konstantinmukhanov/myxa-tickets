// Роли по показам: админ, сотрудник, контролёр. Билеты.gs + Бронь.gs на имитации Apps Script.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { install, initData } = require('./gas');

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
const since = (n, method, chat, token) => S.tg.slice(n).filter((c) => c.token === (token || TK_TOKEN) && (!method || c.method === method) && (!chat || String(c.payload.chat_id) === String(chat)));
const post = (u) => tkDoPost({ parameter: { tk: 'bot', key: S.props.TK_WEBHOOK_KEY }, postData: { contents: JSON.stringify(Object.assign({ update_id: ++upd }, u)) } });
const msg = (from, text) => { const n = mark(); post({ message: { chat: { id: from.id, type: 'private' }, from, text } }); return since(n); };
const btn = (from, data) => { const n = mark(); post({ callback_query: { id: 'q' + upd, from, data, message: { chat: { id: from.id }, message_id: 77 } } }); return since(n); };
const toast = (calls) => (calls.find((c) => c.method === 'answerCallbackQuery') || { payload: {} }).payload.text || '';
const last = (calls, m) => calls.filter((c) => c.method === (m || 'sendMessage')).pop().payload;
const api = (user, body) => JSON.parse(tkDoPost({ parameter: { tk: 'api' }, postData: { contents: JSON.stringify(Object.assign({ initData: initData(TK_TOKEN, user) }, body)) } }).content);
const scan = (user, mode, show, code) => api(user, { action: 'scan', mode, show, code }).result;
const rows = (n) => S.sheets[n].rows.slice(1).filter((r) => r && r.length && r[0] !== '' && r[0] !== undefined);
const access = (id) => rows('Билеты · доступ').filter((r) => r[0] === String(id)).map((r) => r[2] + ':' + r[3]).sort();
const ticket = (code) => rows('Билеты').find((r) => r[0] === code);
const make = (codes, show, type, price) => codes.forEach((c) => S.sheets['Билеты'].appendRow([c, show, type || 'обычный', price || 2500, 'создан', 'b', new Date(), '', '', '', '', '']));
let passed = 0;
const ok = (name, fn) => { fn(); passed++; console.info('✓ ' + name); };

const KOSTYA = { id: 111, first_name: 'Константин', username: 'org' };
const NASTYA = { id: 112, first_name: 'Настя', username: 'nastya' };
const KSENIA = { id: 222, first_name: 'Ксения', username: 'ksenia' };
const PETYA = { id: 333, first_name: 'Петя' };
const invite = (role, shows, by) => {
  btn(by || KOSTYA, 'inv|' + role);
  if (role !== 'admin') { (shows === 'all' ? ['aca'] : shows.map((s) => 'acs|' + s)).forEach((d) => btn(by || KOSTYA, d)); }
  const c = role === 'admin' ? S.tg : btn(by || KOSTYA, 'acok');
  return c.filter((x) => x.method === 'editMessageText').pop().payload.text.match(/inv_([A-Z2-9]+)/)[1];
};

at('24.12.2026 12:00');
ok('настройка: лист «Билеты · доступ», новая колонка в «Показах»', () => {
  const link = tkSetup();
  S.sheets['Показы'].rows.length = 1;
  msg(KOSTYA, '/start inv_' + link.split('inv_')[1]);
  assert.deepStrictEqual(S.sheets['Билеты · доступ'].rows[0], ['chat_id', 'Имя', 'Роль', 'Показ', 'Назначил', 'Когда']);
  assert.strictEqual(S.sheets['Показы'].rows[0][20], 'Контакт для выкупа');
  const show = (code, title, date, time, cap, kind, contact) => {
    const r = [code, title, date, time, cap, 2500, 8000, 'KC Grad', 'https://docs.google.com/presentation/d/' + 'T'.repeat(30) + '/edit', 6750, 'Braće Krsmanović 4', '7–12 лет', 3600, kind || '', '', '', '', '', '', '', contact || ''];
    S.sheets['Показы'].appendRow(r);
  };
  show('K-2612-15', 'Клаус', '26.12.2026', '15:00', 6);
  show('K-2612-17', 'Клаус', '26.12.2026', '17:00', 80);
  show('F-2812-16', 'Финдус', '28.12.2026', '16:00', 26, 'да', 'Ксении, @ksenia, +381 11 222 333');
  show('F-3012-16', 'Финдус', '30.12.2026', '16:00', 26, 'да');
  rbSetup();
  make(['AAAA2222', 'AAAA3333', 'AAAA4444', 'AAAA5555', 'AAAA6666', 'AAAA7777', 'AAAA8888', 'AAAA9999'], 'K-2612-15');
  make(['BBBB2222', 'BBBB3333'], 'K-2612-17');
  make(['CCCC2222'], 'F-2812-16', 'обычный', 2000);
});

ok('приглашение сотрудника на выбранные показы: доступ сразу, ссылка одноразовая', () => {
  btn(KOSTYA, 'inv|staff');
  assert.strictEqual(toast(btn(KOSTYA, 'acok')), 'Отметьте хотя бы один показ');
  const token = invite('staff', ['K-2612-15', 'K-2612-17']);
  const m = msg(KSENIA, '/start inv_' + token);
  assert(last(m).text.includes('сотрудник — Клаус, 26.12 в 15:00; Клаус, 26.12 в 17:00'), last(m).text);
  assert.deepStrictEqual(access(222), ['сотрудник:K-2612-15', 'сотрудник:K-2612-17']);
  assert(last(msg(PETYA, '/start inv_' + token)).text.includes('уже использована'));
  assert.strictEqual(api(PETYA, { action: 'init' }).error, 'forbidden');
});

ok('приглашать и менять доступ может только админ', () => {
  ['inv|admin', 'acs|K-2612-15', 'acok', 'tml', 'tm|111', 'tma|222', 'tmax|222', 'tme|222|staff', 'rmx|111', 'cl|K-2612-15', 'clx|K-2612-15'].forEach((d) => {
    assert.strictEqual(toast(btn(KSENIA, d)), 'Только для администраторов', d);
  });
  assert.deepStrictEqual(rows('Билеты · команда').map((r) => r[3]), ['админ', 'по показам']);
});

ok('контролёр: видит только свой показ, пропускает и продаёт на входе, больше ничего', () => {
  msg(PETYA, '/start inv_' + invite('door', ['K-2612-15']));
  const init = api(PETYA, { action: 'init' });
  assert.strictEqual(init.me.role, 'контролёр');
  assert.deepStrictEqual(init.shows.map((s) => [s.code, s.role, s.sell, s.gift]), [['K-2612-15', 'door', false, false]]);
  assert.strictEqual(scan(PETYA, 'sell', '', 'AAAA2222').title, 'Продажа только на входе');
  assert.strictEqual(scan(PETYA, 'gift', '', 'AAAA2222').title, 'Дарить билеты нельзя');
  assert.strictEqual(scan(PETYA, 'doorgift', 'K-2612-15', 'AAAA2222').title, 'Дарить билеты нельзя');
  assert.strictEqual(ticket('AAAA2222')[4], 'создан');
  assert.strictEqual(scan(PETYA, 'door', 'K-2612-17', 'BBBB2222').title, 'Это не ваш показ');
  assert.strictEqual(ticket('BBBB2222')[4], 'создан');
  assert(scan(PETYA, 'door', 'K-2612-15', 'AAAA2222').title.startsWith('Продан · 2 500 дин.'));
  assert.strictEqual(api(PETYA, { action: 'stats', show: 'K-2612-17' }).stats, null);
  const kb = last(msg(PETYA, '/help')).reply_markup.keyboard.flat().map((b) => b.text);
  assert.deepStrictEqual(kb, ['📋 Показы', '📊 Отчёт', '❓ Помощь']);
  assert(last(msg(PETYA, '/bron')).text.includes('брони ведут другие'));
  assert(last(msg(PETYA, '/new')).text.includes('администраторы и сотрудники'));
  assert.strictEqual(toast(btn(PETYA, 'n|K-2612-15')), 'Это не ваш показ');
  assert.strictEqual(toast(btn(PETYA, 'nc|K-2612-15|regular|1')), 'Это не ваш показ');
});

ok('контролёр видит число билетов и только свои наличные; сотрудник — все деньги показа', () => {
  assert.strictEqual(scan(KSENIA, 'sell', '', 'AAAA3333').level, 'ok');
  const st = api(PETYA, { action: 'stats', show: 'K-2612-15' }).stats;
  assert.deepStrictEqual([st.soldPersons, st.cash, st.own], [2, 2500, true]);
  const p = last(msg(PETYA, '📊 Отчёт')).text;
  assert(p.includes('продано: 2 бил. (2 мест): обычный — 2') && p.includes('У вас на руках: 2 500') && !p.includes('5 000') && !p.includes('Ксения'), p);
  const k = last(msg(KSENIA, '/report')).text;
  assert(k.includes('наличными: 5 000') && k.includes('Петя') && k.includes('У вас на руках: 2 500') && !k.includes('Финдус'), k);
  assert(last(msg(PETYA, '/shows')).text.includes('Вы контролёр'));
});

ok('подарок на входе: один скан, денег нет, «Отменить последнее» всё возвращает', () => {
  let r = scan(KSENIA, 'doorgift', 'K-2612-15', 'AAAA4444');
  assert.deepStrictEqual([r.level, r.title], ['ok', '🎁 Подарен · проходите']);
  assert.deepStrictEqual([ticket('AAAA4444')[4], ticket('AAAA4444')[11]], ['прошёл', 'да']);
  assert.strictEqual(r.stats.cash, 5000);
  r = api(KSENIA, { action: 'undo' }).result;
  assert.strictEqual(r.title, 'Подарок и проход отменены');
  assert.deepStrictEqual(ticket('AAAA4444').slice(7), ['', '', '', '', '']);
  assert.strictEqual(scan(KSENIA, 'doorgift', 'K-2612-15', 'AAAA3333').title, 'Проходите', 'уже проданный просто проходит');
  assert.notStrictEqual(ticket('AAAA3333')[11], 'да');
});

ok('мест в зале больше нет: сотруднику и контролёру отказ, админу — предупреждение', () => {
  ['AAAA4444', 'AAAA5555', 'AAAA6666', 'AAAA7777'].forEach((c) => assert.strictEqual(scan(KSENIA, 'sell', '', c).level, 'ok', c));
  assert.strictEqual(scan(KSENIA, 'sell', '', 'AAAA8888').title, 'Мест не хватает');
  assert.strictEqual(scan(PETYA, 'door', 'K-2612-15', 'AAAA8888').title, 'Мест не хватает');
  assert.strictEqual(ticket('AAAA8888')[4], 'создан');
  const r = scan(KOSTYA, 'sell', '', 'AAAA8888');
  assert(r.level === 'ok' && r.sub.includes('сверх мест'), r.sub);
});

ok('довыпуск: сотрудник — в пределах свободных мест своего показа, админам приходит сообщение', () => {
  const list = last(msg(KSENIA, '/new')).reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.deepStrictEqual(list, ['n|K-2612-15', 'n|K-2612-17']);
  assert(last(btn(KSENIA, 'nc|K-2612-15|regular|6')).text.includes('свободно мест: 0'));
  assert(last(btn(KSENIA, 'nc|K-2612-17|family|30')).text.includes('свободно мест: 80'));
  const c = btn(KSENIA, 'nc|K-2612-17|regular|6');
  assert(c.some((x) => String(x.payload.chat_id) === '111' && x.payload.text.includes('Ксения выпускает билеты: 6')));
  assert.strictEqual(toast(btn(KSENIA, 'nc|F-2812-16|regular|6')), 'Это не ваш показ');
  S.props.TK_JOBS = '[]';
});

ok('брони получают админы и сотрудники этого показа; чужой сотрудник подтвердить не может', () => {
  const view = { id: 901, first_name: 'Анна', username: 'anna_p' };
  const rb = (b) => JSON.parse(tkDoPost({ parameter: { tk: 'rb' }, postData: { contents: JSON.stringify(Object.assign({ initData: initData(RB_TOKEN, view), v: 2 }, b)) } }).content);
  let n = mark();
  const r = rb({ action: 'book', show: 'F-3012-16', name: 'Анна', n: { 1: 1 } });
  assert(r.ok, JSON.stringify(r));
  assert.deepStrictEqual(since(n, 'sendMessage').map((c) => String(c.payload.chat_id)), ['111']);
  assert.strictEqual(toast(btn(KSENIA, 'rb|ok|' + r.booking.id)), 'Это не ваш показ');
  assert(last(msg(KSENIA, '/bron')).text.includes('На ваших показах броней нет'));
  // назначаем Ксению на показ — и следующая бронь приходит и ей
  btn(KOSTYA, 'tme|222|staff');
  btn(KOSTYA, 'acs|F-3012-16');
  n = mark();
  btn(KOSTYA, 'acok');
  assert(since(n, 'sendMessage', 222)[0].payload.text.includes('Финдус, 30.12 в 16:00'));
  assert.deepStrictEqual(access(222), ['сотрудник:F-3012-16', 'сотрудник:K-2612-15', 'сотрудник:K-2612-17']);
  assert(last(msg(KSENIA, '/bron')).text.includes('Анна'));
  const seen = last(msg(KSENIA, '/bron')).reply_markup.inline_keyboard.flat().filter((b) => b.callback_data.startsWith('rb|o|')).map((b) => rbBooking_(b.callback_data.split('|')[2]).show);
  assert(seen.length && seen.every((s) => tkCan_(tkMember_(222), 'book', s)), 'в списке — только свои показы: ' + seen);
  assert(toast(btn(KSENIA, 'rb|okok|' + r.booking.id)).startsWith('Выкуплено'));
  // об отправке билетов узнают все админы и сотрудники показа, остальные в команде — нет
  n = mark();
  tkRunJobs();
  const got = since(n, 'sendMessage').filter((c) => c.payload.text.startsWith('🎟 Билеты отправлены')).map((c) => String(c.payload.chat_id)).sort();
  assert.deepStrictEqual(got, tkTeam_().filter((m) => m.active && tkCan_(m, 'book', 'F-3012-16')).map((m) => String(m.id)).sort());
  assert(got.includes('111') && got.includes('222'), got.join());
  assert(tkTeam_().some((m) => m.active && !tkCan_(m, 'book', 'F-3012-16')) && got.length < tkTeam_().filter((m) => m.active).length, 'есть кому не писать');
});

ok('контакт для выкупа: свой у показа, иначе Анастасия', () => {
  const view = { id: 902, first_name: 'Мария', username: 'maria' };
  const rb = (b) => JSON.parse(tkDoPost({ parameter: { tk: 'rb' }, postData: { contents: JSON.stringify(Object.assign({ initData: initData(RB_TOKEN, view), v: 2 }, b)) } }).content);
  const n = mark();
  assert(rb({ action: 'book', show: 'F-2812-16', name: 'Мария', n: { 1: 1 } }).ok);
  // брони в сканере: контролёр видит имя и сумму, может принять оплату, но не отменить и не подарить; чужой показ закрыт
  const bid = rbBookings_().filter((b) => b.name === 'Мария' && b.show === 'F-2812-16').pop().id;
  const show = tkShow_('F-2812-16');
  const door = { id: '333', name: 'Петя', role: 'x', active: true, access: { 'F-2812-16': 'door' } };
  const l = rbDoorList_(door, show).wait.find((b) => b.id === bid);
  assert.deepStrictEqual([l.name, l.cancel, 'email' in l, 'contact' in l], ['Мария', false, false, false]);
  assert.strictEqual(rbDoorBooking_(door, { id: bid, act: 'cancel' }).title, 'Отменять брони нельзя');
  assert.strictEqual(rbDoorBooking_(door, { id: bid, act: 'pay', gift: true }).title, 'Дарить билеты нельзя');
  const other = Object.assign({}, door, { access: { 'K-2612-15': 'door' } });
  assert.deepStrictEqual(rbDoorList_(other, show), { wait: [], paid: [] });
  assert.strictEqual(rbDoorBooking_(other, { id: bid, act: 'pay' }).title, 'Это не ваш показ');
  assert.strictEqual(rbBooking_(bid).status, 'ждёт оплаты');
  const p = since(n, 'sendMessage', 902, RB_TOKEN)[0].payload;
  assert(p.text.includes('напишите Ксении') && !p.text.includes('Анастаси'), p.text);
  assert.deepStrictEqual(p.reply_markup.inline_keyboard[0][0], { text: 'Написать Ксении', url: 'https://t.me/ksenia' });
  assert.strictEqual(rb({ action: 'init' }).mine[0].contact.label, 'Написать Ксении');
  S.props.RB_PHONE = '+381 00 000 000';
  assert.strictEqual(rbBuyout_({ contact: '' }).name, 'Анастасии');
  assert.strictEqual(rbBuyout_({ contact: 'просто текст' }).phone, '+381 00 000 000');
  const c = rbBuyout_({ contact: '+381 11 222 333 Ивану' });
  assert.deepStrictEqual([c.name, c.phone, c.tg], ['Ивану', '+381 11 222 333', '']);
  assert(rbAsk_({ channel: 'email', show: 'F-2812-16' }, '').includes('Ксении: <b>+381 11 222 333</b>.'));
});

ok('разные роли на разных показах; «на все» действует и на будущие, конкретный показ важнее', () => {
  btn(KOSTYA, 'tme|333|staff');
  btn(KOSTYA, 'aca');
  btn(KOSTYA, 'acok');
  assert.deepStrictEqual(access(333), ['контролёр:K-2612-15', 'сотрудник:все']);
  S.sheets['Показы'].appendRow(['N-1501-16', 'Новый', '15.01.2027', '16:00', 26, 2000, 0, 'Studio MYXA', '', 0, '', '', 0, '', '', '', '', '', '', '', '']);
  make(['DDDD2222'], 'N-1501-16', 'обычный', 2000);
  assert.strictEqual(scan(PETYA, 'sell', '', 'DDDD2222').level, 'ok');
  assert.strictEqual(scan(PETYA, 'sell', '', 'AAAA9999').title, 'Продажа только на входе');
  assert.strictEqual(tkRoleLabel_(tkMember_(333)), 'сотрудник, контролёр');
  // снимаем «все» — остаётся только контролёр
  btn(KOSTYA, 'tme|333|staff');
  btn(KOSTYA, 'aca');
  btn(KOSTYA, 'acok');
  assert.deepStrictEqual(access(333), ['контролёр:K-2612-15']);
});

ok('права админа: дать, снять, последнего снять нельзя', () => {
  assert.strictEqual(toast(btn(KOSTYA, 'tmdx|111')), 'С собой так нельзя — попросите другого админа');
  msg(NASTYA, '/start inv_' + invite('admin'));
  assert.strictEqual(tkRoleLabel_(tkMember_(112)), 'админ');
  // админ по приглашению сотрудника админом и остаётся
  msg(NASTYA, '/start inv_' + invite('staff', ['K-2612-15']));
  assert.strictEqual(tkRoleLabel_(tkMember_(112)), 'админ');
  btn(NASTYA, 'tmdx|111');
  assert.strictEqual(tkRoleLabel_(tkMember_(111)), 'показы не назначены');
  assert(last(msg(KOSTYA, '/help')).text.includes('Показы вам пока не назначены'));
  assert.deepStrictEqual(api(KOSTYA, { action: 'init' }).shows, []);
  btn(NASTYA, 'tmax|111');
  assert.strictEqual(tkRoleLabel_(tkMember_(111)), 'админ');
  // последний админ
  S.sheets['Билеты · команда'].rows.find((r) => r[0] === '112')[3] = 'по показам';
  assert.strictEqual(tkAdmins_().length, 1);
});

ok('убрали из команды и пригласили снова — старые показы не возвращаются', () => {
  btn(KOSTYA, 'rmx|222');
  assert.strictEqual(api(KSENIA, { action: 'init' }).error, 'forbidden');
  assert.deepStrictEqual(access(222), []);
  msg(KSENIA, '/start inv_' + invite('door', ['K-2612-17']));
  assert.deepStrictEqual(access(222), ['контролёр:K-2612-17']);
});

ok('прошедший показ виден неделю, потом доступ пропадает; через Новый год тоже', () => {
  at('02.01.2027 12:00');
  assert(last(msg(KSENIA, '/report')).text.includes('Клаус'));
  assert.deepStrictEqual(api(KSENIA, { action: 'init' }).shows, [], 'в сканере — только со вчерашнего дня');
  at('03.01.2027 12:00');
  assert.strictEqual(last(msg(KSENIA, '/report')).text, 'Показы вам пока не назначены.');
  assert.strictEqual(scan(KSENIA, 'door', 'K-2612-17', 'BBBB3333').title, 'Это не ваш показ');
  assert.strictEqual(tkDayAdd_(20270101, -1), 20261231);
  assert.strictEqual(scan(KOSTYA, 'check', 'K-2612-17', 'BBBB3333').title, 'Билет не продан', 'админ видит всё');
});

ok('выпуск: без макета или цен отказ сразу после выбора показа', () => {
  at('24.12.2026 12:00');
  S.sheets['Показы'].rows.length = 1;
  const row = (o) => { const r = Array(21).fill(''); Object.assign(r, o); S.sheets['Показы'].appendRow(r); };
  row({ 0: 'A-1001-16', 1: 'Клаус', 2: '10.01.2027', 3: '16:00', 5: 2500 });
  row({ 0: 'B-1001-18', 1: 'Клаус', 2: '10.01.2027', 3: '18:00', 8: 'https://docs.google.com/presentation/d/' + __makeTemplate(6) + '/edit' });
  let p = last(btn(KOSTYA, 'n|A-1001-16'), 'editMessageText');
  assert(p.text.includes('не выпущены: у показа нет макета') && !p.reply_markup, p.text);
  p = last(btn(KOSTYA, 'n|B-1001-18'), 'editMessageText');
  assert(p.text.includes('не выпущены: у показа нет цен'), p.text);
});

ok('чек-лист: полный показ — всё в порядке, остаётся сделанное руками', () => {
  const tg = 'https://docs.google.com/presentation/d/' + __makeTgTemplate() + '/edit';
  const paper = 'https://docs.google.com/presentation/d/' + __makeTemplate(6) + '/edit';
  const row = (o) => { const r = Array(21).fill(''); Object.assign(r, o); S.sheets['Показы'].appendRow(r); };
  row({ 0: 'F-1601-16', 1: 'Финдус и Рождество', 2: '16.01.2027', 3: '16:00', 4: 26, 5: 2000, 6: 6400, 7: 'Studio MYXA', 8: paper, 9: 5100, 10: 'Максима Горког 53', 11: '4–8 лет', 12: 3600, 13: 'да', 14: tg, 18: 'https://tickets.example/1' });
  S.sheets['Спектакли'].appendRow(['Финдус и Рождество', 'studio/findus.jpg', 'Описание', '40 минут', '4–8 лет']);
  const list = last(msg(KOSTYA, '/check')).reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.deepStrictEqual(list, ['chk|A-1001-16', 'chk|B-1001-18', 'chk|F-1601-16', 'chkadd']);
  const t = last(btn(KOSTYA, 'chk|F-1601-16'), 'editMessageText').text;
  assert(t.includes('✅ Заполнено всё') && !t.includes('❌') && !t.includes('🟡'), t);
  assert(t.includes('Бронь закроется') && t.includes('по 6 на листе') && t.includes('show=F-1601-16') && t.includes('Polako'), t);
  assert(t.length < 4000, 'влезает в сообщение Telegram');
});

ok('чек-лист: ошибки в строке показа названы по колонкам', () => {
  const row = (o) => { const r = Array(21).fill(''); Object.assign(r, o); S.sheets['Показы'].appendRow(r); };
  row({ 0: 'X-1701-16', 1: 'Новый', 2: '17/01/2027', 3: '16:00', 13: 'даа', 18: 'polako.rs/x', 8: 'https://docs.google.com/presentation/d/' + 'Z'.repeat(30) + '/edit' });
  row({ 0: 'Y-1801-16', 1: 'Новый', 2: '18.01.2027', 3: '16:00', 13: 'да', 17: 'сутки', 15: '01.01.2027', 20: 'Ивану' });
  row({ 0: 'Y-1801-16', 1: 'Новый', 2: '18.01.2027', 3: '18:00' });
  row({ 1: 'Без кода', 2: '18.01.2027', 3: '16:00' });
  let t = tkCheckShowText_(tkShow_('X-1701-16'));
  ['Дата и время: нужно', 'не понимаю «даа»', 'должна начинаться с https://', 'Макет: не открывается'].forEach((x) => assert(t.includes('❌ ' + x) || t.includes(x), x + ' | ' + t));
  t = tkCheckShowText_(tkShow_('Y-1801-16'));
  ['Мест: не указано, забронировать', 'Цены: ни одной', 'нужно число, а стоит «сутки»', 'Продажи закрыты: очистите', 'нет строки «Новый»', 'не нашёл @ник'].forEach((x) => assert(t.includes(x), x + ' | ' + t));
  t = last(msg(KOSTYA, '/check')).text;
  assert(/код Y-1801-16 повторяется/.test(t) && /нет кода, бот её не видит/.test(t), t);
  assert(last(btn(KOSTYA, 'chkadd'), 'editMessageText').text.includes('скопируйте строку'));
  assert.strictEqual(toast(btn(KSENIA, 'chk')), 'Только для администраторов');
});

const errs = S.logs.filter((l) => l.startsWith('ERR'));
console.info('\nРоли: все проверки пройдены: ' + passed + '\nОшибок в журнале скрипта: ' + errs.length);
errs.forEach((l) => console.info(l.split('\n').slice(0, 3).join('\n')));

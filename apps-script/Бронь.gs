/**
 * Бронь.gs — бронь билетов на показы в студии MYXA (Нови-Сад) через мини-приложение «afisha» бота-напоминалки.
 *
 * Живёт в том же проекте Apps Script, что «Бот.gs» и «Билеты.gs». Все имена начинаются с rb / RB_.
 * Зритель бронирует в мини-приложении, платит наличными при встрече с Анастасией (её контакт — в RB.CONTACTS);
 * выкуп отмечают администраторы в служебном боте билетов, и бот-напоминалка присылает зрителю билеты с QR.
 *
 * Запросы мини-приложения и страницы студии приходят на WEBAPP_URL?tk=rb → tkDoPost → rbApi_.
 * Сообщения зрителям уходят от бота-напоминалки (свойство BOT_TOKEN), команде — от служебного бота (TK_BOT_TOKEN).
 * Показы для брони — строки листа «Показы» с «да» в колонке «Бронь».
 *
 * Настройка: запустить rbSetup (лист «Брони», таймер rbTick, адрес мини-приложения для BotFather).
 */

// Версия кода: видна в служебном боте по /version. Руками не менять — ставит node stamp.js
const RB_BUILD = 'версия 1 от 30.12.2026, 11:39'; // 9a5db760

const RB = {
  SHEET: 'Брони',
  HEADERS: ['ID', 'Создана', 'Показ', 'Имя', 'Ник', 'chat_id', 'На 1', 'На 2', 'На 3', 'На 4', 'Мест', 'Сумма, дин.', 'Статус',
    'Оплатить до', 'Напомнили о сроке', 'Напомнили накануне', 'Закрыл', 'Закрыта', 'Коды билетов', 'Источник', 'Сообщения команде', 'Подарок'],
  STATUS: { WAIT: 'ждёт оплаты', PAID: 'выкуплена', EXPIRED: 'истекла', CANCELLED: 'отменена' },
  CLOSE_BEFORE_H: 24,       // бронирование закрывается за 24 часа до начала
  HOLD_H: 24,               // на выкуп — сутки…
  PAY_BEFORE_START_H: 2,    // …но не позже чем за 2 часа до начала
  REMIND_BEFORE_DEADLINE_H: 3,
  REMIND_BEFORE_START_H: 24, // напоминание о спектакле — за сутки до начала, как у записей через формы
  MAX_SEATS: 6,
  RATE_PER_10MIN: 6,        // попыток брони с одного аккаунта за 10 минут
  APP_URL: 'https://konstantinmukhanov.github.io/myxa-tickets/book/',
  APP_SHORT_NAME: 'afisha',
  CONTACTS: [['Написать Анастасии', 'mukhanova_illustrator']], // кому зритель пишет о выкупе
  HOWTO: 'на домофоне MUKHANOV, поднимайтесь на последний этаж',
  MAP_QUERY: 'Maksima Gorkog 53, Novi Sad',
  ID_LEN: 6,
};

// колонки листа «Брони» (с нуля)
const RB_B = {
  id: 0, created: 1, show: 2, name: 3, nick: 4, chat: 5, n1: 6, n2: 7, n3: 8, n4: 9, seats: 10, sum: 11, status: 12,
  deadline: 13, remDeadline: 14, remDay: 15, closedBy: 16, closedAt: 17, codes: 18, src: 19, staffMsgs: 20, gift: 21,
};

// билет на k человек → тип в листе «Билеты» и цена из «Показов»
const RB_KINDS = {
  1: { type: 'regular', label: 'обычный', price: 'priceReg' },
  2: { type: 'pair', label: 'на двоих (на 2)', price: 'pricePair' },
  3: { type: 'family3', label: 'семейный (на 3)', price: 'priceFam3' },
  4: { type: 'family', label: 'семейный (на 4)', price: 'priceFam' },
};

const RB_WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const RB_WD_FULL = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
const RB_MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

/* ===================== Настройка ===================== */

/**
 * Настройка брони. Нужны свойства BOT_TOKEN (бот-напоминалка), TK_BOT_TOKEN (служебный бот) и WEBAPP_URL.
 * Запускать повторно можно: таймер пересоздаётся, данные не трогаются.
 */
function rbSetup() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('BOT_TOKEN')) throw new Error('Нет BOT_TOKEN (токен бота-напоминалки) в свойствах скрипта.');
  if (!props.getProperty('TK_BOT_TOKEN')) throw new Error('Нет TK_BOT_TOKEN (служебный бот билетов). Сначала tkSetup.');
  const webapp = String(props.getProperty('WEBAPP_URL') || '').trim();
  if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(webapp)) throw new Error('Нет WEBAPP_URL (адрес веб-приложения, оканчивается на /exec).');
  const me = rbTg_('getMe', {});
  if (!me.ok) throw new Error('Телеграм не принял BOT_TOKEN: ' + JSON.stringify(me));
  props.setProperty('RB_BOT_USERNAME', me.result.username);

  const ss = SpreadsheetApp.getActive();
  tkEnsureSheets_(ss); // в «Показах» появятся колонки «На двоих», «Бронь», «Макет Telegram»
  rbSheet_().getRange(1, 1, 1, RB.HEADERS.length).setValues([RB.HEADERS]).setFontWeight('bold'); // и новые колонки справа

  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'rbTick'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('rbTick').timeBased().everyMinutes(10).create();

  const appUrl = rbAppUrl_();
  const link = 'https://t.me/' + me.result.username + '/' + RB.APP_SHORT_NAME;
  console.log(
    'Готово ✅ Бронь подключена к боту @' + me.result.username + '.\n\n' +
    'В @BotFather: /newapp → выбрать @' + me.result.username + ' → название «Афиша Studio MYXA» → описание → картинка 640×360 → GIF пропустить (/empty) →\n' +
    'адрес мини-приложения (Web App URL):\n' + appUrl + '\n' +
    'короткое имя: ' + RB.APP_SHORT_NAME + '\n\n' +
    'Ссылка на афишу для Telegram: ' + link + '\n' +
    'Страница для рекламы: https://konstantinmukhanov.github.io/myxa-tickets/studio/?src=meta'
  );
  return appUrl;
}

/** Адрес мини-приложения с адресом API (для BotFather и кнопок в сообщениях). */
function rbAppUrl_(view) {
  const webapp = String(PropertiesService.getScriptProperties().getProperty('WEBAPP_URL') || '').trim();
  return RB.APP_URL + '?api=' + encodeURIComponent(webapp + '?tk=rb') + (view ? '&view=' + encodeURIComponent(view) : '');
}

function rbSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(RB.SHEET);
  if (!sh) {
    sh = ss.insertSheet(RB.SHEET);
    sh.getRange(1, 1, 1, RB.HEADERS.length).setValues([RB.HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('A:A').setNumberFormat('@');
    sh.getRange('C:F').setNumberFormat('@');
    sh.getRange('S:U').setNumberFormat('@');
  }
  return sh;
}

/* ===================== Время ===================== */

function rbNowMs_() {
  return Date.now();
}

/** Начало показа как Date (время Белграда). null — если дата или время не распознаны. */
function rbStart_(show) {
  const d = String(show.date).match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  const t = String(show.time).match(/^(\d{1,2}):(\d{2})/);
  if (!d || !t) return null;
  const s = ('0' + d[1]).slice(-2) + '.' + ('0' + d[2]).slice(-2) + '.' + d[3] + ' ' + ('0' + t[1]).slice(-2) + ':' + t[2];
  return Utilities.parseDate(s, TK.TZ, 'dd.MM.yyyy HH:mm');
}

/** Когда слать напоминание о спектакле: ровно за сутки до начала, как у записей через формы. */
function rbDayBeforeAt_(start) {
  return new Date(start.getTime() - RB.REMIND_BEFORE_START_H * 3600e3);
}

function rbBookingClosesAt_(start) {
  return new Date(start.getTime() - RB.CLOSE_BEFORE_H * 3600e3);
}

function rbDeadline_(createdMs, start) {
  return new Date(Math.min(createdMs + RB.HOLD_H * 3600e3, start.getTime() - RB.PAY_BEFORE_START_H * 3600e3));
}

/**
 * Срок выкупа у поздней брони (общая бронь на показ уже закрыта, бронирует команда):
 * обычный, а если до него меньше часа — до начала показа.
 */
function rbLateDeadline_(now, start) {
  const d = rbDeadline_(now, start);
  return d.getTime() - now < 3600e3 ? new Date(start.getTime()) : d;
}

/** День, месяц и день недели (0 = вс) по времени Белграда. */
function rbYmd_(date) {
  const p = Utilities.formatDate(date, TK.TZ, 'yyyy-MM-dd').split('-').map(Number);
  return { y: p[0], m: p[1], d: p[2], wd: new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay() };
}

/** «пн, 28 декабря» */
function rbDay_(date) {
  const x = rbYmd_(date);
  return RB_WD[x.wd] + ', ' + x.d + ' ' + RB_MONTHS[x.m - 1];
}

/** «пн, 28 декабря в 16:00» */
function rbWhen_(date) {
  return rbDay_(date) + ' в ' + Utilities.formatDate(date, TK.TZ, 'HH:mm');
}

function rbWeekdayFull_(date) {
  return RB_WD_FULL[rbYmd_(date).wd];
}

/* ===================== Слова и суммы ===================== */

function rbPlural_(n, one, few, many) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  if (b >= 2 && b <= 4) return few;
  return many;
}

function rbSeatsWord_(n) {
  return n + ' ' + rbPlural_(n, 'место', 'места', 'мест');
}

/** «на 1 человека» / «на 3 человек» */
function rbForWhom_(k) {
  return 'на ' + k + ' ' + (k === 1 ? 'человека' : 'человек');
}

/** { 1: 0, 2: 1, 3: 0, 4: 0 } → «1 билет на 2 человек» */
function rbListText_(n) {
  const parts = [];
  [1, 2, 3, 4].forEach(function (k) {
    if (n[k] > 0) parts.push(n[k] + ' ' + rbPlural_(n[k], 'билет', 'билета', 'билетов') + ' ' + rbForWhom_(k));
  });
  return parts.join(', ');
}

function rbPrice_(show, k) {
  return show[RB_KINDS[k].price] || 0;
}

/* ===================== Данные ===================== */

function rbBookings_() {
  const sh = rbSheet_();
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, RB.HEADERS.length).getValues().map(function (r, i) {
    let msgs = [];
    try { msgs = JSON.parse(String(r[RB_B.staffMsgs] || '[]')) || []; } catch (err) {}
    return {
      row: i + 2,
      id: String(r[RB_B.id]),
      created: r[RB_B.created],
      show: String(r[RB_B.show]),
      name: String(r[RB_B.name]),
      nick: String(r[RB_B.nick]),
      chat: String(r[RB_B.chat]),
      n: { 1: Number(r[RB_B.n1]) || 0, 2: Number(r[RB_B.n2]) || 0, 3: Number(r[RB_B.n3]) || 0, 4: Number(r[RB_B.n4]) || 0 },
      seats: Number(r[RB_B.seats]) || 0,
      sum: Number(r[RB_B.sum]) || 0,
      status: String(r[RB_B.status]),
      deadline: r[RB_B.deadline] instanceof Date ? r[RB_B.deadline] : new Date(r[RB_B.deadline]),
      remDeadline: String(r[RB_B.remDeadline]) === 'да',
      remDay: String(r[RB_B.remDay]) === 'да',
      closedBy: String(r[RB_B.closedBy]),
      codes: String(r[RB_B.codes] || '').split(/[\s,]+/).filter(Boolean),
      staffMsgs: msgs,
      gift: String(r[RB_B.gift] || '').trim() === 'да', // подарена: места заняты, денег нет
    };
  }).filter(function (b) { return b.id; });
}

function rbBooking_(id) {
  return rbBookings_().filter(function (b) { return b.id === String(id); })[0] || null;
}

function rbSet_(b, field, value) {
  rbSheet_().getRange(b.row, RB_B[field] + 1).setValue(value);
  b[field] = value;
}

/** Места в бронях «ждёт оплаты» по показам: { 'F-2812-16': 5, … } */
function rbHeld_(bookings) {
  const out = {};
  bookings.forEach(function (b) {
    if (b.status === RB.STATUS.WAIT) out[b.show.toUpperCase()] = (out[b.show.toUpperCase()] || 0) + b.seats;
  });
  return out;
}

/** Свободно = мест − проданные и подаренные билеты − места в действующих бронях. */
function rbFree_(show, held) {
  const st = tkStats_(show.code);
  return Math.max(0, show.cap - st.soldPersons - st.giftPersons - (held[show.code.toUpperCase()] || 0));
}

/** Показы для брони, которые ещё не начались, по порядку. */
function rbShows_() {
  const now = rbNowMs_();
  return tkShows_()
    .filter(function (s) { return s.book && !s.closed; })
    .map(function (s) { return { show: s, start: rbStart_(s) }; })
    .filter(function (x) { return x.start && x.start.getTime() > now; })
    .sort(function (a, b) { return a.start - b.start; });
}

/** late — человек из команды: ему бронь открыта до самого начала показа. */
function rbShowJson_(x, held, late) {
  const s = x.show;
  const free = rbFree_(s, held);
  const closes = late ? x.start : rbBookingClosesAt_(x.start);
  const prices = {};
  [1, 2, 3, 4].forEach(function (k) { if (rbPrice_(s, k) > 0) prices[k] = rbPrice_(s, k); });
  return {
    code: s.code, title: s.title, time: s.time, day: rbDay_(x.start), weekday: rbWeekdayFull_(x.start),
    date: tkShortDate_(s.date), age: s.age, venue: s.venue, addr: s.addr,
    cap: s.cap, free: free, open: rbNowMs_() < closes.getTime(),
    closesAt: rbWhen_(closes), prices: prices, maxSeats: RB.MAX_SEATS,
  };
}

/* ===================== API для мини-приложения и страницы ===================== */

function rbApi_(e) {
  let req;
  try {
    req = JSON.parse((e.postData && e.postData.contents) || '{}') || {};
  } catch (err) {
    return tkJson_({ ok: false, error: 'bad_request' });
  }
  try {
    if (req.action === 'public') return tkJson_(rbPublic_());
    const user = tkVerifyInitData_(req.initData, 'BOT_TOKEN');
    if (!user) return tkJson_({ ok: false, error: 'auth', message: 'Откройте афишу в Telegram.' });
    switch (req.action) {
      case 'init':
        return tkJson_(rbInit_(user));
      case 'book':
        return tkJson_(rbBook_(user, req));
      case 'cancel':
        return tkJson_(rbCancelByViewer_(user, String(req.id || '')));
      default:
        return tkJson_({ ok: false, error: 'unknown_action' });
    }
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    return tkJson_({ ok: false, error: 'server', message: 'Что-то пошло не так. Попробуйте ещё раз или напишите нам.' });
  }
}

/** Для страницы студии: только показы и свободные места, без имён и броней. */
function rbPublic_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('rb_public');
  if (hit) return JSON.parse(hit);
  const held = rbHeld_(rbBookings_());
  const out = {
    ok: true,
    bot: PropertiesService.getScriptProperties().getProperty('RB_BOT_USERNAME') || '',
    app: RB.APP_SHORT_NAME,
    shows: rbShows_().map(function (x) { return rbShowJson_(x, held); }),
  };
  cache.put('rb_public', JSON.stringify(out), 60);
  return out;
}

function rbInit_(user) {
  const all = rbBookings_();
  const held = rbHeld_(all);
  const shows = rbShows_();
  const byCode = {};
  shows.forEach(function (x) { byCode[x.show.code.toUpperCase()] = x; });
  const mine = all
    .filter(function (b) { return b.chat === String(user.id) && (b.status === RB.STATUS.WAIT || b.status === RB.STATUS.PAID) && byCode[b.show.toUpperCase()]; })
    .map(function (b) {
      const x = byCode[b.show.toUpperCase()];
      return {
        id: b.id, show: b.show, title: x.show.title, when: rbWhen_(x.start), status: b.status, paid: b.status === RB.STATUS.PAID,
        list: rbListText_(b.n), seats: b.seats, sum: b.sum, gift: b.gift, deadline: rbWhen_(b.deadline),
      };
    });
  const late = rbIsBooker_(tkMember_(user.id));
  return {
    ok: true,
    me: { name: [user.first_name, user.last_name].filter(Boolean).join(' '), nick: user.username ? '@' + user.username : '' },
    shows: shows.map(function (x) { return rbShowJson_(x, held, late); }),
    mine: mine,
    contacts: RB.CONTACTS.map(function (c) { return { label: c[0], url: 'https://t.me/' + c[1] }; }),
  };
}

function rbClean_(v, n) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n).replace(/^[=+\-@']+/, '').trim();
}

/** Создать бронь. Возвращает { ok, booking } или { ok: false, error, message }. */
function rbBook_(user, req) {
  const cache = CacheService.getScriptCache();
  const rk = 'rb_rl_' + user.id;
  const tries = Number(cache.get(rk) || 0);
  if (tries >= RB.RATE_PER_10MIN) return { ok: false, error: 'rate', message: 'Слишком много попыток. Подождите несколько минут.' };
  cache.put(rk, String(tries + 1), 600);

  const name = rbClean_(req.name, 60);
  if (!name) return { ok: false, error: 'name', message: 'Напишите, как к вам обращаться.' };
  const n = {};
  let seats = 0;
  let count = 0;
  for (let k = 1; k <= 4; k++) {
    const v = Math.floor(Number((req.n || {})[k]) || 0);
    if (v < 0 || v > RB.MAX_SEATS) return { ok: false, error: 'count', message: 'Проверьте количество билетов.' };
    n[k] = v;
    seats += v * k;
    count += v;
  }
  if (!count) return { ok: false, error: 'count', message: 'Выберите хотя бы один билет.' };
  if (seats > RB.MAX_SEATS) return { ok: false, error: 'count', message: 'В одной брони — не больше ' + RB.MAX_SEATS + ' мест. Для большой компании напишите нам.' };

  const lock = tkLock_();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy', message: 'Много запросов одновременно. Попробуйте ещё раз.' };
  let b;
  let show;
  let start;
  try {
    show = tkShow_(req.show);
    start = show && show.book && !show.closed ? rbStart_(show) : null;
    if (!start) return { ok: false, error: 'show', message: 'Показ не найден.' };
    const now = rbNowMs_();
    // общая бронь закрывается за сутки; те, кто ведёт брони, могут бронировать до начала показа
    const late = now >= rbBookingClosesAt_(start).getTime();
    if (late && !(now < start.getTime() && rbIsBooker_(tkMember_(user.id)))) {
      return { ok: false, error: 'closed', message: 'Бронирование на этот показ закрыто. Билеты можно купить на входе, если останутся места.' };
    }
    let sum = 0;
    for (let k = 1; k <= 4; k++) {
      if (!n[k]) continue;
      const price = rbPrice_(show, k);
      if (!price) return { ok: false, error: 'count', message: 'Такого билета на этот показ нет.' };
      sum += price * n[k];
    }
    const all = rbBookings_();
    const dup = all.filter(function (x) {
      return x.chat === String(user.id) && x.show.toUpperCase() === show.code.toUpperCase() && x.status === RB.STATUS.WAIT;
    })[0];
    if (dup) return { ok: false, error: 'exists', message: 'У вас уже есть бронь на этот показ. Отмените её, если хотите изменить, или напишите нам.' };
    const free = rbFree_(show, rbHeld_(all));
    if (free < seats) {
      return { ok: false, error: 'seats', free: free, message: free ? 'Осталось только ' + rbSeatsWord_(free) + '.' : 'Свободных мест нет.' };
    }
    const taken = {};
    all.forEach(function (x) { taken[x.id] = 1; });
    let id;
    do { id = 'R' + tkRandomCode_().slice(0, RB.ID_LEN - 1); } while (taken[id]);
    const deadline = late ? rbLateDeadline_(now, start) : rbDeadline_(now, start);
    const reminded = late && deadline.getTime() - now <= (RB.REMIND_BEFORE_DEADLINE_H + 1) * 3600e3 ? 'да' : ''; // срок близко — напоминать сразу после брони незачем
    const row = [id, new Date(now), show.code, name, user.username ? '@' + user.username : '', String(user.id), n[1], n[2], n[3], n[4], seats, sum,
      RB.STATUS.WAIT, deadline, reminded, '', '', '', '', rbClean_(req.src, 40), '[]', ''];
    const sh = rbSheet_();
    sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setValues([row]);
    b = rbBooking_(id);
    rbLog_('бронь', b, 'создана', seats + ' мест, ' + sum + ' дин.');
  } finally {
    lock.releaseLock();
  }
  CacheService.getScriptCache().remove('rb_public');

  // подтверждение зрителю; если бот не может писать — бронь не держим
  const sent = rbTg_('sendMessage', {
    chat_id: b.chat, text: rbTextBooked_(b, show, start), parse_mode: 'HTML', disable_web_page_preview: true,
    reply_markup: rbViewerKeyboard_(true),
  });
  if (!sent.ok) {
    const lock2 = tkLock_();
    lock2.waitLock(20000);
    try { rbClose_(b, RB.STATUS.CANCELLED, 'бот не смог написать'); } finally { lock2.releaseLock(); }
    return { ok: false, error: 'write', message: 'Бот не может вам написать. Разрешите сообщения от бота и попробуйте ещё раз.' };
  }
  rbNotifyTeamNew_(b, show, start);
  return { ok: true, booking: { id: b.id, list: rbListText_(b.n), seats: b.seats, sum: b.sum, deadline: rbWhen_(b.deadline), when: rbWhen_(start), title: show.title } };
}

function rbCancelByViewer_(user, id) {
  const lock = tkLock_();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy', message: 'Попробуйте ещё раз.' };
  let b;
  try {
    b = rbBooking_(id);
    if (!b || b.chat !== String(user.id)) return { ok: false, error: 'not_found', message: 'Бронь не найдена.' };
    if (b.status !== RB.STATUS.WAIT) return { ok: false, error: 'state', message: b.status === RB.STATUS.PAID ? 'Бронь уже выкуплена — по возврату напишите нам.' : 'Бронь уже не действует.' };
    rbClose_(b, RB.STATUS.CANCELLED, 'зритель');
  } finally {
    lock.releaseLock();
  }
  const show = tkShow_(b.show);
  const start = show ? rbStart_(show) : null;
  rbTg_('sendMessage', { chat_id: b.chat, text: rbTextCancelled_(b, show, start), parse_mode: 'HTML', reply_markup: rbViewerKeyboard_(false) });
  rbUpdateTeam_(b, show, start, '✖ Отменил зритель');
  rbSendTeam_('✖ Зритель отменил бронь · ' + tkEsc_(rbLabel_(show, start)) + ' · ' + tkEsc_(b.name) + ' · ' + rbSeatsWord_(b.seats) + ' освободилось');
  return { ok: true };
}

/** Закрыть бронь (под блокировкой у вызывающего). */
function rbClose_(b, status, by) {
  const sh = rbSheet_();
  sh.getRange(b.row, RB_B.status + 1).setValue(status);
  sh.getRange(b.row, RB_B.closedBy + 1, 1, 2).setValues([[by, new Date(rbNowMs_())]]);
  b.status = status;
  b.closedBy = by;
  CacheService.getScriptCache().remove('rb_public');
  rbLog_('бронь', b, status, by);
}

function rbLog_(mode, b, result, details) {
  try {
    tkSheet_(TK.SHEET_LOG).appendRow([new Date(), b.chat, b.name, mode, b.id, b.show, result, details || '']);
  } catch (err) {}
}

/* ===================== Команда (служебный бот) ===================== */

/** Кто ведёт брони: администраторы и те, чьи контакты даются зрителям (Настя), даже если они «сотрудники». */
function rbIsBooker_(m) {
  if (!m || !m.active) return false;
  if (tkIsAdmin_(m)) return true;
  const nick = String(m.nick || '').replace(/^@/, '').toLowerCase();
  return !!nick && RB.CONTACTS.some(function (c) { return c[1].toLowerCase() === nick; });
}

function rbAdmins_() {
  return tkTeam_().filter(rbIsBooker_);
}

function rbLabel_(show, start) {
  return show ? show.title + ', ' + (start ? rbWhen_(start) : show.date + ' ' + show.time) : '—';
}

function rbTeamText_(b, show, start) {
  return '<b>🎫 Бронь · ' + tkEsc_(rbLabel_(show, start)) + '</b>\n' +
    tkEsc_(b.name) + (b.nick ? ' ' + tkEsc_(b.nick) : ' · <i>без ника в Telegram — написать ему нельзя, ждём, что напишет сам</i>') + '\n\n' +
    rbListText_(b.n) + ' — ' + rbSeatsWord_(b.seats) + ', <b>' + (b.gift ? '🎁 подарок' : tkMoney_(b.sum) + ' дин.') + '</b>\n' +
    'Выкупить до ' + rbWhen_(b.deadline) + ' · <code>' + b.id + '</code>';
}

/**
 * Ряд с кнопкой «Написать зрителю» — только если у зрителя есть @ник.
 * Ссылку по номеру аккаунта (tg://user?id=…) Telegram отклоняет, если у человека закрыта приватность, —
 * и вместе с ней отклоняет всё сообщение. Поэтому без ника кнопки нет.
 */
function rbContactRows_(b) {
  return b.nick ? [[{ text: 'Написать зрителю', url: 'https://t.me/' + b.nick.replace(/^@/, '') }]] : [];
}

/** Кнопки действий под сообщением о брони: по её состоянию. */
function rbActionRows_(b) {
  if (b.status === RB.STATUS.WAIT) {
    return [
      [{ text: '✅ Выкуплено', callback_data: 'rb|ok|' + b.id }, { text: '🎁 Подарить', callback_data: 'rb|g|' + b.id }],
      [{ text: '⏳ Продлить', callback_data: 'rb|e|' + b.id }, { text: '✖ Отменить', callback_data: 'rb|x|' + b.id }],
    ];
  }
  if (b.status === RB.STATUS.PAID && !b.gift) return [[{ text: '🎁 Это был подарок', callback_data: 'rb|p|' + b.id }]];
  return [];
}

function rbNotifyTeamNew_(b, show, start) {
  const free = rbFree_(show, rbHeld_(rbBookings_()));
  const text = rbTeamText_(b, show, start) + '\n\nСвободно ещё: ' + free + ' из ' + show.cap;
  const actions = rbActionRows_(b);
  const kb = { inline_keyboard: actions.concat(rbContactRows_(b)) };
  const msgs = [];
  rbAdmins_().forEach(function (m) {
    let r = tkSend_(m.id, text, kb);
    if (!(r && r.ok)) { // запасной вариант: только кнопки действий — сообщение о брони должно дойти всегда
      console.error('Бронь ' + b.id + ': сообщение для ' + m.name + ' не ушло: ' + JSON.stringify(r));
      r = tkSend_(m.id, text, { inline_keyboard: actions });
    }
    if (r && r.ok && r.result) msgs.push([m.id, r.result.message_id]);
  });
  rbSet_(b, 'staffMsgs', JSON.stringify(msgs));
}

/** Поменять сообщения о брони у всех, кто ведёт брони: дописать итог, оставить только уместные кнопки. */
function rbUpdateTeam_(b, show, start, line) {
  const text = rbTeamText_(b, show, start) + '\n\n<b>' + tkEsc_(line) + '</b>';
  const actions = rbActionRows_(b);
  const contacts = rbContactRows_(b);
  const kb = { inline_keyboard: actions.concat(contacts) };
  (b.staffMsgs || []).forEach(function (p) {
    const r = tkEdit_(p[0], p[1], text, kb);
    if (r && r.ok === false && contacts.length) tkEdit_(p[0], p[1], text, { inline_keyboard: actions });
  });
}

function rbSendTeam_(html) {
  rbAdmins_().forEach(function (m) { tkSend_(m.id, html); });
}

/* ----- «🎫 Брони»: список кнопками, по нажатию — свежая копия сообщения о брони ----- */

/** Брони для кнопок: кто ждёт выкупа (раньше срок — выше) или, если paid, уже выкупленные. */
function rbPickList_(paid) {
  const now = rbNowMs_();
  const shows = {};
  tkShows_().forEach(function (s) {
    if (!s.book || s.closed) return;
    const start = rbStart_(s);
    // выкупленные видны и после показа, пока продажи не закрыты: можно отметить «Это был подарок»
    if (start && start.getTime() > now - (paid ? 7 * 864e5 : 0)) shows[s.code.toUpperCase()] = { show: s, start: start };
  });
  const st = RB.STATUS;
  return rbBookings_().filter(function (b) {
    return shows[b.show.toUpperCase()] && (paid ? b.status === st.PAID : b.status === st.WAIT);
  }).map(function (b) {
    const x = shows[b.show.toUpperCase()];
    return { b: b, show: x.show, at: b.status === st.WAIT ? b.deadline.getTime() : x.start.getTime() };
  }).sort(function (p, q) {
    return p.at - q.at || (p.b.name.toLowerCase() < q.b.name.toLowerCase() ? -1 : 1);
  });
}

/** Сообщение «🎫 Брони»: { text, kb }. */
function rbPickView_(paid) {
  const max = 90; // Telegram принимает не больше 100 кнопок
  const list = rbPickList_(paid);
  const kb = list.slice(0, max).map(function (e) {
    const b = e.b;
    return [{
      text: (b.gift ? '🎁 ' : '') + tkShortDate_(e.show.date) + ' ' + e.show.time + ' · ' + b.name + (b.nick ? ' ' + b.nick : '') + ' · ' + rbSeatsWord_(b.seats),
      callback_data: 'rb|o|' + b.id,
    }];
  });
  let text;
  if (paid) {
    text = '<b>Выкупленные брони</b>';
    if (!list.length) text += '\nПока нет.';
    kb.push([{ text: '← Ждут выкупа', callback_data: 'rb|wait' }]);
  } else {
    text = rbSummaryText_();
    const done = rbPickList_(true).length;
    if (done) kb.push([{ text: '✅ Выкупленные: ' + done, callback_data: 'rb|paid' }]);
  }
  if (list.length) text += '\n\nНажмите на бронь — пришлю её с кнопками.' + (list.length > max ? ' Показаны первые ' + max + ' из ' + list.length + '.' : '');
  return { text: text, kb: kb.length ? { inline_keyboard: kb } : null };
}

/** Чем закончилась бронь — строка под её копией. */
function rbStateLine_(b) {
  const st = RB.STATUS;
  if (b.status === st.PAID) return (b.gift ? '🎁 Подарено — ' : '✅ Выкуплено — ') + b.closedBy;
  if (b.status === st.EXPIRED) return '⌛ Снята по сроку';
  if (b.status === st.CANCELLED) return '✖ Отменена — ' + b.closedBy;
  return '';
}

/**
 * Прислать копию сообщения о брони. Она встаёт в staffMsgs рядом с первыми сообщениями (третий элемент — признак копии),
 * поэтому выкуп или отмена обновляют все сразу. Прежняя копия в этом же чате удаляется.
 */
function rbSendCopy_(id, chatId) {
  const b = rbBooking_(id);
  const show = tkShow_(b.show);
  const line = rbStateLine_(b);
  const text = rbTeamText_(b, show, show ? rbStart_(show) : null) + '\n\n' +
    (line ? '<b>' + tkEsc_(line) + '</b>' : show ? 'Свободно ещё: ' + rbFree_(show, rbHeld_(rbBookings_())) + ' из ' + show.cap : '');
  const actions = rbActionRows_(b);
  let r = tkSend_(chatId, text, { inline_keyboard: actions.concat(rbContactRows_(b)) });
  if (!(r && r.ok)) r = tkSend_(chatId, text, { inline_keyboard: actions }); // ссылку на зрителя Telegram мог отклонить
  if (!(r && r.ok && r.result)) return;
  const lock = tkLock_();
  if (!lock.tryLock(20000)) return; // копия работает и так, просто не обновится вместе с остальными
  let old = [];
  try {
    const fresh = rbBooking_(id);
    if (!fresh) return;
    const isOld = function (p) { return p[2] && String(p[0]) === String(chatId); };
    old = fresh.staffMsgs.filter(isOld);
    rbSet_(fresh, 'staffMsgs', JSON.stringify(fresh.staffMsgs.filter(function (p) { return !isOld(p); }).concat([[String(chatId), r.result.message_id, 1]])));
  } finally {
    lock.releaseLock();
  }
  old.forEach(function (p) { tkTg_('deleteMessage', { chat_id: p[0], message_id: p[1] }); });
}

/* ----- Продлить бронь: все, кто ведёт брони ----- */

/** Новые сроки на выбор: позже нынешнего и не позже начала показа. */
function rbExtendOptions_(b, start) {
  const now = rbNowMs_();
  const from = Math.max(now, b.deadline.getTime());
  const h = 3600e3;
  const seen = {};
  return [
    ['На 3 часа', from + 3 * h],
    ['На сутки', from + 24 * h],
    ['За 2 часа до показа', start.getTime() - RB.PAY_BEFORE_START_H * h],
    ['До начала показа', start.getTime()],
  ].filter(function (o) {
    const ok = o[1] > from && o[1] <= start.getTime() && !seen[o[1]];
    seen[o[1]] = true;
    return ok;
  }).map(function (o) {
    // в кнопке — сам срок, а не «плюс 3 часа»: двойное нажатие не продлит дважды
    return [{ text: o[0] + ' — до ' + rbWhen_(new Date(o[1])), callback_data: 'rb|ee|' + b.id + '|' + Math.floor(o[1] / 60e3) }];
  });
}

/** Продлить: новый срок в таблицу, сообщение зрителю и команде. minutes — новый срок в минутах от 1970 года (из кнопки). */
function rbExtend_(id, member, minutes, chatId, answer) {
  const lock = tkLock_();
  if (!lock.tryLock(20000)) return answer('Таблица занята, нажмите ещё раз');
  let b;
  let show;
  let start;
  try {
    b = rbBooking_(id);
    if (!b) return answer('Бронь не найдена');
    if (b.status !== RB.STATUS.WAIT) return answer('Бронь уже закрыта: ' + b.status);
    show = tkShow_(b.show);
    start = show ? rbStart_(show) : null;
    if (!start) return answer('Показ ' + b.show + ' не найден в «Показах»');
    if (show.closed) return answer('Продажи на этот показ закрыты');
    const till = Number(minutes) * 60e3;
    if (!(till > rbNowMs_()) || till > start.getTime()) return answer('Этот срок уже не подходит, откройте «Продлить» заново');
    if (till < b.deadline.getTime() + 60e3) return answer('Бронь уже действует до ' + rbWhen_(b.deadline));
    rbSet_(b, 'deadline', new Date(till));
    // напомнить ещё раз — если до нового срока далеко; иначе напоминание пришло бы сразу за этим сообщением
    rbSet_(b, 'remDeadline', till - rbNowMs_() > (RB.REMIND_BEFORE_DEADLINE_H + 1) * 3600e3 ? '' : 'да');
    tkLog_(member, 'бронь', b.id, show.code, 'продлена', 'до ' + rbWhen_(b.deadline));
  } finally {
    lock.releaseLock();
  }
  answer('Продлена до ' + rbWhen_(b.deadline));
  rbUpdateTeam_(b, show, start, '⏳ Продлена до ' + rbWhen_(b.deadline) + ' — ' + member.name);
  const r = rbTg_('sendMessage', { chat_id: b.chat, text: rbTextExtended_(b, show, start), parse_mode: 'HTML', reply_markup: rbViewerKeyboard_(true) });
  if (!(r && r.ok)) tkSend_(chatId, '⚠️ Бронь продлена, но сообщить зрителю не удалось: ' + tkEsc_(b.name));
}

/**
 * Кнопки под бронью в служебном боте. parts: ['rb', действие, ID].
 * ok → okok — выкуплено; g → gg — подарить; x → xx — отменить; p → pp — уже «выкупленная» была подарком; back — вернуть кнопки;
 * e → ee — продлить; o — прислать копию брони; wait / paid — список «ждут выкупа» / «выкупленные».
 */
function rbStaffCallback_(q, member, parts, answer) {
  const act = parts[1];
  const id = parts[2];
  const chatId = q.message && q.message.chat ? q.message.chat.id : q.from.id;
  const mid = q.message ? q.message.message_id : null;
  if (act === 'wait' || act === 'paid') {
    answer();
    const v = rbPickView_(act === 'paid');
    return tkEdit_(chatId, mid, v.text, v.kb || { inline_keyboard: [] });
  }
  if (act === 'o') {
    if (!rbBooking_(id)) return answer('Бронь не найдена');
    answer();
    return rbSendCopy_(id, chatId);
  }
  if (act === 'x') { // подтверждение отмены
    const b = rbBooking_(id);
    if (!b) return answer('Бронь не найдена');
    if (b.status !== RB.STATUS.WAIT) return answer('Бронь уже закрыта: ' + b.status);
    answer();
    return tkTg_('editMessageReplyMarkup', {
      chat_id: chatId, message_id: mid,
      reply_markup: { inline_keyboard: [[{ text: 'Да, отменить бронь', callback_data: 'rb|xx|' + id }, { text: '← Назад', callback_data: 'rb|back|' + id }]] },
    });
  }
  if (act === 'e' || act === 'ee') { // продлить: выбор срока → новый срок
    if (act === 'ee') return rbExtend_(id, member, parts[3], chatId, answer);
    const b = rbBooking_(id);
    if (!b) return answer('Бронь не найдена');
    if (b.status !== RB.STATUS.WAIT) return answer('Бронь уже ' + (b.status === RB.STATUS.EXPIRED ? 'снята по сроку' : 'закрыта: ' + b.status));
    const s = tkShow_(b.show);
    if (s && s.closed) return answer('Продажи на этот показ закрыты');
    const rows = s && rbStart_(s) ? rbExtendOptions_(b, rbStart_(s)) : [];
    if (!rows.length) return answer('Продлить некуда: бронь уже действует до начала показа');
    answer();
    return tkTg_('editMessageReplyMarkup', {
      chat_id: chatId, message_id: mid, reply_markup: { inline_keyboard: rows.concat([[{ text: '← Назад', callback_data: 'rb|back|' + id }]]) },
    });
  }
  if (act === 'ok') { // подтверждение выкупа: билеты сразу уходят зрителю, случайное нажатие не вернуть
    const b = rbBooking_(id);
    if (!b) return answer('Бронь не найдена');
    if (b.status === RB.STATUS.PAID) return answer((b.gift ? 'Уже подарена (' : 'Уже выкуплена (') + b.closedBy + ')');
    if (b.status !== RB.STATUS.WAIT) return answer('Бронь уже ' + (b.status === RB.STATUS.EXPIRED ? 'снята по сроку — продайте бумажный билет' : b.status));
    const s = tkShow_(b.show);
    if (s && s.closed) return answer('Продажи на этот показ закрыты');
    answer();
    return tkTg_('editMessageReplyMarkup', {
      chat_id: chatId, message_id: mid,
      reply_markup: { inline_keyboard: [[{ text: 'Да, деньги получены: ' + tkMoney_(b.sum) + ' дин.', callback_data: 'rb|okok|' + id }], [{ text: '← Назад', callback_data: 'rb|back|' + id }]] },
    });
  }
  if (act === 'g' || act === 'p') { // подтверждение подарка
    const b = rbBooking_(id);
    if (!b) return answer('Бронь не найдена');
    if (b.gift) return answer('Уже отмечена подарком');
    if (act === 'g' && b.status !== RB.STATUS.WAIT) return answer('Бронь уже закрыта: ' + b.status);
    if (act === 'p' && b.status !== RB.STATUS.PAID) return answer('Бронь не выкуплена: ' + b.status);
    answer();
    const yes = act === 'g' ? 'Да, подарить ' + rbSeatsWord_(b.seats) + ' бесплатно' : 'Да, подарок: убрать ' + tkMoney_(b.sum) + ' дин. из отчёта';
    return tkTg_('editMessageReplyMarkup', {
      chat_id: chatId, message_id: mid,
      reply_markup: { inline_keyboard: [[{ text: yes, callback_data: 'rb|' + act + act + '|' + id }], [{ text: '← Назад', callback_data: 'rb|back|' + id }]] },
    });
  }
  if (act === 'back') {
    answer();
    const b = rbBooking_(id);
    return tkTg_('editMessageReplyMarkup', {
      chat_id: chatId, message_id: mid, reply_markup: { inline_keyboard: b ? rbActionRows_(b).concat(rbContactRows_(b)) : [] },
    });
  }
  if (act === 'pp') return rbMarkGift_(id, member, answer);
  if (act !== 'okok' && act !== 'gg' && act !== 'xx') return answer();
  const gift = act === 'gg';

  const lock = tkLock_();
  if (!lock.tryLock(20000)) return answer('Таблица занята, нажмите ещё раз');
  let b;
  let show;
  let codes = [];
  try {
    b = rbBooking_(id);
    if (!b) return answer('Бронь не найдена');
    if (b.status === RB.STATUS.PAID) return answer((b.gift ? 'Уже подарена (' : 'Уже выкуплена (') + b.closedBy + ')');
    if (b.status !== RB.STATUS.WAIT) return answer('Бронь уже ' + (b.status === RB.STATUS.EXPIRED ? 'снята по сроку — продайте бумажный билет' : b.status));
    show = tkShow_(b.show);
    if (!show) return answer('Показ ' + b.show + ' не найден в «Показах»');
    if (show.closed && act !== 'xx') return answer('Продажи на этот показ закрыты');
    if (act === 'xx') {
      rbClose_(b, RB.STATUS.CANCELLED, member.name);
    } else {
      codes = rbIssueTickets_(b, show, member, gift);
      if (gift) { rbSheet_().getRange(b.row, RB_B.gift + 1).setValue('да'); b.gift = true; }
      rbSet_(b, 'codes', codes.join(' '));
      rbClose_(b, RB.STATUS.PAID, member.name);
    }
  } finally {
    lock.releaseLock();
  }
  const start = rbStart_(show);
  const stamp = member.name + ', ' + Utilities.formatDate(new Date(rbNowMs_()), TK.TZ, 'dd.MM HH:mm');
  if (act === 'xx') {
    answer('Бронь отменена');
    rbTg_('sendMessage', { chat_id: b.chat, text: rbTextCancelled_(b, show, start), parse_mode: 'HTML', reply_markup: rbViewerKeyboard_(false) });
    rbUpdateTeam_(b, show, start, '✖ Отменена — ' + stamp);
    return;
  }
  answer(gift ? 'Подарено, отправляю билеты' : 'Выкуплено, отправляю билеты');
  rbUpdateTeam_(b, show, start, (gift ? '🎁 Подарено — ' : '✅ Выкуплено — ') + stamp + ' · билеты отправляются');
  tkEnqueue_({ kind: 'rbtickets', chatId: chatId, id: b.id, by: member.name });
}

/**
 * Бронь закрыли как «выкуплено», а денег не брали: билеты становятся подарком, сумма уходит из отчёта.
 * У зрителя ничего не меняется — билеты у него уже есть. После закрытия продаж нельзя: деньги уже сверены.
 */
function rbMarkGift_(id, member, answer) {
  const lock = tkLock_();
  if (!lock.tryLock(20000)) return answer('Таблица занята, нажмите ещё раз');
  let b;
  let show;
  try {
    b = rbBooking_(id);
    if (!b) return answer('Бронь не найдена');
    if (b.gift) return answer('Уже отмечена подарком');
    if (b.status !== RB.STATUS.PAID) return answer('Бронь не выкуплена: ' + b.status);
    show = tkShow_(b.show);
    if (!show) return answer('Показ ' + b.show + ' не найден в «Показах»');
    if (show.closed) return answer('Продажи на этот показ закрыты, деньги уже сверены');
    const sh = tkSheet_(TK.SHEET_TICKETS);
    b.codes.forEach(function (c) {
      const t = tkFindTicket_(c);
      if (!t || t.status === TK.STATUS.VOID) return;
      sh.getRange(t.row, TK_T.gift + 1).setValue('да');
      tkLog_(member, 'бронь', c, show.code, 'отмечен подарком', 'было ' + t.price + ' дин., бронь ' + b.id);
    });
    rbSheet_().getRange(b.row, RB_B.gift + 1).setValue('да');
    b.gift = true;
  } finally {
    lock.releaseLock();
  }
  answer('Отмечено: подарок, денег в отчёте нет');
  rbUpdateTeam_(b, show, rbStart_(show), '🎁 Подарок, денег нет — ' + member.name + ', ' + Utilities.formatDate(new Date(rbNowMs_()), TK.TZ, 'dd.MM HH:mm'));
}

/** Создать билеты по брони — проданные или подаренные (под блокировкой). Возвращает коды. */
function rbIssueTickets_(b, show, member, gift) {
  const sh = tkSheet_(TK.SHEET_TICKETS);
  const last = sh.getLastRow();
  const taken = {};
  if (last >= 2) sh.getRange(2, 1, last - 1, 1).getValues().forEach(function (r) { taken[String(r[0])] = 1; });
  const now = new Date(rbNowMs_());
  const rows = [];
  [1, 2, 3, 4].forEach(function (k) {
    for (let i = 0; i < b.n[k]; i++) {
      let c;
      do { c = tkRandomCode_(); } while (taken[c]);
      taken[c] = 1;
      rows.push([c, show.code, RB_KINDS[k].label, rbPrice_(show, k), TK.STATUS.SOLD, b.id, now, now, member.name, '', '', gift ? 'да' : '']);
    }
  });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
  rows.forEach(function (r) {
    tkLog_(member, 'бронь', r[0], show.code, gift ? 'подарен' : 'продан', (gift ? 'бесплатно' : r[3] + ' дин.') + ', бронь ' + b.id);
  });
  return rows.map(function (r) { return r[0]; });
}

/** /bron — сводка по показам студии. */
function rbSummaryText_() {
  const all = rbBookings_();
  const held = rbHeld_(all);
  const shows = rbShows_();
  if (!shows.length) return 'Ближайших показов с бронью нет. В листе «Показы» у показа должна стоять «да» в колонке «Бронь».';
  return '<b>Брони на показы в студии</b>\n' + shows.map(function (x) {
    const s = x.show;
    const st = tkStats_(s.code);
    const wait = all.filter(function (b) { return b.show.toUpperCase() === s.code.toUpperCase() && b.status === RB.STATUS.WAIT; });
    const open = rbNowMs_() < rbBookingClosesAt_(x.start).getTime();
    return '\n<b>' + tkEsc_(rbLabel_(s, x.start)) + '</b> <code>' + s.code + '</code>\n' +
      'Продано мест: ' + (st.soldPersons + st.giftPersons) + ' · ждут оплаты: ' + (held[s.code.toUpperCase()] || 0) +
      ' · свободно: ' + rbFree_(s, held) + ' из ' + s.cap + (open ? '' : ' · бронь закрыта') +
      (wait.length ? '\n' + wait.map(function (b) {
        return '• ' + tkEsc_(b.name) + (b.nick ? ' ' + tkEsc_(b.nick) : '') + ' — ' + rbSeatsWord_(b.seats) + ', ' + tkMoney_(b.sum) +
          ' дин., до ' + rbWhen_(b.deadline);
      }).join('\n') : '');
  }).join('\n');
}

/* ===================== Таймер: сроки и напоминания ===================== */

/** Раз в 10 минут: снимает просроченные брони, напоминает о сроке и накануне спектакля, а наутро после показа — закрыть продажи. */
function rbTick() {
  try { tkRemindClose_(); } catch (err) { console.error(err && err.stack ? err.stack : err); }
  const lock = tkLock_();
  if (!lock.tryLock(20000)) return;
  const todo = [];
  try {
    const now = rbNowMs_();
    const showsCache = {};
    const getShow = function (code) {
      const k = code.toUpperCase();
      if (!(k in showsCache)) {
        const s = tkShow_(code);
        showsCache[k] = s ? { show: s, start: rbStart_(s) } : null;
      }
      return showsCache[k];
    };
    rbBookings_().forEach(function (b) {
      if (b.status !== RB.STATUS.WAIT && b.status !== RB.STATUS.PAID) return;
      const x = getShow(b.show);
      if (!x || !x.start) return;
      if (b.status === RB.STATUS.WAIT) {
        if (now >= b.deadline.getTime()) {
          rbClose_(b, RB.STATUS.EXPIRED, 'срок');
          todo.push({ kind: 'expired', b: b, x: x });
        } else if (!b.remDeadline && now >= b.deadline.getTime() - RB.REMIND_BEFORE_DEADLINE_H * 3600e3) {
          rbSet_(b, 'remDeadline', 'да');
          todo.push({ kind: 'deadline', b: b, x: x });
        }
        return;
      }
      // выкуплена: напоминание за сутки до начала; кто выкупил позже, получает адрес и правила вместе с билетами
      if (!b.remDay && now >= rbDayBeforeAt_(x.start).getTime() && now < x.start.getTime()) {
        rbSet_(b, 'remDay', 'да');
        todo.push({ kind: 'day', b: b, x: x });
      }
    });
  } finally {
    lock.releaseLock();
  }
  todo.forEach(function (t) {
    try {
      const b = t.b;
      const show = t.x.show;
      const start = t.x.start;
      if (t.kind === 'expired') {
        rbTg_('sendMessage', { chat_id: b.chat, text: rbTextExpired_(b, show, start), parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Открыть афишу', web_app: { url: rbAppUrl_() } }]] } });
        rbUpdateTeam_(b, show, start, '⌛ Снята по сроку');
        rbSendTeam_('⌛ Бронь снята по сроку · ' + tkEsc_(rbLabel_(show, start)) + ' · ' + tkEsc_(b.name) + ' · ' + rbSeatsWord_(b.seats) + ' освободилось');
      } else if (t.kind === 'deadline') {
        rbTg_('sendMessage', { chat_id: b.chat, text: rbTextDeadline_(b, show, start), parse_mode: 'HTML', reply_markup: rbViewerKeyboard_(true) });
      } else if (t.kind === 'day') {
        rbTg_('sendMessage', { chat_id: b.chat, text: rbTextDayBefore_(b, show, start), parse_mode: 'HTML', reply_markup: rbMapKeyboard_() });
      }
    } catch (err) {
      console.error(err && err.stack ? err.stack : err);
    }
  });
}

/**
 * Для /my и /start бота-напоминалки: действующие брони человека на показы, которые ещё не начались.
 * Продажи на показ могут быть уже закрыты — билеты зрителя всё равно показываем.
 */
function rbMine_(chatId) {
  const mine = rbBookings_().filter(function (b) {
    return b.chat === String(chatId) && (b.status === RB.STATUS.WAIT || b.status === RB.STATUS.PAID);
  });
  if (!mine.length) return [];
  const byCode = {};
  tkShows_().forEach(function (s) { byCode[s.code.toUpperCase()] = { show: s, start: rbStart_(s) }; });
  const now = rbNowMs_();
  return mine
    .map(function (b) { return Object.assign({ b: b }, byCode[b.show.toUpperCase()]); })
    .filter(function (x) { return x.start && x.start.getTime() > now; })
    .sort(function (a, c) { return a.start - c.start; });
}

/** Прислать человеку его брони и выкупленные билеты. false — если показывать нечего или сообщение не ушло. */
function rbSendMine_(chatId) {
  const list = rbMine_(chatId);
  if (!list.length) return false;
  const waiting = list.filter(function (x) { return x.b.status === RB.STATUS.WAIT; });
  const paid = list.length > waiting.length;
  const kb = (waiting.length ? rbViewerKeyboard_(true).inline_keyboard : []).concat(paid ? rbMapKeyboard_().inline_keyboard : []);
  const r = rbTg_('sendMessage', {
    chat_id: String(chatId), text: rbTextMine_(list), parse_mode: 'HTML', disable_web_page_preview: true,
    reply_markup: { inline_keyboard: kb },
  });
  return !!(r && r.ok);
}

/* ===================== Тексты зрителю ===================== */

function rbViewerKeyboard_(withCancel) {
  const rows = RB.CONTACTS.map(function (c) { return [{ text: c[0], url: 'https://t.me/' + c[1] }]; });
  if (withCancel) rows.push([{ text: 'Мои брони · отменить', web_app: { url: rbAppUrl_('my') } }]);
  return { inline_keyboard: rows };
}

function rbMapKeyboard_() {
  return { inline_keyboard: [[{ text: '📍 Открыть на карте', url: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(RB.MAP_QUERY) }]] };
}

function rbAddress_(show) {
  return (show.addr || 'Нови-Сад, Максима Горког 53, кв. 11') + ' — ' + RB.HOWTO;
}

function rbTextBooked_(b, show, start) {
  return 'Здравствуйте, ' + tkEsc_(b.name) + '! Вы забронировали билеты на «' + tkEsc_(show.title) + '», ' +
    rbWeekdayFull_(start) + ', ' + rbDay_(start).replace(/^[^,]+, /, '') + ', в ' + show.time + '.\n\n' +
    'Билеты: ' + rbListText_(b.n) + ' — ' + rbSeatsWord_(b.seats) + ', <b>' + tkMoney_(b.sum) + ' дин.</b>\n' +
    'Бронь действует до <b>' + rbWhen_(b.deadline) + '</b>.\n\n' +
    'Чтобы выкупить билеты наличными, напишите Анастасии — договоримся о встрече. ' +
    'Если не выкупить до этого времени, бронь снимется сама.' + rbNoNickNote_(b);
}

/** Без @ника мы не можем написать зрителю первыми — просим написать самому. */
function rbNoNickNote_(b) {
  return b.nick ? '' : '\n\n<b>Важно:</b> у вас в Telegram не указано имя пользователя (@ник), поэтому мы не сможем написать вам первыми. ' +
    'Пожалуйста, напишите Анастасии сами — кнопка ниже.';
}

/** Список броней и билетов человека (ответ на /my и /start). */
function rbTextMine_(list) {
  const waiting = list.filter(function (x) { return x.b.status === RB.STATUS.WAIT; });
  return '🎟 <b>Ваши билеты</b>\n\n' + list.map(function (x) {
    return '«' + tkEsc_(x.show.title) + '» — ' + rbWhen_(x.start) + '\n' +
      rbListText_(x.b.n) + (x.b.gift ? '' : ', ' + tkMoney_(x.b.sum) + ' дин.') + '\n' +
      (x.b.status === RB.STATUS.PAID
        ? (x.b.gift ? '🎁 Подарок.' : '✅ Выкуплено.') + ' Билет с QR — в этом чате, покажите его на входе.'
        : '⏳ Забронировано, выкупить до <b>' + rbWhen_(x.b.deadline) + '</b>.');
  }).join('\n\n') + '\n\n' +
    (waiting.length
      ? 'Чтобы выкупить билеты наличными, напишите Анастасии — договоримся о встрече.' + rbNoNickNote_(waiting[0].b)
      : 'Накануне спектакля пришлю напоминание с адресом.');
}

function rbTextDeadline_(b, show, start) {
  return 'Ваша бронь на «' + tkEsc_(show.title) + '» ' + rbWhen_(start) + ' действует до <b>' + rbWhen_(b.deadline) + '</b>. ' +
    'Чтобы не потерять места, напишите Анастасии и договоритесь о выкупе.' + rbNoNickNote_(b);
}

function rbTextExtended_(b, show, start) {
  return 'Мы продлили вашу бронь на «' + tkEsc_(show.title) + '» ' + rbWhen_(start) + '. Теперь она действует до <b>' + rbWhen_(b.deadline) + '</b>.\n\n' +
    'Чтобы выкупить билеты наличными, ' + 'напишите Анастасии — договоримся о встрече.' + rbNoNickNote_(b);
}

function rbTextPaid_(b, show, start, late) {
  return (b.gift
    ? '🎁 Вам подарили билеты на спектакль «' + tkEsc_(show.title) + '», ' + rbWhen_(start) + '. '
    : 'Спасибо! Билеты на «' + tkEsc_(show.title) + '» ' + rbWhen_(start) + ' выкуплены. ') +
    'Ниже ваши билеты — покажите QR на входе.\n\nАдрес: ' + tkEsc_(rbAddress_(show)) + '.\n\n' +
    (late
      ? 'Приходите за 10–15 минут до начала: после начала спектакля мы уже не сможем вас впустить.'
      : 'Накануне пришлём напоминание.');
}

function rbTextExpired_(b, show, start) {
  const open = rbNowMs_() < rbBookingClosesAt_(start).getTime();
  return 'Ваша бронь на «' + tkEsc_(show.title) + '» ' + rbWhen_(start) + ' снята: билеты не были выкуплены до ' + rbWhen_(b.deadline) + '.' + (rbNowMs_() >= start.getTime() ? '' : ' ' +
    'Места снова в продаже. Если вы всё ещё хотите прийти — ' +
    (open ? 'забронируйте заново или купите билет на входе, если останутся места.' : 'приходите и купите билет на входе, если останутся места.'));
}

function rbTextCancelled_(b, show, start) {
  return 'Бронь на «' + tkEsc_(show ? show.title : b.show) + '»' + (start ? ' ' + rbWhen_(start) : '') + ' отменена. ' +
    'Если это ошибка, напишите Анастасии.';
}

function rbTextDayBefore_(b, show, start) {
  const today = Utilities.formatDate(new Date(rbNowMs_()), TK.TZ, 'yyyyMMdd') === Utilities.formatDate(start, TK.TZ, 'yyyyMMdd');
  return 'Здравствуйте, ' + tkEsc_(b.name) + '! Напоминаем, что ' + (today ? 'сегодня' : 'завтра') + ', ' + rbDay_(start) + ', в ' + show.time +
    ' ждём вас на спектакль «' + tkEsc_(show.title) + '» в студии МУХА.\n\n' +
    'Адрес: ' + tkEsc_(rbAddress_(show)) + '.\n\n' +
    '<b>ВНИМАНИЕ: не опаздывайте!</b> Приходите за 10–15 минут до начала. После начала спектакля мы уже не сможем вас впустить.\n\n' +
    'На входе покажите билет с QR из этого чата. Ждём встречи!';
}

/* ===================== Билеты зрителю ===================== */

/** Задание из очереди tkRunJobs: отправить зрителю билеты по выкупленной брони. */
function rbSendTickets_(job) {
  const b = rbBooking_(job.id);
  if (!b) throw new Error('бронь ' + job.id + ' не найдена.');
  const show = tkShow_(b.show);
  if (!show) throw new Error('показ ' + b.show + ' не найден.');
  const start = rbStart_(show);
  const items = b.codes.map(function (c) {
    const tk = tkFindTicket_(c);
    return { code: c, persons: tk ? tkPersons_(tk.type) : 1 };
  });
  const late = rbNowMs_() >= rbDayBeforeAt_(start).getTime();
  const res = rbTg_('sendMessage', { chat_id: b.chat, text: rbTextPaid_(b, show, start, late), parse_mode: 'HTML', reply_markup: rbMapKeyboard_() });
  if (!res.ok) {
    throw new Error('бот-напоминалка не смог написать зрителю ' + b.name + ' (' + (res.description || '') + '). ' +
      'Билеты в таблице есть, коды: ' + b.codes.map(tkPretty_).join(', ') + ' — перешлите их зрителю сами.');
  }
  if (late) {
    const lock = tkLock_();
    lock.waitLock(20000);
    try { rbSet_(b, 'remDay', 'да'); } finally { lock.releaseLock(); }
  }
  let images = null;
  let why = '';
  try {
    images = rbTicketImages_(show, start, items);
  } catch (err) {
    why = String(err && err.message ? err.message : err);
    console.error(err && err.stack ? err.stack : err);
  }
  if (!images) images = tkQrBlobs_(items.map(function (i) { return i.code; })); // запасной вариант: простой QR
  let failed = 0;
  items.forEach(function (it, i) {
    const caption = show.title + ' · ' + tkShortDate_(show.date) + ', ' + show.time + ' · билет ' + rbForWhom_(it.persons) + ' · код ' + tkPretty_(it.code);
    const r = rbSendPhoto_(b.chat, images[i], caption);
    if (!r.ok) failed++;
  });
  const fresh = rbBooking_(b.id) || b; // пока отправляли, бронь могли отметить подарком
  const show2 = rbLabel_(show, start);
  if (failed) {
    tkSend_(job.chatId, '⚠️ Не все билеты дошли до ' + tkEsc_(b.name) + ' (' + failed + ' из ' + items.length + '). Коды: ' +
      b.codes.map(function (c) { return '<code>' + tkPretty_(c) + '</code>'; }).join(', '));
  } else {
    const sent = (fresh.gift ? '🎁 Билеты отправлены (подарок): ' : '🎟 Билеты отправлены на сумму ' + tkMoney_(fresh.sum) + ' дин. · ') + tkEsc_(b.name) + ' · ' + tkEsc_(show2) + ' · ' + items.length + ' шт.';
    tkSend_(job.chatId, sent +
      (why ? '\n⚠️ Картинка билета не собралась, ушли простые QR: ' + tkEsc_(why) + ' (аккаунт задания: ' + tkEsc_(rbWho_()) + ')' : ''));
    // о выкупе и подарке узнают все, кто ведёт брони; предупреждение о картинке — только тому, кто нажал кнопку
    rbAdmins_().forEach(function (m) {
      if (String(m.id) !== String(job.chatId)) tkSend_(m.id, sent);
    });
  }
  rbUpdateTeam_(fresh, show, start, (fresh.gift ? '🎁 Подарено — ' : '✅ Выкуплено — ') + b.closedBy + ' · билеты отправлены');
}

/**
 * Картинки билетов по макету «Макет Telegram»: копия презентации, слайд на билет, PNG через Slides API.
 * Метки: {{QR}} (фигура), {{СПЕКТАКЛЬ}}, {{ДАТА}}, {{ВРЕМЯ}}, {{БИЛЕТ}}, {{КОД}}, {{АДРЕС}}.
 */
function rbTicketImages_(show, start, items) {
  if (!show.tgTpl) throw new Error('у показа не задан «Макет Telegram»');
  const tplId = tkTemplateId_(show.tgTpl);
  const qr = tkQrBlobs_(items.map(function (i) { return i.code; }));
  const copy = DriveApp.getFileById(tplId).makeCopy('Билеты Telegram · ' + show.code + ' · ' + items[0].code, tkFolder_());
  try {
    const pres = SlidesApp.openById(copy.getId());
    const base = pres.getSlides()[0];
    pres.getSlides().slice(1).forEach(function (s) { s.remove(); });
    const slides = [];
    for (let i = items.length - 1; i >= 0; i--) slides.unshift(base.duplicate()); // дубли встают сразу за образцом
    slides.forEach(function (slide, i) {
      const it = items[i];
      const marks = {
        '{{СПЕКТАКЛЬ}}': show.title,
        '{{ДАТА}}': rbDay_(start),
        '{{ВРЕМЯ}}': show.time,
        '{{БИЛЕТ}}': 'Билет ' + rbForWhom_(it.persons),
        '{{КОД}}': tkPretty_(it.code),
        '{{АДРЕС}}': show.addr || '',
      };
      Object.keys(marks).forEach(function (k) { slide.replaceAllText(k, marks[k]); });
      const spot = tkShapes_(slide).filter(function (sh) {
        try { return /^\{\{QR\}\}$/.test(sh.getText().asString().trim()); } catch (err) { return false; }
      })[0];
      if (!spot) throw new Error('в макете нет фигуры с меткой {{QR}}');
      spot.replaceWithImage(qr[i]);
    });
    const pageIds = slides.map(function (s) { return s.getObjectId(); });
    base.remove();
    pres.saveAndClose();
    return pageIds.map(function (pid, i) {
      return rbSlideImage_(copy.getId(), pid).setName(items[i].code + '.png');
    });
  } finally {
    copy.setTrashed(true);
  }
}

/**
 * Картинка одного слайда. Три способа по очереди:
 * 1) сервис «Google Slides API» в редакторе (если добавлен) — 1600 px;
 * 2) тот же API напрямую (нужно, чтобы он был включён в проекте Google Cloud);
 * 3) экспорт презентации в PNG через Диск — работает без включения API.
 */
function rbSlideImage_(presId, pageId) {
  const errors = [];
  if (typeof Slides !== 'undefined' && Slides.Presentations && Slides.Presentations.Pages) {
    try {
      const t = Slides.Presentations.Pages.getThumbnail(presId, pageId, {
        'thumbnailProperties.mimeType': 'PNG', 'thumbnailProperties.thumbnailSize': 'LARGE',
      });
      return UrlFetchApp.fetch(t.contentUrl).getBlob();
    } catch (err) {
      errors.push('сервис Slides: ' + String(err && err.message ? err.message : err).slice(0, 120));
    }
  }
  const auth = { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true };
  const api = UrlFetchApp.fetch('https://slides.googleapis.com/v1/presentations/' + presId + '/pages/' + pageId +
    '/thumbnail?thumbnailProperties.mimeType=PNG&thumbnailProperties.thumbnailSize=LARGE', auth);
  if (api.getResponseCode() === 200) return UrlFetchApp.fetch(JSON.parse(api.getContentText()).contentUrl).getBlob();
  errors.push('Slides API ' + api.getResponseCode());
  const exp = UrlFetchApp.fetch('https://docs.google.com/presentation/d/' + presId + '/export/png?id=' + presId + '&pageid=' + pageId, auth);
  const type = String((exp.getHeaders && (exp.getHeaders()['Content-Type'] || exp.getHeaders()['content-type'])) || '');
  if (exp.getResponseCode() === 200 && /^image\//.test(type)) return exp.getBlob();
  errors.push('экспорт ' + exp.getResponseCode());
  throw new Error('Google не отдал картинку слайда (' + errors.join('; ') + ')');
}

/** Под каким аккаунтом Google идёт запуск (для разбора ошибок доступа). */
function rbWho_() {
  try { return Session.getEffectiveUser().getEmail() || 'не определён'; } catch (err) { return 'не определён'; }
}

/**
 * Проверка картинки билета из редактора: собирает пробный билет на ближайший показ с бронью
 * и присылает его администраторам от бота-напоминалки. Если Google попросит разрешения — разрешить.
 * Билет пробный: кода нет в таблице, на входе он не пройдёт.
 */
function rbCheckTicketImage() {
  console.log('Аккаунт: ' + rbWho_());
  const x = rbShows_()[0];
  if (!x) throw new Error('Нет будущих показов с «да» в колонке «Бронь».');
  SlidesApp.openById(tkTemplateId_(x.show.tgTpl)); // здесь Google запросит доступ к Презентациям, если его нет
  const imgs = rbTicketImages_(x.show, x.start, [{ code: 'TEST' + tkRandomCode_().slice(0, 4), persons: 3 }]);
  const admins = tkTeam_().filter(function (m) { return m.active && tkIsAdmin_(m); });
  admins.forEach(function (m) {
    const r = rbSendPhoto_(m.id, imgs[0], 'Пробный билет (не настоящий) · ' + x.show.title + ' · ' + tkShortDate_(x.show.date) + ', ' + x.show.time);
    console.log(m.name + ': ' + (r.ok ? 'картинка отправлена' : 'не отправлено — ' + (r.description || '')));
  });
}

/* ===================== Телеграм: бот-напоминалка ===================== */

function rbTg_(method, payload) {
  const token = PropertiesService.getScriptProperties().getProperty('BOT_TOKEN');
  const res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(payload), muteHttpExceptions: true,
  });
  try {
    return JSON.parse(res.getContentText());
  } catch (err) {
    return { ok: false, description: res.getContentText() };
  }
}

function rbSendPhoto_(chatId, blob, caption) {
  const token = PropertiesService.getScriptProperties().getProperty('BOT_TOKEN');
  const res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/sendPhoto', {
    method: 'post', payload: { chat_id: String(chatId), caption: caption || '', photo: blob }, muteHttpExceptions: true,
  });
  try {
    return JSON.parse(res.getContentText());
  } catch (err) {
    return { ok: false, description: res.getContentText() };
  }
}

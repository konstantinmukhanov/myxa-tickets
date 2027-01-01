/**
 * Бронь.gs — афиша и бронь билетов Studio MYXA: мини-приложение «afisha» бота-напоминалки и страница на сайте.
 *
 * Живёт в том же проекте Apps Script, что «Бот.gs» и «Билеты.gs». Все имена начинаются с rb / RB_.
 *
 * Тип показа — колонка «Бронь» листа «Показы»:
 *   «да» / «выкуп» — бронь с выкупом наличными (кому писать — колонка «Контакт для выкупа», пусто — Анастасии); выкуп отмечают в служебном боте, потом зрителю уходят билеты с QR;
 *   «донат»        — запись бесплатная, билет с QR (один на компанию) уходит сразу;
 *   «онлайн»       — билеты только онлайн, брони за наличные нет: цены и кнопка «Купить онлайн» (колонка «Ссылка на продажу»); «ссылка» — то же.
 * Канал зрителя: Telegram (пишет бот-напоминалка, свойство BOT_TOKEN) или email (письма отправляет «Почтальон.gs»
 * из почты студии: свойства MAIL_URL и MAIL_KEY; выключить — RB_EMAIL = нет).
 * Команде пишет служебный бот (TK_BOT_TOKEN). Телефон для выкупа без Telegram — свойство RB_PHONE.
 *
 * Запросы страниц приходят на WEBAPP_URL?tk=rb → tkDoPost → rbApi_. Страница второй версии передаёт v: 2;
 * старая (без v) видит только показы с выкупом и продолжает работать.
 *
 * Настройка: запустить rbSetup (листы «Брони» и «Спектакли», таймер rbTick, кнопка «Афиша» у бота).
 */

// Версия кода: видна в служебном боте по /version. Руками не менять — ставит node stamp.js
const RB_BUILD = 'версия 2 от 01.01.2027, 14:43'; // 82900e75

const RB = {
  SHEET: 'Брони',
  HEADERS: ['ID', 'Создана', 'Показ', 'Имя', 'Ник', 'chat_id', 'На 1', 'На 2', 'На 3', 'На 4', 'Мест', 'Сумма, дин.', 'Статус',
    'Оплатить до', 'Напомнили о сроке', 'Напомнили накануне', 'Закрыл', 'Закрыта', 'Коды билетов', 'Источник', 'Сообщения команде', 'Подарок',
    'Тип', 'Канал', 'Email', 'Телефон или ник', 'Ключ ссылки', 'Картинки билетов'],
  SHEET_PLAYS: 'Спектакли',
  PLAYS_HEADERS: ['Спектакль', 'Картинка', 'Описание', 'Длительность', 'Возраст'],
  STATUS: { WAIT: 'ждёт оплаты', PAID: 'выкуплена', EXPIRED: 'истекла', CANCELLED: 'отменена', GOING: 'записан' }, // GOING — запись за донат, билет уже выдан
  CLOSE_BEFORE_H: 24,       // бронь с выкупом закрывается за 24 часа до начала…
  CLOSE_DONATE_H: 2,        // …запись за донат — за 2 часа; у показа можно задать своё в колонке «Закрыть бронь за, ч»
  HOLD_H: 24,               // на выкуп — сутки…
  PAY_BEFORE_START_H: 2,    // …но не позже чем за 2 часа до начала
  LATE_HOLD_MIN: 60,        // бронь, продлённую до начала показа, держим ещё столько минут
  DOOR_LOG: { pay: 'бронь оплачена, прошли', gift: 'бронь подарена, прошли', in: 'бронь: прошли', cancel: 'бронь: отменена на входе' }, // записи журнала
  REMIND_BEFORE_DEADLINE_H: 3,
  REMIND_BEFORE_START_H: 24, // напоминание о спектакле — за сутки до начала
  MAX_SEATS: 6,
  RATE_PER_10MIN: 6,        // попыток брони с одного аккаунта за 10 минут
  SITE_URL: 'https://konstantinmukhanov.github.io/myxa-tickets/', // на тестовом стенде — свойство RB_SITE_URL
  APP_SHORT_NAME: 'afisha',
  MY_BUTTON: '🎟 Мои билеты', // постоянная кнопка в боте зрителей
  CONTACT: { name: 'Анастасии', nick: 'mukhanova_illustrator' }, // кому зритель пишет о выкупе, если у показа не указан свой контакт
  HOWTO: 'на домофоне MUKHANOV, поднимайтесь на последний этаж',
  MAP_QUERY: 'Maksima Gorkog 53, Novi Sad',
  ID_LEN: 6,
  // почта
  CODE_MINUTES: 15,         // сколько действует код из письма
  CODE_TRIES: 5,
  CODES_PER_HOUR: 3,        // кодов на один адрес
  CODES_PER_DAY: 40,        // кодов на весь сайт
  MAIL_RESERVE: 30,         // столько писем бережём для билетов и напоминаний
  FORGET_DAYS: 30,          // через столько дней после показа стираем email и телефон
};

// колонки листа «Брони» (с нуля)
const RB_B = {
  id: 0, created: 1, show: 2, name: 3, nick: 4, chat: 5, n1: 6, n2: 7, n3: 8, n4: 9, seats: 10, sum: 11, status: 12,
  deadline: 13, remDeadline: 14, remDay: 15, closedBy: 16, closedAt: 17, codes: 18, src: 19, staffMsgs: 20, gift: 21,
  kind: 22, channel: 23, email: 24, contact: 25, key: 26, photos: 27,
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
  tkEnsureSheets_(ss); // в «Показах» появятся недостающие колонки справа
  rbSheet_().getRange(1, 1, 1, RB.HEADERS.length).setValues([RB.HEADERS]).setFontWeight('bold'); // и новые колонки справа
  const bsh = rbSheet_();
  bsh.getRange(2, RB_B.kind + 1, Math.max(1, bsh.getMaxRows() - 1), 5).setNumberFormat('@'); // адреса, телефоны и ники — текст
  rbEnsurePlays_(ss);

  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'rbTick'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('rbTick').timeBased().everyMinutes(10).create();

  const appUrl = rbAppUrl_();
  // кнопка слева от поля ввода у всех, кто пишет боту; команды остаются в списке по «/»
  const menu = rbTg_('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Афиша', web_app: { url: appUrl } } });
  rbTg_('setMyCommands', { commands: [
    { command: 'afisha', description: 'Афиша и билеты' },
    { command: 'my', description: 'Мои билеты и записи' },
    { command: 'stop', description: 'Не присылать напоминания' },
  ] });
  const mail = rbMailCfg_() ? rbMailPost_({ action: 'quota' }) : null;
  if (mail && mail.ok) rbMailLeft_(mail.left);
  const link = 'https://t.me/' + me.result.username + '/' + RB.APP_SHORT_NAME;
  console.log(
    'Готово ✅ Афиша подключена к боту @' + me.result.username + '.\n' +
    'Кнопка «Афиша» у бота: ' + (menu.ok ? 'поставлена' : 'не поставлена — ' + (menu.description || '')) + '\n' +
    'Бронь через email: ' + (!mail ? 'выключена (нет MAIL_URL и MAIL_KEY или RB_EMAIL = нет)'
      : mail.ok ? 'включена, писем на сегодня осталось ' + mail.left : 'почтальон не отвечает — ' + (mail.error || '')) + '\n' +
    'Телефон для выкупа (RB_PHONE): ' + (props.getProperty('RB_PHONE') || 'не задан — в письмах будет ссылка на Telegram Анастасии') + '\n\n' +
    'Если мини-приложения ещё нет: @BotFather → /newapp → @' + me.result.username + ' → название «Афиша Studio MYXA» → описание → картинка 640×360 → GIF пропустить (/empty) →\n' +
    'адрес мини-приложения (Web App URL):\n' + appUrl + '\n' +
    'короткое имя: ' + RB.APP_SHORT_NAME + '\n\n' +
    'Ссылка на афишу для Telegram: ' + link + '\n' +
    'Афиша на сайте: ' + rbSiteUrl_('')
  );
  return appUrl;
}

/** Лист «Спектакли»: по строке на название. Заполняется вручную; известные спектакли подставляются при создании листа. */
function rbEnsurePlays_(ss) {
  let sh = ss.getSheetByName(RB.SHEET_PLAYS);
  if (sh) return sh;
  sh = ss.insertSheet(RB.SHEET_PLAYS);
  sh.getRange(1, 1, 1, RB.PLAYS_HEADERS.length).setValues([RB.PLAYS_HEADERS]).setFontWeight('bold');
  sh.setFrozenRows(1);
  const known = {
    'Финдус и Рождество': ['studio/findus.jpg', 'Спектакль на русском языке по книгам Свена Нурдквиста: как Петсон и Финдус готовились к Рождеству.', '40–45 минут', '4–8 лет'],
    'Почтальон для Клауса': ['bilety/klaus.jpg', 'Спектакль на русском языке по мультфильму «Клаус».', 'около часа', '7–12 лет'],
  };
  const titles = [];
  tkShows_().forEach(function (s) { if (titles.indexOf(s.title) < 0) titles.push(s.title); });
  titles.forEach(function (t) { sh.appendRow([t].concat(known[t] || ['', '', '', ''])); });
  return sh;
}

/** { 'Финдус и Рождество': { img, about, dur, age } } — нет листа или строки, значит, показываем без описания. */
function rbPlays_() {
  const out = {};
  const sh = SpreadsheetApp.getActive().getSheetByName(RB.SHEET_PLAYS);
  const n = sh ? sh.getLastRow() - 1 : 0;
  if (n < 1) return out;
  sh.getRange(2, 1, n, RB.PLAYS_HEADERS.length).getDisplayValues().forEach(function (r) {
    const title = String(r[0]).trim();
    if (title) out[title] = { img: rbImageUrl_(r[1]), about: String(r[2]).trim(), dur: String(r[3]).trim(), age: String(r[4]).trim() };
  });
  return out;
}

/** Картинка спектакля: адрес https, ссылка на файл Диска (открытый по ссылке) или имя файла на сайте. */
function rbImageUrl_(v) {
  const t = String(v || '').trim();
  if (!t) return '';
  const drive = t.match(/^https:\/\/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:.*&)?id=)([\w-]{20,})/);
  if (drive) return 'https://drive.google.com/thumbnail?id=' + drive[1] + '&sz=w1200';
  if (/^https:\/\//i.test(t)) return t;
  return /^[\w./-]+$/.test(t) && t.indexOf('..') < 0 ? rbBase_() + t.replace(/^\//, '') : '';
}

/** Адрес сайта со слэшем на конце. На тестовом стенде задаётся свойством RB_SITE_URL. */
function rbBase_() {
  const own = String(PropertiesService.getScriptProperties().getProperty('RB_SITE_URL') || '').trim();
  return (own || RB.SITE_URL).replace(/\/*$/, '/');
}

/** Адрес мини-приложения с адресом API (для BotFather и кнопок в сообщениях). */
function rbAppUrl_(view) {
  const webapp = String(PropertiesService.getScriptProperties().getProperty('WEBAPP_URL') || '').trim();
  return rbBase_() + 'book/?api=' + encodeURIComponent(webapp + '?tk=rb') + (view ? '&view=' + encodeURIComponent(view) : '');
}

/** Афиша на сайте. query — например «my=КЛЮЧ». На стенде страница узнаёт свой сервер из параметра api. */
function rbSiteUrl_(query) {
  const props = PropertiesService.getScriptProperties();
  const parts = [];
  if (props.getProperty('RB_SITE_URL')) parts.push('api=' + encodeURIComponent(String(props.getProperty('WEBAPP_URL') || '').trim() + '?tk=rb'));
  if (query) parts.push(query);
  return rbBase_() + 'afisha/' + (parts.length ? '?' + parts.join('&') : '');
}

function rbSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(RB.SHEET);
  const fresh = !sh;
  if (fresh) sh = ss.insertSheet(RB.SHEET);
  // у нового листа 26 колонок, а в «Бронях» версии 2 их 27
  if (sh.getMaxColumns() < RB.HEADERS.length) sh.insertColumnsAfter(sh.getMaxColumns(), RB.HEADERS.length - sh.getMaxColumns());
  if (fresh) {
    sh.getRange(1, 1, 1, RB.HEADERS.length).setValues([RB.HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('A:A').setNumberFormat('@');
    sh.getRange('C:F').setNumberFormat('@');
    sh.getRange('S:U').setNumberFormat('@');
    sh.getRange(2, RB_B.kind + 1, Math.max(1, sh.getMaxRows() - 1), 5).setNumberFormat('@');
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

/** Когда слать напоминание о спектакле: ровно за сутки до начала. */
function rbDayBeforeAt_(start) {
  return new Date(start.getTime() - RB.REMIND_BEFORE_START_H * 3600e3);
}

/** Когда закрывается бронь на показ. С выкупом — не позже чем за 3 часа: иначе на выкуп не останется времени. */
function rbBookingClosesAt_(show, start) {
  let h = show.kind === 'donate' ? RB.CLOSE_DONATE_H : RB.CLOSE_BEFORE_H;
  if (show.closeH !== null && show.closeH !== undefined) h = show.kind === 'donate' ? show.closeH : Math.max(show.closeH, RB.PAY_BEFORE_START_H + 1);
  return new Date(start.getTime() - h * 3600e3);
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

/** Билеты брони словами. За донат — один билет на всю компанию. */
function rbList_(b) {
  return b.kind === 'donate' ? '1 билет ' + rbForWhom_(b.seats) : rbListText_(b.n);
}

/** Сумма брони словами (без разметки). */
function rbMoney_(b) {
  return b.kind === 'donate' ? 'вход за донат' : b.gift ? '🎁 подарок' : tkMoney_(b.sum) + ' дин.';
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
      kind: String(r[RB_B.kind]) === 'донат' ? 'donate' : 'buy',
      channel: String(r[RB_B.channel]) === 'email' ? 'email' : 'tg', // пусто — бронь из первой версии, она всегда в Telegram
      email: String(r[RB_B.email] || ''),
      contact: String(r[RB_B.contact] || ''),
      key: String(r[RB_B.key] || ''),
      photos: String(r[RB_B.photos] || ''), // file_id картинок, чтобы прислать билет ещё раз (rbPhotoIds_)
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

/** Действующая бронь: ждёт выкупа, выкуплена или запись за донат. */
function rbIsLive_(b) {
  return b.status === RB.STATUS.WAIT || b.status === RB.STATUS.PAID || b.status === RB.STATUS.GOING;
}

function rbCacheClear_() {
  const c = CacheService.getScriptCache();
  c.remove('rb_public');
  c.remove('rb_public2');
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

/** Показы для брони, которые ещё не начались, по порядку. withLinks — вместе с теми, что продаются только по ссылке. */
function rbShows_(withLinks) {
  const now = rbNowMs_();
  return tkShows_()
    .filter(function (s) { return (s.book || (withLinks && s.kind === 'link' && s.link)) && !s.closed; })
    .map(function (s) { return { show: s, start: rbStart_(s) }; })
    .filter(function (x) { return x.start && x.start.getTime() > now; })
    .sort(function (a, b) { return a.start - b.start; });
}

/** Показы для страницы: первая версия знает только бронь с выкупом. */
function rbShowsFor_(v2) {
  return rbShows_(v2).filter(function (x) { return v2 || x.show.kind === 'buy'; });
}

/** member — человек из команды: если он ведёт брони этого показа, бронь ему открыта до самого начала. */
function rbShowJson_(x, held, v2, member) {
  const s = x.show;
  const own = s.book;
  const free = own ? rbFree_(s, held) : 0;
  const closes = own && member && tkCan_(member, 'book', s) ? x.start : rbBookingClosesAt_(s, x.start);
  const prices = {};
  if (s.kind !== 'donate') [1, 2, 3, 4].forEach(function (k) { if (rbPrice_(s, k) > 0) prices[k] = rbPrice_(s, k); });
  const out = {
    code: s.code, title: s.title, time: s.time, day: rbDay_(x.start), weekday: rbWeekdayFull_(x.start),
    date: tkShortDate_(s.date), age: s.age, venue: s.venue, addr: s.addr,
    cap: s.cap, free: free, open: own && rbNowMs_() < closes.getTime(),
    closesAt: rbWhen_(closes), prices: prices, maxSeats: RB.MAX_SEATS,
  };
  if (v2) { out.kind = s.kind; out.link = s.link; }
  return out;
}

/* ===================== API для мини-приложения и сайта ===================== */

function rbApi_(e) {
  let req;
  try {
    req = JSON.parse((e.postData && e.postData.contents) || '{}') || {};
  } catch (err) {
    return tkJson_({ ok: false, error: 'bad_request' });
  }
  const v2 = Number(req.v) >= 2;
  try {
    // сайт: без Telegram
    switch (req.action) {
      case 'public':
        return tkJson_(rbPublic_(v2));
      case 'mail_code':
        return tkJson_(rbMailCode_(req));
      case 'mail_book':
        return tkJson_(rbMailBook_(req));
      case 'view':
        return tkJson_(rbView_(String(req.key || '')));
      case 'view_cancel':
        return tkJson_(rbViewCancel_(String(req.key || '')));
      case 'view_remind':
        return tkJson_(rbViewRemind_(String(req.key || ''), req.on === true));
      default:
    }
    const user = tkVerifyInitData_(req.initData, 'BOT_TOKEN');
    if (!user) return tkJson_({ ok: false, error: 'auth', message: 'Откройте афишу в Telegram.' });
    switch (req.action) {
      case 'init':
        return tkJson_(rbInit_(user, v2));
      case 'book':
        return tkJson_(rbBook_(user, req));
      case 'cancel':
        return tkJson_(rbCancelByViewer_(String(user.id), String(req.id || '')));
      default:
        return tkJson_({ ok: false, error: 'unknown_action' });
    }
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    return tkJson_({ ok: false, error: 'server', message: 'Что-то пошло не так. Попробуйте ещё раз или напишите нам.' });
  }
}

/** Для сайта: только показы и свободные места, без имён и броней. */
function rbPublic_(v2) {
  const cache = CacheService.getScriptCache();
  const ck = v2 ? 'rb_public2' : 'rb_public';
  const hit = cache.get(ck);
  let out;
  if (hit) {
    out = JSON.parse(hit);
  } else {
    const held = rbHeld_(rbBookings_());
    out = {
      ok: true,
      bot: PropertiesService.getScriptProperties().getProperty('RB_BOT_USERNAME') || '',
      app: RB.APP_SHORT_NAME,
      shows: rbShowsFor_(v2).map(function (x) { return rbShowJson_(x, held, v2); }),
    };
    if (v2) out.plays = rbPlays_();
    cache.put(ck, JSON.stringify(out), 60);
  }
  if (v2) out.email = rbEmailOn_();
  return out;
}

function rbInit_(user, v2) {
  const all = rbBookings_();
  const held = rbHeld_(all);
  const mine = rbMine_(String(user.id), all)
    .filter(function (x) { return v2 || (x.b.kind === 'buy' && !x.show.closed); })
    .map(function (x) {
      const b = x.b;
      return {
        id: b.id, show: b.show, title: x.show.title, when: rbWhen_(x.start), status: b.status, paid: b.status === RB.STATUS.PAID,
        list: rbList_(b), seats: b.seats, sum: b.sum, gift: b.gift, kind: b.kind, going: b.status === RB.STATUS.GOING,
        deadline: b.status === RB.STATUS.WAIT ? rbWhen_(b.deadline) : '', contact: rbBuyoutLink_(x.show),
      };
    });
  const member = tkMember_(user.id);
  const out = {
    ok: true,
    me: { name: [user.first_name, user.last_name].filter(Boolean).join(' '), nick: user.username ? '@' + user.username : '' },
    shows: rbShowsFor_(v2).map(function (x) { return rbShowJson_(x, held, v2, member); }),
    mine: mine,
    contacts: [rbBuyoutLink_(null)],
  };
  if (v2) out.plays = rbPlays_();
  return out;
}

function rbClean_(v, n) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n).replace(/^[=+\-@']+/, '').trim();
}

/** Бронь из мини-приложения Telegram. */
function rbBook_(user, req) {
  const cache = CacheService.getScriptCache();
  const rk = 'rb_rl_' + user.id;
  const tries = Number(cache.get(rk) || 0);
  if (tries >= RB.RATE_PER_10MIN) return { ok: false, error: 'rate', message: 'Слишком много попыток. Подождите несколько минут.' };
  cache.put(rk, String(tries + 1), 600);
  return rbCreate_({ channel: 'tg', chat: String(user.id), nick: user.username ? '@' + user.username : '' }, req);
}

/** Сколько и каких билетов просят. Возвращает { n, seats } или { message }. */
function rbCount_(req, kind) {
  const n = { 1: 0, 2: 0, 3: 0, 4: 0 };
  const big = 'В одной брони — не больше ' + RB.MAX_SEATS + ' мест. Для большой компании напишите нам.';
  if (kind === 'donate') {
    const p = Math.floor(Number(req.seats) || 0);
    if (p < 1) return { message: 'Укажите, сколько человек придёт.' };
    return p > RB.MAX_SEATS ? { message: big } : { n: n, seats: p };
  }
  let seats = 0;
  let count = 0;
  for (let k = 1; k <= 4; k++) {
    const v = Math.floor(Number((req.n || {})[k]) || 0);
    if (v < 0 || v > RB.MAX_SEATS) return { message: 'Проверьте количество билетов.' };
    n[k] = v;
    seats += v * k;
    count += v;
  }
  if (!count) return { message: 'Выберите хотя бы один билет.' };
  return seats > RB.MAX_SEATS ? { message: big } : { n: n, seats: seats };
}

/**
 * Можно ли сейчас бронировать на показ. Возвращает { show, start, late } или { error, message }.
 * Общая бронь закрывается заранее; тот, кто ведёт брони показа, может бронировать в Telegram до его начала (late).
 */
function rbOpenShow_(code, who) {
  const show = tkShow_(code);
  const start = show && show.book && !show.closed ? rbStart_(show) : null;
  if (!start) return { error: 'show', message: 'Показ не найден.' };
  const late = rbNowMs_() >= rbBookingClosesAt_(show, start).getTime();
  const member = late && who && who.channel === 'tg' ? tkMember_(who.chat) : null;
  if (late && !(rbNowMs_() < start.getTime() && member && tkCan_(member, 'book', show))) {
    return {
      error: 'closed',
      message: show.kind === 'donate' ? 'Запись на этот показ закрыта.'
        : 'Бронирование на этот показ закрыто. Билеты можно купить на входе, если останутся места.',
    };
  }
  return { show: show, start: start, late: late };
}

function rbNoSeats_(free) {
  return { ok: false, error: 'seats', free: free, message: free ? 'Осталось только ' + rbSeatsWord_(free) + '.' : 'Свободных мест нет.' };
}

/** Та же ли это бронь того же зрителя (по чату или по адресу). */
function rbSameViewer_(b, who) {
  return who.channel === 'email' ? b.channel === 'email' && b.email === who.email : b.channel === 'tg' && b.chat === who.chat;
}

/**
 * Создать бронь или запись за донат. who: { channel, chat, nick, email, contact }.
 * Возвращает { ok, booking } или { ok: false, error, message }.
 */
function rbCreate_(who, req) {
  const name = rbClean_(req.name, 60);
  if (!name) return { ok: false, error: 'name', message: 'Напишите, как к вам обращаться.' };

  const lock = tkLock_();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy', message: 'Много запросов одновременно. Попробуйте ещё раз.' };
  let b;
  let show;
  let start;
  try {
    const open = rbOpenShow_(req.show, who);
    if (open.error) return { ok: false, error: open.error, message: open.message };
    show = open.show;
    start = open.start;
    const donate = show.kind === 'donate';
    const c = rbCount_(req, show.kind);
    if (c.message) return { ok: false, error: 'count', message: c.message };
    const now = rbNowMs_();
    let sum = 0;
    if (!donate) {
      for (let k = 1; k <= 4; k++) {
        if (!c.n[k]) continue;
        const price = rbPrice_(show, k);
        if (!price) return { ok: false, error: 'count', message: 'Такого билета на этот показ нет.' };
        sum += price * c.n[k];
      }
    }
    const all = rbBookings_();
    const dup = all.some(function (x) {
      return rbSameViewer_(x, who) && x.show.toUpperCase() === show.code.toUpperCase() && (x.status === RB.STATUS.WAIT || x.status === RB.STATUS.GOING);
    });
    if (dup) {
      const mail = who.channel === 'email';
      return {
        ok: false, error: 'exists',
        message: (donate ? 'Вы уже записаны на этот показ. Чтобы изменить число мест, отмените запись и запишитесь заново.'
          : 'У вас уже есть бронь на этот показ. Отмените её, если хотите изменить, или напишите нам.') +
          (mail ? ' Отменить можно по кнопке в письме с ' + (donate ? 'билетом.' : 'бронью.') : ''),
      };
    }
    const free = rbFree_(show, rbHeld_(all));
    if (free < c.seats) return rbNoSeats_(free);
    const taken = {};
    all.forEach(function (x) { taken[x.id] = 1; });
    let id;
    do { id = 'R' + tkRandomCode_().slice(0, RB.ID_LEN - 1); } while (taken[id]);
    const deadline = donate ? '' : open.late ? rbLateDeadline_(now, start) : rbDeadline_(now, start);
    // срок близко — напоминать сразу после брони незачем
    const reminded = deadline && open.late && deadline.getTime() - now <= (RB.REMIND_BEFORE_DEADLINE_H + 1) * 3600e3 ? 'да' : '';
    const key = who.channel === 'email' ? tkRandomCode_() + tkRandomCode_() + tkRandomCode_() : '';
    const row = [id, new Date(now), show.code, name, who.nick || '', who.chat || '', c.n[1], c.n[2], c.n[3], c.n[4], c.seats, sum,
      donate ? RB.STATUS.GOING : RB.STATUS.WAIT, deadline, reminded, '', '', '', '', rbClean_(req.src, 40), '[]', '',
      donate ? 'донат' : 'выкуп', who.channel === 'email' ? 'email' : 'telegram', who.email || '', who.contact || '', key];
    const sh = rbSheet_();
    sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setValues([row]);
    b = rbBooking_(id);
    rbLog_('бронь', b, 'создана', c.seats + ' мест, ' + (donate ? 'донат' : sum + ' дин.') + (who.channel === 'email' ? ', email' : ''));
    if (donate) {
      rbSet_(b, 'codes', rbIssueTickets_(b, show, { id: '', name: 'афиша' }).join(' '));
      b = rbBooking_(id);
      // меньше суток до начала — адрес и правила уже в первом сообщении, отдельного напоминания не будет
      if (now >= rbDayBeforeAt_(start).getTime()) rbSet_(b, 'remDay', 'да');
    }
  } finally {
    lock.releaseLock();
  }
  rbCacheClear_();

  // подтверждение зрителю; если написать не получается — бронь не держим.
  // Запись за донат через email подтверждается сразу письмом с билетом (rbSendTickets_).
  if (!(b.channel === 'email' && b.kind === 'donate')) {
    const sent = rbTell_(b, 'booked', b.kind === 'donate' ? rbTextGoing_(b, show, start) : rbTextBooked_(b, show, start), show, start);
    if (!sent.ok) {
      const lock2 = tkLock_();
      lock2.waitLock(20000);
      try { rbDrop_(b, b.channel === 'email' ? 'письмо не ушло' : 'бот не смог написать'); } finally { lock2.releaseLock(); }
      return b.channel === 'email'
        ? { ok: false, error: 'mail', message: 'Письмо не отправилось. Проверьте адрес или забронируйте через Telegram.' }
        : { ok: false, error: 'write', message: 'Бот не может вам написать. Разрешите сообщения от бота и попробуйте ещё раз.' };
    }
  }
  // под подтверждением — кнопки Анастасии и отмены, поэтому постоянная кнопка приходит отдельно; у записи за донат она придёт с билетом
  if (b.channel === 'tg' && b.kind !== 'donate' && rbMine_(b.chat).length === 1) {
    rbTg_('sendMessage', { chat_id: b.chat, text: 'Все ваши билеты и брони — по кнопке «' + RB.MY_BUTTON + '» внизу.', reply_markup: rbMenu_() });
  }
  rbNotifyTeamNew_(b, show, start);
  if (b.kind === 'donate') tkEnqueue_({ kind: 'rbtickets', chatId: (tkAdmins_()[0] || {}).id || '', id: b.id, by: 'афиша' });
  return {
    ok: true,
    booking: {
      id: b.id, list: rbList_(b), seats: b.seats, sum: b.sum, kind: b.kind, deadline: b.kind === 'donate' ? '' : rbWhen_(b.deadline),
      when: rbWhen_(start), title: show.title,
    },
    key: b.key || undefined,
  };
}

/**
 * Снять бронь или запись и вернуть места (под блокировкой у вызывающего). Билет за донат аннулируется.
 * Возвращает '' или причину, почему нельзя.
 */
function rbDrop_(b, by) {
  if (b.status === RB.STATUS.GOING) {
    const sh = tkSheet_(TK.SHEET_TICKETS);
    const found = b.codes.map(tkFindTicket_).filter(Boolean);
    if (found.some(function (t) { return t.status === TK.STATUS.IN; })) return 'По этому билету уже прошли на спектакль.';
    found.forEach(function (t) { sh.getRange(t.row, TK_T.status + 1).setValue(TK.STATUS.VOID); });
  }
  rbClose_(b, RB.STATUS.CANCELLED, by);
  return '';
}

/** Отмена самим зрителем: кнопка в мини-приложении, «Не приду» в боте, страница «Моя бронь». find — поиск его брони. */
function rbCancelMine_(find) {
  const lock = tkLock_();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy', message: 'Попробуйте ещё раз.' };
  let b;
  let show;
  let start;
  try {
    b = find();
    if (!b) return { ok: false, error: 'not_found', message: 'Бронь не найдена.' };
    if (b.status === RB.STATUS.PAID) return { ok: false, error: 'state', message: b.gift ? 'Это подарок — если не придёте, напишите нам.' : 'Бронь уже выкуплена — по возврату напишите нам.' };
    if (b.status !== RB.STATUS.WAIT && b.status !== RB.STATUS.GOING) return { ok: false, error: 'state', message: 'Бронь уже не действует.' };
    show = tkShow_(b.show);
    start = show ? rbStart_(show) : null;
    if (b.status === RB.STATUS.GOING && start && rbNowMs_() >= start.getTime()) return { ok: false, error: 'state', message: 'Спектакль уже начался.' };
    const no = rbDrop_(b, 'зритель');
    if (no) return { ok: false, error: 'state', message: no };
  } finally {
    lock.releaseLock();
  }
  rbTell_(b, 'cancelled', rbTextCancelled_(b, show, start), show, start);
  rbUpdateTeam_(b, show, start, '✖ Отменил зритель');
  rbSendTeam_(b.show, '✖ Зритель отменил ' + (b.kind === 'donate' ? 'запись' : 'бронь') + ' · ' + tkEsc_(rbLabel_(show, start)) + ' · ' + tkEsc_(rbViewer_(b)) + ' · ' + rbSeatsWord_(b.seats) + ' освободилось');
  return { ok: true };
}

function rbCancelByViewer_(chat, id) {
  return rbCancelMine_(function () {
    const b = rbBooking_(id);
    return b && b.channel === 'tg' && b.chat === chat ? b : null;
  });
}

/**
 * Кнопки зрителя в боте-напоминалке: v — открыть бронь из списка «Мои билеты»; no → noo — отменить бронь или запись за донат, stay — передумал.
 * Вызывается из onCallback в «Бот.gs» (данные начинаются с «rb|»).
 */
function rbViewerCallback_(q) {
  const parts = String(q.data || '').split('|');
  const act = parts[1];
  const chat = String(q.message.chat.id);
  const say = function (text) { return rbTg_('sendMessage', { chat_id: chat, text: text }); };
  const mark = function (rows) {
    return rbTg_('editMessageReplyMarkup', { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: rows } });
  };
  const b = rbBooking_(parts[2]);
  const mine = b && b.channel === 'tg' && b.chat === chat && rbIsLive_(b);
  if (act === 'v') {
    const show = mine ? tkShow_(b.show) : null;
    const start = show ? rbStart_(show) : null;
    if (!start) return say('Эта бронь уже не действует.');
    if (rbNowMs_() > start.getTime() + 6 * 3600e3) return say('Этот спектакль уже прошёл.');
    return rbSendCard_({ b: b, show: show, start: start }, chat);
  }
  if (!mine) {
    mark([]);
    return say('Эта запись уже не действует.');
  }
  if (b.status === RB.STATUS.PAID) { // кнопка осталась под старой карточкой, а бронь уже выкупили
    mark([]);
    return say(b.gift ? 'Это подарок — если не придёте, напишите нам.' : 'Бронь уже выкуплена — по возврату напишите нам.');
  }
  const wait = b.status === RB.STATUS.WAIT;
  if (act === 'no') {
    return mark([[{ text: wait ? 'Да, отменить бронь' : 'Да, не приду', callback_data: 'rb|noo|' + b.id }],
      [{ text: wait ? 'Нет, оставить' : 'Нет, приду', callback_data: 'rb|stay|' + b.id }]]);
  }
  if (act === 'stay') return mark(wait ? rbWaitRows_(b, tkShow_(b.show)) : rbGoingRows_(b, tkShow_(b.show)));
  if (act !== 'noo') return;
  const r = rbCancelByViewer_(chat, b.id);
  mark([]);
  if (!r.ok) say(r.message);
}

/** Ряды кнопок под билетом за донат. */
function rbGoingRows_(b, show) {
  return [[{ text: 'Не приду', callback_data: 'rb|no|' + b.id }]].concat(rbMapKeyboard_([show]).inline_keyboard);
}

/** Закрыть бронь (под блокировкой у вызывающего). */
function rbClose_(b, status, by) {
  const sh = rbSheet_();
  sh.getRange(b.row, RB_B.status + 1).setValue(status);
  sh.getRange(b.row, RB_B.closedBy + 1, 1, 2).setValues([[by, new Date(rbNowMs_())]]);
  b.status = status;
  b.closedBy = by;
  rbCacheClear_();
  rbLog_('бронь', b, status, by);
}

function rbLog_(mode, b, result, details) {
  try {
    tkSheet_(TK.SHEET_LOG).appendRow([new Date(), b.chat || (b.channel === 'email' ? 'email' : ''), b.name, mode, b.id, b.show, result, details || '']);
  } catch (err) {}
}

/* ===================== Команда (служебный бот) ===================== */

/** Кому писать о бронях показа: админы и сотрудники этого показа. */
function rbTeamFor_(code) {
  return tkTeam_().filter(function (m) { return tkCan_(m, 'book', code); });
}

function rbLabel_(show, start) {
  return show ? show.title + ', ' + (start ? rbWhen_(start) : show.date + ' ' + show.time) : '—';
}

/** Зритель в сообщениях команде: имя и куда ему пишем — имена совпадают. «Анна, Telegram @anna_p» / «Мария, email maria@…». */
function rbViewer_(b) {
  if (b.channel === 'email') return b.name + ', ' + (b.email ? 'email ' + b.email : 'email уже стёрт') + (b.contact ? ', ' + b.contact : '');
  return b.name + ', Telegram ' + (b.nick || 'без ника (бронь ' + b.id + ')');
}

function rbTeamText_(b, show, start) {
  const donate = b.kind === 'donate';
  let who = tkEsc_(b.name);
  if (b.channel === 'email') who += ' · ✉️ ' + (b.email ? tkEsc_(b.email) : 'email') + (b.contact ? ' · ' + tkEsc_(b.contact) : '');
  else who += b.nick ? ' ' + tkEsc_(b.nick) : ' · <i>без ника в Telegram' + (donate ? '' : ' — написать ему нельзя, ждём, что напишет сам') + '</i>';
  return '<b>' + (donate ? '💛 Запись за донат' : '🎫 Бронь') + ' · ' + tkEsc_(rbLabel_(show, start)) + '</b>\n' + who + '\n\n' +
    rbList_(b) + ' — ' + rbSeatsWord_(b.seats) + (donate ? '' : ', <b>' + rbMoney_(b) + '</b>') + '\n' +
    (donate ? '' : 'Выкупить до ' + rbWhen_(b.deadline) + ' · ') + '<code>' + b.id + '</code>';
}

/**
 * Ряд с кнопкой «Написать зрителю» — только если у зрителя есть @ник (в Telegram или указанный на сайте).
 * Ссылку по номеру аккаунта (tg://user?id=…) Telegram отклоняет, если у человека закрыта приватность, —
 * и вместе с ней отклоняет всё сообщение. Поэтому без ника кнопки нет.
 */
function rbContactRows_(b) {
  const nick = b.nick || (/^@[A-Za-z0-9_]{4,32}$/.test(b.contact || '') ? b.contact : '');
  return nick ? [[{ text: 'Написать зрителю', url: 'https://t.me/' + nick.replace(/^@/, '') }]] : [];
}

/** Кнопки действий под сообщением о брони: по её состоянию. */
function rbActionRows_(b) {
  if (b.status === RB.STATUS.WAIT) {
    return [
      [{ text: '✅ Выкуплено', callback_data: 'rb|ok|' + b.id }, { text: '🎁 Подарить', callback_data: 'rb|g|' + b.id }],
      [{ text: '⏳ Продлить', callback_data: 'rb|e|' + b.id }, { text: '✖ Отменить', callback_data: 'rb|x|' + b.id }],
    ];
  }
  if (b.status === RB.STATUS.GOING) return [[{ text: '✖ Отменить', callback_data: 'rb|x|' + b.id }]];
  if (b.status === RB.STATUS.PAID && !b.gift) return [[{ text: '🎁 Это был подарок', callback_data: 'rb|p|' + b.id }]];
  return [];
}

function rbNotifyTeamNew_(b, show, start) {
  const free = rbFree_(show, rbHeld_(rbBookings_()));
  const text = rbTeamText_(b, show, start) + '\n\nСвободно ещё: ' + free + ' из ' + show.cap;
  const actions = rbActionRows_(b);
  const kb = { inline_keyboard: actions.concat(rbContactRows_(b)) };
  const msgs = [];
  rbTeamFor_(b.show).forEach(function (m) {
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

function rbSendTeam_(code, html) {
  rbTeamFor_(code).forEach(function (m) { tkSend_(m.id, html); });
}

/* ----- Брони в сканере, «Продажа на входе» ----- */

/** До какого момента держим неоплаченную бронь. Продлена до начала показа — ещё RB.LATE_HOLD_MIN минут: зрители опаздывают. */
function rbHoldTill_(b, start) {
  const d = b.deadline.getTime();
  return d >= start.getTime() ? d + RB.LATE_HOLD_MIN * 60e3 : d;
}

/**
 * Брони показа для сканера: wait — ждут оплаты, paid — оплачены, подарены или записаны за донат, но ещё не вошли.
 * Email и телефон зрителя сюда не попадают: список видит и контролёр.
 */
function rbDoorList_(member, show) {
  const out = { wait: [], paid: [] };
  if (!show || !tkCan_(member, 'scan', show)) return out;
  const st = RB.STATUS;
  const mine = rbBookings_().filter(function (b) { return b.show.toUpperCase() === show.code.toUpperCase() && rbIsLive_(b); });
  if (!mine.length) return out;
  const left = {}; // код билета → сколько человек по нему ещё не вошло
  const sh = tkSheet_(TK.SHEET_TICKETS);
  if (sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, TK.TICKETS_HEADERS.length).getValues().forEach(function (r) {
      if (String(r[TK_T.status]) === TK.STATUS.SOLD) left[String(r[TK_T.code])] = tkPersons_(r[TK_T.type]);
    });
  }
  const cancel = tkCan_(member, 'book', show);
  mine.forEach(function (b) {
    const row = { id: b.id, name: b.name, nick: b.nick, seats: b.seats };
    if (b.status === st.WAIT) {
      row.what = rbList_(b) + ' · ' + tkMoney_(b.sum) + ' дин.';
      row.sum = b.sum;
      row.cancel = cancel;
      out.wait.push(row);
      return;
    }
    row.seats = b.codes.reduce(function (n, c) { return n + (left[c] || 0); }, 0);
    if (!row.seats) return; // все уже вошли
    row.what = row.seats + ' чел.' + (b.gift ? ' · подарок' : b.kind === 'donate' ? ' · за донат' : '');
    out.paid.push(row);
  });
  const byName = function (p, q) { return p.name.toLowerCase() < q.name.toLowerCase() ? -1 : 1; };
  out.wait.sort(byName);
  out.paid.sort(byName);
  return out;
}

/**
 * Бронь на входе. req: { id, act, gift, rid }; act: pay — оплатили и прошли (gift — подарили и прошли), in — билет уже есть, пропустить без QR,
 * cancel — отменить. rid — номер нажатия: повтор после обрыва связи вернёт тот же ответ.
 */
function rbDoorBooking_(member, req) {
  const act = ['pay', 'in', 'cancel'].indexOf(req.act) >= 0 ? req.act : '';
  const gift = act === 'pay' && req.gift === true;
  const rid = String(req.rid || '').replace(/[^\w-]/g, '').slice(0, 40);
  const err = function (title, sub, level) { return { level: level || 'err', title: title, sub: sub || '' }; };
  const lock = tkLock_();
  if (!lock.tryLock(15000)) return err('Таблица занята', 'Попробуйте ещё раз через пару секунд.');
  let b;
  let show;
  let res;
  let line = '';
  try {
    const cache = CacheService.getScriptCache();
    const ck = 'rb_door_' + member.id + '_' + rid;
    const done = rid ? cache.get(ck) : null;
    if (done) return JSON.parse(done);
    b = act ? rbBooking_(req.id) : null;
    if (!b) return err('Бронь не найдена', 'Откройте сканер заново.');
    show = tkShow_(b.show);
    if (!show) return err('Показ не найден', b.show);
    if (!tkCan_(member, act === 'cancel' ? 'book' : gift ? 'gift' : 'scan', show)) {
      return act !== 'pay' || !gift ? err(act === 'cancel' ? 'Отменять брони нельзя' : 'Это не ваш показ', 'Доступ назначает администратор.') : err('Дарить билеты нельзя', 'Вы контролёр на этом показе.');
    }
    const st = RB.STATUS;
    const label = tkShowLabel_(show);
    const now = new Date(rbNowMs_());
    if (act === 'in') {
      if (b.status !== st.PAID && b.status !== st.GOING) return err('Бронь не оплачена', b.name + ': ' + b.status, 'warn');
      const sold = b.codes.map(tkFindTicket_).filter(function (t) { return t && t.status === TK.STATUS.SOLD; });
      if (!sold.length) return err('Уже прошли', b.name, 'warn');
      const sh = tkSheet_(TK.SHEET_TICKETS);
      let n = 0;
      sold.forEach(function (t) {
        sh.getRange(t.row, TK_T.status + 1).setValue(TK.STATUS.IN);
        sh.getRange(t.row, TK_T.inAt + 1, 1, 2).setValues([[now, member.name]]);
        n += tkPersons_(t.type);
      });
      tkLog_(member, 'door', b.id, show.code, RB.DOOR_LOG.in, sold.map(function (t) { return t.code; }).join(' ') + ', ' + n + ' чел., по списку');
      res = { level: 'ok', title: 'Проходите · ' + n + ' чел.', sub: b.name + ' · ' + label };
    } else {
      if (b.status !== st.WAIT) {
        return err(b.status === st.PAID ? 'Уже ' + (b.gift ? 'подарена' : 'выкуплена') : 'Бронь уже не действует', b.name + (b.closedBy ? ' · ' + b.closedBy : ''), 'warn');
      }
      const stamp = member.name + ', ' + Utilities.formatDate(now, TK.TZ, 'dd.MM HH:mm');
      if (act === 'cancel') {
        const no = rbDrop_(b, member.name);
        if (no) return err('Не получилось', no, 'warn');
        tkLog_(member, 'door', b.id, show.code, RB.DOOR_LOG.cancel, b.seats + ' мест');
        line = '✖ Отменена — ' + stamp;
        res = { level: 'ok', title: 'Бронь отменена', sub: b.name + ' · освободилось: ' + rbSeatsWord_(b.seats) };
      } else {
        if (show.closed) return err('Продажи закрыты', label + ' — продавать на этот показ нельзя.');
        const codes = rbIssueTickets_(b, show, member, gift, true);
        if (gift) rbSet_(b, 'gift', 'да');
        rbSet_(b, 'codes', codes.join(' '));
        rbSet_(b, 'remDay', 'да'); // человек уже здесь, напоминать о спектакле незачем
        rbClose_(b, st.PAID, member.name);
        b.codes = codes;
        b.gift = gift;
        tkLog_(member, 'door', b.id, show.code, gift ? RB.DOOR_LOG.gift : RB.DOOR_LOG.pay, (gift ? 'бесплатно' : b.sum + ' дин.') + ', ' + b.seats + ' чел., билеты ' + codes.join(' '));
        line = (gift ? '🎁 Подарено на входе — ' : '✅ Оплачено на входе — ') + stamp;
        res = { level: 'ok', title: (gift ? '🎁 Подарен' : 'Оплачено · ' + tkMoney_(b.sum) + ' дин.') + ' · проходите', sub: b.name + ' · ' + b.seats + ' чел. · ' + label };
      }
    }
    if (rid) cache.put(ck, JSON.stringify(res), 3600);
  } finally {
    lock.releaseLock();
  }
  // сообщения — после записи: сбой в них не должен выглядеть как неудачная оплата
  try {
    const start = rbStart_(show);
    if (line) rbUpdateTeam_(b, show, start, line);
    if (act === 'cancel') rbTell_(b, 'cancelled', rbTextCancelled_(b, show, start), show, start);
  } catch (e) {
    console.error(e && e.stack ? e.stack : e);
  }
  return res;
}

/** «Отменить последнее» в сканере, если последним была бронь (под блокировкой tkUndo_). result — запись журнала. */
function rbDoorUndo_(member, id, result, details) {
  const log = RB.DOOR_LOG;
  if (result === log.cancel) return { level: 'warn', title: 'Отмену брони не вернуть', sub: 'Продайте билет кнопкой с ценой.' };
  const b = rbBooking_(id);
  if (!b || (b.status !== RB.STATUS.PAID && b.status !== RB.STATUS.GOING)) return { level: 'warn', title: 'Не получилось отменить', sub: 'Бронь уже изменилась после вашего действия.' };
  const sh = tkSheet_(TK.SHEET_TICKETS);
  const passed = b.codes.filter(function (c) { return result !== log.in || details.indexOf(c) >= 0; }).map(tkFindTicket_)
    .filter(function (t) { return t && t.status === TK.STATUS.IN; });
  if (!passed.length) return { level: 'warn', title: 'Не получилось отменить', sub: 'Билеты уже изменились после вашего действия.' };
  if (result === log.in) {
    passed.forEach(function (t) {
      sh.getRange(t.row, TK_T.status + 1).setValue(TK.STATUS.SOLD);
      sh.getRange(t.row, TK_T.inAt + 1, 1, 2).setValues([['', '']]);
    });
    return { level: 'ok', title: 'Проход отменён', sub: b.name };
  }
  passed.forEach(function (t) { sh.getRange(t.row, TK_T.status + 1).setValue(TK.STATUS.VOID); });
  rbSet_(b, 'gift', '');
  rbSet_(b, 'codes', '');
  rbSet_(b, 'remDay', ''); // человек ещё не пришёл: напоминание накануне снова нужно
  rbClose_(b, RB.STATUS.WAIT, '');
  const fresh = rbBooking_(id);
  const show = tkShow_(b.show);
  try {
    rbUpdateTeam_(fresh, show, rbStart_(show), '↩ Оплата на входе отменена — ' + member.name);
  } catch (e) {
    console.error(e && e.stack ? e.stack : e);
  }
  return { level: 'ok', title: 'Оплата отменена', sub: b.name + ' — бронь снова ждёт оплаты' };
}

/* ----- «🎫 Брони»: список кнопками, по нажатию — свежая копия сообщения о брони ----- */

/** Брони для кнопок: кто ждёт выкупа и записи за донат (раньше срок — выше) или, если paid, уже выкупленные. Только показы, где человек ведёт брони. */
function rbPickList_(member, paid) {
  const now = rbNowMs_();
  const shows = {};
  tkShows_().forEach(function (s) {
    if (!s.book || s.closed || !tkCan_(member, 'book', s)) return;
    const start = rbStart_(s);
    // выкупленные видны и после показа, пока продажи не закрыты: можно отметить «Это был подарок»
    // ждущие оплаты — ещё час после начала: столько держится продлённая бронь
    if (start && start.getTime() > now - (paid ? 7 * 864e5 : RB.LATE_HOLD_MIN * 60e3)) shows[s.code.toUpperCase()] = { show: s, start: start };
  });
  const st = RB.STATUS;
  return rbBookings_().filter(function (b) {
    return shows[b.show.toUpperCase()] && (paid ? b.status === st.PAID : b.status === st.WAIT || b.status === st.GOING);
  }).map(function (b) {
    const x = shows[b.show.toUpperCase()];
    return { b: b, show: x.show, at: b.status === st.WAIT ? b.deadline.getTime() : x.start.getTime() };
  }).sort(function (p, q) {
    return (p.b.status === st.WAIT ? 0 : 1) - (q.b.status === st.WAIT ? 0 : 1) || p.at - q.at || (p.b.name.toLowerCase() < q.b.name.toLowerCase() ? -1 : 1);
  });
}

/** Сообщение «🎫 Брони»: { text, kb }. */
function rbPickView_(member, paid) {
  const max = 90; // Telegram принимает не больше 100 кнопок
  const list = rbPickList_(member, paid);
  const kb = list.slice(0, max).map(function (e) {
    const b = e.b;
    return [{
      text: (b.gift ? '🎁 ' : b.kind === 'donate' ? '💛 ' : '') + tkShortDate_(e.show.date) + ' ' + e.show.time + ' · ' + b.name + (b.channel === 'email' ? ' ' + (b.email || b.contact) : b.nick ? ' ' + b.nick : '') + ' · ' + rbSeatsWord_(b.seats),
      callback_data: 'rb|o|' + b.id,
    }];
  });
  let text;
  if (paid) {
    text = '<b>Выкупленные брони</b>';
    if (!list.length) text += '\nПока нет.';
    kb.push([{ text: '← Ждут выкупа', callback_data: 'rb|wait' }]);
  } else {
    text = rbSummaryText_(member);
    const done = rbPickList_(member, true).length;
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
  if (b.status === st.GOING) return '🎟 Записан, билет у зрителя';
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

/* ----- Продлить бронь: админы и сотрудники показа ----- */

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
  const r = rbTell_(b, 'extended', rbTextExtended_(b, show, start), show, start);
  if (!(r && r.ok)) tkSend_(chatId, '⚠️ Бронь продлена, но сообщить зрителю не удалось: ' + tkEsc_(rbViewer_(b)));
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
  const mine = rbBooking_(id);
  if (mine && !tkCan_(member, 'book', mine.show)) return answer('Это не ваш показ');
  if (act === 'wait' || act === 'paid') {
    answer();
    const v = rbPickView_(member, act === 'paid');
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
    if (b.status !== RB.STATUS.WAIT && b.status !== RB.STATUS.GOING) return answer('Бронь уже закрыта: ' + b.status);
    answer();
    return tkTg_('editMessageReplyMarkup', {
      chat_id: chatId, message_id: mid,
      reply_markup: { inline_keyboard: [[{ text: b.kind === 'donate' ? 'Да, отменить запись' : 'Да, отменить бронь', callback_data: 'rb|xx|' + id }, { text: '← Назад', callback_data: 'rb|back|' + id }]] },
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
    if (b.status === RB.STATUS.GOING) return answer('Это запись за донат — билет уже отправлен');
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
    if (b.status === RB.STATUS.GOING && act !== 'xx') return answer('Это запись за донат — билет уже отправлен');
    if (b.status !== RB.STATUS.WAIT && b.status !== RB.STATUS.GOING) return answer('Бронь уже ' + (b.status === RB.STATUS.EXPIRED ? 'снята по сроку — продайте бумажный билет' : b.status));
    show = tkShow_(b.show);
    if (!show) return answer('Показ ' + b.show + ' не найден в «Показах»');
    if (show.closed && act !== 'xx') return answer('Продажи на этот показ закрыты');
    if (act === 'xx') {
      const no = rbDrop_(b, member.name);
      if (no) return answer(no);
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
    answer(b.kind === 'donate' ? 'Запись отменена' : 'Бронь отменена');
    rbTell_(b, 'cancelled', rbTextCancelled_(b, show, start), show, start);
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

/** Создать билеты по брони — проданные, подаренные или за донат (под блокировкой). inside — оплатили на входе и сразу прошли. Возвращает коды. */
function rbIssueTickets_(b, show, member, gift, inside) {
  const sh = tkSheet_(TK.SHEET_TICKETS);
  const last = sh.getLastRow();
  const taken = {};
  if (last >= 2) sh.getRange(2, 1, last - 1, 1).getValues().forEach(function (r) { taken[String(r[0])] = 1; });
  const now = new Date(rbNowMs_());
  const rows = [];
  const add = function (label, price) {
    let c;
    do { c = tkRandomCode_(); } while (taken[c]);
    taken[c] = 1;
    rows.push([c, show.code, label, price, inside ? TK.STATUS.IN : TK.STATUS.SOLD, b.id, now, now, member.name, inside ? now : '', inside ? member.name : '', gift ? 'да' : '']);
  };
  if (b.kind === 'donate') add(TK_DONATE + ' (на ' + b.seats + ')', 0); // один QR на всю компанию
  else [1, 2, 3, 4].forEach(function (k) { for (let i = 0; i < b.n[k]; i++) add(RB_KINDS[k].label, rbPrice_(show, k)); });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
  rows.forEach(function (r) {
    tkLog_(member, 'бронь', r[0], show.code, b.kind === 'donate' ? 'записан' : gift ? 'подарен' : 'продан',
      (b.kind === 'donate' ? 'за донат' : gift ? 'бесплатно' : r[3] + ' дин.') + ', бронь ' + b.id);
  });
  return rows.map(function (r) { return r[0]; });
}

/** /bron — сводка по показам студии. */
function rbSummaryText_(member) {
  const all = rbBookings_();
  const held = rbHeld_(all);
  const shows = rbShows_().filter(function (x) { return tkCan_(member, 'book', x.show); });
  if (!shows.length && !tkIsAdmin_(member)) return 'На ваших показах броней нет.';
  if (!shows.length) return 'Ближайших показов с бронью нет. В листе «Показы» у показа должно стоять «да» или «донат» в колонке «Бронь».';
  return '<b>Брони и записи</b>\n' + shows.map(function (x) {
    const s = x.show;
    const st = tkStats_(s.code);
    const wait = all.filter(function (b) { return b.show.toUpperCase() === s.code.toUpperCase() && b.status === RB.STATUS.WAIT; });
    const open = rbNowMs_() < rbBookingClosesAt_(s, x.start).getTime();
    const donate = s.kind === 'donate';
    return '\n<b>' + tkEsc_(rbLabel_(s, x.start)) + '</b> <code>' + s.code + '</code>\n' +
      (donate ? '💛 за донат · записано мест: ' + st.soldPersons
        : 'Продано мест: ' + (st.soldPersons + st.giftPersons) + ' · ждут оплаты: ' + (held[s.code.toUpperCase()] || 0)) +
      ' · свободно: ' + rbFree_(s, held) + ' из ' + s.cap + (open ? '' : donate ? ' · запись закрыта' : ' · бронь закрыта') +
      (wait.length ? '\n' + wait.map(function (b) {
        return '• ' + tkEsc_(rbViewer_(b)) + ' — ' + rbSeatsWord_(b.seats) + ', ' + tkMoney_(b.sum) +
          ' дин., до ' + rbWhen_(b.deadline);
      }).join('\n') : '');
  }).join('\n');
}

/* ===================== Таймер: сроки и напоминания ===================== */

/**
 * Кто выключил напоминания: { chat_id: true } — командой /stop («Бот.gs»), { 'email:…': true } — на странице «Моя бронь».
 * Адрес почты в листе не хранится, только его отпечаток: бронь с адресом стирается через месяц, а выбор зрителя остаётся.
 */
const RB_SUBS = { SHEET: 'Бот · подписчики', HEAD: ['chat_id', 'ник', 'телефон', 'имя', 'подключился', 'активен'] };

function rbMutedChats_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(RB_SUBS.SHEET);
  const out = {};
  if (!sh || sh.getLastRow() < 2) return out;
  sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues().forEach(function (r) {
    if (String(r[5]) === 'нет') out[String(r[0])] = true;
  });
  return out;
}

function rbMuteKey_(b) {
  if (b.channel !== 'email') return String(b.chat || '');
  if (!b.email) return '';
  const props = PropertiesService.getScriptProperties();
  let salt = props.getProperty('RB_MUTE_SALT');
  if (!salt) { salt = Utilities.getUuid(); props.setProperty('RB_MUTE_SALT', salt); }
  return 'email:' + Utilities.computeHmacSha256Signature(Utilities.newBlob(b.email).getBytes(), Utilities.newBlob(salt).getBytes()).slice(0, 12).map(function (x) {
    return ('0' + (x & 255).toString(16)).slice(-2);
  }).join('');
}

function rbMuted_(b, chats) {
  const k = rbMuteKey_(b);
  return !!k && !!(chats || rbMutedChats_())[k];
}

/** Вместо обещания напомнить — тем, у кого напоминания выключены. */
function rbMutedText_(b) {
  return 'Напоминания у вас выключены. Включить' + (b.channel === 'email' ? ' можно по ссылке внизу письма.' : ' — /start.');
}

/** Страница «Моя бронь»: включить или выключить напоминания на этот адрес. */
function rbViewRemind_(key, on) {
  const b = rbByKey_(key);
  if (!b || !b.email) return { ok: false, error: 'not_found', message: 'Бронь не найдена: возможно, спектакль давно прошёл.' };
  const k = rbMuteKey_(b);
  const lock = tkLock_();
  if (!lock.tryLock(15000)) return { ok: false, error: 'busy', message: 'Много запросов одновременно. Попробуйте ещё раз.' };
  try {
    const ss = SpreadsheetApp.getActive();
    let sh = ss.getSheetByName(RB_SUBS.SHEET);
    if (!sh) {
      sh = ss.insertSheet(RB_SUBS.SHEET);
      sh.getRange(1, 1, 1, RB_SUBS.HEAD.length).setValues([RB_SUBS.HEAD]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
    const n = sh.getLastRow() - 1;
    const i = n < 1 ? -1 : sh.getRange(2, 1, n, 1).getValues().findIndex(function (r) { return String(r[0]) === k; });
    if (i >= 0) sh.getRange(i + 2, 6).setValue(on ? 'да' : 'нет');
    else if (!on) {
      sh.getRange(sh.getLastRow() + 1, 1, 1, RB_SUBS.HEAD.length).setNumberFormat('@')
        .setValues([[k, '', '', '(по почте)', Utilities.formatDate(new Date(rbNowMs_()), TK.TZ, 'dd.MM.yyyy HH:mm'), 'нет']]);
    }
  } finally {
    lock.releaseLock();
  }
  return { ok: true, remind: on };
}

/** Раз в 10 минут: снимает просроченные брони, напоминает о сроке и накануне спектакля, а наутро после показа — закрыть продажи. */
function rbTick() {
  try { tkRemindClose_(); } catch (err) { console.error(err && err.stack ? err.stack : err); }
  try { rbForget_(); } catch (err) { console.error(err && err.stack ? err.stack : err); }
  const lock = tkLock_();
  if (!lock.tryLock(20000)) return;
  const todo = [];
  try {
    const now = rbNowMs_();
    let mutedChats = null;
    const muted = function (b) { // напоминания выключены: отметку не ставим — включит снова, и напоминание придёт
      if (!mutedChats) mutedChats = rbMutedChats_();
      return rbMuted_(b, mutedChats);
    };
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
      if (!rbIsLive_(b)) return;
      const x = getShow(b.show);
      if (!x || !x.start) return;
      if (b.status === RB.STATUS.WAIT) {
        if (now >= rbHoldTill_(b, x.start)) {
          rbClose_(b, RB.STATUS.EXPIRED, 'срок');
          todo.push({ kind: 'expired', b: b, x: x, quiet: now >= x.start.getTime() }); // спектакль уже идёт — зрителю не пишем
        } else if (!b.remDeadline && now < x.start.getTime() && now >= b.deadline.getTime() - RB.REMIND_BEFORE_DEADLINE_H * 3600e3 && !muted(b)) {
          rbSet_(b, 'remDeadline', 'да');
          todo.push({ kind: 'deadline', b: b, x: x });
        }
        return;
      }
      // выкуплена или запись за донат: напоминание за сутки до начала; кто выкупил позже, получает адрес и правила вместе с билетами
      if (!b.remDay && now >= rbDayBeforeAt_(x.start).getTime() && now < x.start.getTime() && !muted(b)) {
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
        if (!t.quiet) rbTell_(b, 'expired', rbTextExpired_(b, show, start), show, start);
        rbUpdateTeam_(b, show, start, '⌛ Снята по сроку');
        if (!t.quiet) rbSendTeam_(b.show, '⌛ Бронь снята по сроку · ' + tkEsc_(rbLabel_(show, start)) + ' · ' + tkEsc_(rbViewer_(b)) + ' · ' + rbSeatsWord_(b.seats) + ' освободилось');
      } else if (t.kind === 'deadline') {
        rbTell_(b, 'deadline', rbTextDeadline_(b, show, start), show, start);
      } else if (t.kind === 'day') {
        rbTell_(b, 'day', rbTextDayBefore_(b, show, start), show, start);
      }
    } catch (err) {
      console.error(err && err.stack ? err.stack : err);
    }
  });
}

/** Раз в сутки: через RB.FORGET_DAYS дней после показа стираем email, телефон и ключ ссылки. */
function rbForget_() {
  const props = PropertiesService.getScriptProperties();
  const today = Utilities.formatDate(new Date(rbNowMs_()), TK.TZ, 'yyyyMMdd');
  if (props.getProperty('RB_FORGOT') === today) return;
  props.setProperty('RB_FORGOT', today);
  const starts = {};
  tkShows_().forEach(function (s) { starts[s.code.toUpperCase()] = rbStart_(s); });
  const limit = rbNowMs_() - RB.FORGET_DAYS * 86400e3;
  rbBookings_().forEach(function (b) {
    if (!b.email && !b.contact && !b.key) return;
    const start = starts[b.show.toUpperCase()];
    const when = start ? start.getTime() : new Date(b.created).getTime(); // показ убрали из листа — считаем от даты брони
    if (when > limit) return;
    rbSheet_().getRange(b.row, RB_B.email + 1, 1, 3).setValues([['', '', '']]);
  });
}

/**
 * Действующие брони и билеты человека в Telegram на показы, которые ещё не начались.
 * Продажи на показ могут быть уже закрыты — билеты зрителя всё равно показываем.
 */
function rbMine_(chatId, all) {
  const mine = (all || rbBookings_()).filter(function (b) { return b.channel === 'tg' && b.chat === String(chatId) && rbIsLive_(b); });
  if (!mine.length) return [];
  const byCode = {};
  tkShows_().forEach(function (s) { byCode[s.code.toUpperCase()] = { show: s, start: rbStart_(s) }; });
  const now = rbNowMs_();
  return mine
    .map(function (b) { return Object.assign({ b: b }, byCode[b.show.toUpperCase()]); })
    .filter(function (x) { return x.start && x.start.getTime() > now; })
    .sort(function (a, c) { return a.start - c.start; });
}

/** «🎟 Мои билеты», /my и /start: билеты и брони человека — списком с кнопками, а если что-то одно — сразу его. false — если показывать нечего или сообщение не ушло. */
function rbSendMine_(chatId) {
  const list = rbMine_(chatId);
  if (!list.length) return false;
  if (list.length === 1) return rbSendCard_(list[0], chatId); // выбирать не из чего — показываем сразу
  const waits = function (x) { return x.b.status === RB.STATUS.WAIT; };
  const order = list.filter(function (x) { return !waits(x); }).concat(list.filter(waits));
  const r = rbTg_('sendMessage', {
    chat_id: String(chatId), text: rbTextMine_(list), parse_mode: 'HTML', disable_web_page_preview: true,
    reply_markup: { inline_keyboard: order.slice(0, 50).map(function (x) {
      return [{
        text: (waits(x) ? '⏳ ' : '🎟 ') + tkShortDate_(x.show.date) + ' ' + x.show.time + ' · ' + x.show.title + ' · ' + rbSeatsWord_(x.b.seats),
        callback_data: 'rb|v|' + x.b.id,
      }];
    }) },
  });
  return !!(r && r.ok);
}

/** Постоянная кнопка «🎟 Мои билеты» под полем ввода у зрителя; афиша — синяя кнопка слева от поля. */
function rbMenu_() {
  return { keyboard: [[{ text: RB.MY_BUTTON }]], resize_keyboard: true, is_persistent: true };
}

/** Открыть одну бронь: ждёт выкупа — карточка со сроком и кнопками, остальное — картинки билетов ещё раз. */
function rbSendCard_(x, chatId) {
  if (x.b.status !== RB.STATUS.WAIT) return rbSendTicketsAgain_(x.b, x.show, x.start, chatId);
  const r = rbTg_('sendMessage', {
    chat_id: String(chatId), text: rbTextWait_(x.b, x.show, x.start), parse_mode: 'HTML', disable_web_page_preview: true,
    reply_markup: { inline_keyboard: rbWaitRows_(x.b, x.show) },
  });
  return !!(r && r.ok);
}

function rbWaitRows_(b, show) {
  return rbContactKeyboard_([show]).concat([[{ text: 'Отменить бронь', callback_data: 'rb|no|' + b.id }]]);
}

/** Подпись под картинкой билета. */
function rbCaption_(show, it) {
  return show.title + ' · ' + tkShortDate_(show.date) + ', ' + show.time + ' · билет ' + rbForWhom_(it.persons) + ' · код ' + tkPretty_(it.code);
}

function rbItems_(b) {
  return b.codes.map(function (c) {
    const tk = tkFindTicket_(c);
    return { code: c, persons: tk ? tkPersons_(tk.type) : 1 };
  });
}

/** Для какого показа собраны картинки: перенесли зрителя — на старых картинках чужая дата, их не присылаем. */
function rbPhotoMark_(show) {
  return [show.code, show.date, show.time].join(' ');
}

/** { код билета: file_id } — картинки, которые Telegram уже хранит. */
function rbPhotoIds_(b, show) {
  try {
    const p = JSON.parse(b.photos || '{}');
    return p.mark === rbPhotoMark_(show) ? p.ids || {} : {};
  } catch (err) {
    return {};
  }
}

/**
 * Прислать билеты ещё раз. Готовая картинка уходит сразу. Если её нет (зрителя перенесли, оплатил на входе, билет старый) —
 * сразу простой QR, а когда соберётся картинка, она встанет на его место в том же сообщении (rbFillImages_).
 */
function rbSendTicketsAgain_(b, show, start, chatId) {
  const items = rbItems_(b);
  if (!items.length) return !!rbTg_('sendMessage', { chat_id: String(chatId), text: 'Билет ещё готовится, пришлём его сюда через пару минут.' }).ok;
  const ids = rbPhotoIds_(b, show);
  const rows = rbTicketRows_(b, show);
  const plain = {}; // код → сообщение с простым QR, которое надо заменить
  let done = true;
  items.forEach(function (it, i) {
    const markup = i === items.length - 1 ? { inline_keyboard: rows } : null;
    const caption = rbCaption_(show, it);
    if (ids[it.code]) {
      const p = { chat_id: String(chatId), photo: ids[it.code], caption: caption };
      if (markup) p.reply_markup = markup;
      if (rbTg_('sendPhoto', p).ok) return;
    }
    let r = null;
    try {
      r = rbSendPhoto_(chatId, tkQrBlobs_([it.code])[0], caption, markup);
    } catch (err) {
      console.error(err && err.stack ? err.stack : err);
    }
    if (r && r.ok) {
      if (r.result && r.result.message_id) plain[it.code] = r.result.message_id;
      return;
    }
    // картинка не ушла совсем: на входе код можно ввести вручную
    const p = { chat_id: String(chatId), text: caption + '\n\nКартинка сейчас не открывается. Назовите этот код на входе.' };
    if (markup) p.reply_markup = markup;
    if (!rbTg_('sendMessage', p).ok) done = false;
  });
  if (Object.keys(plain).length && show.tgTpl && !CacheService.getScriptCache().get('rb_noimg_' + b.id)) {
    try {
      tkEnqueue_({ kind: 'rbtickets', fill: plain, id: b.id, chat: String(chatId) });
    } catch (err) { // очередь занята — у зрителя остаётся простой QR, он рабочий
      console.error(err && err.stack ? err.stack : err);
    }
  }
  return done;
}

/** Кнопки под билетом из «Моих билетов» (под последним, если билетов несколько). */
function rbTicketRows_(b, show) {
  return b.status === RB.STATUS.GOING ? rbGoingRows_(b, show) : rbMapKeyboard_([show]).inline_keyboard;
}

/**
 * Задание из очереди: заменить простые QR настоящими билетами в тех же сообщениях. job: { id, chat, fill: { код: message_id } }.
 * Сбой зрителю не виден: у него остаётся рабочий QR.
 */
function rbFillImages_(job) {
  try {
    const b = rbBooking_(job.id);
    const show = b && rbIsLive_(b) ? tkShow_(b.show) : null;
    const start = show ? rbStart_(show) : null;
    if (!start) return;
    const items = rbItems_(b);
    const todo = items.filter(function (it) { return job.fill[it.code]; });
    const ids = rbPhotoIds_(b, show); // пока ждали очереди, картинки могли уже собраться
    const need = todo.filter(function (it) { return !ids[it.code]; });
    const blobs = {};
    if (need.length) rbTicketImages_(show, start, need).forEach(function (img, i) { blobs[need[i].code] = img; });
    todo.forEach(function (it) {
      const last = it.code === items[items.length - 1].code;
      const r = rbSwapPhoto_(job.chat, job.fill[it.code], blobs[it.code] || ids[it.code], rbCaption_(show, it), last ? { inline_keyboard: rbTicketRows_(b, show) } : null);
      const sizes = (r.ok && r.result && r.result.photo) || [];
      if (sizes.length) ids[it.code] = sizes[sizes.length - 1].file_id;
      else if (!r.ok) console.warn('билет ' + it.code + ' не заменился: ' + (r.description || ''));
    });
    if (!need.length) return;
    const lock = tkLock_();
    lock.waitLock(20000);
    try { rbSet_(rbBooking_(b.id), 'photos', JSON.stringify({ mark: rbPhotoMark_(show), ids: ids })); } finally { lock.releaseLock(); }
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    CacheService.getScriptCache().put('rb_noimg_' + job.id, '1', 600); // не собирать заново при каждом нажатии
  }
}

/** Заменить картинку в отправленном сообщении. photo — новая картинка (blob) или file_id. */
function rbSwapPhoto_(chatId, messageId, photo, caption, markup) {
  const isId = typeof photo === 'string';
  const payload = {
    chat_id: String(chatId), message_id: String(messageId),
    media: JSON.stringify({ type: 'photo', media: isId ? photo : 'attach://pic', caption: caption }),
  };
  if (!isId) payload.pic = photo;
  if (markup) payload.reply_markup = JSON.stringify(markup);
  const token = PropertiesService.getScriptProperties().getProperty('BOT_TOKEN');
  const res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/editMessageMedia', { method: 'post', muteHttpExceptions: true, payload: payload });
  try {
    return JSON.parse(res.getContentText());
  } catch (err) {
    return { ok: false, description: res.getContentText() };
  }
}

/** Для /start, /my и /afisha: сообщение с кнопкой «Открыть афишу». Если в афише пусто — ничего не шлём и возвращаем false. */
function rbSendAfisha_(chatId) {
  if (!rbShows_(true).length) return false;
  const r = rbTg_('sendMessage', {
    chat_id: String(chatId), text: 'Ближайшие спектакли, запись и билеты — в афише:',
    reply_markup: { inline_keyboard: [[{ text: '🎭 Открыть афишу', web_app: { url: rbAppUrl_() } }]] },
  });
  return !!(r && r.ok);
}

/* ===================== Сообщения зрителю: Telegram или письмо ===================== */

/**
 * Написать зрителю туда, куда он попросил. kind: booked | deadline | extended | expired | cancelled | day | tickets.
 * Возвращает { ok, description }.
 */
function rbTell_(b, kind, html, show, start, images) {
  if (b.channel === 'email') return rbMail_(b.email, rbSubject_(b, kind, show, start), rbLetter_(b, kind, html, show), images);
  return rbTg_('sendMessage', {
    chat_id: b.chat, text: html, parse_mode: 'HTML', disable_web_page_preview: true,
    reply_markup: { inline_keyboard: rbTellKeyboard_(b, kind, show) },
  });
}

function rbTellKeyboard_(b, kind, show) {
  if (kind === 'expired') return [[{ text: 'Открыть афишу', web_app: { url: rbAppUrl_() } }]];
  if (b.kind === 'donate') return kind === 'cancelled' ? [[{ text: 'Открыть афишу', web_app: { url: rbAppUrl_() } }]] : rbGoingRows_(b, show);
  if (kind === 'booked' || kind === 'deadline' || kind === 'extended') return rbViewerKeyboard_(true, show).inline_keyboard;
  if (kind === 'cancelled') return rbViewerKeyboard_(false, show).inline_keyboard;
  return rbMapKeyboard_([show]).inline_keyboard;
}

function rbSubject_(b, kind, show, start) {
  const what = '«' + (show ? show.title : b.show) + '»' + (start ? ', ' + rbDay_(start).replace(/^[^,]+, /, '') + ' в ' + show.time : '');
  switch (kind) {
    case 'booked': return 'Бронь принята: ' + what;
    case 'deadline': return 'Бронь скоро снимется: ' + what;
    case 'extended': return 'Бронь продлена: ' + what;
    case 'expired': return 'Бронь снята: ' + what;
    case 'cancelled': return (b.kind === 'donate' ? 'Запись отменена: ' : 'Бронь отменена: ') + what;
    case 'day': return 'Скоро спектакль: ' + what;
    default: return (b.kind === 'donate' ? 'Билет: ' : 'Ваши билеты: ') + what;
  }
}

/* ===================== Почта ===================== */

/** Адрес и ключ почтальона; null — бронь через email выключена. */
function rbMailCfg_() {
  const p = PropertiesService.getScriptProperties();
  const url = String(p.getProperty('MAIL_URL') || '').trim();
  const key = String(p.getProperty('MAIL_KEY') || '').trim();
  if (!url || !key || /^(нет|no|0)$/i.test(String(p.getProperty('RB_EMAIL') || '').trim())) return null;
  return { url: url, key: key };
}

/** Запрос к почтальону. Возвращает { ok, left } или { ok: false, error }. */
function rbMailPost_(body) {
  const cfg = rbMailCfg_();
  if (!cfg) return { ok: false, error: 'почта не подключена' };
  try {
    const res = UrlFetchApp.fetch(cfg.url, {
      method: 'post', contentType: 'application/json', payload: JSON.stringify(Object.assign({ key: cfg.key }, body)), muteHttpExceptions: true,
    });
    return JSON.parse(res.getContentText());
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err).slice(0, 200) };
  }
}

/** Запомнить, сколько писем осталось на сегодня (почтальон сообщает после каждого письма). */
function rbMailLeft_(left) {
  PropertiesService.getScriptProperties().setProperty('RB_MAIL_LEFT', Number(left) + '|' + rbNowMs_());
}

/** Предлагать ли бронь через email: почта подключена и писем больше, чем бережём для билетов и напоминаний. */
function rbEmailOn_() {
  if (!rbMailCfg_()) return false;
  const p = String(PropertiesService.getScriptProperties().getProperty('RB_MAIL_LEFT') || '').split('|');
  if (p.length < 2) return true; // ещё ничего не отправляли
  if (Number(p[0]) > RB.MAIL_RESERVE) return true;
  if (rbNowMs_() - Number(p[1]) < 30 * 60e3) return false;
  const q = rbMailPost_({ action: 'quota' }); // лимит мог обновиться — переспрашиваем раз в полчаса
  rbMailLeft_(q.ok ? q.left : 0);
  return q.ok && q.left > RB.MAIL_RESERVE;
}

/** Отправить письмо. images: [{ cid, name, blob }] — картинки внутри письма. Возвращает { ok, description }. */
function rbMail_(to, subject, html, images) {
  if (!to) return { ok: false, description: 'адрес уже стёрт' };
  const r = rbMailPost_({
    action: 'send', to: to, subject: subject, html: html,
    images: (images || []).map(function (i) { return { cid: i.cid, name: i.name, data: Utilities.base64Encode(i.blob.getBytes()) }; }),
  });
  if (r.left !== undefined) rbMailLeft_(r.left);
  if (!r.ok) console.error('Письмо не ушло («' + subject + '»): ' + r.error);
  return { ok: !!r.ok, description: r.error || '' };
}

/** Ссылка «Моя бронь» для зрителя с email. */
function rbMyUrl_(b) {
  return rbSiteUrl_('my=' + b.key);
}

/** Кнопки-мазки для писем: картинки app/mail/*.png (templates/make_mail_buttons.js) и их размер в письме. */
const RB_MAIL_BTN = { my: ['Моя бронь', 138, 51], going: ['Мой билет · отменить', 235, 51], afisha: ['Открыть афишу', 177, 51] };

/** Письмо целиком, в виде афиши: белый фон, чёрная полоса, главная кнопка — мазок краски.
 *  Стили — прямо в тегах: почтовые программы не читают таблицы стилей. */
function rbLetter_(b, kind, html, show) {
  const brush = function (name, url) {
    const t = RB_MAIL_BTN[name];
    // скрытая надпись — для текстовой версии письма, alt — если картинки в почте выключены
    return '<a href="' + url + '" style="display:inline-block;margin:0 14px 10px 0;color:#d3131b;font-weight:bold;font-size:18px;vertical-align:middle">' +
      '<span style="display:none;font-size:0;line-height:0;mso-hide:all">' + t[0] + '</span>' +
      '<img src="' + rbBase_() + 'app/mail/' + name + '.png" alt="' + t[0] + '" width="' + t[1] + '" height="' + t[2] + '" border="0" style="display:block;border:0"></a>';
  };
  const strict = function (text, url) {
    return '<a href="' + url + '" style="display:inline-block;margin:0 0 10px;padding:12px 14px;background:#111111;color:#ffffff;font-weight:bold;line-height:1.2;text-decoration:none;vertical-align:middle">' + text + '</a>';
  };
  let buttons = '';
  if (b && b.key && kind !== 'cancelled' && kind !== 'expired') buttons += brush(b.kind === 'donate' ? 'going' : 'my', rbMyUrl_(b));
  if (kind === 'tickets' || kind === 'day') buttons += strict('Открыть на карте', rbMapUrl_(show));
  if (kind === 'expired' || kind === 'cancelled') buttons += brush('afisha', rbSiteUrl_(''));
  const head = { code: 'Код', booked: 'Бронь', deadline: 'Бронь', extended: 'Бронь', expired: 'Бронь снята', cancelled: 'Отмена', day: 'Скоро' }[kind] || (b && b.kind === 'donate' ? 'Билет' : 'Билеты');
  const font = "font-family:'PT Sans',Arial,Helvetica,sans-serif;";
  return '<div style="background:#ffffff;padding:12px 8px;' + font + 'font-size:16px;line-height:1.5;color:#111111">' +
    '<div style="max-width:520px;margin:0 auto;border:1px solid #111111;background:#ffffff">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#111111" style="background:#111111;border-collapse:collapse"><tr>' +
    '<td style="padding:12px 0 12px 16px;' + font + 'font-size:12px;letter-spacing:1.5px;font-weight:bold;color:#ffffff;white-space:nowrap">STUDIO MYXA </td>' +
    '<td align="right" style="padding:12px 16px 12px 8px;' + font + 'font-size:28px;line-height:1;font-weight:bold;color:#ffffff;text-transform:uppercase"><div>' + head + '</div></td></tr></table>' +
    '<div style="padding:18px 16px 10px">' +
    '<div>' + html.replace(/\n/g, '<br>') + '</div>' +
    (buttons ? '<div style="margin-top:20px">' + buttons + '</div>' : '') +
    '</div></div>' +
    // под рамкой, мелко: выключить или включить напоминания — на странице брони
    (b && b.key && b.email && kind !== 'cancelled' && kind !== 'expired'
      ? '<div style="max-width:520px;margin:10px auto 0;font-size:13px;line-height:1.4"><a href="' + rbMyUrl_(b) + '#remind" style="color:#666666">' +
        (rbMuted_(b) ? 'Включить напоминания' : 'Не присылать напоминания') + '</a></div>' : '') +
    '</div>';
}

/** «  Anna@Mail.RU » → «anna@mail.ru»; '' — не похоже на адрес. */
function rbEmail_(v) {
  const s = String(v || '').trim().toLowerCase();
  return s.length <= 100 && /^[^\s@"'<>(),;:\\]+@[a-z0-9а-яё-]+(\.[a-z0-9а-яё-]+)+$/.test(s) && !/^[=+\-]/.test(s) ? s : '';
}

/** Телефон или @ник, если зритель его указал. */
function rbContact_(v) {
  const s = String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 40);
  const digits = s.replace(/\D/g, '');
  if (/^[+\d][\d\s()\-.\/]*$/.test(s) && digits.length >= 6) return 'тел. ' + s; // со словом впереди таблица не примет «+381…» за формулу
  const nick = s.replace(/^(https?:\/\/)?t\.me\//i, '').replace(/^@/, '');
  return /^[A-Za-z0-9_]{4,32}$/.test(nick) ? '@' + nick : '';
}

function rbCodeKey_(email) {
  return 'rb_code_' + email;
}

/** Шаг 1 на сайте: проверить показ и места, прислать код на email. */
function rbMailCode_(req) {
  if (!rbEmailOn_()) return { ok: false, error: 'mail_off', message: 'Сейчас бронь через email недоступна. Забронируйте через Telegram.' };
  const email = rbEmail_(req.email);
  if (!email) return { ok: false, error: 'email', message: 'Проверьте адрес: на него придёт билет.' };
  if (!rbClean_(req.name, 60)) return { ok: false, error: 'name', message: 'Напишите, как к вам обращаться.' };
  const open = rbOpenShow_(req.show);
  if (open.error) return { ok: false, error: open.error, message: open.message };
  const c = rbCount_(req, open.show.kind);
  if (c.message) return { ok: false, error: 'count', message: c.message };
  const free = rbFree_(open.show, rbHeld_(rbBookings_()));
  if (free < c.seats) return rbNoSeats_(free);

  const cache = CacheService.getScriptCache();
  const props = PropertiesService.getScriptProperties();
  const hk = 'rb_codes_' + email;
  const today = Utilities.formatDate(new Date(rbNowMs_()), TK.TZ, 'yyyyMMdd');
  const lock = tkLock_();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy', message: 'Много запросов одновременно. Попробуйте ещё раз.' };
  try {
    const hour = Number(cache.get(hk) || 0);
    if (hour >= RB.CODES_PER_HOUR) return { ok: false, error: 'rate', message: 'На этот адрес уже отправлено несколько кодов. Проверьте почту и папку «Спам» или попробуйте через час.' };
    const day = String(props.getProperty('RB_CODES') || '').split('|');
    const used = day[0] === today ? Number(day[1]) || 0 : 0;
    if (used >= RB.CODES_PER_DAY) return { ok: false, error: 'mail_off', message: 'Сегодня бронь через email больше недоступна. Забронируйте через Telegram.' };
    cache.put(hk, String(hour + 1), 3600);
    props.setProperty('RB_CODES', today + '|' + (used + 1));
  } finally {
    lock.releaseLock();
  }
  const code = ('00000' + (parseInt(Utilities.getUuid().replace(/-/g, '').slice(0, 12), 16) % 1000000)).slice(-6);
  cache.put(rbCodeKey_(email), JSON.stringify({ code: code, tries: 0, till: rbNowMs_() + RB.CODE_MINUTES * 60e3 }), RB.CODE_MINUTES * 60);
  const sent = rbMail_(email, code + ' — код для ' + (open.show.kind === 'donate' ? 'записи' : 'брони') + ', Studio MYXA', rbLetter_(null, 'code',
    'Здравствуйте, ' + tkEsc_(rbClean_(req.name, 60)) + '!\n\nВаш код: <b style="font-size:32px;line-height:1.3;letter-spacing:5px">' + code + '</b>\n\n' +
    'Введите его на странице афиши, чтобы завершить ' + (open.show.kind === 'donate' ? 'запись' : 'бронь') + ' на «' + tkEsc_(open.show.title) + '» ' + rbWhen_(open.start) + '. ' +
    'Код действует ' + RB.CODE_MINUTES + ' минут, места пока не заняты.\n\n' +
    '<span style="color:#595959;font-size:14px">Если вы ничего не бронировали, просто удалите это письмо.</span>'));
  if (!sent.ok) return { ok: false, error: 'mail', message: 'Письмо не отправилось. Проверьте адрес или забронируйте через Telegram.' };
  return { ok: true, email: email, minutes: RB.CODE_MINUTES };
}

/** Шаг 2 на сайте: код из письма → бронь. */
function rbMailBook_(req) {
  if (!rbMailCfg_()) return { ok: false, error: 'mail_off', message: 'Сейчас бронь через email недоступна. Забронируйте через Telegram.' };
  const email = rbEmail_(req.email);
  const cache = CacheService.getScriptCache();
  const raw = email ? cache.get(rbCodeKey_(email)) : null;
  const c = raw ? JSON.parse(raw) : null;
  if (!c || rbNowMs_() > c.till) return { ok: false, error: 'code_old', message: 'Код устарел. Запросите новый.' };
  if (String(req.code || '').replace(/\D/g, '') !== c.code) {
    c.tries++;
    if (c.tries >= RB.CODE_TRIES) {
      cache.remove(rbCodeKey_(email));
      return { ok: false, error: 'code_old', message: 'Слишком много неверных попыток. Запросите новый код.' };
    }
    cache.put(rbCodeKey_(email), JSON.stringify(c), Math.max(1, Math.round((c.till - rbNowMs_()) / 1000)));
    return { ok: false, error: 'code', message: 'Код не подошёл. Проверьте цифры в письме.' };
  }
  // код подошёл — адрес принадлежит зрителю: прошлые письма в лимит больше не считаем, можно бронировать следующий показ
  cache.remove('rb_codes_' + email);
  const r = rbCreate_({ channel: 'email', email: email, contact: rbContact_(req.contact) }, req);
  if (r.ok) cache.remove(rbCodeKey_(email));
  return r;
}

function rbByKey_(key) {
  return /^[A-Z2-9]{20,}$/.test(key) ? rbBookings_().filter(function (b) { return b.key === key; })[0] || null : null;
}

/** Страница «Моя бронь» по личной ссылке из письма. */
function rbView_(key) {
  const b = rbByKey_(key);
  const show = b ? tkShow_(b.show) : null;
  const start = show ? rbStart_(show) : null;
  if (!start) return { ok: false, error: 'not_found', message: 'Бронь не найдена. Возможно, ссылка скопирована не целиком или спектакль давно прошёл.' };
  const past = rbNowMs_() >= start.getTime();
  const ready = b.status === RB.STATUS.PAID || b.status === RB.STATUS.GOING;
  return {
    ok: true,
    booking: {
      id: b.id, title: show.title, when: rbWhen_(start), name: b.name, list: rbList_(b), seats: b.seats, sum: b.sum, kind: b.kind, gift: b.gift,
      status: b.status, wait: b.status === RB.STATUS.WAIT, ready: ready, past: past,
      deadline: b.status === RB.STATUS.WAIT ? rbWhen_(b.deadline) : '', addr: rbAddress_(show), map: rbMapUrl_(show),
      canCancel: !past && (b.status === RB.STATUS.WAIT || b.status === RB.STATUS.GOING),
      tickets: ready ? b.codes.map(function (c) {
        const t = tkFindTicket_(c);
        return { code: tkPretty_(c), persons: t ? tkPersons_(t.type) : b.seats, used: !!t && t.status === TK.STATUS.IN, qr: TK.QR_URL + encodeURIComponent(TK.QR_PREFIX + c) };
      }) : [],
    },
    contact: rbBuyout_(show),
    remind: b.email ? !rbMuted_(b) : undefined, // адрес уже стёрт — переключать нечего
  };
}

function rbViewCancel_(key) {
  return rbCancelMine_(function () { return rbByKey_(key); });
}

/* ===================== Тексты зрителю ===================== */

/**
 * Кому зритель пишет о выкупе: { name — в дательном падеже, nick, phone, tg, apps — на номере есть Viber и WhatsApp }.
 * Из колонки «Контакт для выкупа» листа «Показы»: «Ксении, @nick, +381…» (порядок любой). Пусто — RB.CONTACT и свойство RB_PHONE.
 */
function rbBuyout_(show) {
  const raw = String((show && show.contact) || '').trim();
  const def = function () {
    return { name: RB.CONTACT.name, nick: RB.CONTACT.nick, phone: String(PropertiesService.getScriptProperties().getProperty('RB_PHONE') || '').trim(), tg: 'https://t.me/' + RB.CONTACT.nick, apps: true };
  };
  if (!raw) return def();
  const nick = (raw.match(/@([A-Za-z0-9_]{4,32})/) || [])[1] || '';
  const rest = raw.replace(/@[A-Za-z0-9_]{4,32}/, ' ');
  const phone = ((rest.match(/\+?\d[\d\s()\-.]{6,}\d/) || [])[0] || '').trim();
  if (!nick && !phone) return def(); // связаться не с кем — ведём к Анастасии
  return { name: rest.replace(phone, ' ').replace(/[,;:·]+/g, ' ').replace(/\s+/g, ' ').trim() || 'нам', nick: nick, phone: phone, tg: nick ? 'https://t.me/' + nick : '' };
}

/** Кнопка «Написать …»: { label, url }; без Telegram — телефон. */
function rbBuyoutLink_(show) {
  const c = rbBuyout_(show);
  return c.tg ? { label: 'Написать ' + c.name, url: c.tg } : { label: 'Позвонить: ' + c.phone, url: 'tel:' + c.phone.replace(/[^\d+]/g, '') };
}

/** Кнопки «Написать …» по показам, без повторов. Ссылку tel: Telegram в кнопке не принимает — телефон тогда в тексте. */
function rbContactKeyboard_(shows) {
  const seen = {};
  return (shows && shows.length ? shows : [null]).map(rbBuyoutLink_).filter(function (l) {
    if (seen[l.url] || !/^https:/.test(l.url)) return false;
    seen[l.url] = 1;
    return true;
  }).map(function (l) { return [{ text: l.label, url: l.url }]; });
}

function rbViewerKeyboard_(withCancel, show) {
  const rows = rbContactKeyboard_([show]);
  if (withCancel) rows.push([{ text: 'Мои брони · отменить', web_app: { url: rbAppUrl_('my') } }]);
  return { inline_keyboard: rows };
}

/** Показ в студии (адрес студии или пусто), а не на чужой площадке. */
function rbAtStudio_(show) {
  return !show || !show.addr || /Горког|Gorkog/i.test(show.addr);
}

function rbMapUrl_(show) {
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(rbAtStudio_(show) ? RB.MAP_QUERY : (show.venue ? show.venue + ', ' : '') + show.addr);
}

/** Кнопка карты; если показы в разных местах — по кнопке на каждое. */
function rbMapKeyboard_(shows) {
  const urls = {};
  (shows || []).forEach(function (s) { urls[rbMapUrl_(s)] = s && !rbAtStudio_(s) ? s.venue || 'площадка' : 'студия'; });
  const list = Object.keys(urls);
  return { inline_keyboard: list.map(function (u) { return [{ text: '📍 Открыть на карте' + (list.length > 1 ? ' · ' + urls[u] : ''), url: u }]; }) };
}

/** Как связаться о выкупе: в Telegram — кнопка под сообщением, в письме (или если у контакта нет Telegram) — телефон. */
function rbAsk_(b, tail) {
  const c = rbBuyout_(tkShow_(b.show));
  if (b.channel !== 'email' && c.tg) return 'напишите ' + tkEsc_(c.name) + tail + '.';
  return c.phone
    ? 'напишите или позвоните ' + tkEsc_(c.name) + tail + ': <b>' + tkEsc_(c.phone) + '</b>.' + (c.apps ? ' На этом номере есть Viber и WhatsApp.' : '')
    : 'напишите ' + tkEsc_(c.name) + tail + ' в Telegram: ' + c.tg;
}

function rbAddress_(show) {
  if (!rbAtStudio_(show)) return (show.venue ? show.venue + ', ' : '') + show.addr;
  return (show.addr || 'Нови-Сад, Максима Горког 53, кв. 11') + ' — ' + RB.HOWTO;
}

function rbTextBooked_(b, show, start) {
  return 'Здравствуйте, ' + tkEsc_(b.name) + '! Вы забронировали билеты на «' + tkEsc_(show.title) + '», ' +
    rbWeekdayFull_(start) + ', ' + rbDay_(start).replace(/^[^,]+, /, '') + ', в ' + show.time + '.\n\n' +
    'Билеты: ' + rbListText_(b.n) + ' — ' + rbSeatsWord_(b.seats) + ', <b>' + tkMoney_(b.sum) + ' дин.</b>\n' +
    'Бронь действует до <b>' + rbWhen_(b.deadline) + '</b>.\n\n' +
    'Чтобы выкупить билеты наличными, ' + rbAsk_(b, ' — договоримся о встрече') + ' ' +
    'Если не выкупить до этого времени, бронь снимется сама.' + rbNoNickNote_(b);
}

/** Запись за донат: подтверждение и сразу адрес (билет приходит следом). */
function rbTextGoing_(b, show, start) {
  const late = rbNowMs_() >= rbDayBeforeAt_(start).getTime();
  return 'Здравствуйте, ' + tkEsc_(b.name) + '! Вы записаны на спектакль «' + tkEsc_(show.title) + '», ' + rbWhen_(start) + '.\n\n' +
    'Мест: <b>' + b.seats + '</b>. Вход за донат: сумму выбираете сами.\n' +
    (b.channel === 'email' ? 'Ниже ваш билет, один на всех. Покажите QR на входе.' : 'Билет с QR, один на всех, придёт следующим сообщением. Покажите его на входе.') +
    '\n\nАдрес: ' + tkEsc_(rbAddress_(show)) + '.\n\n' +
    (late ? 'Приходите за 10–15 минут до начала: после начала спектакля мы уже не сможем вас впустить.' : rbMuted_(b) ? rbMutedText_(b) : 'За сутки до начала пришлём напоминание.') +
    '\n\nЕсли планы изменятся, отмените, пожалуйста, запись — место достанется другим.';
}

/** Без @ника мы не можем написать зрителю первыми — просим написать самому. */
function rbNoNickNote_(b) {
  return b.nick || b.channel === 'email' ? '' : '\n\n<b>Важно:</b> у вас в Telegram не указано имя пользователя (@ник), поэтому мы не сможем написать вам первыми. ' +
    'Пожалуйста, напишите ' + tkEsc_(rbBuyout_(tkShow_(b.show)).name) + ' сами — кнопка ниже.';
}

/** Список броней и билетов человека (ответ на /my и /start). */
function rbTextMine_(list) {
  const line = function (x) {
    const wait = x.b.status === RB.STATUS.WAIT;
    return '«' + tkEsc_(x.show.title) + '» — ' + rbWhen_(x.start) + '\n' + rbList_(x.b) + ', ' + rbMoney_(x.b) +
      (wait ? '\nвыкупить до <b>' + rbWhen_(x.b.deadline) + '</b>' : '');
  };
  const wait = list.filter(function (x) { return x.b.status === RB.STATUS.WAIT; });
  const ready = list.filter(function (x) { return x.b.status !== RB.STATUS.WAIT; });
  return [
    ready.length ? '🎟 <b>Ваши билеты</b>\n\n' + ready.map(line).join('\n\n') : '',
    wait.length ? '⏳ <b>Брони, ждут оплаты</b>\n\n' + wait.map(line).join('\n\n') : '',
    'Нажмите на кнопку ниже — пришлю ' + (!wait.length ? 'билет с QR.' : !ready.length ? 'бронь.' : 'билет с QR или бронь.'),
    rbMuted_(list[0].b) ? rbMutedText_(list[0].b) : '',
  ].filter(String).join('\n\n');
}

/** Карточка брони, которая ждёт выкупа. */
function rbTextWait_(b, show, start) {
  return '⏳ <b>Бронь, ждёт оплаты</b>\n\n«' + tkEsc_(show.title) + '» — ' + rbWhen_(start) + '\n' +
    rbList_(b) + ' — ' + rbSeatsWord_(b.seats) + ', <b>' + tkMoney_(b.sum) + ' дин.</b>\n' +
    'Выкупить до <b>' + rbWhen_(b.deadline) + '</b>\n\n' +
    'Чтобы выкупить билеты наличными, ' + rbAsk_(b, ' — договоримся о встрече') + rbNoNickNote_(b) +
    (rbMuted_(b) ? '\n\n' + rbMutedText_(b) : '');
}

function rbTextDeadline_(b, show, start) {
  return 'Ваша бронь на «' + tkEsc_(show.title) + '» ' + rbWhen_(start) + ' действует до <b>' + rbWhen_(b.deadline) + '</b>. ' +
    'Чтобы не потерять места, ' + rbAsk_(b, ' и договоритесь о выкупе') + rbNoNickNote_(b);
}

function rbTextExtended_(b, show, start) {
  return 'Мы продлили вашу бронь на «' + tkEsc_(show.title) + '» ' + rbWhen_(start) + '. Теперь она действует до <b>' + rbWhen_(b.deadline) + '</b>.\n\n' +
    'Чтобы выкупить билеты наличными, ' + rbAsk_(b, ' — договоримся о встрече') + rbNoNickNote_(b);
}

function rbTextPaid_(b, show, start, late) {
  return (b.gift
    ? '🎁 Вам подарили билеты на спектакль «' + tkEsc_(show.title) + '», ' + rbWhen_(start) + '. '
    : 'Спасибо! Билеты на «' + tkEsc_(show.title) + '» ' + rbWhen_(start) + ' выкуплены. ') +
    'Ниже ваши билеты — покажите QR на входе.\n\nАдрес: ' + tkEsc_(rbAddress_(show)) + '.\n\n' +
    (late
      ? 'Приходите за 10–15 минут до начала: после начала спектакля мы уже не сможем вас впустить.'
      : rbMuted_(b) ? rbMutedText_(b) : 'Накануне пришлём напоминание.');
}

function rbTextExpired_(b, show, start) {
  const open = rbNowMs_() < rbBookingClosesAt_(show, start).getTime();
  return 'Ваша бронь на «' + tkEsc_(show.title) + '» ' + rbWhen_(start) + ' снята: билеты не были выкуплены до ' + rbWhen_(b.deadline) + '.' + (rbNowMs_() >= start.getTime() ? '' : ' ' +
    'Места снова в продаже. Если вы всё ещё хотите прийти — ' +
    (open ? 'забронируйте заново или купите билет на входе, если останутся места.' : 'приходите и купите билет на входе, если останутся места.'));
}

function rbTextCancelled_(b, show, start) {
  return (b.kind === 'donate' ? 'Запись на «' : 'Бронь на «') + tkEsc_(show ? show.title : b.show) + '»' + (start ? ' ' + rbWhen_(start) : '') + ' отменена' +
    (b.kind === 'donate' ? ', билет больше не действует. Если передумаете, запишитесь снова в афише.' : '. Если это ошибка, ' + rbAsk_(b, ''));
}

function rbTextDayBefore_(b, show, start) {
  const today = Utilities.formatDate(new Date(rbNowMs_()), TK.TZ, 'yyyyMMdd') === Utilities.formatDate(start, TK.TZ, 'yyyyMMdd');
  return 'Здравствуйте, ' + tkEsc_(b.name) + '! Напоминаем, что ' + (today ? 'сегодня' : 'завтра') + ', ' + rbDay_(start) + ', в ' + show.time +
    ' ждём вас на спектакль «' + tkEsc_(show.title) + '»' + (rbAtStudio_(show) ? ' в студии МУХА' : '') + '.\n\n' +
    'Адрес: ' + tkEsc_(rbAddress_(show)) + '.\n\n' +
    '<b>ВНИМАНИЕ: не опаздывайте!</b> Приходите за 10–15 минут до начала. После начала спектакля мы уже не сможем вас впустить.\n\n' +
    (b.channel === 'email' ? 'На входе покажите билет с QR: он в письме с билетами и на вашей странице по кнопке ниже.' : 'На входе покажите билет с QR из этого чата.') +
    (b.kind === 'donate' ? '\n\nНе получается прийти? ' + (b.channel === 'email' ? 'Отмените запись на той же странице' : 'Нажмите «Не приду»') + ' — место достанется другим.\n\nЖдём встречи!' : ' Ждём встречи!');
}

/* ===================== Билеты зрителю ===================== */

/** Задание из очереди tkRunJobs: отправить зрителю билеты по выкупленной брони или записи за донат. */
function rbSendTickets_(job) {
  if (job.fill) return rbFillImages_(job); // билет уже у зрителя, нужно заменить простой QR картинкой
  const b = rbBooking_(job.id);
  if (!b) throw new Error('бронь ' + job.id + ' не найдена.');
  if (b.status !== RB.STATUS.PAID && b.status !== RB.STATUS.GOING) return; // пока билет собирался, запись отменили
  const show = tkShow_(b.show);
  if (!show) throw new Error('показ ' + b.show + ' не найден.');
  const start = rbStart_(show);
  const items = rbItems_(b);
  const late = rbNowMs_() >= rbDayBeforeAt_(start).getTime();
  const donate = b.kind === 'donate';
  const mail = b.channel === 'email';
  const fail = function (what, res) {
    return new Error(what + ' зрителю ' + rbViewer_(b) + ' (' + (res.description || '') + '). ' +
      'Билеты в таблице есть, коды: ' + b.codes.map(tkPretty_).join(', ') + ' — перешлите их зрителю сами.');
  };
  // в Telegram текст идёт первым сообщением (за донат он уже отправлен при записи), в письме — вместе с билетами
  if (!mail && !donate) {
    const res = rbTell_(b, 'tickets', rbTextPaid_(b, show, start, late), show, start);
    if (!res.ok) throw fail('бот-напоминалка не смог написать', res);
  }
  if (late && !b.remDay) {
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
  if (mail) {
    const text = (donate ? rbTextGoing_(b, show, start) : rbTextPaid_(b, show, start, late)) + '\n\n' + items.map(function (it, i) {
      return '<img src="cid:t' + i + '" alt="QR-билет ' + tkPretty_(it.code) + '" style="display:block;width:100%;max-width:480px;height:auto;margin:8px 0"><br>Билет ' +
        rbForWhom_(it.persons) + ', код <b>' + tkPretty_(it.code) + '</b>';
    }).join('\n\n');
    const res = rbTell_(b, 'tickets', text, show, start, items.map(function (it, i) {
      return { cid: 't' + i, name: 'MYXA-' + tkPretty_(it.code) + '.png', blob: images[i] };
    }));
    if (!res.ok) throw fail('письмо с билетами не ушло', res);
  } else {
    const ids = {};
    items.forEach(function (it, i) {
      const r = rbSendPhoto_(b.chat, images[i], rbCaption_(show, it), rbMenu_());
      if (!r.ok) failed++;
      const sizes = (r.result && r.result.photo) || [];
      if (sizes.length) ids[it.code] = sizes[sizes.length - 1].file_id; // самый крупный размер
    });
    try { // не записалось — «Мои билеты» пришлёт простой QR и соберёт картинку заново; запасные QR (why) не запоминаем
      if (!why) rbSet_(rbBooking_(b.id), 'photos', JSON.stringify({ mark: rbPhotoMark_(show), ids: ids }));
    } catch (err) {
      console.error(err && err.stack ? err.stack : err);
    }
  }
  const fresh = rbBooking_(b.id) || b; // пока отправляли, бронь могли отметить подарком
  const show2 = rbLabel_(show, start);
  if (failed) {
    tkSend_(job.chatId, '⚠️ Не все билеты дошли до ' + tkEsc_(rbViewer_(b)) + ' (' + failed + ' из ' + items.length + '). Коды: ' +
      b.codes.map(function (c) { return '<code>' + tkPretty_(c) + '</code>'; }).join(', '));
  } else if (!donate || why) { // о каждой записи за донат отдельно не пишем — итог виден в самом сообщении
    const sent = (donate ? '🎟 Билеты отправлены: ' : fresh.gift ? '🎁 Билеты отправлены (подарок): ' : '🎟 Билеты отправлены на сумму ' + tkMoney_(fresh.sum) + ' дин. · ') + tkEsc_(rbViewer_(b)) + ' · ' + tkEsc_(show2) + ' · ' + items.length + ' шт.';
    tkSend_(job.chatId, sent +
      (why ? '\n⚠️ Картинка билета не собралась, ушли простые QR: ' + tkEsc_(why) + ' (аккаунт задания: ' + tkEsc_(rbWho_()) + ')' : ''));
    // о выкупе и подарке узнают все админы и сотрудники показа; предупреждение о картинке — только тому, кто нажал кнопку
    if (!donate) {
      rbTeamFor_(b.show).forEach(function (m) {
        if (String(m.id) !== String(job.chatId)) tkSend_(m.id, sent);
      });
    }
  }
  if (fresh.status !== b.status) return; // успели отменить
  rbUpdateTeam_(fresh, show, start, donate ? '🎟 Билет отправлен' : (fresh.gift ? '🎁 Подарено — ' : '✅ Выкуплено — ') + b.closedBy + ' · билеты отправлены');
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
  if (!x) throw new Error('Нет будущих показов с «да» или «донат» в колонке «Бронь».');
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

function rbSendPhoto_(chatId, blob, caption, markup) {
  const token = PropertiesService.getScriptProperties().getProperty('BOT_TOKEN');
  const res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/sendPhoto', {
    method: 'post', muteHttpExceptions: true,
    payload: Object.assign({ chat_id: String(chatId), caption: caption || '', photo: blob }, markup ? { reply_markup: JSON.stringify(markup) } : {}),
  });
  try {
    return JSON.parse(res.getContentText());
  } catch (err) {
    return { ok: false, description: res.getContentText() };
  }
}

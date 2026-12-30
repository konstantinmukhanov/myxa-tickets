/**
 * Билеты.gs — служебный бот бумажных билетов Studio MYXA.
 *
 * Живёт в том же проекте Apps Script, что и бот-напоминалка («Бот.gs»), и пишет в ту же таблицу.
 * Все имена начинаются с tk / TK_, чтобы не пересекаться с «Бот.gs» и «Расчёт.gs».
 *
 * Листы:  «Показы» (заполняете вы), «Билеты», «Билеты · журнал», «Билеты · команда», «Билеты · доступ» (заполняет бот).
 *
 * Роли. Админ — всё и по всем показам. Остальным роль назначается на показ (или на все, вместе с будущими):
 *   сотрудник — предпродажа, вход, подарки, брони, довыпуск билетов, деньги по своим показам;
 *   контролёр — вход и продажа на входе; видит заполнение и только свои наличные.
 * Права проверяются на сервере: tkRoleAt_ (роль на показе) и tkCan_ (можно ли действие).
 * Свойства скрипта: TK_BOT_TOKEN, TK_SCANNER_URL (страница сканера), WEBAPP_URL (уже есть у напоминалки).
 *
 * В «Бот.gs» первой строкой функции doPost должно стоять:
 *   if (e && e.parameter && e.parameter.tk) return tkDoPost(e);
 *
 * Бронь на показы в студии — в «Бронь.gs» (имена rb / RB_); её запросы приходят сюда же с ?tk=rb.
 */

// Версия кода: видна в служебном боте по /version. Руками не менять — ставит node stamp.js
const TK_BUILD = 'версия 2 от 30.12.2026, 12:11'; // c860bbd1

const TK = {
  SHEET_SHOWS: 'Показы',
  SHEET_TICKETS: 'Билеты',
  SHEET_LOG: 'Билеты · журнал',
  SHEET_TEAM: 'Билеты · команда',
  SHEET_ACCESS: 'Билеты · доступ',
  SHOWS_HEADERS: ['Код', 'Спектакль', 'Дата', 'Время', 'Мест', 'Обычный, дин.', 'Семейный на 4, дин.', 'Площадка', 'Макет', 'Семейный на 3, дин.', 'Адрес', 'Возраст',
    'На двоих, дин.', 'Бронь', 'Макет Telegram', 'Продажи закрыты', 'Закрыл продажи', 'Закрыть бронь за, ч', 'Ссылка на продажу', 'Собрано донатов, дин.', 'Контакт для выкупа'],
  TICKETS_HEADERS: ['Код', 'Показ', 'Тип', 'Цена, дин.', 'Статус', 'Партия', 'Создан', 'Продан', 'Продал', 'Прошёл', 'Пропустил', 'Подарок'],
  LOG_HEADERS: ['Время', 'chat_id', 'Кто', 'Режим', 'Код', 'Показ', 'Результат', 'Подробности'],
  TEAM_HEADERS: ['chat_id', 'Имя', 'Ник', 'Роль', 'Добавлен', 'Активен'],
  ACCESS_HEADERS: ['chat_id', 'Имя', 'Роль', 'Показ', 'Назначил', 'Когда'],
  ALL_SHOWS: 'все', // в колонке «Показ»: все показы, и будущие тоже
  KEEP_DAYS: 7,     // столько дней после показа его видят сотрудник и контролёр
  SHEET_HITS: 'Переходы',
  HITS_HEADERS: ['Время', 'Событие', 'Источник', 'Спектакль', 'Показ', 'Сессия', 'Откуда пришёл', 'fbclid', 'Устройство'],
  HITS_PER_SESSION: 40,
  ALPHABET: 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', // без 0/O и 1/I
  CODE_LEN: 8,
  QR_PREFIX: 'MYXA-',
  TZ: 'Europe/Belgrade',
  UNDO_MINUTES: 10,
  INVITE_HOURS: 48,
  INITDATA_MAX_AGE_H: 24,
  MAX_BATCH: 300,
  DOOR_BATCH: 'вход', // «Партия» у билетов, проданных на входе кнопкой, без бумажного
  QR_URL: 'https://quickchart.io/qr?size=600&margin=1&ecLevel=M&text=',
  FOLDER_NAME: 'MYXA · билеты',
  STATUS: { NEW: 'создан', SOLD: 'продан', IN: 'прошёл', VOID: 'аннулирован' },
  ROLES: { admin: 'админ', staff: 'сотрудник', door: 'контролёр' },
  ROLE_BY_SHOW: 'по показам', // «Роль» в «Билеты · команда» у всех, кроме админов
};

// индексы колонок (с нуля)
const TK_T = { code: 0, show: 1, type: 2, price: 3, status: 4, batch: 5, created: 6, sold: 7, soldBy: 8, inAt: 9, inBy: 10, gift: 11 };
const TK_S = { code: 0, title: 1, date: 2, time: 3, cap: 4, priceReg: 5, priceFam: 6, venue: 7, tpl: 8, priceFam3: 9, addr: 10, age: 11, pricePair: 12, book: 13, tgTpl: 14, closedAt: 15, closedBy: 16, closeH: 17, link: 18, donated: 19, contact: 20 };

// Типы билетов. price — поле показа с ценой; тип без цены у показа не предлагается.
const TK_TYPES = {
  regular: { label: 'обычный', button: 'Обычные', persons: 1, price: 'priceReg' },
  pair: { label: 'на двоих (на 2)', button: 'На двоих', persons: 2, price: 'pricePair' },
  family3: { label: 'семейный (на 3)', button: 'Семейные на 3', persons: 3, price: 'priceFam3' },
  family: { label: 'семейный (на 4)', button: 'Семейные на 4', persons: 4, price: 'priceFam' },
};

/**
 * Тип показа по колонке «Бронь»: buy — бронь с выкупом («да», «выкуп»), donate — запись за донат («донат»),
 * link — билеты только онлайн, без брони за наличные («онлайн» или «ссылка»), '' — в афишу не попадает.
 */
function tkKind_(v) {
  const s = String(v || '').trim().toLowerCase();
  if (/^(да|yes|1|выкуп)$/.test(s)) return 'buy';
  if (/^донат/.test(s)) return 'donate';
  if (/^(онлайн|online|ссылк)/.test(s)) return 'link';
  return '';
}

const TK_DONATE = 'донат'; // тип билета за донат: «донат (на 3)», цена 0

function tkIsDonate_(typeLabel) {
  return String(typeLabel).indexOf(TK_DONATE) === 0;
}

/** «семейный, 3 чел.» / «донат, 2 чел.» / '' для обычного билета */
function tkGroup_(info) {
  if (tkIsDonate_(info.type)) return 'донат, ' + info.persons + ' чел.';
  return info.persons > 1 ? 'семейный, ' + info.persons + ' чел.' : '';
}

/* ===================== Точки входа ===================== */

/** Вызывается из doPost в «Бот.gs», когда в адресе есть параметр tk. */
function tkDoPost(e) {
  const p = (e && e.parameter) || {};
  if (p.tk === 'api') return tkApi_(e);
  if (p.tk === 'rb') return rbApi_(e); // бронь в студии («Бронь.gs»)
  if (p.tk === 'hit') {
    // поля приходят в теле JSON: Google отклоняет POST на /exec с лишними параметрами в адресе
    let body = {};
    try {
      body = JSON.parse((e.postData && e.postData.contents) || '{}') || {};
    } catch (err) {}
    return tkHit_(Object.assign({}, p, body));
  }
  if (p.tk !== 'bot') return;
  const props = PropertiesService.getScriptProperties();
  if (!p.key || p.key !== props.getProperty('TK_WEBHOOK_KEY')) return;
  let update;
  try {
    update = JSON.parse(e.postData.contents);
  } catch (err) {
    return;
  }
  const cache = CacheService.getScriptCache();
  const key = 'tk_u' + update.update_id;
  if (cache.get(key)) return; // Телеграм прислал повтор
  cache.put(key, '1', 21600);
  try {
    tkHandleUpdate_(update);
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
  }
  // ничего не возвращаем — Телеграм получает 200
}

/**
 * Счётчик переходов со страницы билетов (bilety/index.html): открытие страницы и нажатие кнопки показа.
 * Пишет строку в лист «Переходы». Личных данных нет: только метка источника, случайный номер сессии и тип устройства.
 */
function tkHit_(p) {
  const ev = String(p.ev || '');
  if (ev !== 'view' && ev !== 'click') return;
  const clean = function (v, n) {
    return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n).replace(/^[=+\-@']+/, '');
  };
  const sid = String(p.sid || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 16);
  if (!sid) return;
  const cache = CacheService.getScriptCache();
  const ck = 'tk_h' + sid;
  const n = Number(cache.get(ck) || 0);
  if (n >= TK.HITS_PER_SESSION) return; // защита от накрутки
  cache.put(ck, String(n + 1), 21600);
  tkHitsSheet_(SpreadsheetApp.getActive()).appendRow([
    new Date(),
    ev === 'view' ? 'открыл страницу' : 'нажал «Билеты»',
    clean(p.src, 40) || 'без метки',
    clean(p.show, 20),
    clean(p.slot, 20),
    sid,
    clean(p.ref, 60),
    p.fb === '1' ? 'да' : '',
    clean(p.dev, 12),
  ]);
  return ContentService.createTextOutput('ok');
}

/** Лист «Переходы». Создаётся при настройке: новый лист посреди чужого запроса может надолго его подвесить. */
function tkHitsSheet_(ss) {
  let sh = ss.getSheetByName(TK.SHEET_HITS);
  if (!sh) {
    sh = ss.insertSheet(TK.SHEET_HITS);
    sh.getRange(1, 1, 1, TK.HITS_HEADERS.length).setValues([TK.HITS_HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('C:I').setNumberFormat('@'); // «19.12 16:00» — текст, а не дата
  }
  return sh;
}

/**
 * Настройка. Перед запуском добавьте в «Свойства скрипта» TK_BOT_TOKEN (токен служебного бота от @BotFather)
 * и, если страница сканера уже опубликована, TK_SCANNER_URL.
 * Запускать повторно можно сколько угодно: ничего не ломает и каждый раз выдаёт новую ссылку для администратора.
 */
function tkSetup() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('TK_BOT_TOKEN')) throw new Error('Добавьте TK_BOT_TOKEN: Настройки проекта → Свойства скрипта.');
  const me = tkTg_('getMe', {});
  if (!me.ok) throw new Error('Телеграм не принял токен: ' + JSON.stringify(me));
  props.setProperty('TK_BOT_USERNAME', me.result.username);

  const ss = SpreadsheetApp.getActive();
  tkEnsureSheets_(ss);
  tkFolder_();

  const webapp = String(props.getProperty('WEBAPP_URL') || '').trim();
  if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(webapp)) {
    throw new Error('Нет WEBAPP_URL (адрес веб-приложения, оканчивается на /exec). Он задаётся для бота-напоминалки.');
  }
  let key = props.getProperty('TK_WEBHOOK_KEY');
  if (!key) {
    key = Utilities.getUuid().replace(/-/g, '');
    props.setProperty('TK_WEBHOOK_KEY', key);
  }
  const wh = tkTg_('setWebhook', {
    url: webapp + '?tk=bot&key=' + key,
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: true,
    max_connections: 5,
  });
  if (!wh.ok) throw new Error('Телеграм не принял вебхук: ' + JSON.stringify(wh));

  tkTg_('setMyCommands', {
    commands: [
      { command: 'scan', description: 'Открыть сканер' },
      { command: 'shows', description: 'Показы и продажи' },
      { command: 'new', description: 'Выпустить билеты' },
      { command: 'preview', description: 'Образец билетов по макету' },
      { command: 'report', description: 'Отчёт по продажам' },
      { command: 'bron', description: 'Брони' },
      { command: 'invite', description: 'Пригласить в команду (админ)' },
      { command: 'team', description: 'Команда (админ)' },
      { command: 'check', description: 'Проверить или добавить показ (админ)' },
      { command: 'help', description: 'Помощь' },
    ],
  });
  const scanUrl = tkScannerUrl_();
  if (scanUrl) {
    tkTg_('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Сканер', web_app: { url: scanUrl } } });
  }

  const link = tkCreateInvite_('admin', 'setup');
  console.log(
    'Готово ✅ Бот @' + me.result.username + ' подключён.\n' +
    (scanUrl ? 'Сканер: ' + scanUrl : '⚠️ TK_SCANNER_URL не задан — кнопка сканера появится после его добавления и повторного tkSetup.') +
    '\n\nСсылка администратора (одноразовая, 48 часов):\n' + link
  );
  return link;
}

/** Состояние вебхука служебного бота — для проверки. */
function tkWebhookInfo() {
  console.log(JSON.stringify(tkTg_('getWebhookInfo', {}), null, 2));
}

/** Фоновая обработка заданий (выпуск билетов, PDF). Запускается одноразовым триггером. */
function tkRunJobs() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'tkRunJobs'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  const props = PropertiesService.getScriptProperties();
  for (let guard = 0; guard < 20; guard++) {
    const lock = tkLock_();
    lock.waitLock(30000);
    let jobs;
    try {
      jobs = JSON.parse(props.getProperty('TK_JOBS') || '[]');
      if (!jobs.length) return;
      props.setProperty('TK_JOBS', JSON.stringify(jobs.slice(1)));
    } finally {
      lock.releaseLock();
    }
    const job = jobs[0];
    try {
      tkRunJob_(job);
    } catch (err) {
      console.error(err && err.stack ? err.stack : err);
      tkSend_(job.chatId, '⚠️ Не получилось: ' + tkEsc_(String(err && err.message ? err.message : err)));
    }
  }
}

/* ===================== Таблица ===================== */

function tkEnsureSheets_(ss) {
  const specs = [
    [TK.SHEET_SHOWS, TK.SHOWS_HEADERS],
    [TK.SHEET_TICKETS, TK.TICKETS_HEADERS],
    [TK.SHEET_LOG, TK.LOG_HEADERS],
    [TK.SHEET_TEAM, TK.TEAM_HEADERS],
    [TK.SHEET_ACCESS, TK.ACCESS_HEADERS],
  ];
  specs.forEach(function (spec) {
    let sh = ss.getSheetByName(spec[0]);
    if (!sh) {
      sh = ss.insertSheet(spec[0]);
      sh.getRange(1, 1, 1, spec[1].length).setValues([spec[1]]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
  });
  tkHitsSheet_(ss);
  // Коды билетов храним как текст, чтобы таблица их не переделывала
  ss.getSheetByName(TK.SHEET_TICKETS).getRange('A:A').setNumberFormat('@');
  ss.getSheetByName(TK.SHEET_TEAM).getRange('A:A').setNumberFormat('@');
  ss.getSheetByName(TK.SHEET_ACCESS).getRange('A:D').setNumberFormat('@');
  const shows = ss.getSheetByName(TK.SHEET_SHOWS);
  shows.getRange('A:D').setNumberFormat('@');
  // Лист из прошлой версии: дописываем недостающие заголовки справа (колонки не сдвигаются)
  const head = shows.getRange(1, 1, 1, TK.SHOWS_HEADERS.length).getDisplayValues()[0];
  TK.SHOWS_HEADERS.forEach(function (h, i) {
    if (!String(head[i] || '').trim()) shows.getRange(1, i + 1).setValue(h).setFontWeight('bold');
  });
  const tickets = ss.getSheetByName(TK.SHEET_TICKETS);
  const thead = tickets.getRange(1, 1, 1, TK.TICKETS_HEADERS.length).getDisplayValues()[0];
  TK.TICKETS_HEADERS.forEach(function (h, i) {
    if (!String(thead[i] || '').trim()) tickets.getRange(1, i + 1).setValue(h).setFontWeight('bold');
  });
  if (shows.getLastRow() < 2) {
    // Пример: белградский декабрь. Поправьте время и цены под себя.
    const rows = [
      ['F-1912-13', 'Финдус и Рождество', '19.12.2026', '13:00', 80, 2500, 8000, 'KC Grad', '', 6750, 'Braće Krsmanović 4, Beograd', '4–8 лет'],
      ['F-1912-16', 'Финдус и Рождество', '19.12.2026', '16:00', 80, 2500, 8000, 'KC Grad', '', 6750, 'Braće Krsmanović 4, Beograd', '4–8 лет'],
      ['F-2512-16', 'Финдус и Рождество', '25.12.2026', '16:00', 80, 2500, 8000, 'KC Grad', '', 6750, 'Braće Krsmanović 4, Beograd', '4–8 лет'],
      ['F-2512-18', 'Финдус и Рождество', '25.12.2026', '18:00', 80, 2500, 8000, 'KC Grad', '', 6750, 'Braće Krsmanović 4, Beograd', '4–8 лет'],
      ['K-2612-13', 'Почтальон для Клауса', '26.12.2026', '13:00', 80, 2500, 8000, 'KC Grad', '', 6750, 'Braće Krsmanović 4, Beograd', '7–12 лет'],
      ['K-2612-17', 'Почтальон для Клауса', '26.12.2026', '17:00', 80, 2500, 8000, 'KC Grad', '', 6750, 'Braće Krsmanović 4, Beograd', '7–12 лет'],
    ];
    shows.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
  }
}

/** Блокировка таблицы; если документной нет (редкий случай), берём общую блокировку скрипта. */
function tkLock_() {
  return LockService.getDocumentLock() || LockService.getScriptLock();
}

function tkSheet_(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) throw new Error('Нет листа «' + name + '». Запустите tkSetup.');
  return sh;
}

/** Все показы из листа «Показы» (как они видны в таблице). */
function tkShows_() {
  const sh = tkSheet_(TK.SHEET_SHOWS);
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, TK.SHOWS_HEADERS.length).getDisplayValues()
    .map(function (r) {
      return {
        code: String(r[TK_S.code]).trim(),
        title: String(r[TK_S.title]).trim(),
        date: String(r[TK_S.date]).trim(),
        time: String(r[TK_S.time]).trim(),
        cap: Number(String(r[TK_S.cap]).replace(/\s/g, '')) || 0,
        priceReg: Number(String(r[TK_S.priceReg]).replace(/[^\d]/g, '')) || 0,
        priceFam: Number(String(r[TK_S.priceFam]).replace(/[^\d]/g, '')) || 0,
        priceFam3: Number(String(r[TK_S.priceFam3] || '').replace(/[^\d]/g, '')) || 0,
        pricePair: Number(String(r[TK_S.pricePair] || '').replace(/[^\d]/g, '')) || 0,
        kind: tkKind_(r[TK_S.book]),
        book: ['buy', 'donate'].indexOf(tkKind_(r[TK_S.book])) >= 0, // места бронируем у себя
        closeH: tkHours_(r[TK_S.closeH]), // за сколько часов закрывать бронь; null — как обычно
        link: /^https:\/\//i.test(String(r[TK_S.link] || '').trim()) ? String(r[TK_S.link]).trim() : '',
        donated: Number(String(r[TK_S.donated] || '').replace(/[^\d]/g, '')) || 0,
        donatedSet: !!String(r[TK_S.donated] || '').trim(),
        contact: String(r[TK_S.contact] || '').trim(), // кому зритель пишет о выкупе; пусто — Анастасия
        tgTpl: String(r[TK_S.tgTpl] || '').trim(),
        closedAt: String(r[TK_S.closedAt] || '').trim(), // «Продажи закрыты»: дата, когда админ закрыл продажи и сверил деньги
        closedBy: String(r[TK_S.closedBy] || '').trim(),
        closed: !!String(r[TK_S.closedAt] || '').trim(),
        raw: { book: String(r[TK_S.book] || '').trim(), link: String(r[TK_S.link] || '').trim(), closeH: String(r[TK_S.closeH] || '').trim() }, // как вписано — для проверки показа
        venue: String(r[TK_S.venue]).trim(),
        addr: String(r[TK_S.addr] || '').trim(),
        age: String(r[TK_S.age] || '').trim(),
        tpl: String(r[TK_S.tpl]).trim(),
      };
    })
    .filter(function (s) { return s.code && s.title; });
}

/** «2», «1,5» → число часов; пусто или не число → null */
function tkHours_(v) {
  const s = String(v == null ? '' : v).trim().replace(',', '.');
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

function tkShow_(code) {
  const c = String(code || '').trim().toUpperCase();
  return tkShows_().filter(function (s) { return s.code.toUpperCase() === c; })[0] || null;
}

function tkShowLabel_(s) {
  if (!s) return '—';
  return s.title + ', ' + tkShortDate_(s.date) + ' в ' + s.time;
}

/** «12.12.2026» → «12.12» */
function tkShortDate_(d) {
  const m = String(d).match(/^(\d{1,2})\.(\d{1,2})/);
  return m ? ('0' + m[1]).slice(-2) + '.' + ('0' + m[2]).slice(-2) : String(d);
}

/** Дата показа как число ГГГГММДД (для сортировки и «сегодня»). 0 — если не распознана. */
function tkShowDay_(s) {
  const m = String(s.date).match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})/);
  if (!m) return 0;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return y * 10000 + Number(m[2]) * 100 + Number(m[1]);
}

function tkToday_() {
  return Number(Utilities.formatDate(new Date(), TK.TZ, 'yyyyMMdd'));
}

function tkNow_() {
  return Utilities.formatDate(new Date(), TK.TZ, 'dd.MM.yyyy HH:mm:ss');
}

function tkHm_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TK.TZ, 'HH:mm');
  const m = String(v || '').match(/(\d{1,2}:\d{2})/);
  return m ? m[1] : String(v || '');
}

/* ===================== Коды ===================== */

function tkRandomCode_() {
  const a = TK.ALPHABET;
  const bytes = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  let out = '';
  for (let i = 0; i < TK.CODE_LEN; i++) out += a[parseInt(bytes.substr(i * 2, 2), 16) % a.length];
  return out;
}

/** Текст из QR или введённый руками → код из 8 знаков, либо '' если не похоже на билет. */
function tkNormCode_(text) {
  let s = String(text || '').trim().toUpperCase();
  if (s.indexOf(TK.QR_PREFIX) === 0) s = s.slice(TK.QR_PREFIX.length);
  s = s.replace(/[\s\-–—]/g, '');
  return new RegExp('^[' + TK.ALPHABET + ']{' + TK.CODE_LEN + '}$').test(s) ? s : '';
}

/** «7KQ3M9PX» → «7KQ3-M9PX» */
function tkPretty_(code) {
  return code.slice(0, 4) + '-' + code.slice(4);
}

/* ===================== Команда и доступ ===================== */

function tkTeam_() {
  const sh = tkSheet_(TK.SHEET_TEAM);
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  const access = {};
  tkAccessRows_().forEach(function (a) { (access[a.id] = access[a.id] || {})[a.show] = a.role; });
  return sh.getRange(2, 1, n, TK.TEAM_HEADERS.length).getValues().map(function (r, i) {
    const id = String(r[0]);
    return {
      row: i + 2, id: id, name: String(r[1]), nick: String(r[2]), active: String(r[5]) !== 'нет',
      role: String(r[3]).trim() === TK.ROLES.admin ? TK.ROLES.admin : TK.ROLE_BY_SHOW, access: access[id] || {},
    };
  });
}

/** Назначения из листа «Билеты · доступ»: { id, name, role: 'staff'|'door', show: КОД или '*', by, at }. */
function tkAccessRows_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(TK.SHEET_ACCESS);
  const n = sh ? sh.getLastRow() - 1 : 0;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, TK.ACCESS_HEADERS.length).getValues().map(function (r) {
    const show = String(r[3]).trim();
    const role = String(r[2]).trim().toLowerCase();
    return {
      id: String(r[0]).trim(), name: String(r[1]), by: String(r[4]), at: r[5],
      role: role === TK.ROLES.staff ? 'staff' : /^контрол[её]р$/.test(role) ? 'door' : '',
      show: show.toLowerCase() === TK.ALL_SHOWS ? '*' : show.toUpperCase(),
    };
  }).filter(function (a) { return a.id && a.role && a.show; });
}

/**
 * Записать назначения человека (под блокировкой у вызывающего).
 * map: { 'КОД' | '*': 'staff' | 'door' } — полный новый набор, прежние строки человека заменяются.
 */
function tkSaveAccess_(m, map, by) {
  const sh = tkSheet_(TK.SHEET_ACCESS);
  const old = {};
  const rest = tkAccessRows_().filter(function (a) {
    if (a.id !== String(m.id)) return true;
    old[a.show + '|' + a.role] = a;
    return false;
  });
  const rows = rest.concat(Object.keys(map).map(function (show) {
    return old[show + '|' + map[show]] || { id: String(m.id), name: m.name, role: map[show], show: show, by: by, at: tkNow_() };
  })).map(function (a) { return [a.id, a.name, TK.ROLES[a.role], a.show === '*' ? TK.ALL_SHOWS : a.show, a.by, a.at]; });
  const last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, TK.ACCESS_HEADERS.length).clearContent();
  if (rows.length) sh.getRange(2, 1, rows.length, TK.ACCESS_HEADERS.length).setValues(rows);
}

/** Дата yyyymmdd, сдвинутая на n дней. */
function tkDayAdd_(ymd, n) {
  const d = new Date(Date.UTC(Math.floor(ymd / 10000), Math.floor(ymd / 100) % 100 - 1, ymd % 100 + n));
  return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
}

/**
 * Роль человека на показе: 'admin' | 'staff' | 'door' | '' (нет доступа).
 * Назначение на конкретный показ важнее назначения «на все». Через TK.KEEP_DAYS дней после показа доступ пропадает.
 */
function tkRoleAt_(m, show) {
  if (!m || !m.active) return '';
  if (tkIsAdmin_(m)) return 'admin';
  const s = show && typeof show === 'object' ? show : tkShow_(show);
  if (!s) return '';
  const day = tkShowDay_(s);
  if (day && day < tkDayAdd_(tkToday_(), -TK.KEEP_DAYS)) return '';
  const a = m.access || {};
  return a[s.code.toUpperCase()] || a['*'] || '';
}

/** Можно ли человеку действие на показе: scan (вход и продажа на входе), sell (предпродажа), gift, book (брони), issue (выпуск), money (все деньги показа). */
function tkCan_(m, what, show) {
  const role = tkRoleAt_(m, show);
  return role === 'admin' || role === 'staff' || (role === 'door' && what === 'scan');
}

/** Есть ли хоть один показ (или будущие), где человеку можно это действие, — для кнопок меню. */
function tkCanAny_(m, what) {
  if (tkIsAdmin_(m)) return true;
  const a = (m && m.access) || {};
  const okRole = function (role) { return role === 'staff' || what === 'scan'; };
  return Object.keys(a).some(function (k) { return okRole(a[k]) && (k === '*' || !!tkRoleAt_(m, k)); });
}

/** Показы, доступные человеку. */
function tkShowsOf_(m) {
  return tkShows_().filter(function (s) { return !!tkRoleAt_(m, s); });
}

/** Роль словами: «админ», «сотрудник», «контролёр», «сотрудник, контролёр». */
function tkRoleLabel_(m) {
  if (tkIsAdmin_(m)) return TK.ROLES.admin;
  const has = {};
  Object.keys(m.access || {}).forEach(function (k) { if (k === '*' || tkRoleAt_(m, k)) has[m.access[k]] = 1; });
  return ['staff', 'door'].filter(function (x) { return has[x]; }).map(function (x) { return TK.ROLES[x]; }).join(', ') || 'показы не назначены';
}

/** Назначения списком: «сотрудник — все показы и будущие; контролёр — Клаус, 26.12 в 15:00». Прошедшие старше недели не показываем. */
function tkAccessText_(m) {
  if (tkIsAdmin_(m)) return TK.ROLES.admin;
  const a = m.access || {};
  const out = ['staff', 'door'].map(function (role) {
    const list = tkShows_().filter(function (s) { return a[s.code.toUpperCase()] === role && tkRoleAt_(m, s); }).map(tkShowLabel_);
    if (a['*'] === role) list.unshift((Object.keys(a).some(function (k) { return k !== '*' && a[k] !== role; }) ? 'все остальные' : 'все') + ' показы, и будущие');
    return list.length ? TK.ROLES[role] + ' — ' + list.join('; ') : '';
  }).filter(Boolean);
  return out.join('\n   ') || 'показы не назначены';
}

function tkAdmins_() {
  return tkTeam_().filter(function (m) { return m.active && tkIsAdmin_(m); });
}

function tkMember_(chatId) {
  const id = String(chatId);
  return tkTeam_().filter(function (m) { return m.id === id && m.active; })[0] || null;
}

function tkIsAdmin_(m) {
  return !!m && m.role === TK.ROLES.admin;
}

/** Ссылка-приглашение. role: admin | staff | door; map — назначения { КОД | '*': роль } для staff и door. */
function tkCreateInvite_(role, by, map) {
  const token = tkRandomCode_() + tkRandomCode_();
  PropertiesService.getScriptProperties().setProperty(
    'TK_INV_' + token,
    JSON.stringify({ role: role, map: map || {}, exp: Date.now() + TK.INVITE_HOURS * 3600e3, by: String(by) })
  );
  return 'https://t.me/' + PropertiesService.getScriptProperties().getProperty('TK_BOT_USERNAME') + '?start=inv_' + token;
}

/** Принять приглашение. Возвращает участника или текст ошибки. */
function tkAcceptInvite_(token, from) {
  const props = PropertiesService.getScriptProperties();
  const lock = tkLock_();
  lock.waitLock(20000);
  try {
    const raw = props.getProperty('TK_INV_' + token);
    if (!raw) return 'Ссылка-приглашение не найдена или уже использована. Попросите новую.';
    const inv = JSON.parse(raw);
    props.deleteProperty('TK_INV_' + token);
    if (Date.now() > inv.exp) return 'Срок действия ссылки истёк. Попросите новую.';
    const sh = tkSheet_(TK.SHEET_TEAM);
    const name = [from.first_name, from.last_name].filter(Boolean).join(' ');
    const nick = from.username ? '@' + from.username : '';
    const existing = tkTeam_().filter(function (m) { return m.id === String(from.id); })[0];
    // повышать можно, понижать админа приглашением сотрудника — нет
    const admin = inv.role === 'admin' || (existing && existing.active && tkIsAdmin_(existing));
    const row = [String(from.id), name, nick, admin ? TK.ROLES.admin : TK.ROLE_BY_SHOW, tkNow_(), 'да'];
    if (existing) sh.getRange(existing.row, 1, 1, row.length).setValues([row]);
    else sh.appendRow(row);
    if (!admin) {
      // новое назначение добавляется к прежним; кого убирали из команды — начинает с чистого листа
      tkSaveAccess_({ id: String(from.id), name: name }, Object.assign({}, existing && existing.active ? existing.access : {}, inv.map || {}), 'приглашение');
    }
  } finally {
    lock.releaseLock();
  }
  return tkMember_(from.id);
}

/* ===================== Билеты: поиск, продажа, проход ===================== */

function tkFindTicket_(code) {
  const sh = tkSheet_(TK.SHEET_TICKETS);
  const last = sh.getLastRow();
  if (last < 2) return null;
  const cell = sh.getRange(2, 1, last - 1, 1).createTextFinder(code).matchEntireCell(true).findNext();
  if (!cell) return null;
  const row = cell.getRow();
  const v = sh.getRange(row, 1, 1, TK.TICKETS_HEADERS.length).getValues()[0];
  return {
    row: row,
    code: String(v[TK_T.code]),
    show: String(v[TK_T.show]),
    type: String(v[TK_T.type]),
    batch: String(v[TK_T.batch]),
    price: Number(v[TK_T.price]) || 0,
    status: String(v[TK_T.status]),
    sold: v[TK_T.sold],
    soldBy: String(v[TK_T.soldBy]),
    inAt: v[TK_T.inAt],
    inBy: String(v[TK_T.inBy]),
    gift: String(v[TK_T.gift]).trim() === 'да',
  };
}

function tkPersons_(typeLabel) {
  const s = String(typeLabel);
  const m = s.match(/на (\d+)/);
  if (m) return Number(m[1]);
  return s.indexOf('семейный') === 0 ? 4 : 1;
}

/** Сводка по показу: проданные и прошедшие места, сумма. */
function tkStats_(showCode) {
  const sh = tkSheet_(TK.SHEET_TICKETS);
  const last = sh.getLastRow();
  const st = { created: 0, byType: {}, soldTickets: 0, soldPersons: 0, giftTickets: 0, giftPersons: 0, donateTickets: 0, donatePersons: 0, inPersons: 0, cash: 0, doorCash: 0, bySeller: {}, byGiver: {} };
  if (last < 2) return st;
  const c = String(showCode).toUpperCase();
  sh.getRange(2, 1, last - 1, TK.TICKETS_HEADERS.length).getValues().forEach(function (r) {
    if (String(r[TK_T.show]).toUpperCase() !== c) return;
    const status = String(r[TK_T.status]);
    if (status === TK.STATUS.VOID) return;
    st.created++;
    if (status === TK.STATUS.SOLD || status === TK.STATUS.IN) {
      const p = tkPersons_(r[TK_T.type]);
      const who = String(r[TK_T.soldBy]) || '—';
      if (String(r[TK_T.gift]).trim() === 'да') {
        // подарок: место занято, денег нет
        st.giftTickets++;
        st.giftPersons += p;
        st.byGiver[who] = (st.byGiver[who] || 0) + 1;
      } else if (tkIsDonate_(r[TK_T.type])) {
        // запись за донат: место занято, цены у билета нет; сумму донатов вписывают в «Показы» при закрытии
        st.donateTickets++;
        st.donatePersons += p;
        st.soldTickets++;
        st.soldPersons += p;
      } else {
        const price = Number(r[TK_T.price]) || 0;
        st.soldTickets++;
        st.soldPersons += p;
        st.byType[r[TK_T.type]] = (st.byType[r[TK_T.type]] || 0) + 1;
        st.cash += price;
        if (status === TK.STATUS.IN && tkSameTime_(r[TK_T.sold], r[TK_T.inAt])) st.doorCash += price;
        st.bySeller[who] = (st.bySeller[who] || 0) + price;
      }
      if (status === TK.STATUS.IN) st.inPersons += p;
    }
  });
  return st;
}

/** Продан на входе: «Продан» и «Прошёл» записаны одним действием, время совпадает. */
function tkSameTime_(a, b) {
  return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
}

function tkLog_(member, mode, code, show, result, details) {
  tkSheet_(TK.SHEET_LOG).appendRow([new Date(), String(member.id), member.name, mode, code, show, result, details || '']);
}

/** Сколько мест на показ ещё можно продать с учётом броней; Infinity — «Мест» у показа не указано. */
function tkSeatsLeft_(show) {
  if (!show || !show.cap) return Infinity;
  const st = tkStats_(show.code);
  const held = typeof rbHeld_ === 'function' ? rbHeld_(rbBookings_())[show.code.toUpperCase()] || 0 : 0;
  return show.cap - st.soldPersons - st.giftPersons - held;
}

/**
 * Обработка одного скана. mode: 'sell' | 'gift' | 'check' | 'door' | 'doorgift'. 'gift' — отдать билет бесплатно,
 * 'door' — продать на входе и сразу пропустить, 'doorgift' — подарить на входе и сразу пропустить. showCode — выбранный показ (для контроля).
 * Возвращает { level: 'ok'|'warn'|'err', title, sub, ticket?, stats? }.
 */
function tkScan_(member, mode, showCode, rawText) {
  const code = tkNormCode_(rawText);
  if (!code) {
    tkLog_(member, mode, String(rawText).slice(0, 40), '', 'не билет', '');
    return { level: 'err', title: 'Это не наш билет', sub: 'Код не похож на билет MYXA.' };
  }
  const lock = tkLock_();
  if (!lock.tryLock(15000)) return { level: 'err', title: 'Таблица занята', sub: 'Попробуйте ещё раз через пару секунд.' };
  try {
    const t = tkFindTicket_(code);
    if (!t) {
      tkLog_(member, mode, code, '', 'нет в системе', '');
      return { level: 'err', title: 'Билета нет в системе', sub: tkPretty_(code) + ' — такой код не выпускался.' };
    }
    const show = tkShow_(t.show);
    const info = { code: tkPretty_(t.code), show: tkShowLabel_(show) || t.show, type: t.type, persons: tkPersons_(t.type) };
    const sh = tkSheet_(TK.SHEET_TICKETS);

    // права: показ должен быть своим, а предпродажа и подарки — не для контролёра
    if (!tkCan_(member, 'scan', show || t.show)) {
      tkLog_(member, mode, code, t.show, 'нет доступа', '');
      return { level: 'err', title: 'Это не ваш показ', sub: info.show + '. Доступ назначает администратор.' };
    }
    if ((mode === 'sell' && !tkCan_(member, 'sell', show)) || (/gift/.test(mode) && !tkCan_(member, 'gift', show))) {
      tkLog_(member, mode, code, t.show, 'нет прав', '');
      return { level: 'err', title: mode === 'sell' ? 'Продажа только на входе' : 'Дарить билеты нельзя', sub: 'Вы контролёр на этом показе. Режим «Продажа на входе».', ticket: info };
    }

    if (t.status === TK.STATUS.VOID) {
      tkLog_(member, mode, code, t.show, 'аннулирован', '');
      return { level: 'err', title: 'Билет аннулирован', sub: info.code + ' · ' + info.show, ticket: info };
    }

    // продажа на входе: один скан — продан за наличные и сразу прошёл
    if (mode === 'door' || mode === 'doorgift') {
      if (!showCode) return { level: 'warn', title: 'Выберите показ', sub: 'Сверху выберите показ, на который пускаете.' };
      if (String(showCode).toUpperCase() !== t.show.toUpperCase()) {
        tkLog_(member, mode, code, t.show, 'другой показ', 'выбран ' + showCode);
        return { level: 'err', title: 'Билет на другой показ', sub: info.show, ticket: info };
      }
      if (t.status === TK.STATUS.IN) {
        tkLog_(member, mode, code, t.show, 'повтор', '');
        return {
          level: 'err', title: 'Уже прошёл',
          sub: 'В ' + tkHm_(t.inAt) + ', пропустил(а) ' + (t.inBy || '—') + '.',
          ticket: info, stats: tkStatsBrief_(t.show, show, member),
        };
      }
      const now = new Date();
      const fam = tkGroup_(info) ? ' · ' + tkGroup_(info) : '';
      const donate = tkIsDonate_(t.type);
      if (t.status === TK.STATUS.NEW && show && show.closed) {
        tkLog_(member, mode, code, t.show, 'продажи закрыты', '');
        return { level: 'err', title: 'Продажи закрыты', sub: info.show + ' — продавать на этот показ нельзя.', ticket: info };
      }
      if (t.status === TK.STATUS.NEW) {
        const full = tkSeatsCheck_(member, show, info, mode);
        if (full.stop) return full.stop;
        const gift = mode === 'doorgift';
        sh.getRange(t.row, TK_T.status + 1).setValue(TK.STATUS.IN);
        sh.getRange(t.row, TK_T.sold + 1, 1, 4).setValues([[now, member.name, now, member.name]]);
        if (gift) sh.getRange(t.row, TK_T.gift + 1).setValue('да');
        tkLog_(member, mode, code, t.show, gift ? 'подарен и прошёл' : 'продан и прошёл', (gift ? 'бесплатно' : t.price + ' дин.') + ', ' + info.persons + ' чел.');
        return {
          level: 'ok', title: (gift ? '🎁 Подарен' : 'Продан · ' + tkMoney_(t.price) + ' дин.') + ' · проходите',
          sub: info.show + fam + full.note, ticket: info, stats: tkStatsBrief_(t.show, show, member),
        };
      }
      // продан или подарен заранее — просто пропускаем
      sh.getRange(t.row, TK_T.status + 1).setValue(TK.STATUS.IN);
      sh.getRange(t.row, TK_T.inAt + 1, 1, 2).setValues([[now, member.name]]);
      tkLog_(member, mode, code, t.show, 'прошёл', info.persons + ' чел.');
      return {
        level: 'ok', title: 'Проходите' + fam,
        sub: (t.gift ? '🎁 подарок' : donate ? 'Вход за донат' : 'Уже был продан, денег не берите') + ' · ' + info.show,
        ticket: info, stats: tkStatsBrief_(t.show, show, member),
      };
    }

    if (mode === 'sell' || mode === 'gift') {
      if (t.status === TK.STATUS.SOLD || t.status === TK.STATUS.IN) {
        tkLog_(member, mode, code, t.show, t.gift ? 'уже подарен' : 'уже продан', '');
        if (tkIsDonate_(t.type)) {
          return {
            level: 'warn', title: 'Это запись за донат', sub: 'Продавать не нужно. На входе — режим «Контроль».' + (t.status === TK.STATUS.IN ? ' Уже прошёл на вход.' : ''),
            ticket: info, stats: tkStatsBrief_(t.show, show, member),
          };
        }
        return {
          level: 'warn', title: t.gift ? 'Уже подарен' : 'Уже продан',
          sub: (t.gift ? 'Подарил(а) ' : 'Продал(а) ') + (t.soldBy || '—') + ' в ' + tkHm_(t.sold) + (t.status === TK.STATUS.IN ? '. Уже прошёл на вход.' : '.'),
          ticket: info, stats: tkStatsBrief_(t.show, show, member),
        };
      }
      if (show && show.closed) {
        tkLog_(member, mode, code, t.show, 'продажи закрыты', '');
        return { level: 'err', title: 'Продажи закрыты', sub: info.show + ' — продавать и дарить на этот показ нельзя.', ticket: info };
      }
      const full = tkSeatsCheck_(member, show, info, mode);
      if (full.stop) return full.stop;
      const gift = mode === 'gift';
      sh.getRange(t.row, TK_T.status + 1).setValue(TK.STATUS.SOLD);
      sh.getRange(t.row, TK_T.sold + 1, 1, 2).setValues([[new Date(), member.name]]);
      if (gift) sh.getRange(t.row, TK_T.gift + 1).setValue('да');
      tkLog_(member, mode, code, t.show, gift ? 'подарен' : 'продан', gift ? 'бесплатно' : t.price + ' дин.');
      return {
        level: 'ok', title: gift ? '🎁 Подарен · бесплатно' : 'Продан · ' + tkMoney_(t.price) + ' дин.',
        sub: info.show + ' · ' + t.type + full.note, ticket: info, stats: tkStatsBrief_(t.show, show, member),
      };
    }

    // контроль
    if (showCode && String(showCode).toUpperCase() !== t.show.toUpperCase()) {
      tkLog_(member, mode, code, t.show, 'другой показ', 'выбран ' + showCode);
      return { level: 'err', title: 'Билет на другой показ', sub: info.show, ticket: info };
    }
    if (t.status === TK.STATUS.NEW) {
      tkLog_(member, mode, code, t.show, 'не продан', '');
      return { level: 'err', title: 'Билет не продан', sub: 'Продать и сразу пропустить — режим «Продажа на входе».', ticket: info };
    }
    if (t.status === TK.STATUS.IN) {
      tkLog_(member, mode, code, t.show, 'повтор', '');
      return {
        level: 'err', title: 'Уже прошёл',
        sub: 'В ' + tkHm_(t.inAt) + ', пропустил(а) ' + (t.inBy || '—') + '.',
        ticket: info, stats: tkStatsBrief_(t.show, show, member),
      };
    }
    sh.getRange(t.row, TK_T.status + 1).setValue(TK.STATUS.IN);
    sh.getRange(t.row, TK_T.inAt + 1, 1, 2).setValues([[new Date(), member.name]]);
    tkLog_(member, mode, code, t.show, 'прошёл', info.persons + ' чел.');
    return {
      level: 'ok', title: 'Проходите' + (tkGroup_(info) ? ' · ' + tkGroup_(info) : ''),
      sub: info.show + (t.gift ? ' · 🎁 подарок' : ''), ticket: info, stats: tkStatsBrief_(t.show, show, member),
    };
  } finally {
    lock.releaseLock();
  }
}

/** Виды билетов, которые можно продать на входе кнопкой: у которых в «Показах» есть цена. Продажи закрыты — ни одного. */
function tkDoorTypes_(show) {
  if (show.closed) return [];
  return Object.keys(TK_TYPES).filter(function (k) { return show[TK_TYPES[k].price] > 0; })
    .map(function (k) { return { key: k, persons: TK_TYPES[k].persons, price: show[TK_TYPES[k].price] }; });
}

/**
 * Продажа на входе без бумажного билета: строка в «Билетах» появляется сразу проданной (или подаренной) и прошедшей.
 * req: { show, type, gift, rid }. rid — номер нажатия: повтор после обрыва связи не запишет билет второй раз.
 */
function tkDoorSale_(member, req) {
  const type = Object.prototype.hasOwnProperty.call(TK_TYPES, req.type) ? TK_TYPES[req.type] : null;
  const gift = req.gift === true;
  const rid = String(req.rid || '').replace(/[^\w-]/g, '').slice(0, 40);
  const lock = tkLock_();
  if (!lock.tryLock(15000)) return { level: 'err', title: 'Таблица занята', sub: 'Попробуйте ещё раз через пару секунд.' };
  try {
    const cache = CacheService.getScriptCache();
    const ck = 'tk_door_' + member.id + '_' + rid;
    const done = rid ? cache.get(ck) : null;
    if (done) return JSON.parse(done);
    const show = tkShow_(req.show);
    if (!show) return { level: 'warn', title: 'Выберите показ', sub: 'Сверху выберите показ, на который пускаете.' };
    const label = tkShowLabel_(show);
    if (!tkCan_(member, 'scan', show)) return { level: 'err', title: 'Это не ваш показ', sub: label + '. Доступ назначает администратор.' };
    if (gift && !tkCan_(member, 'gift', show)) return { level: 'err', title: 'Дарить билеты нельзя', sub: 'Вы контролёр на этом показе.' };
    if (show.closed) return { level: 'err', title: 'Продажи закрыты', sub: label + ' — продавать на этот показ нельзя.' };
    const price = type ? show[type.price] : 0;
    if (!(price > 0)) return { level: 'err', title: 'Нет такого билета', sub: 'В «Показах» у него нет цены. Откройте сканер заново.' };
    let code = tkRandomCode_();
    while (tkFindTicket_(code)) code = tkRandomCode_();
    const info = { code: tkPretty_(code), show: label, type: type.label, persons: type.persons };
    const full = tkSeatsCheck_(member, show, info, 'door');
    if (full.stop) { delete full.stop.ticket; return full.stop; }
    const note = full.note;
    const now = new Date();
    const sh = tkSheet_(TK.SHEET_TICKETS);
    const row = [code, show.code, type.label, price, TK.STATUS.IN, TK.DOOR_BATCH, now, now, member.name, now, member.name, gift ? 'да' : ''];
    sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setValues([row]);
    tkLog_(member, 'door', code, show.code, gift ? 'подарен и прошёл' : 'продан и прошёл',
      (gift ? 'бесплатно' : price + ' дин.') + ', ' + type.persons + ' чел., без бумажного билета');
    const res = {
      level: 'ok', title: (gift ? '🎁 Подарен' : 'Продан · ' + tkMoney_(price) + ' дин.') + ' · проходите',
      sub: label + ' · ' + type.persons + ' чел.' + note, ticket: info, stats: tkStatsBrief_(show.code, show, member),
    };
    if (rid) cache.put(ck, JSON.stringify(res), 3600);
    return res;
  } finally {
    lock.releaseLock();
  }
}

/** Хватает ли мест на этот билет. Возвращает { stop } — отказ, или { note } — приписку для админа, который продаёт сверх мест. */
function tkSeatsCheck_(member, show, info, mode) {
  const left = tkSeatsLeft_(show);
  if (left >= info.persons) return { note: '' };
  const text = left > 0 ? 'свободно ' + left + ', а билет на ' + info.persons : 'все ' + show.cap + ' заняты';
  if (tkIsAdmin_(member)) return { note: ' · ⚠️ сверх мест: ' + text };
  tkLog_(member, mode, info.code.replace('-', ''), show.code, 'мест нет', text);
  return { stop: { level: 'err', title: 'Мест не хватает', sub: 'На показ ' + info.show + ' ' + text + '. Решает администратор.', ticket: info } };
}

function tkStatsBrief_(showCode, show, member) {
  const st = tkStats_(showCode);
  const own = !!member && !tkCan_(member, 'money', show || showCode); // контролёр видит только свои наличные
  // soldPersons — все занятые места (проданные и подаренные), giftPersons — из них подаренные
  return {
    soldPersons: st.soldPersons + st.giftPersons, giftPersons: st.giftPersons, inPersons: st.inPersons, cap: show ? show.cap : 0,
    cash: own ? st.bySeller[member.name] || 0 : st.cash, doorCash: own ? undefined : st.doorCash, own: own,
  };
}

/** Отменить своё последнее действие (продажу или проход) за последние TK.UNDO_MINUTES минут. */
function tkUndo_(member) {
  const lock = tkLock_();
  if (!lock.tryLock(15000)) return { level: 'err', title: 'Таблица занята', sub: 'Попробуйте ещё раз.' };
  try {
    const log = tkSheet_(TK.SHEET_LOG);
    const last = log.getLastRow();
    if (last < 2) return { level: 'warn', title: 'Нечего отменять', sub: '' };
    const from = Math.max(2, last - 300);
    const rows = log.getRange(from, 1, last - from + 1, TK.LOG_HEADERS.length).getValues();
    const limit = Date.now() - TK.UNDO_MINUTES * 60e3;
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i];
      if (String(r[1]) !== String(member.id)) continue;
      if (String(r[3]) === 'бронь') continue; // билеты по брони сканером не отменяются — только кнопками под бронью
      const when = r[0] instanceof Date ? r[0].getTime() : 0;
      if (when < limit) break;
      const result = String(r[6]);
      if (result === 'отменено') break; // последнее действие уже отменено
      if (/^бронь/.test(result) && typeof rbDoorUndo_ === 'function') { // бронь из списка на входе
        const res = rbDoorUndo_(member, String(r[4]), result, String(r[7] || ''));
        if (res.level === 'ok') {
          log.getRange(from + i, 8).setValue(String(r[7] || '') + ' (отменено)');
          tkLog_(member, 'отмена', String(r[4]), String(r[5]), 'отменено', result);
        }
        return res;
      }
      if (['продан', 'подарен', 'прошёл', 'продан и прошёл', 'подарен и прошёл'].indexOf(result) < 0) continue;
      const t = tkFindTicket_(String(r[4]));
      if (!t) break;
      const sh = tkSheet_(TK.SHEET_TICKETS);
      if (/ и прошёл$/.test(result) && t.status === TK.STATUS.IN) {
        if (t.batch === TK.DOOR_BATCH) {
          sh.getRange(t.row, TK_T.status + 1).setValue(TK.STATUS.VOID); // бумажного билета нет — продавать снова нечего
        } else {
          sh.getRange(t.row, TK_T.status + 1).setValue(TK.STATUS.NEW);
          sh.getRange(t.row, TK_T.sold + 1, 1, 5).setValues([['', '', '', '', '']]);
        }
      } else if (result === 'прошёл' && t.status === TK.STATUS.IN) {
        sh.getRange(t.row, TK_T.status + 1).setValue(TK.STATUS.SOLD);
        sh.getRange(t.row, TK_T.inAt + 1, 1, 2).setValues([['', '']]);
      } else if ((result === 'продан' || result === 'подарен') && t.status === TK.STATUS.SOLD) {
        sh.getRange(t.row, TK_T.status + 1).setValue(TK.STATUS.NEW);
        sh.getRange(t.row, TK_T.sold + 1, 1, 2).setValues([['', '']]);
        sh.getRange(t.row, TK_T.gift + 1).setValue('');
      } else {
        return { level: 'warn', title: 'Не получилось отменить', sub: 'Билет уже изменился после вашего действия.' };
      }
      log.getRange(from + i, 8).setValue(String(r[7] || '') + ' (отменено)');
      tkLog_(member, 'отмена', t.code, t.show, 'отменено', result);
      return {
        level: 'ok', title: result === 'продан' ? 'Продажа отменена' : result === 'подарен' ? 'Подарок отменён'
          : result === 'продан и прошёл' ? 'Продажа и проход отменены' : result === 'подарен и прошёл' ? 'Подарок и проход отменены' : 'Проход отменён',
        sub: tkPretty_(t.code) + ' · ' + tkShowLabel_(tkShow_(t.show)),
      };
    }
    return { level: 'warn', title: 'Нечего отменять', sub: 'Отменить можно своё действие за последние ' + TK.UNDO_MINUTES + ' минут.' };
  } finally {
    lock.releaseLock();
  }
}

/* ===================== API для страницы сканера ===================== */

function tkJson_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function tkApi_(e) {
  let req;
  try {
    req = JSON.parse((e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return tkJson_({ ok: false, error: 'bad_request' });
  }
  const user = tkVerifyInitData_(req.initData);
  if (!user) return tkJson_({ ok: false, error: 'auth', message: 'Откройте сканер кнопкой в служебном боте.' });
  const member = tkMember_(user.id);
  if (!member) return tkJson_({ ok: false, error: 'forbidden', message: 'У вас нет доступа. Попросите приглашение у администратора.' });
  try {
    switch (req.action) {
      case 'init':
        return tkJson_({ ok: true, me: { name: member.name, role: tkRoleLabel_(member) }, shows: tkApiShows_(member, 1), today: tkToday_() });
      case 'scan':
        return tkJson_({ ok: true, result: tkScan_(member, ['check', 'gift', 'door', 'doorgift'].indexOf(req.mode) >= 0 ? req.mode : 'sell',req.show || '', req.code) });
      case 'door_sale':
        return tkJson_({ ok: true, result: tkDoorSale_(member, req) });
      case 'door_booking': {
        const res = rbDoorBooking_(member, req);
        const show = tkShow_(req.show);
        const mine = show && tkCan_(member, 'scan', show);
        return tkJson_({ ok: true, result: res, stats: mine ? tkStatsBrief_(show.code, show, member) : null, list: mine ? rbDoorList_(member, show) : null });
      }
      case 'undo':
        return tkJson_({ ok: true, result: tkUndo_(member) });
      case 'stats': { // list — вместе с бронями показа («Бронь.gs»)
        const show = tkShow_(req.show);
        const mine = show && tkCan_(member, 'scan', show);
        return tkJson_({
          ok: true, stats: mine ? tkStatsBrief_(show.code, show, member) : null,
          list: mine && req.list && typeof rbDoorList_ === 'function' ? rbDoorList_(member, show) : null,
        });
      }
      default:
        return tkJson_({ ok: false, error: 'unknown_action' });
    }
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    return tkJson_({ ok: false, error: 'server', message: String(err && err.message ? err.message : err) });
  }
}

/** Показы человека по порядку; back — сколько прошедших дней показывать. */
function tkApiShows_(member, back) {
  const from = tkDayAdd_(tkToday_(), -(back === undefined ? 1 : back));
  return tkShowsOf_(member)
    .map(function (s) {
      return {
        code: s.code, label: tkShowLabel_(s) + (s.closed ? ' · 🔒' : ''), day: tkShowDay_(s), cap: s.cap, closed: s.closed,
        role: tkRoleAt_(member, s), sell: tkCan_(member, 'sell', s), gift: tkCan_(member, 'gift', s),
        types: tkDoorTypes_(s),
      };
    })
    .filter(function (s) { return !s.day || s.day >= from; })
    .sort(function (a, b) { return a.day - b.day || (a.label < b.label ? -1 : 1); });
}

/** Проверка подписи Telegram Mini App. Возвращает пользователя или null. */
function tkVerifyInitData_(initData, tokenProp) {
  if (!initData || typeof initData !== 'string') return null;
  const token = PropertiesService.getScriptProperties().getProperty(tokenProp || 'TK_BOT_TOKEN');
  if (!token) return null;
  const pairs = {};
  initData.split('&').forEach(function (part) {
    const i = part.indexOf('=');
    if (i < 0) return;
    pairs[decodeURIComponent(part.slice(0, i))] = decodeURIComponent(part.slice(i + 1).replace(/\+/g, '%20'));
  });
  const hash = pairs.hash;
  if (!hash) return null;
  delete pairs.hash;
  const dcs = Object.keys(pairs).sort().map(function (k) { return k + '=' + pairs[k]; }).join('\n');
  const secret = Utilities.computeHmacSha256Signature(Utilities.newBlob(token).getBytes(), Utilities.newBlob('WebAppData').getBytes());
  const sig = Utilities.computeHmacSha256Signature(Utilities.newBlob(dcs).getBytes(), secret);
  const hex = sig.map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
  if (hex !== String(hash).toLowerCase()) return null;
  const authDate = Number(pairs.auth_date || 0);
  if (!authDate || Date.now() / 1000 - authDate > TK.INITDATA_MAX_AGE_H * 3600) return null;
  try {
    const u = JSON.parse(pairs.user || 'null');
    return u && u.id ? u : null;
  } catch (err) {
    return null;
  }
}

function tkScannerUrl_() {
  const props = PropertiesService.getScriptProperties();
  const base = String(props.getProperty('TK_SCANNER_URL') || '').trim();
  const webapp = String(props.getProperty('WEBAPP_URL') || '').trim();
  if (!base || !webapp) return '';
  return base + (base.indexOf('?') < 0 ? '?' : '&') + 'api=' + encodeURIComponent(webapp + '?tk=api');
}

/* ===================== Телеграм ===================== */

function tkTg_(method, payload) {
  const token = PropertiesService.getScriptProperties().getProperty('TK_BOT_TOKEN');
  const res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(payload), muteHttpExceptions: true,
  });
  try {
    return JSON.parse(res.getContentText());
  } catch (err) {
    return { ok: false, description: res.getContentText() };
  }
}

function tkSend_(chatId, html, keyboard) {
  const p = { chat_id: chatId, text: html, parse_mode: 'HTML', disable_web_page_preview: true };
  if (keyboard) p.reply_markup = keyboard;
  return tkTg_('sendMessage', p);
}

function tkEdit_(chatId, messageId, html, keyboard) {
  const p = { chat_id: chatId, message_id: messageId, text: html, parse_mode: 'HTML', disable_web_page_preview: true };
  if (keyboard) p.reply_markup = keyboard;
  return tkTg_('editMessageText', p);
}

function tkSendDocument_(chatId, blob, caption) {
  const token = PropertiesService.getScriptProperties().getProperty('TK_BOT_TOKEN');
  const res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/sendDocument', {
    method: 'post', payload: { chat_id: String(chatId), caption: caption || '', parse_mode: 'HTML', document: blob }, muteHttpExceptions: true,
  });
  return JSON.parse(res.getContentText());
}

function tkEsc_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function tkMoney_(n) {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

// Кнопки внизу экрана (обычная клавиатура Телеграма): текст кнопки → команда
const TK_MENU = {
  '📷 Сканер': 'scan', // кнопки больше нет (есть синяя у поля ввода), но у кого-то на экране ещё прежние кнопки
  '📋 Показы': 'shows', '❓ Помощь': 'help',
  '🖨 Выпустить': 'new', '🧪 Образец': 'preview', '📊 Отчёт': 'report',
  '🚫 Аннулировать': 'void', '👥 Команда': 'team', '➕ Пригласить': 'invite',
  '🎫 Брони': 'bron',
};

function tkMenuKeyboard_(member) {
  const book = tkCanAny_(member, 'book');
  const issue = tkCanAny_(member, 'issue');
  const rows = tkIsAdmin_(member)
    ? [['📋 Показы', '🎫 Брони'], ['🖨 Выпустить', '🧪 Образец'], ['📊 Отчёт', '🚫 Аннулировать'], ['👥 Команда', '➕ Пригласить', '❓ Помощь']]
    : [['📋 Показы'].concat(book ? ['🎫 Брони'] : []), (issue ? ['🖨 Выпустить'] : []).concat(['📊 Отчёт', '❓ Помощь'])];
  return {
    keyboard: rows.map(function (r) { return r.map(function (t) { return { text: t }; }); }),
    resize_keyboard: true, is_persistent: true,
  };
}

function tkScanKeyboard_() {
  const url = tkScannerUrl_();
  return url ? { inline_keyboard: [[{ text: '📷 Открыть сканер', web_app: { url: url } }]] } : null;
}

/* ===================== Бот: сообщения и кнопки ===================== */

function tkHandleUpdate_(update) {
  if (update.callback_query) return tkHandleCallback_(update.callback_query);
  const m = update.message;
  if (!m || !m.chat || m.chat.type !== 'private') return;
  const chatId = m.chat.id;
  const text = String(m.text || '').trim();

  // приглашение
  const inv = text.match(/^\/start\s+inv_([A-Z2-9]+)$/);
  if (inv) {
    const res = tkAcceptInvite_(inv[1], m.from);
    if (typeof res === 'string') return tkSend_(chatId, '⚠️ ' + res);
    return tkSend_(chatId,
      '👋 ' + tkEsc_(res.name) + ', вы в команде билетов Studio MYXA.\n<b>Ваш доступ:</b> ' + tkEsc_(tkAccessText_(res)) + '.\n\n' + tkHelpText_(res),
      tkMenuKeyboard_(res));
  }

  const member = tkMember_(chatId);
  if (!member) {
    return tkSend_(chatId, 'Это служебный бот билетов Studio MYXA. Доступ — по приглашению администратора.', { remove_keyboard: true });
  }

  const button = TK_MENU[text];
  const cmd = button || (text.match(/^\/(\w+)/) || [])[1];

  // ожидаем число билетов или код для аннулирования
  const state = tkState_(chatId);
  if (state && !cmd) {
    if (state.await === 'count' && /^\d{1,3}$/.test(text)) {
      tkClearState_(chatId);
      return tkStartBatch_(chatId, member, state.show, state.type, Number(text), false);
    }
    if (state.await === 'donated' && tkIsAdmin_(member)) {
      const raw = text.replace(/[\s.]|дин.*$/gi, '');
      if (!/^\d{1,8}$/.test(raw)) return tkSend_(chatId, 'Напишите сумму числом, например <code>12500</code>.');
      const dshow = tkShow_(state.show);
      tkClearState_(chatId);
      if (!dshow || !tkSetDonated_(dshow, Number(raw))) return tkSend_(chatId, 'Показ ' + tkEsc_(state.show) + ' не найден в «Показах».');
      tkLog_(member, 'донаты', '', dshow.code, 'сумма записана', raw + ' дин.');
      return tkSend_(chatId, '💛 Записал: ' + tkEsc_(tkShowLabel_(dshow)) + ' — донатов ' + tkMoney_(Number(raw)) + ' дин.');
    }
    if (state.await === 'void' && tkIsAdmin_(member)) {
      const vcode = tkNormCode_(text);
      if (!vcode) return tkSend_(chatId, 'Не похоже на код билета. Пришлите код, например <code>7KQ3-M9PX</code>.');
      tkClearState_(chatId);
      return tkVoid_(chatId, member, vcode);
    }
  }
  if (cmd && state) tkClearState_(chatId);

  switch (cmd) {
    case 'start':
    case 'help':
      return tkSend_(chatId, tkHelpText_(member), tkMenuKeyboard_(member));
    case 'scan': {
      const kb = tkScanKeyboard_();
      return tkSend_(chatId, kb ? 'Сканер билетов:' : '⚠️ Страница сканера ещё не подключена (TK_SCANNER_URL).', kb);
    }
    case 'version':
      return tkSend_(chatId, tkIsAdmin_(member) ? tkVersionText_() : 'Это для администратора.');
    case 'shows':
      return tkSend_(chatId, tkShowsText_(member), tkIsAdmin_(member) ? { inline_keyboard: [[{ text: '✅ Проверить показ', callback_data: 'chk' }, { text: '➕ Новый показ', callback_data: 'chkadd' }]] } : null);
    case 'check':
      if (!tkIsAdmin_(member)) return tkSend_(chatId, 'Проверяют показы администраторы.');
      return tkSendCheckList_(chatId);
    case 'report':
      if (!tkIsAdmin_(member)) return tkSend_(chatId, tkMyReportText_(member), tkMenuKeyboard_(member));
      return tkSend_(chatId, tkReportText_(), tkReportKeyboard_());
    case 'bron': {
      if (!tkCanAny_(member, 'book')) return tkSend_(chatId, 'На ваших показах брони ведут другие.');
      const list = rbPickView_(member, false);
      return tkSend_(chatId, list.text, list.kb);
    }
    case 'new':
    case 'preview':
      if (!tkCanAny_(member, 'issue')) return tkSend_(chatId, 'Выпускать билеты могут администраторы и сотрудники показа.');
      return tkAskShow_(chatId, cmd === 'new' ? 'n' : 'p', member);
    case 'invite':
      if (!tkIsAdmin_(member)) return tkSend_(chatId, 'Приглашать могут администраторы.');
      return tkSend_(chatId, 'Кого пригласить?', {
        inline_keyboard: [
          [{ text: '🎟 Сотрудника — продажи, брони, вход', callback_data: 'inv|staff' }],
          [{ text: '🚪 Контролёра — вход и продажа на входе', callback_data: 'inv|door' }],
          [{ text: '🔑 Администратора — всё', callback_data: 'inv|admin' }],
        ],
      });
    case 'team':
      if (!tkIsAdmin_(member)) return tkSend_(chatId, 'Список команды доступен администраторам.');
      return tkSendTeam_(chatId);
    case 'void': {
      if (!tkIsAdmin_(member)) return tkSend_(chatId, 'Аннулировать билеты могут администраторы.');
      const code = button ? '' : tkNormCode_(text.replace(/^\/void\s*/, ''));
      if (!code) {
        tkSetState_(chatId, { await: 'void' });
        return tkSend_(chatId, '🚫 Пришлите код билета, который нужно аннулировать (например <code>7KQ3-M9PX</code>).');
      }
      return tkVoid_(chatId, member, code);
    }
    default:
      return tkSend_(chatId, tkHelpText_(member), tkMenuKeyboard_(member));
  }
}

/** Какой код сейчас опубликован: метка каждого файла. Нет метки — в проекте лежит прежний файл. */
function tkVersionText_() {
  const none = 'без метки: в проекте прежний файл';
  const files = [
    ['Билеты', TK_BUILD],
    ['Бронь', typeof RB_BUILD === 'undefined' ? none : RB_BUILD],
    ['Бот', typeof BOT_BUILD === 'undefined' ? none : BOT_BUILD],
  ];
  const nums = files.map(function (f) { return (f[1].match(/^версия (\d+)/) || [])[1]; }).filter(String);
  const mixed = nums.some(function (n) { return n && n !== nums[0]; });
  return '<b>Опубликованный код</b>\n' + files.map(function (f) { return f[0] + ' — ' + f[1]; }).join('\n') +
    (mixed ? '\n⚠️ Файлы от разных версий: проверьте, что вставили.' : '');
}

function tkHelpText_(m) {
  const admin = tkIsAdmin_(m);
  if (!admin && !tkCanAny_(m, 'scan')) return 'Показы вам пока не назначены. Когда администратор назначит, я напишу сюда.';
  const sell = tkCanAny_(m, 'sell');
  let s = '<b>Как работать</b>\nСканер открывает синяя кнопка слева от поля ввода, остальное — на кнопках внизу экрана; команды через «/» тоже работают.\n\n' +
    '📷 Сканер (/scan) — вверху выберите режим:\n' +
    (sell ? '• <b>Продажа</b> — сканируйте билет, который отдаёте за наличные;\n' +
      '• <b>Подарок</b> — билет, который отдаёте бесплатно: место занято, в кассу не идёт;\n' : '') +
    '• <b>Контроль</b> — выберите показ и сканируйте билеты на входе;\n' +
    '• <b>Продажа на входе</b> — выберите показ: один скан — билет продан за наличные и человек сразу проходит ' +
    '(уже проданный или подаренный билет просто пропускается). Бумажного билета нет — нажмите кнопку с ценой. Сверху — брони, которые ждут оплаты: нажмите на имя, «Оплатили, пропустить». Внизу, как и в «Контроле», — у кого билет есть, но ещё не пришли: можно пропустить без QR.' + (sell ? ' Переключатель «Подарить» — то же самое, но бесплатно.' : '') + '\n' +
    'Ошиблись — кнопка «Отменить последнее» в сканере (' + TK.UNDO_MINUTES + ' минут).\n\n' +
    '📋 Показы (/shows) — ' + (admin ? 'показы' : 'ваши показы') + ' и сколько продано.';
  if (!admin) {
    s += '\n📊 Отчёт (/report) — ' + (sell ? 'продажи и наличные по вашим показам' : 'продажи и ваши наличные') + '.' +
      (sell ? '\n🎫 Брони (/bron) — кто ждёт выкупа. Нажмите на имя — пришлю бронь с кнопками. О новых бронях напишу сам.\n🖨 Выпустить (/new) — билеты в PDF для печати, пока есть свободные места.' : '') +
      '\nПрошедший показ видно ещё ' + TK.KEEP_DAYS + ' дней.';
    return s;
  }
  return s + '\n\n<b>Для администратора</b>\n' +
    '🖨 Выпустить (/new) — билеты в PDF для печати\n' +
    '🧪 Образец (/preview) — пробный лист по макету, без выпуска\n' +
    '📊 Отчёт (/report) — наличные: открытые продажи по продавцам и всего; под отчётом — «🔒 Закрыть» продажи по показу\n' +
    '🎫 Брони (/bron) — брони и записи: продано, ждут оплаты, свободно; нажмите на имя — пришлю бронь с кнопками\n' +
    '🚫 Аннулировать (/void) — потерянный билет\n' +
    '➕ Пригласить (/invite) — ссылка сразу с ролью и показами\n' +
    '✅ Проверить показ (/check, или кнопка в «📋 Показы») — что заполнено и что забыто у нового показа\n' +
    '👥 Команда (/team) — кто на каких показах, поменять доступ, убрать\n\n' + tkVersionText_();
}

function tkShowsText_(member) {
  const shows = tkApiShows_(member, tkIsAdmin_(member) ? 1 : TK.KEEP_DAYS);
  if (!shows.length) return tkIsAdmin_(member) ? 'Ближайших показов нет. Добавьте их на лист «Показы».' : 'Показы вам пока не назначены.';
  return '<b>' + (tkIsAdmin_(member) ? 'Показы' : 'Ваши показы') + '</b>\n' + shows.map(function (s) {
    const st = tkStats_(s.code);
    return '\n<b>' + tkEsc_(s.label) + '</b> <code>' + s.code + '</code>\n' + (s.role === 'admin' ? '' : 'Вы ' + TK.ROLES[s.role] + '. ') +
      (st.donatePersons ? 'Записано мест: ' : 'Продано мест: ') + st.soldPersons + (st.giftPersons ? ' + подарено ' + st.giftPersons : '') +
      (s.cap ? ' из ' + s.cap : '') + ' · прошло: ' + st.inPersons +
      ' · выпущено билетов: ' + st.created;
  }).join('\n');
}

/** Отчёт сотрудника и контролёра: только свои показы. Контролёр видит продажи в билетах и свои наличные. */
function tkMyReportText_(member) {
  const shows = tkApiShows_(member, TK.KEEP_DAYS);
  if (!shows.length) return 'Показы вам пока не назначены.';
  let mine = 0;
  const lines = shows.map(function (s) {
    const st = tkStats_(s.code);
    const own = st.bySeller[member.name] || 0;
    if (!s.closed) mine += own;
    const types = Object.keys(st.byType).map(function (k) { return k + ' — ' + st.byType[k]; }).join(', ');
    return '\n<b>' + tkEsc_(s.label) + '</b>\n' +
      (st.donateTickets ? 'за донат, записано: ' + st.donateTickets + ' (' + st.donatePersons + ' мест)\n' : '') +
      'продано: ' + (st.soldTickets - st.donateTickets) + ' бил. (' + (st.soldPersons - st.donatePersons) + ' мест)' + (types ? ': ' + tkEsc_(types) : '') +
      (st.giftTickets ? '\nподарено: ' + st.giftTickets + ' (' + st.giftPersons + ' мест)' : '') +
      '\nпришло: ' + st.inPersons + (s.cap ? ' · зал ' + s.cap : '') +
      (tkCan_(member, 'money', s.code) ? '\nналичными: ' + tkCashLine_(st) : '') +
      (s.closed ? '\n🔒 продажи закрыты, деньги сданы' : own || s.role === 'door' ? '\nу вас наличными: ' + tkMoney_(own) + ' дин.' : '');
  });
  return '<b>Ваши показы</b>\n' + lines.join('\n') + '\n\n<b>💵 У вас на руках: ' + tkMoney_(mine) + ' дин.</b>';
}

/**
 * Отчёт по наличным: бумажные билеты и выкупленные брони.
 * «Открытые продажи» — показы, по которым продажи ещё не закрыты: эти деньги пока на руках у продавцов.
 * Закрытие (кнопка «🔒 Закрыть» под отчётом) = стоп продаж + деньги сверены и сданы.
 */
function tkReportText_() {
  const shows = tkShows_().sort(function (a, b) { return tkShowDay_(a) - tkShowDay_(b) || (a.time < b.time ? -1 : 1); });
  if (!shows.length) return 'Показов нет.';
  const all = { cash: 0, sellers: {}, gifts: 0, givers: {}, donated: 0 };
  const open = { cash: 0, sellers: {} };
  const add = function (acc, bySeller) {
    Object.keys(bySeller).forEach(function (k) { acc[k] = (acc[k] || 0) + bySeller[k]; });
  };
  const openLines = [];
  const closedLines = [];
  shows.forEach(function (s) {
    const st = tkStats_(s.code);
    if (!st.created && !s.closed) return; // по показу ничего не выпускали и не продавали
    const donate = s.kind === 'donate';
    all.donated += s.donated;
    all.cash += st.cash;
    all.gifts += st.giftTickets;
    add(all.sellers, st.bySeller);
    add(all.givers, st.byGiver);
    const who = Object.keys(st.bySeller).map(function (k) { return tkEsc_(k) + ' ' + tkMoney_(st.bySeller[k]); }).join(', ');
    if (s.closed) {
      closedLines.push('• ' + tkEsc_(tkShowLabel_(s)) + ' — ' + tkMoneyLine_(s, st) +
        ' · закрыто ' + tkEsc_(tkShortDate_(s.closedAt)) + (s.closedBy ? ' (' + tkEsc_(s.closedBy) + ')' : ''));
      return;
    }
    open.cash += st.cash;
    add(open.sellers, st.bySeller);
    openLines.push('<b>' + tkEsc_(tkShowLabel_(s)) + '</b>' + (tkShowDay_(s) && tkShowDay_(s) < tkToday_() ? ' · прошёл' : '') + '\n' +
      (donate ? 'за донат, записано: ' + st.donateTickets + ' (' + st.donatePersons + ' мест)'
        : 'продано: ' + st.soldTickets + ' бил. (' + st.soldPersons + ' мест)') +
      (st.giftTickets ? ' · подарено: ' + st.giftTickets + ' (' + st.giftPersons + ' мест)' : '') +
      ' · пришло: ' + st.inPersons +
      (donate && !st.cash ? (s.donatedSet ? '\nдонатами: ' + tkMoney_(s.donated) + ' дин.' : '')
        : '\nналичными: ' + tkMoney_(st.cash) + ' дин.' + (who ? ' — ' + who : '')));
  });
  const list = function (o) {
    return Object.keys(o).map(function (k) { return '• ' + tkEsc_(k) + ': ' + tkMoney_(o[k]) + ' дин.'; }).join('\n');
  };
  let out = '<b>Наличные: бумажные билеты и выкупленные брони</b>\n\n' +
    '🟢 <b>Открытые продажи</b>\n' + (openLines.length ? openLines.join('\n\n') : 'нет') +
    '\n\n<b>На руках по открытым продажам: ' + tkMoney_(open.cash) + ' дин.</b>' +
    (Object.keys(open.sellers).length ? '\n' + list(open.sellers) : '');
  if (closedLines.length) out += '\n\n🔒 <b>Закрытые</b>\n' + closedLines.join('\n');
  out += '\n\n<b>Всего за всё время: ' + tkMoney_(all.cash) + ' дин.</b>' + (Object.keys(all.sellers).length ? '\n' + list(all.sellers) : '');
  if (all.donated) out += '\n\n💛 <b>Донатами за всё время: ' + tkMoney_(all.donated) + ' дин.</b>';
  if (all.gifts) out += '\n\n🎁 Подарено билетов: ' + all.gifts + '\n' + Object.keys(all.givers).map(function (k) { return '• ' + tkEsc_(k) + ': ' + all.givers[k]; }).join('\n');
  return out;
}

/** Деньги показа одной строкой: наличные и/или донаты. */
function tkMoneyLine_(s, st) {
  if (s.kind !== 'donate') return tkMoney_(st.cash) + ' дин.';
  return (st.cash ? tkMoney_(st.cash) + ' дин. + ' : '') + 'донаты: ' + (s.donatedSet ? tkMoney_(s.donated) + ' дин.' : 'не записаны');
}

/** Кнопки под отчётом: закрыть продажи по открытым показам, вернуть недавно закрытые. */
function tkReportKeyboard_() {
  const today = tkToday_();
  const rows = [];
  tkShows_()
    .sort(function (a, b) { return tkShowDay_(a) - tkShowDay_(b) || (a.time < b.time ? -1 : 1); })
    .forEach(function (s) {
      const label = tkShortDate_(s.date) + ' ' + s.time + ' · ' + s.title;
      if (!s.closed) {
        if (tkStats_(s.code).created || (tkShowDay_(s) && tkShowDay_(s) < today)) rows.push([{ text: '🔒 Закрыть: ' + label, callback_data: 'cl|' + s.code }]);
        return;
      }
      if (s.kind === 'donate' && !s.donatedSet) rows.push([{ text: '💛 Записать донаты: ' + label, callback_data: 'don|' + s.code }]);
      if (!tkShowDay_(s) || tkShowDay_(s) >= tkDayAdd_(today, -1)) {
        rows.push([{ text: '🔓 Открыть снова: ' + label, callback_data: 'op|' + s.code }]);
      }
    });
  return rows.length ? { inline_keyboard: rows.slice(0, 20) } : null;
}

/** Деньги по показу для текста подтверждения. */
function tkCashLine_(st) {
  const who = Object.keys(st.bySeller).map(function (k) { return tkEsc_(k) + ' — ' + tkMoney_(st.bySeller[k]); }).join(', ');
  return tkMoney_(st.cash) + ' дин.' + (who ? ' (' + who + ')' : '');
}

/** Записать сумму донатов показа в лист «Показы». */
function tkSetDonated_(show, sum) {
  const sh = tkSheet_(TK.SHEET_SHOWS);
  const n = sh.getLastRow() - 1;
  const codes = sh.getRange(2, TK_S.code + 1, n, 1).getDisplayValues();
  for (let i = 0; i < codes.length; i++) {
    if (String(codes[i][0]).trim().toUpperCase() === show.code.toUpperCase()) {
      sh.getRange(i + 2, TK_S.donated + 1).setValue(sum);
      return true;
    }
  }
  return false;
}

/** Спросить у администратора, сколько собрали донатов; ответ — числом следующим сообщением. */
function tkAskDonated_(chatId, show) {
  tkSetState_(chatId, { await: 'donated', show: show.code });
  return tkSend_(chatId, '💛 Сколько собрали донатов на <b>' + tkEsc_(tkShowLabel_(show)) + '</b>?\nНапишите сумму в динарах числом, например <code>12500</code>. ' +
    'Если донатов не было — <code>0</code>.', { inline_keyboard: [[{ text: 'Позже', callback_data: 'donno|' + show.code }]] });
}

/** Записать / снять «Продажи закрыты» в листе «Показы». */
function tkSetClosed_(show, member, closed) {
  const sh = tkSheet_(TK.SHEET_SHOWS);
  const n = sh.getLastRow() - 1;
  const codes = sh.getRange(2, TK_S.code + 1, n, 1).getDisplayValues();
  for (let i = 0; i < codes.length; i++) {
    if (String(codes[i][0]).trim().toUpperCase() === show.code.toUpperCase()) {
      sh.getRange(i + 2, TK_S.closedAt + 1, 1, 2).setValues([closed ? [tkNow_(), member.name] : ['', '']]);
      return true;
    }
  }
  return false;
}

/** Сколько мест в бронях «ждёт оплаты» на показ (если подключена бронь). */
function tkWaitingBookings_(code) {
  if (typeof rbBookings_ !== 'function') return 0;
  try {
    return rbBookings_().filter(function (b) { return b.show.toUpperCase() === code.toUpperCase() && b.status === RB.STATUS.WAIT; }).length;
  } catch (err) { return 0; }
}

/**
 * Напоминание администраторам на следующий день после показа (с 10:00), если продажи не закрыты.
 * Вызывается из таймера rbTick (раз в 10 минут). Каждый показ — один раз.
 */
function tkRemindClose_() {
  const now = new Date(typeof rbNowMs_ === 'function' ? rbNowMs_() : Date.now());
  if (Number(Utilities.formatDate(now, TK.TZ, 'HH')) < 10) return;
  const today = Number(Utilities.formatDate(now, TK.TZ, 'yyyyMMdd'));
  const props = PropertiesService.getScriptProperties();
  const done = String(props.getProperty('TK_CLOSE_REMINDED') || '').split(',').filter(Boolean);
  const admins = tkAdmins_();
  tkShows_().forEach(function (s) {
    const day = tkShowDay_(s);
    if (s.closed || !day || day >= today || done.indexOf(s.code) >= 0) return;
    done.push(s.code);
    const st = tkStats_(s.code);
    if (!st.created) return;
    admins.forEach(function (m) {
      tkSend_(m.id, s.kind === 'donate'
        ? '🔒 Показ <b>' + tkEsc_(tkShowLabel_(s)) + '</b> прошёл — закройте его, и я спрошу, сколько собрали донатов.\nПришло: ' + st.inPersons + ' из ' + st.soldPersons + ' записавшихся.'
        : '🔒 Показ <b>' + tkEsc_(tkShowLabel_(s)) + '</b> прошёл — закройте продажи и сверьте деньги.\n' +
        'Наличными: ' + tkCashLine_(st) + '.', { inline_keyboard: [[{ text: '🔒 Закрыть продажи', callback_data: 'cl|' + s.code }]] });
    });
  });
  props.setProperty('TK_CLOSE_REMINDED', done.slice(-200).join(','));
}

/** Почему на показ нельзя выпустить бумажные билеты; '' — можно. */
function tkCannotIssue_(show, preview) {
  if (!show.tpl) return 'Билеты на ' + tkEsc_(tkShowLabel_(show)) + ' не выпущены: у показа нет макета. Добавьте ссылку на презентацию-макет в колонку «Макет» листа «Показы» и нажмите «🖨 Выпустить» ещё раз.';
  if (!preview && !Object.keys(TK_TYPES).some(function (k) { return show[TK_TYPES[k].price] > 0; })) {
    return 'Билеты на ' + tkEsc_(tkShowLabel_(show)) + ' не выпущены: у показа нет цен. Заполните их в листе «Показы» и нажмите «🖨 Выпустить» ещё раз.';
  }
  return '';
}

/* ----- чек-лист показа ----- */

/** Список показов для проверки. mid — переписать это сообщение. */
function tkSendCheckList_(chatId, mid) {
  const shows = tkPickShows_();
  const sh = tkSheet_(TK.SHEET_SHOWS);
  const n = sh.getLastRow() - 1;
  const bad = [];
  if (n > 0) {
    const seen = {};
    sh.getRange(2, 1, n, 4).getDisplayValues().forEach(function (r, i) {
      const code = String(r[0]).trim().toUpperCase();
      if (!r.some(function (v) { return String(v).trim(); })) return;
      if (!code || !String(r[1]).trim()) bad.push('строка ' + (i + 2) + ': нет ' + (code ? 'названия' : 'кода') + ', бот её не видит');
      else if (seen[code]) bad.push('код ' + tkEsc_(code) + ' повторяется в строках ' + seen[code] + ' и ' + (i + 2) + ' — бот возьмёт первую');
      seen[code] = seen[code] || i + 2;
    });
  }
  const text = '<b>Проверка показа</b>\n' + (shows.length ? 'Какой показ проверить?' : 'Ближайших показов в листе «Показы» нет.') +
    (bad.length ? '\n\n❌ В листе «Показы»:\n• ' + bad.join('\n• ') : '');
  const kb = { inline_keyboard: shows.map(function (s) { return [{ text: tkShowLabel_(s), callback_data: 'chk|' + s.code }]; }).concat([[{ text: '➕ Как добавить новый показ', callback_data: 'chkadd' }]]) };
  return mid ? tkEdit_(chatId, mid, text, kb) : tkSend_(chatId, text, kb);
}

function tkAddShowText_() {
  let url = '';
  try { url = SpreadsheetApp.getActive().getUrl(); } catch (err) {}
  return '<b>➕ Новый показ</b>\n\n' +
    '1. ' + (url ? '<a href="' + url + '">Таблица</a>' : 'Таблица') + ' → лист «Показы»: скопируйте строку похожего показа в первую пустую строку внизу.\n' +
    '2. Поменяйте <b>Код</b> (каждый показ — свой, например <code>F-1601-16</code>: спектакль, дата, час), <b>Дату</b> и <b>Время</b>. Очистите «Продажи закрыты», «Закрыл продажи» и «Собрано донатов».\n' +
    '3. «Бронь»: <code>да</code> — с выкупом, <code>донат</code>, <code>онлайн</code> — только онлайн-продажа, без брони (адрес — в «Ссылка на продажу»); пусто — показа нет в афише.\n' +
    '4. «Мест» — сколько продаём сами. Если часть зала на Polako, пишите только нашу долю.\n' +
    '5. Спектакль новый — добавьте строку на лист «Спектакли» и макеты билетов.\n' +
    '6. Вернитесь сюда: «Проверить показ» — я найду, что забыто, и напомню, что сделать руками.';
}

/** Проверить показ: что в порядке, что исправить, что сделать руками. */
function tkCheckShowText_(show) {
  const okL = [];
  const bad = [];
  const warn = [];
  const kind = show.kind;
  const start = typeof rbStart_ === 'function' ? rbStart_(show) : null;
  const own = kind === 'buy' || kind === 'donate';

  if (!/^[A-Za-z0-9-]{1,20}$/.test(show.code)) bad.push('Код: только латинские буквы, цифры и дефис, до 20 знаков — иначе кнопки не сработают');
  if (!start) bad.push('Дата и время: нужно «26.12.2026» и «15:00», а стоит «' + tkEsc_(show.date) + '» и «' + tkEsc_(show.time) + '»');
  else if (start.getTime() < (typeof rbNowMs_ === 'function' ? rbNowMs_() : Date.now())) bad.push('Дата: показ уже прошёл');
  else okL.push(rbWhen_(start));

  if (show.raw.book && !kind) bad.push('Бронь: не понимаю «' + tkEsc_(show.raw.book) + '». Можно «да», «донат», «онлайн» или пусто');
  else okL.push({ buy: 'Бронь с выкупом', donate: 'Запись за донат', link: 'Только онлайн-продажа, брони за наличные нет', '': 'В афишу не попадёт (колонка «Бронь» пустая)' }[kind]);
  if (show.closed) bad.push('Продажи закрыты: очистите «Продажи закрыты», если показ новый');

  if (show.cap) okL.push('Мест: ' + show.cap);
  else if (own) bad.push('Мест: не указано, забронировать будет нельзя');
  else warn.push('Мест: не указано — бумажных билетов можно продать сколько угодно');

  const prices = Object.keys(TK_TYPES).filter(function (k) { return show[TK_TYPES[k].price] > 0; });
  const list = prices.map(function (k) { return TK_TYPES[k].label + ' — ' + tkMoney_(show[TK_TYPES[k].price]); }).join(', ');
  if (prices.length) okL.push('Цены: ' + list);
  else if (kind === 'buy') bad.push('Цены: ни одной, выбрать билет будет нельзя');
  else if (kind !== 'donate') warn.push('Цены: пусто — бумажные билеты не выпустить');

  if (own && start && typeof rbBookingClosesAt_ === 'function') {
    if (show.raw.closeH && show.closeH === null) bad.push('Закрыть бронь за, ч: нужно число, а стоит «' + tkEsc_(show.raw.closeH) + '»');
    else okL.push((kind === 'donate' ? 'Запись' : 'Бронь') + ' закроется ' + rbWhen_(rbBookingClosesAt_(show, start)));
  }
  if (show.link) okL.push('«Купить онлайн»: ' + tkEsc_(show.link));
  else if (show.raw.link) bad.push('Ссылка на продажу: должна начинаться с https://');
  else if (kind === 'link') bad.push('Ссылка на продажу: пусто, а показ только онлайн — без неё он не попадёт в афишу');

  const gaps = [['Площадка', show.venue], ['Адрес', show.addr], ['Возраст', show.age]].filter(function (x) { return !x[1]; }).map(function (x) { return x[0]; });
  if (gaps.length) warn.push('Не заполнено: ' + gaps.join(', '));

  // макеты: открываем и ищем метку QR
  const tpl = function (url, mark) {
    try {
      const slide = SlidesApp.openById(tkTemplateId_(url)).getSlides()[0];
      if (mark === 'paper') { const n = tkSlots_(slide).count; return n ? { n: n } : { err: 'в макете нет меток {{QR_1}}, {{QR_2}}…' }; }
      return tkShapes_(slide).some(function (x) { try { return x.getText().asString().trim() === '{{QR}}'; } catch (e) { return false; } }) ? { n: 1 } : { err: 'в макете нет метки {{QR}}' };
    } catch (err) { return { err: 'не открывается, проверьте ссылку' }; }
  };
  if (show.tpl) {
    const p = tpl(show.tpl, 'paper');
    if (p.err) bad.push('Макет: ' + p.err); else okL.push('Макет бумажных билетов, по ' + p.n + ' на листе');
  } else warn.push('Макет: пусто — бумажные билеты не выпустить');
  if (own) {
    if (show.tgTpl) {
      const t = tpl(show.tgTpl, 'tg');
      if (t.err) bad.push('Макет Telegram: ' + t.err); else okL.push('Макет билета для Telegram и email');
    } else warn.push('Макет Telegram: пусто — зритель получит простой QR без оформления');
  }

  if (kind && typeof rbPlays_ === 'function') {
    const play = rbPlays_()[show.title];
    if (!play) warn.push('Лист «Спектакли»: нет строки «' + tkEsc_(show.title) + '» — в афише не будет картинки и описания');
    else {
      const no = [['картинки', play.img], ['описания', play.about], ['длительности', play.dur]].filter(function (x) { return !x[1]; }).map(function (x) { return x[0]; });
      if (no.length) warn.push('Лист «Спектакли»: нет ' + no.join(', ')); else okL.push('Картинка и описание спектакля');
    }
  }
  if (kind === 'buy' && typeof rbBuyout_ === 'function') {
    const c = rbBuyout_(show);
    if (show.contact && c.apps) warn.push('Контакт для выкупа: не нашёл @ник или телефон в «' + tkEsc_(show.contact) + '», зрителям дадим контакт ' + tkEsc_(c.name));
    else okL.push('О выкупе зрители пишут ' + tkEsc_(c.name) + (c.nick ? ' @' + c.nick : '') + (c.phone ? ', ' + tkEsc_(c.phone) : ''));
  }
  const team = tkTeam_().filter(function (m) { return m.active && !tkIsAdmin_(m) && tkRoleAt_(m, show); })
    .map(function (m) { return tkEsc_(m.name) + ' (' + TK.ROLES[tkRoleAt_(m, show)] + ')'; });
  okL.push('Команда: админы' + (team.length ? ', ' + team.join(', ') : '; других не назначено'));

  const hand = [];
  if (show.link) hand.push('На площадке онлайн-продажи (Polako): дата, цены, число билетов — их доля зала, наша в «Мест»');
  if (kind) hand.push('Не заводить этот показ ещё и в Google Форме: места посчитаются дважды');
  if (show.tpl) hand.push('«🧪 Образец» — посмотреть билет, потом «🖨 Выпустить» и напечатать');
  if (!team.length) hand.push('Назначить людей на вход: 👥 Команда или ➕ Пригласить');
  if (own) hand.push('Сделать и отменить одну пробную ' + (kind === 'donate' ? 'запись' : 'бронь'));
  if (kind && typeof rbSiteUrl_ === 'function') hand.push('Ссылка для рекламы и постов: ' + tkEsc_(rbSiteUrl_('show=' + encodeURIComponent(show.code))));

  const block = function (title, items) { return items.length ? '\n\n' + title + '\n' + items.join('\n') : ''; };
  return '<b>' + tkEsc_(tkShowLabel_(show)) + '</b> <code>' + tkEsc_(show.code) + '</code>\n' +
    (bad.length ? '❌ Нужно исправить: ' + bad.length : warn.length ? '🟡 Работать будет, но кое-что пусто' : '✅ Заполнено всё') +
    block('<b>Исправить</b>', bad.map(function (x) { return '❌ ' + x; })) +
    block('<b>Проверьте, так ли задумано</b>', warn.map(function (x) { return '🟡 ' + x; })) +
    block('<b>В порядке</b>', okL.map(function (x) { return '✅ ' + x; })) +
    block('<b>Руками</b>', hand.map(function (x) { return '▫️ ' + x; }));
}

function tkAskShow_(chatId, kind, member) {
  const shows = tkApiShows_(member, 1).filter(function (s) { return tkCan_(member, 'issue', s.code) && (kind !== 'n' || !s.closed); });
  if (!shows.length) return tkSend_(chatId, 'Нет ближайших показов. Добавьте их на лист «Показы».');
  return tkSend_(chatId, kind === 'n' ? '🖨 На какой показ выпустить билеты?' : '🧪 Образец для какого показа?', {
    inline_keyboard: shows.map(function (s) { return [{ text: s.label, callback_data: kind + '|' + s.code }]; }),
  });
}

/** Список команды; mid — переписать это сообщение вместо нового. */
function tkSendTeam_(chatId, mid) {
  const team = tkTeam_().filter(function (m) { return m.active; });
  if (!team.length) return tkSend_(chatId, 'В команде пока никого.');
  const text = '<b>Команда</b>\n' + team.map(function (m) {
    return '\n• <b>' + tkEsc_(m.name) + '</b>' + (m.nick ? ' ' + tkEsc_(m.nick) : '') + '\n   ' + tkEsc_(tkAccessText_(m));
  }).join('\n') + '\n\nНажмите на человека, чтобы поменять доступ.';
  const kb = { inline_keyboard: team.map(function (m) { return [{ text: '👤 ' + m.name, callback_data: 'tm|' + m.id }]; }) };
  return mid ? tkEdit_(chatId, mid, text, kb) : tkSend_(chatId, text, kb);
}

/** Карточка человека: доступ и кнопки. */
function tkMemberCard_(chatId, mid, m, me) {
  const rows = [];
  if (tkIsAdmin_(m)) {
    if (m.id !== me.id) rows.push([{ text: '⬇️ Снять права админа', callback_data: 'tmd|' + m.id }]);
  } else {
    rows.push([{ text: '🎟 Сотрудник: выбрать показы', callback_data: 'tme|' + m.id + '|staff' }]);
    rows.push([{ text: '🚪 Контролёр: выбрать показы', callback_data: 'tme|' + m.id + '|door' }]);
    rows.push([{ text: '🔑 Сделать админом', callback_data: 'tma|' + m.id }]);
  }
  if (m.id !== me.id) rows.push([{ text: '✖ Убрать из команды', callback_data: 'rm|' + m.id }]);
  rows.push([{ text: '← Команда', callback_data: 'tml' }]);
  return tkEdit_(chatId, mid, '👤 <b>' + tkEsc_(m.name) + '</b>' + (m.nick ? ' ' + tkEsc_(m.nick) : '') + '\n' + tkEsc_(tkAccessText_(m)), { inline_keyboard: rows });
}

/* ----- выбор показов: для приглашения и для смены доступа ----- */

/** Выбор хранится в кэше: { target: id или '' (приглашение), role, shows: [коды], all }. */
function tkPick_(chatId, value) {
  const c = CacheService.getScriptCache();
  const k = 'tk_pick_' + chatId;
  if (value) c.put(k, JSON.stringify(value), 1800);
  if (value === null) c.remove(k);
  const raw = value === undefined ? c.get(k) : null;
  return raw ? JSON.parse(raw) : value;
}

/** Показы, которые можно назначать: сегодняшние и будущие. */
function tkPickShows_() {
  return tkShows_().filter(function (s) { return !tkShowDay_(s) || tkShowDay_(s) >= tkToday_(); })
    .sort(function (a, b) { return tkShowDay_(a) - tkShowDay_(b) || (a.time < b.time ? -1 : 1); }).slice(0, 40);
}

function tkSendPick_(chatId, mid, st) {
  const m = st.target ? tkTeam_().filter(function (x) { return x.id === st.target; })[0] : null;
  const rows = tkPickShows_().map(function (s) {
    const other = m && m.access[s.code.toUpperCase()] && m.access[s.code.toUpperCase()] !== st.role ? ' (сейчас ' + TK.ROLES[m.access[s.code.toUpperCase()]] + ')' : '';
    return [{ text: (st.all || st.shows.indexOf(s.code) >= 0 ? '✅ ' : '⬜ ') + tkShortDate_(s.date) + ' ' + s.time + ' · ' + s.title + other, callback_data: 'acs|' + s.code }];
  });
  rows.push([{ text: (st.all ? '✅ ' : '⬜ ') + 'Все показы, и будущие', callback_data: 'aca' }]);
  rows.push([{ text: 'Готово', callback_data: 'acok' }, { text: 'Отмена', callback_data: 'acno' }]);
  return tkEdit_(chatId, mid, (st.role === 'door' ? '🚪' : '🎟') + ' <b>' + (m ? tkEsc_(m.name) + ' — ' : 'Приглашение: ') + TK.ROLES[st.role] + '</b>\nНа какие показы? Отметьте и нажмите «Готово».', { inline_keyboard: rows });
}

/** Новые назначения человека после выбора: выбранные показы получают роль, снятые её теряют, остальное не трогаем. */
function tkPickMap_(access, st) {
  const map = Object.assign({}, access);
  tkPickShows_().forEach(function (s) {
    const c = s.code.toUpperCase();
    if (map[c] === st.role) delete map[c];
  });
  if (st.all) map['*'] = st.role;
  else {
    if (map['*'] === st.role) delete map['*'];
    st.shows.forEach(function (c) { map[c.toUpperCase()] = st.role; });
  }
  return map;
}

function tkPickCallback_(chatId, mid, parts, member, answer) {
  const st = tkPick_(chatId);
  if (!st) {
    answer('Выбор устарел, начните заново');
    return tkEdit_(chatId, mid, 'Выбор устарел. Начните заново: 👥 Команда или ➕ Пригласить.');
  }
  if (parts[0] === 'acno') {
    answer();
    tkPick_(chatId, null);
    return tkEdit_(chatId, mid, 'Ничего не поменял.');
  }
  if (parts[0] === 'aca') { st.all = !st.all; st.shows = []; }
  if (parts[0] === 'acs') {
    const i = st.shows.indexOf(parts[1]);
    if (st.all) { st.all = false; st.shows = [parts[1]]; } else if (i >= 0) st.shows.splice(i, 1); else st.shows.push(parts[1]);
  }
  if (parts[0] !== 'acok') {
    answer();
    tkPick_(chatId, st);
    return tkSendPick_(chatId, mid, st);
  }
  if (!st.target) {
    if (!st.all && !st.shows.length) return answer('Отметьте хотя бы один показ');
    answer();
    tkPick_(chatId, null);
    const map = tkPickMap_({}, st);
    const link = tkCreateInvite_(st.role, member.id, map);
    return tkEdit_(chatId, mid, (st.role === 'door' ? '🚪' : '🎟') + ' Приглашение (одноразовое, ' + TK.INVITE_HOURS + ' часов).\n' +
      tkEsc_(tkAccessText_({ active: true, role: TK.ROLE_BY_SHOW, access: map })) + '\n\nПерешлите человеку:\n' + link);
  }
  const lock = tkLock_();
  lock.waitLock(20000);
  let m;
  try {
    m = tkTeam_().filter(function (x) { return x.id === st.target && x.active; })[0];
    if (m && !tkIsAdmin_(m)) tkSaveAccess_(m, tkPickMap_(m.access, st), member.name);
  } finally {
    lock.releaseLock();
  }
  tkPick_(chatId, null);
  if (!m) return answer('Человека уже нет в команде');
  answer('Сохранил');
  return tkAccessChanged_(chatId, mid, st.target, member);
}

/** После смены доступа: журнал, сообщение человеку с новым меню и обновлённая карточка. */
function tkAccessChanged_(chatId, mid, id, by) {
  const m = tkMember_(id);
  if (!m) return;
  tkLog_(by, 'доступ', '', '', 'изменён', m.name + ': ' + tkAccessText_(m).replace(/\n\s*/g, '; '));
  tkSend_(m.id, '👤 <b>Ваш доступ:</b> ' + tkEsc_(tkAccessText_(m)) + '.\n\n' + tkHelpText_(m), tkMenuKeyboard_(m));
  return tkMemberCard_(chatId, mid, m, by);
}

function tkVoid_(chatId, member, code) {
  const lock = tkLock_();
  lock.waitLock(15000);
  try {
    const t = tkFindTicket_(code);
    if (!t) return tkSend_(chatId, 'Билета ' + tkPretty_(code) + ' нет в системе.');
    if (t.status === TK.STATUS.IN) return tkSend_(chatId, 'Билет ' + tkPretty_(code) + ' уже прошёл на вход — аннулировать нельзя.');
    tkSheet_(TK.SHEET_TICKETS).getRange(t.row, TK_T.status + 1).setValue(TK.STATUS.VOID);
    tkLog_(member, 'аннулирование', code, t.show, 'аннулирован', 'был: ' + t.status);
    return tkSend_(chatId, '🚫 Билет ' + tkPretty_(code) + ' аннулирован (' + tkEsc_(tkShowLabel_(tkShow_(t.show))) + ').' +
      (t.status === TK.STATUS.SOLD ? (t.gift ? '\nОн был подарен — место снова свободно.' : '\nОн был продан — деньги в отчёте больше не учитываются.') : ''));
  } finally {
    lock.releaseLock();
  }
}

function tkHandleCallback_(q) {
  const chatId = q.message && q.message.chat ? q.message.chat.id : q.from.id;
  const mid = q.message ? q.message.message_id : null;
  const member = tkMember_(q.from.id);
  const answer = function (text) { tkTg_('answerCallbackQuery', { callback_query_id: q.id, text: text || '' }); };
  if (!member) return answer('Нет доступа');
  const parts = String(q.data || '').split('|');
  const admin = tkIsAdmin_(member);
  switch (parts[0]) {
    case 'rb': // кнопки под сообщениями о бронях
      return rbStaffCallback_(q, member, parts, answer); // право на показ проверяет сама
    case 'cl': // закрыть продажи → подтверждение
    case 'clx': // подтверждено
    case 'op': { // открыть снова
      if (!admin) return answer('Только для администраторов');
      const show = tkShow_(parts[1]);
      if (!show) return answer('Показ не найден');
      const label = tkEsc_(tkShowLabel_(show));
      if (parts[0] === 'cl') {
        if (show.closed) return answer('Уже закрыто');
        answer();
        const st = tkStats_(show.code);
        const wait = tkWaitingBookings_(show.code);
        return tkSend_(chatId, '🔒 Закрыть продажи: <b>' + label + '</b>?\n\n' +
          'Бот перестанет продавать, дарить и бронировать на этот показ; QR на входе по-прежнему проверяются.\n' +
          (show.kind === 'donate' && !st.cash ? 'После закрытия спрошу, сколько собрали донатов.'
            : 'Наличные ' + tkCashLine_(st) + ' будут считаться сданными и уйдут из «открытых продаж».') +
          (wait ? '\n⚠️ Ждут оплаты броней: ' + wait + ' — выкупить их будет нельзя.' : ''), {
            inline_keyboard: [[{ text: 'Да, закрыть', callback_data: 'clx|' + show.code }, { text: 'Отмена', callback_data: 'clno|' + show.code }]],
          });
      }
      const lock = tkLock_();
      lock.waitLock(20000);
      try { tkSetClosed_(show, member, parts[0] === 'clx'); } finally { lock.releaseLock(); }
      try { rbCacheClear_(); } catch (err) {}
      tkLog_(member, parts[0] === 'clx' ? 'закрытие' : 'открытие', '', show.code, parts[0] === 'clx' ? 'продажи закрыты' : 'продажи открыты',
        parts[0] === 'clx' ? 'наличными ' + tkStats_(show.code).cash + ' дин.' : '');
      answer(parts[0] === 'clx' ? 'Продажи закрыты' : 'Продажи открыты');
      const cst = tkStats_(show.code);
      tkEdit_(chatId, mid, parts[0] === 'clx'
        ? '🔒 Продажи закрыты: <b>' + label + '</b>' + (show.kind === 'donate' && !cst.cash ? '' : '\nНаличные ' + tkCashLine_(cst) + ' — сданы.')
        : '🔓 Продажи снова открыты: <b>' + label + '</b>');
      if (parts[0] === 'clx' && show.kind === 'donate' && !show.donatedSet) tkAskDonated_(chatId, show);
      return;
    }
    case 'chk':
    case 'chkadd': { // чек-лист показа
      if (!admin) return answer('Только для администраторов');
      answer();
      const back = [{ text: '← К списку', callback_data: 'chk' }];
      if (parts[0] === 'chkadd') return tkEdit_(chatId, mid, tkAddShowText_(), { inline_keyboard: [[{ text: '✅ Проверить показ', callback_data: 'chk' }]] });
      const show = parts[1] ? tkShow_(parts[1]) : null;
      if (!show) return tkSendCheckList_(chatId, mid);
      try { rbCacheClear_(); } catch (err) {} // правки в «Показах» сразу видны в афише
      return tkEdit_(chatId, mid, tkCheckShowText_(show), { inline_keyboard: [[{ text: '🔄 Проверить снова', callback_data: 'chk|' + show.code }], back] });
    }
    case 'don': { // записать донаты по закрытому показу
      if (!admin) return answer('Только для администраторов');
      const show = tkShow_(parts[1]);
      if (!show) return answer('Показ не найден');
      answer();
      return tkAskDonated_(chatId, show);
    }
    case 'donno':
      answer();
      tkClearState_(chatId);
      return tkEdit_(chatId, mid, '💛 Сумму донатов можно записать позже: 📊 Отчёт → «Записать донаты».');
    case 'clno':
      answer();
      return tkEdit_(chatId, mid, 'Продажи не закрыты.');
    case 'n': // показ выбран → тип
    case 'p': {
      const show = tkShow_(parts[1]);
      if (!show) return answer('Показ не найден');
      if (!tkCan_(member, 'issue', show)) return answer('Это не ваш показ');
      if (parts[0] === 'n' && show.closed) return answer('Продажи на этот показ закрыты');
      const cannot = tkCannotIssue_(show, parts[0] === 'p');
      if (cannot) {
        answer();
        return tkEdit_(chatId, mid, '⚠️ ' + cannot);
      }
      answer();
      if (parts[0] === 'p') {
        tkEdit_(chatId, mid, '🧪 Готовлю образец: ' + tkEsc_(tkShowLabel_(show)) + '…');
        return tkEnqueue_({ kind: 'preview', chatId: chatId, show: show.code, type: 'regular', by: member.name });
      }
      const kinds = Object.keys(TK_TYPES).filter(function (k) { return show[TK_TYPES[k].price] > 0; });
      return tkEdit_(chatId, mid, '🖨 ' + tkEsc_(tkShowLabel_(show)) + '\nКакие билеты?', {
        inline_keyboard: kinds.map(function (k) {
          return [{ text: TK_TYPES[k].button + ' · ' + tkMoney_(show[TK_TYPES[k].price]) + ' дин.', callback_data: 'nt|' + show.code + '|' + k }];
        }),
      });
    }
    case 'nt': { // тип выбран → количество
      const show = tkShow_(parts[1]);
      const type = TK_TYPES[parts[2]] ? parts[2] : 'regular';
      if (!show) return answer('Показ не найден');
      if (!tkCan_(member, 'issue', show)) return answer('Это не ваш показ');
      answer();
      const per = tkPerPageHint_(show);
      tkSetState_(chatId, { await: 'count', show: show.code, type: type });
      const opts = [1, 2, 5, 10].map(function (k) { return k * per; });
      return tkEdit_(chatId, mid,
        '🖨 ' + tkEsc_(tkShowLabel_(show)) + ' · ' + TK_TYPES[type].label + '\nСколько билетов? ' +
        'Выберите или напишите число — я округлю вверх до целых листов (по ' + per + ' на листе).', {
          inline_keyboard: [opts.map(function (k) { return { text: String(k), callback_data: 'nc|' + show.code + '|' + type + '|' + k }; })],
        });
    }
    case 'nc': { // количество выбрано
      if (!tkCan_(member, 'issue', parts[1])) return answer('Это не ваш показ');
      answer();
      tkClearState_(chatId);
      if (mid) tkEdit_(chatId, mid, '🖨 Принято.');
      return tkStartBatch_(chatId, member, parts[1], parts[2], Number(parts[3]), false);
    }
    case 'inv': {
      if (!admin) return answer('Только для администраторов');
      answer();
      if (parts[1] !== 'admin') { // сотрудник или контролёр → выбрать показы
        const st = { target: '', role: parts[1] === 'door' ? 'door' : 'staff', shows: [], all: false };
        tkPick_(chatId, st);
        return tkSendPick_(chatId, mid, st);
      }
      return tkEdit_(chatId, mid, '🔑 Приглашение администратора (одноразовое, ' + TK.INVITE_HOURS + ' часов). Перешлите человеку:\n\n' + tkCreateInvite_('admin', member.id));
    }
    case 'acs': case 'aca': case 'acok': case 'acno':
      if (!admin) return answer('Только для администраторов');
      return tkPickCallback_(chatId, mid, parts, member, answer);
    case 'tml':
      if (!admin) return answer('Только для администраторов');
      answer();
      return tkSendTeam_(chatId, mid);
    case 'tm': case 'tme': case 'tma': case 'tmax': case 'tmd': case 'tmdx': case 'rm': case 'rmx': {
      if (!admin) return answer('Только для администраторов');
      const act = parts[0];
      const m = tkTeam_().filter(function (x) { return x.id === parts[1] && x.active; })[0];
      if (!m) return answer('Человека уже нет в команде');
      const drop = act === 'rm' || act === 'rmx' || act === 'tmd' || act === 'tmdx';
      if (drop && m.id === String(member.id)) return answer('С собой так нельзя — попросите другого админа');
      if (drop && tkIsAdmin_(m) && tkAdmins_().length < 2) return answer('Это последний админ');
      if (act === 'tm') { answer(); return tkMemberCard_(chatId, mid, m, member); }
      if (act === 'tme') {
        answer();
        const role = parts[2] === 'door' ? 'door' : 'staff';
        const st = {
          target: m.id, role: role, all: m.access['*'] === role,
          shows: m.access['*'] === role ? [] : tkPickShows_().filter(function (s) { return m.access[s.code.toUpperCase()] === role; }).map(function (s) { return s.code; }),
        };
        tkPick_(chatId, st);
        return tkSendPick_(chatId, mid, st);
      }
      if (act === 'tma' || act === 'tmd' || act === 'rm') { // подтверждение
        answer();
        const ask = act === 'tma' ? 'Сделать админом <b>' + tkEsc_(m.name) + '</b>? Будет доступно всё: деньги, выпуск, брони, команда.'
          : act === 'tmd' ? 'Снять права админа: <b>' + tkEsc_(m.name) + '</b>? Останется доступ по показам: ' + tkEsc_(tkAccessText_(Object.assign({}, m, { role: TK.ROLE_BY_SHOW }))) + '.'
          : 'Убрать из команды: <b>' + tkEsc_(m.name) + '</b>?';
        return tkEdit_(chatId, mid, ask, { inline_keyboard: [[{ text: 'Да', callback_data: act + 'x|' + m.id }, { text: '← Назад', callback_data: 'tm|' + m.id }]] });
      }
      const sh = tkSheet_(TK.SHEET_TEAM);
      if (act === 'rmx') {
        const lock = tkLock_();
        lock.waitLock(20000);
        try {
          sh.getRange(m.row, 6).setValue('нет');
          tkSaveAccess_(m, {}, member.name);
        } finally { lock.releaseLock(); }
        tkLog_(member, 'доступ', '', '', 'убран из команды', m.name);
        answer('Убрали: ' + m.name);
        return tkSendTeam_(chatId, mid);
      }
      sh.getRange(m.row, 4).setValue(act === 'tmax' ? TK.ROLES.admin : TK.ROLE_BY_SHOW);
      answer('Сохранил');
      return tkAccessChanged_(chatId, mid, m.id, member);
    }
    default:
      return answer();
  }
}

/* ===================== Состояние диалога ===================== */

function tkState_(chatId) {
  const raw = CacheService.getScriptCache().get('tk_st_' + chatId);
  return raw ? JSON.parse(raw) : null;
}
function tkSetState_(chatId, st) {
  CacheService.getScriptCache().put('tk_st_' + chatId, JSON.stringify(st), 1800);
}
function tkClearState_(chatId) {
  CacheService.getScriptCache().remove('tk_st_' + chatId);
}

/* ===================== Выпуск билетов ===================== */

function tkStartBatch_(chatId, member, showCode, type, count, preview) {
  const show = tkShow_(showCode);
  if (!show) return tkSend_(chatId, 'Показ ' + tkEsc_(showCode) + ' не найден.');
  if (show.closed && !preview) return tkSend_(chatId, '🔒 Продажи на ' + tkEsc_(tkShowLabel_(show)) + ' закрыты — новые билеты не выпускаю.');
  if (!TK_TYPES[type]) type = 'regular';
  if (!(count >= 1)) return tkSend_(chatId, 'Нужно число от 1.');
  if (!tkCan_(member, 'issue', show)) return tkSend_(chatId, 'Это не ваш показ.');
  if (!preview && !tkIsAdmin_(member)) {
    const left = tkSeatsLeft_(show);
    const need = count * TK_TYPES[type].persons;
    if (need > left) return tkSend_(chatId, 'На ' + tkEsc_(tkShowLabel_(show)) + ' свободно мест: ' + Math.max(0, left) + ', а вы просите билетов на ' + need + '. Больше может выпустить администратор.');
  }
  if (count > TK.MAX_BATCH) return tkSend_(chatId, 'За один раз — не больше ' + TK.MAX_BATCH + ' билетов.');
  const cannot = tkCannotIssue_(show, preview);
  if (cannot) return tkSend_(chatId, '⚠️ ' + cannot);
  tkSend_(chatId, '⏳ Готовлю ' + count + ' (' + TK_TYPES[type].label + ') на ' + tkEsc_(tkShowLabel_(show)) + '. Пришлю PDF через минуту-другую.');
  if (!tkIsAdmin_(member)) {
    tkAdmins_().forEach(function (a) { tkSend_(a.id, '🖨 ' + tkEsc_(member.name) + ' выпускает билеты: ' + count + ' · ' + TK_TYPES[type].label + ' · ' + tkEsc_(tkShowLabel_(show))); });
  }
  return tkEnqueue_({ kind: 'batch', chatId: chatId, show: show.code, type: type, count: count, by: member.name });
}

function tkEnqueue_(job) {
  const props = PropertiesService.getScriptProperties();
  const lock = tkLock_();
  lock.waitLock(15000);
  try {
    const jobs = JSON.parse(props.getProperty('TK_JOBS') || '[]');
    jobs.push(job);
    props.setProperty('TK_JOBS', JSON.stringify(jobs));
  } finally {
    lock.releaseLock();
  }
  const has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'tkRunJobs'; });
  if (!has) ScriptApp.newTrigger('tkRunJobs').timeBased().after(1000).create();
}

function tkTemplateId_(url) {
  const m = String(url).match(/\/d\/([a-zA-Z0-9_-]{20,})/) || String(url).match(/^([a-zA-Z0-9_-]{20,})$/);
  if (!m) throw new Error('Не понимаю ссылку на макет: ' + url);
  return m[1];
}

/** Сколько билетов на листе в макете (по меткам {{QR_n}}). Быстрая подсказка — 6, если макет недоступен. */
function tkPerPageHint_(show) {
  try {
    const pres = SlidesApp.openById(tkTemplateId_(show.tpl));
    return tkSlots_(pres.getSlides()[0]).count || 6;
  } catch (err) {
    return 6;
  }
}

/** Все фигуры слайда, включая вложенные в группы. */
function tkShapes_(slide) {
  const out = [];
  const walk = function (els) {
    els.forEach(function (el) {
      const t = el.getPageElementType();
      if (t === SlidesApp.PageElementType.GROUP) walk(el.asGroup().getChildren());
      else if (t === SlidesApp.PageElementType.SHAPE) out.push(el.asShape());
    });
  };
  walk(slide.getPageElements());
  return out;
}

/** Метки QR на слайде: { count, qr: {1: shape, 2: shape, …} } */
function tkSlots_(slide) {
  const qr = {};
  let count = 0;
  tkShapes_(slide).forEach(function (sh) {
    let txt = '';
    try { txt = sh.getText().asString().trim(); } catch (err) { return; }
    const m = txt.match(/^\{\{QR_(\d+)\}\}$/);
    if (m) {
      qr[Number(m[1])] = sh;
      count = Math.max(count, Number(m[1]));
    }
  });
  return { count: count, qr: qr };
}

function tkFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('TK_FOLDER_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (err) { /* папку удалили — создадим новую */ }
  }
  const f = DriveApp.createFolder(TK.FOLDER_NAME);
  props.setProperty('TK_FOLDER_ID', f.getId());
  return f;
}

function tkRunJob_(job) {
  if (job.kind === 'rbtickets') return rbSendTickets_(job); // билеты по выкупленной брони («Бронь.gs»)
  const show = tkShow_(job.show);
  if (!show) throw new Error('Показ ' + job.show + ' не найден.');
  const tplId = tkTemplateId_(show.tpl);
  let tplPres;
  try {
    tplPres = SlidesApp.openById(tplId);
  } catch (err) {
    throw new Error('не открывается макет показа ' + show.code + '. Проверьте ссылку в колонке «Макет» и что презентация лежит на вашем Диске.');
  }
  const per = tkSlots_(tplPres.getSlides()[0]).count;
  if (!per) throw new Error('В макете нет меток {{QR_1}}, {{QR_2}}… — бот не знает, куда ставить QR-коды.');

  const type = TK_TYPES[job.type] || TK_TYPES.regular;
  const price = show[type.price];
  const total = job.kind === 'preview' ? per : Math.ceil(job.count / per) * per;
  const batch = Utilities.formatDate(new Date(), TK.TZ, 'yyMMdd-HHmm') + '-' + show.code;

  // 1. коды
  let codes = [];
  if (job.kind === 'preview') {
    for (let i = 0; i < total; i++) codes.push(tkRandomCode_());
  } else {
    const lock = tkLock_();
    lock.waitLock(30000);
    try {
      const sh = tkSheet_(TK.SHEET_TICKETS);
      const last = sh.getLastRow();
      const taken = {};
      if (last >= 2) sh.getRange(2, 1, last - 1, 1).getValues().forEach(function (r) { taken[String(r[0])] = 1; });
      while (codes.length < total) {
        const c = tkRandomCode_();
        if (!taken[c]) { taken[c] = 1; codes.push(c); }
      }
      const now = new Date();
      const rows = codes.map(function (c) { return [c, show.code, type.label, price, TK.STATUS.NEW, batch, now, '', '', '', '']; });
      sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
    } finally {
      lock.releaseLock();
    }
  }

  // 2. картинки QR
  const blobs = tkQrBlobs_(codes);

  // 3. PDF по макету
  const folder = tkFolder_();
  const title = (job.kind === 'preview' ? 'Образец · ' : 'Билеты · ') + tkShowLabel_(show) + ' · ' + type.label + ' · ' + batch;
  const copy = DriveApp.getFileById(tplId).makeCopy(title, folder);
  let pdf;
  try {
    const pres = SlidesApp.openById(copy.getId());
    const base = pres.getSlides()[0];
    pres.getSlides().slice(1).forEach(function (s) { s.remove(); });
    const pages = Math.ceil(codes.length / per);
    const common = {
      '{{СПЕКТАКЛЬ}}': show.title,
      '{{ДАТА}}': show.date,
      '{{ВРЕМЯ}}': show.time,
      '{{ПЛОЩАДКА}}': show.venue,
      '{{АДРЕС}}': show.addr,
      '{{ВОЗРАСТ}}': show.age,
      '{{ТИП}}': type.label,
      '{{ЦЕНА}}': tkMoney_(price),
    };
    for (let p = pages - 1; p >= 0; p--) { // дубли встают сразу за образцом, поэтому идём с конца
      const slide = base.duplicate();
      // пустой адрес — убираем и разделитель перед ним
      if (!show.addr) [' · {{АДРЕС}}', ', {{АДРЕС}}', '{{АДРЕС}}'].forEach(function (k) { slide.replaceAllText(k, ''); });
      Object.keys(common).forEach(function (k) { slide.replaceAllText(k, common[k]); });
      const slots = tkSlots_(slide);
      for (let i = 1; i <= per; i++) {
        const k = p * per + i - 1;
        slide.replaceAllText('{{КОД_' + i + '}}', job.kind === 'preview' ? 'ОБРАЗЕЦ' : tkPretty_(codes[k]));
        if (slots.qr[i]) slots.qr[i].replaceWithImage(blobs[k]);
      }
    }
    base.remove();
    pres.saveAndClose();
    pdf = DriveApp.getFileById(copy.getId()).getAs('application/pdf').setName(title + '.pdf');
    folder.createFile(pdf);
  } finally {
    copy.setTrashed(true);
  }

  const caption = job.kind === 'preview'
    ? '🧪 Образец по макету: ' + tkEsc_(tkShowLabel_(show)) + '. Коды на нём ненастоящие, в системе их нет.'
    : '🖨 ' + codes.length + ' билетов · ' + type.label + ' · ' + tkEsc_(tkShowLabel_(show)) +
      (codes.length > job.count ? '\n(округлил до целых листов: просили ' + job.count + ')' : '') +
      '\nПартия <code>' + batch + '</code>. Билеты в системе со статусом «создан» — продаются сканом в режиме «Продажа».';
  const res = tkSendDocument_(job.chatId, pdf, caption);
  if (!res.ok) throw new Error('Телеграм не принял PDF: ' + (res.description || '') + '. Файл сохранён в папке «' + TK.FOLDER_NAME + '».');
}

/** QR-картинки для кодов (порядок сохраняется). */
function tkQrBlobs_(codes) {
  const out = [];
  for (let i = 0; i < codes.length; i += 30) {
    const chunk = codes.slice(i, i + 30);
    const res = UrlFetchApp.fetchAll(chunk.map(function (c) {
      return { url: TK.QR_URL + encodeURIComponent(TK.QR_PREFIX + c), muteHttpExceptions: true };
    }));
    res.forEach(function (r, j) {
      if (r.getResponseCode() !== 200) throw new Error('Генератор QR не ответил (' + r.getResponseCode() + ') для ' + chunk[j]);
      out.push(r.getBlob().setName(chunk[j] + '.png'));
    });
  }
  return out;
}

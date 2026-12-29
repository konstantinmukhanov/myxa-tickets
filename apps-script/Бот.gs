/**
 * MYXA · бот-напоминалка: бот для зрителей Studio MYXA.
 * Google Apps Script, привязанный к таблице «Запись на спектакль (Ответы)».
 *
 * Здесь — приём сообщений и команды: /start, /afisha, /my (она же — кнопка «🎟 Мои билеты» внизу), /stop.
 * Афиша, брони, билеты и сами напоминания — в «Бронь.gs» (таймер rbTick).
 *
 * /stop выключает напоминания: за сутки до спектакля и о сроке выкупа брони. /start или кнопка под ответом
 * на /stop включает их обратно. Билеты и сообщения о снятой или отменённой брони приходят всегда.
 * Кто выключил — «нет» в колонке «активен» листа «Бот · подписчики».
 */

// Версия кода: видна в служебном боте по /version. Руками не менять — ставит node stamp.js
const BOT_BUILD = 'версия 2 от 29.12.2026, 19:12'; // b671e3ee

const CONFIG = {
  // Куда писать по вопросам: ник, телефон или ссылка
  CONTACT: '@hd_bonik',
  TZ: 'Europe/Belgrade',
  SUBSCRIBERS: 'Бот · подписчики',
};

const SUB_HEAD = ['chat_id', 'ник', 'телефон', 'имя', 'подключился', 'активен'];


/* =====================  НАСТРОЙКА  ===================== */

/**
 * Запускать один раз и после смены токена или адреса веб-приложения.
 * В свойствах скрипта нужны BOT_TOKEN и WEBAPP_URL (адрес веб-приложения, оканчивается на /exec).
 */
function setup() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('BOT_TOKEN')) throw new Error('Сначала добавьте BOT_TOKEN: Настройки проекта → Свойства скрипта.');
  const webappUrl = String(props.getProperty('WEBAPP_URL') || '').trim();
  if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(webappUrl)) {
    throw new Error('WEBAPP_URL должен быть адресом веб-приложения и заканчиваться на /exec. Сейчас: ' + (webappUrl || 'не задан'));
  }
  dropFormTriggers_();

  let key = props.getProperty('WEBHOOK_KEY');
  if (!key) { key = Utilities.getUuid().replace(/-/g, ''); props.setProperty('WEBHOOK_KEY', key); }
  const r = tg('setWebhook', { url: webappUrl + '?key=' + key, allowed_updates: ['message', 'callback_query'],
    max_connections: 5 });
  if (!r.ok) throw new Error('Телеграм не принял вебхук: ' + JSON.stringify(r));
  tg('setMyCommands', { commands: [
    { command: 'afisha', description: 'Афиша и билеты' },
    { command: 'my', description: 'Мои билеты и записи' },
    { command: 'stop', description: 'Не присылать напоминания' },
  ] });
  subsSheet_();

  const me = tg('getMe', {});
  console.log('Готово. Бот: https://t.me/' + me.result.username);
}

/** Таймеры прежней версии, которая работала с Google Формами. */
function dropFormTriggers_() {
  ScriptApp.getProjectTriggers()
    .filter(t => ['pollTelegram', 'sendReminders', 'onNewRegistration'].includes(t.getHandlerFunction()))
    .forEach(t => ScriptApp.deleteTrigger(t));
}

/** Прежний таймер напоминаний по формам: при первом срабатывании убирает себя и остальные старые таймеры. */
function sendReminders() {
  dropFormTriggers_();
}


/* =====================  ПРИЁМ СООБЩЕНИЙ  ===================== */

/** Вебхук: Телеграм присылает сюда каждое сообщение и нажатие кнопки. */
function doPost(e) {
  if (e && e.parameter && e.parameter.tk) return tkDoPost(e);
  const ok = undefined;   // пустой ответ: Телеграм получает 200 и не присылает сообщение повторно
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('WEBHOOK_KEY');
  if (!key || !e || !e.parameter || e.parameter.key !== key) return ok;   // чужой запрос
  let u;
  try { u = JSON.parse(e.postData.contents); } catch (err) { return ok; }
  if (!u || typeof u.update_id !== 'number') return ok;

  const lock = LockService.getScriptLock();
  // занято — отвечаем через ContentService (перенаправление): Телеграм пришлёт это сообщение ещё раз
  if (!lock.tryLock(25000)) return ContentService.createTextOutput('busy');
  try {
    if (seenUpdate_(u.update_id)) return ok;   // повторная доставка того же сообщения
    try { handleUpdate(u); } catch (err) { console.error(err && err.stack || err); }
  } finally {
    lock.releaseLock();
  }
  return ok;
}

/**
 * Было ли это сообщение уже обработано. Если Телеграм не получил ответ,
 * он присылает то же сообщение повторно — повторы пропускаем.
 */
function seenUpdate_(id) {
  const cache = CacheService.getScriptCache(), k = 'upd_' + id;
  if (cache.get(k)) return true;
  cache.put(k, '1', 21600);
  const props = PropertiesService.getScriptProperties();
  const list = String(props.getProperty('SEEN_UPDATES') || '').split(',').filter(Boolean);
  if (list.includes(String(id))) return true;
  list.push(String(id));
  props.setProperty('SEEN_UPDATES', list.slice(-300).join(','));
  return false;
}

/** Показать в журнале состояние вебхука (для проверки). */
function webhookInfo() {
  const r = tg('getWebhookInfo', {});
  const i = r.result || {};
  console.log('Вебхук: ' + (i.url ? i.url.replace(/key=\w+/, 'key=…') : 'не установлен'));
  console.log('Ждут доставки: ' + (i.pending_update_count || 0));
  if (i.last_error_message) {
    console.log('Последняя ошибка: ' + i.last_error_message +
      (/302/.test(i.last_error_message) ? '  ← это нормально для Google, повторы бот пропускает' : ''));
  }
}

function handleUpdate(u) {
  if (u.callback_query) return onCallback(u.callback_query);
  const msg = u.message;
  if (!msg || !msg.chat || msg.chat.type !== 'private') return;
  const text = String(msg.text || '').trim();
  if (/^\/start\b/.test(text)) return onStart(msg);
  if (/^\/stop\b/.test(text)) return onStop(msg);
  if (/^\/my\b/.test(text) || /мои билеты$/i.test(text)) return onMy(msg);
  if (/^\/afisha\b/.test(text)) return openAfisha(msg.chat.id) || send(msg.chat.id, NO_SHOWS);
  send(msg.chat.id, 'Я бот Studio MYXA: здесь афиша, ваши билеты и напоминания о спектаклях.\n' +
    'Билеты и брони — кнопка «Мои билеты» внизу, афиша — кнопка слева от поля ввода, /stop — не присылать напоминания.\n\n' +
    'Сообщения здесь никто не читает — по любым вопросам пишите нам: ' + CONFIG.CONTACT, menu_());
}

const NO_SHOWS = 'Ближайших спектаклей в афише пока нет.';

function onStart(msg) {
  dropAdminMenu_(msg.chat.id);
  const was = getSubscriber(msg.chat.id);
  saveSubscriber(msg, true);
  const hello = was && !was.active ? '🔔 Напоминания снова включены.' : '🔔 Вы подключены к Studio MYXA.';
  if (hasBookings_(msg.chat.id)) {
    send(msg.chat.id, hello + ' Билеты и брони — кнопка «Мои билеты» внизу, афиша — кнопка слева от поля ввода.', menu_());
    if (sendBookings(msg.chat.id)) return;
  }
  welcome(msg.chat.id, hello);
}

/** Постоянная кнопка «🎟 Мои билеты» («Бронь.gs»). Приходит с сообщением, у которого нет своих кнопок. */
function menu_() {
  return typeof rbMenu_ === 'function' ? { reply_markup: rbMenu_() } : {};
}

function hasBookings_(chatId) {
  try {
    return typeof rbMine_ === 'function' && rbMine_(String(chatId)).length > 0;
  } catch (err) {
    console.error(err && err.stack || err);
    return false;
  }
}

/** Раньше у организаторов было своё меню с /cancel. Кто его получил — один раз возвращаем общее. */
function dropAdminMenu_(chatId) {
  const props = PropertiesService.getScriptProperties();
  let list = [];
  try { list = JSON.parse(props.getProperty('ADMIN_CHATS') || '[]'); } catch (e) {}
  if (!list.includes(String(chatId))) return;
  tg('deleteMyCommands', { scope: { type: 'chat', chat_id: chatId } });
  props.setProperty('ADMIN_CHATS', JSON.stringify(list.filter(x => x !== String(chatId))));
}

/** Кнопка «Открыть афишу» («Бронь.gs»). false — афиша пуста или не подключена. */
function openAfisha(chatId) {
  try {
    return typeof rbSendAfisha_ === 'function' && rbSendAfisha_(chatId);
  } catch (err) {
    console.error(err && err.stack || err);
    return false;
  }
}

/** Приветствие, когда у человека нет ни билетов, ни записей: сообщение с постоянной кнопкой, за ним — афиша. */
function welcome(chatId, hello) {
  let some = false;
  try {
    some = typeof rbShows_ === 'function' && rbShows_(true).length > 0;
  } catch (err) {
    console.error(err && err.stack || err);
  }
  send(chatId, hello + ' Билетов и записей на ближайшие спектакли у вас пока нет.\n\n' +
    (some ? 'Выберите спектакль в афише — билет и напоминание придут сюда. Все билеты и брони потом — по кнопке «Мои билеты» внизу.' : NO_SHOWS) +
    '\n\n/stop — не присылать напоминания.', menu_());
  if (some) openAfisha(chatId);
}

/** Брони и билеты из афиши («Бронь.gs»). true — если они есть и сообщение ушло. Сбой здесь не мешает остальному ответу. */
function sendBookings(chatId) {
  try {
    return typeof rbSendMine_ === 'function' && rbSendMine_(chatId);
  } catch (err) {
    console.error(err && err.stack || err);
    return false;
  }
}

function onMy(msg) {
  const sub = getSubscriber(msg.chat.id);
  if (!sub) saveSubscriber(msg, true);                   // бронировал в афише, боту ещё ничего не писал
  if (sendBookings(msg.chat.id)) return;                 // о выключенных напоминаниях там тоже сказано
  send(msg.chat.id, 'Пока у вас нет билетов и записей на ближайшие спектакли.' +
    (!sub || sub.active ? '' : '\n\nНапоминания сейчас выключены. Включить — /start.'), menu_());
  openAfisha(msg.chat.id);
}

function onStop(msg) {
  saveSubscriber(msg, false);
  send(msg.chat.id, 'Хорошо, больше не буду напоминать ни о спектаклях, ни о сроке выкупа брони. ' +
    'Билеты и сообщения об отмене по-прежнему придут.',
    { reply_markup: { inline_keyboard: [[{ text: '🔔 Вернуть напоминания', callback_data: 'on' }]] } });
}

function onCallback(q) {
  tg('answerCallbackQuery', { callback_query_id: q.id });
  if (!q.message) return;
  const chatId = q.message.chat.id;
  const kind = String(q.data || '').split('|')[0];
  if (kind === 'rb') return typeof rbViewerCallback_ === 'function' ? rbViewerCallback_(q) : null; // «Не приду» под билетом из афиши
  tg('editMessageReplyMarkup', { chat_id: chatId, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
  if (kind === 'on') {                                   // «Вернуть напоминания»
    saveSubscriber({ chat: { id: chatId }, from: q.from || {} }, true);
    return send(chatId, '🔔 Напоминания снова включены.', menu_());
  }
  // кнопки прежней версии, под записями через Google Формы
  send(chatId, 'Эта кнопка больше не работает. Спектакли, билеты и отмена записи теперь в афише.');
  openAfisha(chatId);
}


/* =====================  ПОДПИСЧИКИ  ===================== */

function subsSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(CONFIG.SUBSCRIBERS);
  if (!sh) {
    sh = ss.insertSheet(CONFIG.SUBSCRIBERS, ss.getSheets().length);
    sh.getRange(1, 1, 1, SUB_HEAD.length).setValues([SUB_HEAD]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function getSubscriber(chatId) {
  const sh = subsSheet_();
  const n = sh.getLastRow() - 1;
  if (n < 1) return null;
  const rows = sh.getRange(2, 1, n, SUB_HEAD.length).getDisplayValues();
  const i = rows.findIndex(r => String(r[0]) === String(chatId));
  return i < 0 ? null : { row: i + 2, phone: rows[i][2], name: rows[i][3], created: rows[i][4], active: rows[i][5] === 'да' };
}

/** Записать человека и то, нужны ли ему напоминания. */
function saveSubscriber(msg, active) {
  const s = getSubscriber(msg.chat.id);
  const sh = subsSheet_();
  sh.getRange(s ? s.row : sh.getLastRow() + 1, 1, 1, SUB_HEAD.length).setNumberFormat('@').setValues([[
    String(msg.chat.id), String(msg.from.username || '').toLowerCase(), s ? s.phone : '', fullName(msg.from) || (s ? s.name : ''),
    s ? s.created : Utilities.formatDate(new Date(), CONFIG.TZ, 'dd.MM.yyyy HH:mm'), active ? 'да' : 'нет',
  ]]);
}


/* =====================  ТЕЛЕГРАМ  ===================== */

function tg(method, payload) {
  const token = PropertiesService.getScriptProperties().getProperty('BOT_TOKEN');
  const r = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method: 'post', contentType: 'application/json',
    payload: JSON.stringify(payload || {}), muteHttpExceptions: true,
  });
  return JSON.parse(r.getContentText());
}

function send(chatId, text, extra) {
  return tg('sendMessage', Object.assign({ chat_id: chatId, text: text, disable_web_page_preview: true }, extra || {}));
}

function fullName(u) { return [u.first_name, u.last_name].filter(Boolean).join(' '); }

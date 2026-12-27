/**
 * MYXA · бот-напоминалка о спектаклях
 * Google Apps Script, привязанный к таблице «Запись на спектакль (Ответы)».
 *
 * Как работает:
 *  • Гость нажимает ссылку на бота из сообщения после регистрации.
 *  • Бот ищет его записи во всех листах-спектаклях: по нику, номеру телефона
 *    или имени и фамилии. Не нашёл — сообщает, что записей нет, и показывает
 *    ближайшие спектакли со ссылками на формы записи.
 *  • Когда подключённый человек отправляет форму, бот сразу подтверждает запись.
 *  • Каждое утро бот рассылает напоминания тем, у кого показ завтра.
 *  • Подключившись один раз, человек получает напоминания обо всех следующих
 *    записях автоматически — нажимать на бота повторно не нужно.
 *
 * Листы-спектакли бот узнаёт по заголовку «Отметка времени» в ячейке A1.
 * Свои служебные листы («Бот · …») бот создаёт сам.
 */

const CONFIG = {
  /* ▼▼▼  ЗАПОЛНИТЕ ЭТИ ТРИ СТРОКИ  ▼▼▼ */

  // Адрес — подставляется в напоминание
  ADDRESS: 'Нови Сад, Максима Горког 53, 11 (на домофоне MUKHANOV)',

  // Куда писать, если планы изменились: ник, телефон или ссылка
  CONTACT: '@hd_bonik',

  // Как называть показ в напоминании. Кого нет в списке — «спектакль».
  SHOW_KIND: {
    'Курт звереет': 'спектакль-читакль',
    'Именинный пирог': 'спектакль-читакль',
    'Калиф-аист': 'спектакль-читакль',
  },

  // Текст напоминания. Подстановки: {kind} — спектакль / спектакль-читакль, {show} — название,
  // {day} — «23 мая», {time} — «16:00», {seats} — строка про места,
  // {address} и {contact} — из строк выше. Обычный перенос строки — \n
  REMINDER_TEXT:
    'Вы записаны на {kind} «{show}» завтра, {day}, в студии МУХА в {time}.\n' +
    '{seats}\n' +
    'Адрес: {address}.\n\n' +
    'ВНИМАНИЕ: Не опаздывайте! Приходите за 10–15 минут до представления. ' +
    'После начала мы уже не сможем вас впустить. Заранее спасибо.\n\n' +
    'Ждём встречи!\n\n' +
    'Если планы изменились, нажмите кнопку ниже или напишите нам: {contact}',

  /* ▲▲▲  ДАЛЬШЕ МОЖНО НЕ ТРОГАТЬ  ▲▲▲ */

  TZ: 'Europe/Belgrade',
  REMINDER_HOURS_BEFORE: 24,      // напоминание ровно за столько часов до начала
  REMINDER_CHECK_MINUTES: 10,     // как часто бот проверяет, не пора ли напомнить (1, 5, 10, 15 или 30)
  SAFETY_CHECK_HOURS: 2,          // даже «во сне» полная проверка не реже, чем раз в столько часов
  REG_HEADER: 'Отметка времени',  // так бот отличает листы с записями
  COL_CONTACT: 2,                 // B — Телеграм (ник или телефон)
  COL_KIDS: 3,                    // C — Количество детей
  COL_ADULTS: 4,                  // D — Количество взрослых
  COL_DATE: 5,                    // E — Дата спектакля («23 мая в 16:00»)
  SUBSCRIBERS: 'Бот · подписчики',
  SENT: 'Бот · отправлено',
  CANCELLED: 'Бот · отказы',
};

const MONTHS = {
  января: 1, февраля: 2, марта: 3, апреля: 4, мая: 5, июня: 6,
  июля: 7, августа: 8, сентября: 9, октября: 10, ноября: 11, декабря: 12,
};

const SUB_HEAD = ['chat_id', 'ник', 'телефон', 'имя', 'подключился', 'активен'];
const SENT_HEAD = ['chat_id', 'имя', 'спектакль', 'дата', 'отправлено'];
const CANCEL_HEAD = ['chat_id', 'имя', 'ник', 'спектакль', 'дата', 'детей', 'взрослых', 'отказался'];


/* =====================  ЗАПУСТИТЬ ОДИН РАЗ  ===================== */

/**
 * Настройка. Запускать после изменения триггеров или режима приёма сообщений.
 * Если в свойствах скрипта есть WEBAPP_URL (адрес веб-приложения, оканчивается на /exec),
 * бот работает через вебхук: Телеграм сам присылает сообщения, ответ мгновенный.
 * Если WEBAPP_URL нет — бот сам проверяет сообщения раз в минуту (запасной режим).
 */
function setup() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('BOT_TOKEN')) throw new Error('Сначала добавьте BOT_TOKEN: Настройки проекта → Свойства скрипта.');
  const webappUrl = String(props.getProperty('WEBAPP_URL') || '').trim();
  if (webappUrl && !/^https:\/\/script\.google\.com\/.+\/exec$/.test(webappUrl)) {
    throw new Error('WEBAPP_URL должен быть адресом веб-приложения и заканчиваться на /exec. Сейчас: ' + webappUrl);
  }

  ScriptApp.getProjectTriggers()
    .filter(t => ['pollTelegram', 'sendReminders', 'onNewRegistration'].includes(t.getHandlerFunction()))
    .forEach(t => ScriptApp.deleteTrigger(t));
  if (!webappUrl) ScriptApp.newTrigger('pollTelegram').timeBased().everyMinutes(1).create();
  ScriptApp.newTrigger('sendReminders').timeBased().everyMinutes(CONFIG.REMINDER_CHECK_MINUTES).create();
  ScriptApp.newTrigger('onNewRegistration').forSpreadsheet(SpreadsheetApp.getActive()).onFormSubmit().create();

  if (webappUrl) {
    let key = props.getProperty('WEBHOOK_KEY');
    if (!key) { key = Utilities.getUuid().replace(/-/g, ''); props.setProperty('WEBHOOK_KEY', key); }
    const r = tg('setWebhook', { url: webappUrl + '?key=' + key, allowed_updates: ['message', 'callback_query'],
      max_connections: 5 });
    if (!r.ok) throw new Error('Телеграм не принял вебхук: ' + JSON.stringify(r));
    console.log('Режим: вебхук. Телеграм присылает сообщения сразу на веб-приложение.');
  } else {
    tg('deleteWebhook', {});
    console.log('Режим: опрос раз в минуту (WEBAPP_URL не задан).');
  }
  tg('setMyCommands', { commands: [
    { command: 'afisha', description: 'Афиша и билеты' },
    { command: 'my', description: 'Мои билеты и записи' },
    { command: 'stop', description: 'Не присылать напоминания' },
  ] });

  sheet(CONFIG.SUBSCRIBERS, SUB_HEAD);
  sheet(CONFIG.SENT, SENT_HEAD);
  sheet(CONFIG.CANCELLED, CANCEL_HEAD);

  const me = tg('getMe', {});
  console.log('Готово. Ссылка для сообщения после записи: https://t.me/' + me.result.username + '?start=myxa');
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
  console.log('Вебхук: ' + (i.url ? i.url.replace(/key=\w+/, 'key=…') : 'не установлен (режим опроса)'));
  console.log('Ждут доставки: ' + (i.pending_update_count || 0));
  if (i.last_error_message) {
    console.log('Последняя ошибка: ' + i.last_error_message +
      (/302/.test(i.last_error_message) ? '  ← это нормально для Google, повторы бот пропускает' : ''));
  }
}

/** Запасной режим: бот сам забирает сообщения раз в минуту (работает, если WEBAPP_URL не задан). */
function pollTelegram() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(2000)) return;
  try {
    const props = PropertiesService.getScriptProperties();
    const offset = Number(props.getProperty('OFFSET') || 0);
    const res = tg('getUpdates', { offset: offset, timeout: 0, allowed_updates: ['message', 'callback_query'] });
    if (!res.ok || !res.result.length) return;
    for (const u of res.result) {
      try { handleUpdate(u); } catch (e) { console.error(e && e.stack || e); }
      props.setProperty('OFFSET', String(u.update_id + 1));
    }
  } finally {
    lock.releaseLock();
  }
}

function handleUpdate(u) {
  if (u.callback_query) return onCallback(u.callback_query);
  const msg = u.message;
  if (!msg || !msg.chat || msg.chat.type !== 'private') return;
  if (msg.contact) return onContact(msg);
  const text = String(msg.text || '').trim();
  if (/^\/start\b/.test(text)) return onStart(msg);
  if (/^\/stop\b/.test(text)) return onStop(msg);
  if (/^\/my\b/.test(text)) return onMy(msg);
  if (/^\/afisha\b/.test(text)) return openAfisha(msg.chat.id) || sendAfisha(msg.chat.id, getRegistrations(), false);
  send(msg.chat.id, 'Я бот-напоминалка Studio MYXA: за сутки до спектакля напоминаю о вашей записи.\n' +
    '/my — мои записи и отмена, /stop — не присылать напоминания.\n\n' +
    'Сообщения здесь никто не читает — по любым вопросам пишите нам: ' + CONFIG.CONTACT);
}

function onStart(msg) {
  dropAdminMenu_(msg.chat.id);
  const sub = upsertSubscriber(msg.chat.id, {
    username: msg.from.username || null, name: fullName(msg.from), active: true,
  });
  const booked = sendBookings(sub.chatId);                // брони и билеты из афиши
  const regs = getRegistrations();
  const found = upcomingFor(sub, regs);
  const fresh = recentUnmatched(regs).length;
  if (found.length) confirmTo(sub.chatId, found);
  // билеты есть, а записей через форму нет: «записей нет» не пишем, спрашиваем только о свежей несвязанной записи
  else if (!booked || fresh === 1) {
    if (!booked && !fresh && !upcomingShows(regs).length && welcomeToAfisha(sub.chatId)) return;
    handleNotFound(sub, regs, false);
  }
  openAfisha(sub.chatId);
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

/** Приветствие, когда у человека нет ни билетов, ни записей, а спектакли есть только в афише: одно сообщение с кнопкой. */
function welcomeToAfisha(chatId) {
  try {
    if (typeof rbShows_ !== 'function' || !rbShows_(true).length) return false;
    send(chatId, '🔔 Вы подключены к Studio MYXA. Билетов и записей на ближайшие спектакли у вас пока нет.\n\n' +
      'Выберите спектакль в афише — билет и напоминание придут сюда.\n\n' +
      '/my — мои билеты и записи, /stop — не присылать напоминания.',
      { reply_markup: { inline_keyboard: [[{ text: '🎭 Открыть афишу', web_app: { url: rbAppUrl_() } }]] } });
    return true;
  } catch (err) {
    console.error(err && err.stack || err);
    return false;
  }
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

/**
 * Записей человека не нашли. Если недавно была запись, которую бот ни с кем не связал,
 * — возможно, это она (в форме ник указан неточно): спрашиваем «это ваша?».
 * Иначе — «записей нет» и список спектаклей со ссылками на формы.
 */
function handleNotFound(sub, regs, viaPhone) {
  const cands = recentUnmatched(regs);
  if (cands.length === 1) {
    const r = cands[0];
    return send(sub.chatId, (viaPhone ? 'По номеру запись не нашлась. ' : '') +
      'Не нашёл вашу запись по нику или номеру, но совсем недавно была такая:\n\n' +
      '«' + r.show + '» — ' + r.dateText + '\n' +
      seatsLine(r.kids, r.adults).replace('Вы записаны: ', 'Мест: ') +
      'Запись сделана в ' + timeOf(r.stampText) + '.\n\nЭто ваша запись?', {
      reply_markup: { inline_keyboard: [[
        { text: '✅ Да, моя', callback_data: 'y|' + r.sheetId + '|' + r.row + '|' + digits(r.stampText) },
        { text: 'Нет', callback_data: 'n' },
      ]] },
    });
  }
  sendNoRecords(sub.chatId, regs, !sub.phone, viaPhone);
}

function sendNoRecords(chatId, regs, withPhone, viaPhone) {
  send(chatId, (viaPhone
    ? 'По этому номеру записей на ближайшие спектакли не нашёл. Вы всё равно подключены к напоминаниям.\n\n'
    : '🔔 Вы подключены к напоминаниям Studio MYXA.\n\n' +
      'Сейчас у вас нет записей на ближайшие спектакли, поэтому напоминать пока не о чем. ') +
    'Как только запишетесь через форму, я сам найду запись и напомню за сутки до спектакля. ' +
    'Заходить сюда ещё раз не нужно.\n\n' +
    '/my — мои записи, /stop — не присылать напоминания.',
    { reply_markup: { remove_keyboard: true } });
  sendAfisha(chatId, regs, withPhone);
}

/** Записи на будущие показы за последние 30 минут, которые бот ни с кем не связал. */
function recentUnmatched(regs) {
  const nowMs = stampMs(Utilities.formatDate(new Date(), CONFIG.TZ, 'dd.MM.yyyy HH:mm:ss'));
  const today = dayKey(0);
  const subs = getSubscribers();
  return regs.filter(r =>
    r.dateKey >= today && r.stamp && !r.chatId && !r.cancelMark &&
    nowMs - r.stamp <= 30 * 60e3 && nowMs - r.stamp >= -5 * 60e3 &&
    !subs.some(s => matches(s, r)));
}

/** «Да, моя» — дописываем в ячейку «Телеграм» метку [tg:chat_id] и подтверждаем. */
function onClaim(q, parts) {
  const chatId = String(q.message.chat.id), from = q.from || {};
  tg('editMessageReplyMarkup', { chat_id: chatId, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
  const sh = SpreadsheetApp.getActive().getSheets().find(s => String(s.getSheetId()) === parts[1]);
  const row = Number(parts[2]);
  const width = Math.max(CONFIG.COL_DATE, CONFIG.COL_CONTACT);
  const r = sh && row >= 2 && row <= sh.getLastRow() ? sh.getRange(row, 1, 1, width).getDisplayValues()[0] : null;
  if (!r || digits(r[0]) !== parts[3] || /\[tg:\d+\]/.test(r[CONFIG.COL_CONTACT - 1])) {
    return send(chatId, 'Не получилось связать запись. Напишите нам, пожалуйста: ' + CONFIG.CONTACT);
  }
  const cell = sh.getRange(row, CONFIG.COL_CONTACT);
  const old = String(r[CONFIG.COL_CONTACT - 1]).trim();
  cell.setValue((old ? old + ' ' : '') + '[tg:' + chatId + ']');
  wakeReminders();

  const sub = getSubscribers().find(s => s.chatId === chatId) || { chatId: chatId };
  confirmTo(chatId, upcomingFor(sub, getRegistrations()));
}

/** «21.10.2026 19:20:15» → «19:20» */
function timeOf(stampText) {
  const m = String(stampText || '').match(/(\d{1,2}):(\d{2})/);
  return m ? pad(m[1]) + ':' + m[2] : '';
}

/**
 * Ближайшие спектакли со ссылками на формы записи,
 * плюс подсказка для тех, кто уже записан, но не найден.
 */
function sendAfisha(chatId, regs, withPhone) {
  const byShow = new Map();   // sheetId → { show, dates[] }
  for (const s of upcomingShows(regs)) {
    if (!byShow.has(s.sheetId)) byShow.set(s.sheetId, { show: s.show, dates: [] });
    byShow.get(s.sheetId).dates.push(s.dateText);
  }
  const rows = [];
  let text = '';
  if (byShow.size) {
    text = 'Ближайшие спектакли, на которые можно записаться:\n\n';
    for (const [sheetId, x] of byShow) {
      text += '• «' + x.show + '» — ' + x.dates.join('; ') + '\n';
      const url = formUrl(sheetId);
      if (url) rows.push([{ text: '📝 Записаться: «' + x.show + '»', url: url }]);
    }
    text += '\n';
  }
  text += 'Уже записались, а я вас не вижу? Возможно, в форме ник или номер указаны по-другому — ' +
    'напишите нам: ' + CONFIG.CONTACT;
  if (withPhone) rows.push([{ text: '📱 Поискать по номеру телефона', callback_data: 'p' }]);
  send(chatId, text, rows.length ? { reply_markup: { inline_keyboard: rows } } : {});
}

/** Ссылка на форму записи, привязанную к листу спектакля (или null). */
function formUrl(sheetId) {
  const sh = SpreadsheetApp.getActive().getSheets().find(s => String(s.getSheetId()) === String(sheetId));
  const raw = sh && sh.getFormUrl ? sh.getFormUrl() : null;
  if (!raw) return null;
  const m = String(raw).match(/\/forms\/d\/(e\/)?([A-Za-z0-9_-]+)/);
  if (!m) return null;
  return 'https://docs.google.com/forms/d/' + (m[1] || '') + m[2] + '/viewform';
}

/** Просьба поделиться номером (по кнопке «Поискать по номеру телефона»). */
function askPhone(chatId) {
  send(chatId, 'Нажмите внизу «📱 Поделиться номером» — я поищу запись по нему.', {
    reply_markup: {
      keyboard: [[{ text: '📱 Поделиться номером', request_contact: true }]],
      resize_keyboard: true, one_time_keyboard: true,
    },
  });
}

function onContact(msg) {
  const c = msg.contact;
  if (c.user_id && c.user_id !== msg.from.id) {
    return send(msg.chat.id, 'Пришлите, пожалуйста, свой номер — кнопкой «Поделиться номером».');
  }
  const sub = upsertSubscriber(msg.chat.id, {
    username: msg.from.username || null, phone: normPhone(c.phone_number),
    name: fullName(msg.from), active: true,
  });
  const regs = getRegistrations();
  const found = upcomingFor(sub, regs);
  if (found.length) return confirmTo(sub.chatId, found);
  handleNotFound(sub, regs, true);
}

function onCallback(q) {
  tg('answerCallbackQuery', { callback_query_id: q.id });
  const chatId = q.message.chat.id;
  const parts = String(q.data || '').split('|');
  if (parts[0] === 'rb') return typeof rbViewerCallback_ === 'function' ? rbViewerCallback_(q) : null; // «Не приду» под билетом из афиши
  if (parts[0] === 'x') return askCancel(q, parts);     // «Не приду» → спросить «точно?»
  if (parts[0] === 'X') return onCancel(q, parts);      // «Да, не приду»
  if (parts[0] === 'k') return keepBooking(q, parts);   // «Нет, приду»
  if (parts[0] === 'p') return askPhone(chatId);         // «Поискать по номеру телефона»
  if (parts[0] === 'y') return onClaim(q, parts);        // «Да, это моя запись»
  if (parts[0] === 'n') {                                // «Нет, не моя»
    tg('editMessageReplyMarkup', { chat_id: chatId, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
    const sub = getSubscribers().find(s => s.chatId === String(chatId)) || {};
    return sendNoRecords(chatId, getRegistrations(), !sub.phone, false);
  }
  if (parts[0] !== 'm') return;
  // Старые кнопки ручного выбора (из сообщений до обновления): больше не записывают,
  // а показывают, где записаться.
  tg('editMessageReplyMarkup', { chat_id: chatId, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
  send(chatId, 'Записаться на спектакль можно только через форму. Как только запишетесь, ' +
    'я сам найду запись и напомню за сутки до спектакля.');
  sendAfisha(chatId, getRegistrations(), false);
}

function onStop(msg) {
  upsertSubscriber(msg.chat.id, { username: msg.from.username || null, name: fullName(msg.from), active: false });
  send(msg.chat.id, 'Хорошо, больше не буду напоминать. Чтобы снова включить — /start.',
    { reply_markup: { remove_keyboard: true } });
}

function onMy(msg) {
  const sub = getSubscribers().find(s => s.chatId === String(msg.chat.id));
  if (!sub) return onStart(msg);
  const booked = sendBookings(sub.chatId);                // брони и билеты из афиши
  const found = upcomingFor(sub, getRegistrations());
  if (!found.length) {
    if (booked) return;
    send(msg.chat.id, 'Пока у вас нет записей на ближайшие спектакли. ' +
      (sub.active ? 'Как только запишетесь, напомню за сутки до спектакля.' : 'Напоминания сейчас выключены. Включить — /start.'));
    return openAfisha(msg.chat.id);
  }
  send(msg.chat.id, 'Ваши записи:\n' + found.map(f => '• «' + f.show + '» — ' + f.dateText).join('\n') +
    '\n\nЕсли не сможете прийти, нажмите кнопку с нужным показом.' +
    (sub.active ? '' : '\n\nНапоминания сейчас выключены. Включить — /start.'),
    { reply_markup: { inline_keyboard: found.map(f => [cancelButton(f, true, false)]) } });
}

function confirmTo(chatId, found) {
  const list = found.map(f => '• «' + f.show + '» — ' + f.dateText).join('\n');
  send(chatId, (found.length > 1 ? 'Нашёл ваши записи:\n' : 'Нашёл вашу запись:\n') + list +
    '\n\nНапомню за сутки до начала. О следующих записях тоже буду напоминать сам — сюда заходить ещё раз не нужно.\n\n' +
    '/my — мои записи; там же можно отменить запись, если не сможете прийти.\n' +
    '/stop — не присылать напоминания.',
    { reply_markup: { remove_keyboard: true } });
}


/* =====================  РАССЫЛКА (каждое утро)  ===================== */

/**
 * Запускается по триггеру каждые REMINDER_CHECK_MINUTES минут.
 * «Сон»: бот помнит время ближайшего напоминания (NEXT_CHECK) и до него сразу выходит,
 * не читая таблицу. Будят его новая запись, подключение к боту и ручная правка листа спектакля.
 */
function sendReminders() {
  const props = PropertiesService.getScriptProperties();
  const nowMs = nowLocalMs();
  const next = Number(props.getProperty('NEXT_CHECK') || 0);
  if (next && nowMs < next) return;                       // спим: напоминать пока некого

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const before = CONFIG.REMINDER_HOURS_BEFORE * 3600e3;
    // все будущие напоминания подписчикам (уже наставшие и ещё нет)
    const all = collectTargets(r => r.startMs && nowMs < r.startMs && (!r.stamp || r.stamp <= r.startMs - before));
    const sentSh = sheet(CONFIG.SENT, SENT_HEAD);
    const sent = readSentKeys(sentSh);
    let wake = nowMs + CONFIG.SAFETY_CHECK_HOURS * 3600e3;  // страховочная проверка
    for (const t of all) {
      const key = t.chatId + '|' + t.show + '|' + t.dateText;
      if (sent.has(key)) continue;
      const at = t.startMs - before;
      if (nowMs < at) { wake = Math.min(wake, at); continue; }   // ещё рано — запомним, когда проснуться
      const r = sendReminder(t.chatId, t, false);
      if (r.ok) {
        sentSh.appendRow([t.chatId, t.name, t.show, t.dateText, now()]);
        sent.add(key);
      } else if (r.error_code === 403) {
        upsertSubscriber(t.chatId, { active: false });   // человек заблокировал бота
      } else {
        wake = nowMs;                                      // не ушло — попробуем на следующем запуске
      }
      Utilities.sleep(60);
    }
    props.setProperty('NEXT_CHECK', String(wake));
  } finally {
    lock.releaseLock();
  }
}

/** Разбудить проверку напоминаний: на ближайшем запуске бот перечитает таблицу. */
function wakeReminders() {
  PropertiesService.getScriptProperties().deleteProperty('NEXT_CHECK');
}

/**
 * Кому пора напомнить сейчас: до начала показа осталось не больше REMINDER_HOURS_BEFORE часов,
 * показ ещё не начался, и записались раньше момента напоминания
 * (тем, кто записался меньше чем за сутки, отдельное напоминание не шлём — запись и так свежая).
 */
function collectDue(nowMs) {
  const before = CONFIG.REMINDER_HOURS_BEFORE * 3600e3;
  return collectTargets(r => r.startMs && nowMs >= r.startMs - before && nowMs < r.startMs &&
    (!r.stamp || r.stamp <= r.startMs - before));
}

/** Кому и о чём напомнить: по записям, которые проходят фильтр. */
function collectTargets(filterFn) {
  const regs = getRegistrations().filter(r => !r.cancelMark && filterFn(r));
  const subs = getSubscribers().filter(s => s.active);
  const out = new Map();
  // Если человек записался на один показ несколько раз, места берём из последней записи
  const add = (s, r) => {
    const k = s.chatId + '|' + r.show + '|' + r.dateText;
    const prev = out.get(k);
    if (prev && (prev.stamp || 0) >= (r.stamp || 0)) return;
    out.set(k, { chatId: s.chatId, name: s.name, username: s.username, show: r.show,
      sheetId: r.sheetId, dateText: r.dateText, startMs: r.startMs,
      kids: r.kids, adults: r.adults, stamp: r.stamp || 0 });
  };
  for (const r of regs) for (const s of subs) if (matches(s, r)) add(s, r);
  const cancelled = getCancelled();
  return Array.from(out.values()).filter(t => !isCancelled(cancelled, t.chatId, t));
}

function sendReminder(chatId, t, isTest) {
  // «23 мая 2026 в 16:00» → день «23 мая», время «16:00» (год в напоминании за сутки не нужен)
  const m = String(t.dateText).match(/^(.*?)(?:\s+\d{4})?\s+в\s+(\d{1,2}:\d{2})/);
  const day = m ? m[1].trim() : t.dateText, time = m ? m[2] : '';
  const seats = seatsLine(t.kids, t.adults).replace('Вы записаны: ', 'Забронировано мест: ');
  const subs = {
    kind: (CONFIG.SHOW_KIND && CONFIG.SHOW_KIND[t.show]) || 'спектакль',
    show: t.show, day: day, time: time, date: t.dateText,
    seats: seats, address: CONFIG.ADDRESS, contact: CONFIG.CONTACT,
  };
  const text = CONFIG.REMINDER_TEXT
    .replace(/\{(\w+)\}/g, (all, k) => (k in subs ? subs[k] : all))
    .replace(/\n{3,}/g, '\n\n');   // если строки про места нет — без лишней пустой строки
  return send(chatId, text, { reply_markup: { inline_keyboard: [[cancelButton(t, false, isTest)]] } });
}

/** Кнопка отмены. В напоминании — «Не смогу прийти», в списке /my — с названием и датой. */
function cancelButton(r, inList, isTest) {
  return {
    text: inList ? '😔 Не приду: «' + r.show + '», ' + r.dateText : '😔 Не смогу прийти',
    callback_data: ['x', r.sheetId, digits(r.dateText), (isTest ? 't' : '') + (inList ? 'l' : '')].join('|'),
  };
}

/** «Вы записаны: 1 ребёнок и 2 взрослых.» — или пусто, если мест не знаем */
function seatsLine(kids, adults) {
  const parts = [];
  if (kids) parts.push(kids + ' ' + plural(kids, 'ребёнок', 'ребёнка', 'детей'));
  if (adults) parts.push(adults + ' ' + plural(adults, 'взрослый', 'взрослых', 'взрослых'));
  return parts.length ? 'Вы записаны: ' + parts.join(' и ') + '.\n' : '';
}

function plural(n, one, few, many) {
  const a = n % 10, b = n % 100;
  if (a === 1 && b !== 11) return one;
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return few;
  return many;
}


/* =====================  «НЕ СМОГУ ПРИЙТИ»  ===================== */

/** Первое нажатие: вместо кнопки показываем «Да, не приду / Нет, приду». */
function askCancel(q, parts) {
  const tail = parts.slice(1).join('|');
  editRow(q, parts[1], parts[2], [
    { text: '✅ Да, не приду', callback_data: 'X|' + tail },
    { text: '↩️ Нет, приду', callback_data: 'k|' + tail },
  ]);
}

/** «Нет, приду» — возвращаем кнопку как была. */
function keepBooking(q, parts) {
  const flags = parts[3] || '';
  const r = findShow(parts[1], parts[2]) || { show: '', dateText: '', sheetId: parts[1] };
  if (!r.dateText) r.dateText = parts[2];
  editRow(q, parts[1], parts[2], [cancelButton(r, flags.includes('l'), flags.includes('t'))]);
}

/** Заменяет (или убирает, если newRow = null) строку кнопок, относящуюся к показу sheetId+dateDigits. */
function editRow(q, sheetId, dateDigits, newRow) {
  const kb = ((q.message.reply_markup || {}).inline_keyboard) || [];
  const out = [];
  for (const row of kb) {
    const hit = row.some(b => {
      const p = String(b.callback_data || '').split('|');
      return p[1] === String(sheetId) && p[2] === String(dateDigits);
    });
    if (!hit) out.push(row);
    else if (newRow) out.push(newRow);
  }
  tg('editMessageReplyMarkup', { chat_id: q.message.chat.id, message_id: q.message.message_id,
    reply_markup: { inline_keyboard: out } });
}

function findShow(sheetId, dateDigits) {
  return getRegistrations().find(r => String(r.sheetId) === String(sheetId) && digits(r.dateText) === String(dateDigits)) || null;
}

/** «Да, не приду»: отменяем запись. */
function onCancel(q, parts) {
  const chatId = String(q.message.chat.id);
  const sheetId = parts[1], dateDigits = parts[2];
  const flags = parts[3] || '', isTest = flags.includes('t');
  const from = q.from || {};

  // найти показ (и места этого человека, если запись нашлась)
  const regs = getRegistrations().filter(r => String(r.sheetId) === sheetId && digits(r.dateText) === dateDigits);
  const sub = getSubscribers().find(s => s.chatId === chatId) ||
    { chatId: chatId, username: from.username ? from.username.toLowerCase() : null, phone: null, name: fullName(from) };
  const mineAll = regs.filter(r => matches(sub, r)).sort((a, b) => (b.stamp || 0) - (a.stamp || 0));
  const mine = mineAll.find(r => !r.cancelMark);
  const any = mine || mineAll[0] || regs[0];
  const show = any ? any.show : 'спектакль';
  const dateText = any ? any.dateText : '';
  const kids = mine ? mine.kids : 0, adults = mine ? mine.adults : 0;

  editRow(q, sheetId, dateDigits, null);   // убрать кнопки этого показа

  if (!any) {
    return send(chatId, 'Не нашёл этот показ в таблице. Если не сможете прийти, напишите нам: ' + CONFIG.CONTACT);
  }
  if (!isTest) {
    if (any.dateKey < dayKey(0)) {
      return send(chatId, 'Этот показ уже прошёл.');
    }
    const ref = { show: show, dateText: dateText, stamp: mine ? mine.stamp : -1 };
    if ((!mine && mineAll.length) || isCancelled(getCancelled(), chatId, ref)) {
      return send(chatId, 'Вы уже сообщили, что не придёте на «' + show + '» — ' + dateText + '. Спасибо!');
    }
  }

  send(chatId, 'Спасибо, что предупредили! Отменили вашу запись на «' + show + '» — ' + dateText +
    '. Напоминание об этом показе больше не придёт.\n' +
    'Будем рады видеть вас на других спектаклях 🙂');

  if (!isTest) {
    const sh = sheet(CONFIG.CANCELLED, CANCEL_HEAD);
    sh.getRange(sh.getLastRow() + 1, 1, 1, CANCEL_HEAD.length).setNumberFormat('@').setValues([[
      chatId, fullName(from), from.username || '', show, dateText, String(kids || ''), String(adults || ''), now(),
    ]]);
    if (mine) markRowCancelled(mine);
  }
}


/** Ставит в ячейку «Телеграм» записи пометку «[отказ]» — её видно в таблице, и бот её больше не учитывает. */
function markRowCancelled(r) {
  const sh = SpreadsheetApp.getActive().getSheets().find(s => String(s.getSheetId()) === String(r.sheetId));
  if (!sh || !r.row) return;
  const cell = sh.getRange(r.row, CONFIG.COL_CONTACT);
  const old = String(cell.getDisplayValue()).trim();
  if (!/\[отказ\]/i.test(old)) cell.setValue((old ? old + ' ' : '') + '[отказ]');
}

/** Отказы: «chat_id|спектакль|дата» → когда отменил (мс). */
function getCancelled() {
  const sh = sheet(CONFIG.CANCELLED, CANCEL_HEAD);
  const n = sh.getLastRow() - 1, map = new Map();
  if (n < 1) return map;
  for (const r of sh.getRange(2, 1, n, CANCEL_HEAD.length).getDisplayValues()) {
    const k = r[0] + '|' + r[3] + '|' + r[4], t = stampMs(r[7]);
    if (!map.has(k) || map.get(k) < t) map.set(k, t);
  }
  return map;
}

/**
 * Отменена ли запись. Если человек после отмены снова записался через форму
 * на тот же показ (новая строка свежее отмены) — запись снова действует.
 */
function isCancelled(map, chatId, r) {
  const c = map.get(String(chatId) + '|' + r.show + '|' + r.dateText);
  return c !== undefined && !((r.stamp || 0) > c);
}


/* =====================  НОВАЯ ЗАПИСЬ ЧЕРЕЗ ФОРМУ  ===================== */

/** Срабатывает сам, когда любая из форм добавляет строку в таблицу. */
function onNewRegistration(e) {
  if (!e || !e.range) return;
  wakeReminders();                       // новая запись — пусть бот пересчитает ближайшее напоминание
  const sh = e.range.getSheet(), row = e.range.getRow();
  try { confirmNewToGuest(sh, row); } catch (err) { console.error(err && err.stack || err); }
}

/** Если записавшийся уже подключён к боту — сразу подтверждаем ему запись. */
function confirmNewToGuest(sh, rowNum) {
  if (String(sh.getRange(1, 1).getDisplayValue()).trim() !== CONFIG.REG_HEADER) return;
  const width = Math.max(CONFIG.COL_DATE, CONFIG.COL_KIDS, CONFIG.COL_ADULTS, CONFIG.COL_CONTACT);
  const r = sh.getRange(rowNum, 1, 1, width).getDisplayValues()[0];
  const dateText = String(r[CONFIG.COL_DATE - 1]).trim();
  const dk = parseShowDate(dateText, r[0]);
  if (!dk || dk < dayKey(0)) return;
  const c = parseContact(r[CONFIG.COL_CONTACT - 1]);
  const kids = toInt(r[CONFIG.COL_KIDS - 1]), adults = toInt(r[CONFIG.COL_ADULTS - 1]);
  const start = showStartMs(dateText, dk);
  const soon = start && start - nowLocalMs() <= CONFIG.REMINDER_HOURS_BEFORE * 3600e3;
  for (const s of getSubscribers()) {
    if (!s.active || !matches(s, c)) continue;
    send(s.chatId, '✅ Вижу вашу запись: «' + sh.getName() + '» — ' + dateText + '.\n' +
      seatsLine(kids, adults) +
      (soon ? 'Ждём вас! Адрес: ' + CONFIG.ADDRESS + '.' : 'Напомню за сутки до начала.') +
      '\n\n/my — мои записи; там же можно отменить запись.');
  }
}


/* =====================  ПРОВЕРКИ (запускать вручную)  ===================== */

/** Показывает в журнале, кому завтра уйдут напоминания. Ничего не отправляет. */
function previewTomorrow() {
  const now = nowLocalMs(), before = CONFIG.REMINDER_HOURS_BEFORE * 3600e3;
  const next = Number(PropertiesService.getScriptProperties().getProperty('NEXT_CHECK') || 0);
  console.log(next && next > now
    ? 'Бот спит до ' + new Date(next).toISOString().slice(0, 16).replace('T', ' ') + ' (местное время)'
    : 'Бот проверит таблицу на ближайшем запуске');
  // всё, что уйдёт в ближайшие сутки, с временем отправки
  const t = collectTargets(r => r.startMs && r.startMs - before < now + 24 * 3600e3 && now < r.startMs &&
    (!r.stamp || r.stamp <= r.startMs - before));
  const sent = readSentKeys(sheet(CONFIG.SENT, SENT_HEAD));
  console.log('Напоминаний в ближайшие сутки: ' + t.length);
  t.sort((a, b) => a.startMs - b.startMs).forEach(x => {
    const at = new Date(x.startMs - before).toISOString().slice(0, 16).replace('T', ' ');
    const done = sent.has(x.chatId + '|' + x.show + '|' + x.dateText);
    console.log('→ ' + (x.name || x.chatId) + ': «' + x.show + '» ' + x.dateText +
      (done ? ' — уже отправлено' : ' — отправка ~' + at));
  });
}

/** Записи, в которых не удалось распознать ни ник, ни номер. */
function auditContacts() {
  const bad = getRegistrations().filter(r => !r.username && !r.phone);
  console.log('Нераспознанных контактов: ' + bad.length);
  bad.forEach(r => console.log('«' + r.show + '» ' + r.dateText + ': "' + r.raw + '"'));
}


/* =====================  ДАННЫЕ  ===================== */

function getRegistrations() {
  const out = [];
  for (const sh of SpreadsheetApp.getActive().getSheets()) {
    if (String(sh.getRange(1, 1).getDisplayValue()).trim() !== CONFIG.REG_HEADER) continue;
    const n = sh.getLastRow() - 1;
    if (n < 1) continue;
    const width = Math.max(CONFIG.COL_DATE, CONFIG.COL_KIDS, CONFIG.COL_ADULTS, CONFIG.COL_CONTACT);
    const rows = sh.getRange(2, 1, n, width).getDisplayValues();
    rows.forEach((r, i) => {
      const dateText = String(r[CONFIG.COL_DATE - 1]).trim();
      const dk = parseShowDate(dateText, r[0]);
      if (!dk) return;
      const raw = String(r[CONFIG.COL_CONTACT - 1]);
      const c = parseContact(raw);
      out.push({ show: sh.getName(), sheetId: sh.getSheetId(), row: i + 2, dateText: dateText, dateKey: dk,
        username: c.username, phone: c.phone, nameKey: c.nameKey || null, chatId: c.chatId || null,
        cancelMark: c.cancelMark, raw: raw,
        kids: toInt(r[CONFIG.COL_KIDS - 1]), adults: toInt(r[CONFIG.COL_ADULTS - 1]),
        stamp: stampMs(r[0]), stampText: String(r[0]), startMs: showStartMs(dateText, dk) });
    });
  }
  return out;
}

function upcomingShows(regs) {
  const today = dayKey(0), seen = new Set(), out = [];
  for (const r of regs) {
    const k = r.sheetId + '|' + r.dateText;
    if (r.dateKey >= today && !seen.has(k)) { seen.add(k); out.push(r); }
  }
  return out.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
}

/** Ближайшие записи человека — без отменённых. Из повторных записей на один показ берём самую свежую. */
function upcomingFor(sub, regs) {
  const today = dayKey(0), best = new Map();
  const add = r => {
    const k = r.show + '|' + r.dateText, prev = best.get(k);
    if (!prev || (r.stamp || 0) > (prev.stamp || 0)) best.set(k, r);
  };
  for (const r of regs) if (r.dateKey >= today && !r.cancelMark && matches(sub, r)) add(r);
  const cancelled = getCancelled();
  return Array.from(best.values())
    .filter(r => !isCancelled(cancelled, sub.chatId, r))
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey));
}

/** Совпадает ли подписчик с записью: по нику, по номеру или по имени и фамилии. */
function matches(sub, r) {
  if (r.chatId && String(sub.chatId) === String(r.chatId)) return true;
  if (sub.username && r.username && sub.username === r.username) return true;
  if (sub.phone && r.phone && sub.phone === r.phone) return true;
  const sk = sub.nameKey !== undefined ? sub.nameKey : nameKey(sub.name);
  return Boolean(sk && r.nameKey && sk === r.nameKey);
}

function getSubscribers() {
  const sh = sheet(CONFIG.SUBSCRIBERS, SUB_HEAD);
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, SUB_HEAD.length).getDisplayValues().map((r, i) => ({
    row: i + 2, chatId: String(r[0]), username: String(r[1]).toLowerCase() || null,
    phone: String(r[2]) || null, name: r[3], created: r[4], active: r[5] === 'да',
  }));
}

function upsertSubscriber(chatId, patch) {
  wakeReminders();                       // новый подписчик или новый номер — могли появиться напоминания
  const sh = sheet(CONFIG.SUBSCRIBERS, SUB_HEAD);
  let s = getSubscribers().find(x => x.chatId === String(chatId));
  if (!s) s = { row: sh.getLastRow() + 1, chatId: String(chatId), username: null, phone: null,
    name: '', created: now(), active: true };
  if ('username' in patch) s.username = patch.username ? String(patch.username).toLowerCase() : null;
  if (patch.phone) s.phone = patch.phone;
  if (patch.name) s.name = patch.name;
  if ('active' in patch) s.active = patch.active;
  sh.getRange(s.row, 1, 1, SUB_HEAD.length).setNumberFormat('@').setValues([[
    s.chatId, s.username || '', s.phone || '', s.name || '', s.created, s.active ? 'да' : 'нет',
  ]]);
  return s;
}

function readSentKeys(sh) {
  const n = sh.getLastRow() - 1;
  if (n < 1) return new Set();
  return new Set(sh.getRange(2, 1, n, 4).getDisplayValues().map(r => r[0] + '|' + r[2] + '|' + r[3]));
}

function sheet(name, head) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name, ss.getSheets().length);
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}


/* =====================  РАЗБОР ЗНАЧЕНИЙ ИЗ ФОРМЫ  ===================== */

/** «@Nick», «nick», «t.me/Nick», «@ nick», «+381 64 …», «@nick 8981…» → { username, phone } */
function parseContact(raw) {
  let s = String(raw || '').trim();
  const out = { username: null, phone: null, chatId: null, cancelMark: false };
  // пометка «[отказ]», которую бот ставит, когда запись отменена
  if (/\[отказ\]/i.test(s)) {
    out.cancelMark = true;
    s = s.replace(/\[отказ\]/ig, ' ').trim();
  }
  // метка, которую бот дописывает, когда человек подтвердил «это моя запись»
  const tm = s.match(/\[tg:(\d+)\]/);
  if (tm) {
    out.chatId = tm[1];
    s = s.replace(tm[0], ' ').trim();
  }
  const pm = s.match(/(?<![A-Za-z_])\+?\d[\d\s\-()]{7,}\d/);
  if (pm) {
    out.phone = normPhone(pm[0]);
    s = s.replace(pm[0], ' ').trim();
  }
  s = s.replace(/^https?:\/\//i, '').replace(/^(www\.)?(t|telegram)\.me\//i, '');
  let cand = null;
  const at = s.match(/@\s*([A-Za-z0-9_]+)/);
  if (at) cand = at[1];
  else if (s && !/\s/.test(s)) cand = s;          // «Inna Topal» — это имя, а не ник
  if (cand && /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(cand)) out.username = cand.toLowerCase();
  // ни ника, ни номера — возможно, человек вписал имя и фамилию («Анна Петрова»)
  if (!out.username && !out.phone) out.nameKey = nameKey(s);
  return out;
}

/**
 * «Анна Петрова» и «Петрова Анна» → «анна петрова».
 * Только если в имени хотя бы два слова: одно «Ксюша» слишком легко совпадёт с чужим.
 */
function nameKey(s) {
  const words = String(s || '').toLowerCase().replace(/ё/g, 'е')
    .split(/[^a-zа-я]+/).filter(w => w.length >= 2);
  return words.length >= 2 ? words.sort().join(' ') : null;
}

/** Приводит номер к международному виду без «+»: 79…, 381… */
function normPhone(s) {
  let d = String(s || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 11 && d[0] === '8') d = '7' + d.slice(1);      // РФ: 8 9xx → 7 9xx
  else if (d.length === 10 && d[0] === '9') d = '7' + d;          // РФ без кода страны
  else if (d[0] === '0') d = '381' + d.slice(1);                  // Сербия: 06x → 3816x
  return d.length >= 10 ? d : null;
}

/**
 * «25 октября 2026 в 16:00» → «2026-10-25».
 * Если года в дате нет («23 мая в 16:00»), он берётся из отметки времени записи.
 */
function parseShowDate(text, stamp) {
  const m = String(text || '').toLowerCase().match(/(\d{1,2})\s+([а-яё]+)(?:\s+(\d{4}))?/);
  if (!m || !MONTHS[m[2]]) return null;
  const day = Number(m[1]), month = MONTHS[m[2]];
  if (m[3]) return m[3] + '-' + pad(month) + '-' + pad(day);
  const reg = parseStamp(stamp);
  let year = reg ? reg.year : Number(Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyy'));
  if (reg && month < reg.month - 1) year += 1;   // записались в декабре на январь
  return year + '-' + pad(month) + '-' + pad(day);
}

function parseStamp(stamp) {
  const s = String(stamp || '');
  let m = s.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (m) return { month: +m[2], year: +m[3] };
  m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return { month: +m[1], year: +m[3] };
  m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return { month: +m[2], year: +m[1] };
  return null;
}


/* =====================  МЕЛОЧИ  ===================== */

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

function dayKey(offsetDays) {
  return Utilities.formatDate(new Date(Date.now() + offsetDays * 864e5), CONFIG.TZ, 'yyyy-MM-dd');
}
function now() { return Utilities.formatDate(new Date(), CONFIG.TZ, 'dd.MM.yyyy HH:mm'); }
function pad(n) { return String(n).padStart(2, '0'); }
function toInt(v) { const n = parseInt(String(v).replace(/\D/g, ''), 10); return isNaN(n) ? 0 : n; }

/** «19.05.2026 16:45:14» → миллисекунды (для сравнения, какая запись свежее) */
/** «Сейчас» в той же системе, что stampMs: местное время Белграда как будто в UTC. */
function nowLocalMs() {
  return stampMs(Utilities.formatDate(new Date(), CONFIG.TZ, 'dd.MM.yyyy HH:mm:ss'));
}

/** Начало показа в той же системе, что stampMs. Без времени в дате — 12:00. */
function showStartMs(dateText, dateKeyStr) {
  const d = String(dateKeyStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!d) return 0;
  const t = String(dateText).match(/(\d{1,2}):(\d{2})/);
  return Date.UTC(+d[1], +d[2] - 1, +d[3], t ? +t[1] : 12, t ? +t[2] : 0);
}

function stampMs(s) {
  const m = String(s || '').match(/(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return 0;
  return Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0));
}
function digits(s) { return String(s).replace(/\D/g, ''); }
function fullName(u) { return [u.first_name, u.last_name].filter(Boolean).join(' '); }

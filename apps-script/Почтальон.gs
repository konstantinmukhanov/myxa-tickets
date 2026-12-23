/**
 * Почтальон.gs — отправляет письма афиши Studio MYXA с почты студии.
 *
 * Это ОТДЕЛЬНЫЙ проект Apps Script в аккаунте Gmail студии (не в таблице записи). Зритель видит адрес студии,
 * и его ответы приходят туда же. Письма составляет «Бронь.gs»; здесь — только отправка.
 *
 * Установка (из аккаунта студии):
 *   1. script.google.com → «Новый проект» → вставить этот файл.
 *   2. Выбрать функцию setupMail → «Выполнить» → разрешить отправку писем. На почту студии придёт пробное письмо,
 *      а в журнале будет ключ — он понадобится в шаге 4.
 *   3. «Начать развёртывание» → «Новое развёртывание» → «Веб-приложение»: запуск от имени «Я», доступ «Все».
 *      Скопировать адрес, он оканчивается на /exec.
 *   4. В проекте таблицы записи → «Свойства скрипта»: MAIL_URL — этот адрес, MAIL_KEY — ключ из журнала.
 *
 * Без ключа отправить ничего нельзя. Лимит обычного Gmail — 100 писем в сутки, остаток приходит в каждом ответе.
 */

const MAIL_NAME = 'Studio MYXA';

function setupMail() {
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty('MAIL_KEY');
  if (!key) {
    key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    props.setProperty('MAIL_KEY', key);
  }
  const me = Session.getEffectiveUser().getEmail();
  MailApp.sendEmail({ to: me, subject: 'Почтальон Studio MYXA подключён', body: 'Это пробное письмо. С этого адреса зрителям будут приходить билеты.', name: MAIL_NAME });
  console.log('Готово ✅ Письма будут уходить с адреса ' + me + '. Осталось на сегодня: ' + MailApp.getRemainingDailyQuota() + '.\n\n' +
    'Ключ для свойства MAIL_KEY в проекте таблицы записи (никому не пересылайте):\n' + key + '\n\n' +
    'Дальше: «Начать развёртывание» → «Новое развёртывание» → «Веб-приложение», запуск от имени «Я», доступ «Все».');
}

function doPost(e) {
  const out = function (o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); };
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return out({ ok: false, error: 'неверный запрос' });
  }
  const key = PropertiesService.getScriptProperties().getProperty('MAIL_KEY');
  if (!key || !req || String(req.key) !== key) return out({ ok: false, error: 'неверный ключ' });
  const left = MailApp.getRemainingDailyQuota();
  if (req.action === 'quota') return out({ ok: true, left: left });
  if (req.action !== 'send') return out({ ok: false, error: 'неизвестное действие', left: left });
  if (left < 1) return out({ ok: false, error: 'лимит писем на сегодня исчерпан', left: 0 });
  // один получатель: список адресов через запятую не принимаем
  if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(String(req.to || ''))) return out({ ok: false, error: 'неверный адрес', left: left });
  try {
    const mail = {
      to: String(req.to), subject: String(req.subject || MAIL_NAME).slice(0, 200), name: MAIL_NAME,
      htmlBody: String(req.html || ''), body: plain_(String(req.html || '')),
    };
    const images = (req.images || []).slice(0, 6);
    if (images.length) {
      mail.inlineImages = {};
      mail.attachments = [];
      images.forEach(function (i) {
        const bytes = Utilities.base64Decode(i.data);
        mail.inlineImages[i.cid] = Utilities.newBlob(bytes, 'image/png', i.name);
        mail.attachments.push(Utilities.newBlob(bytes, 'image/png', i.name)); // и вложением: картинки в письмах бывают отключены
      });
    }
    MailApp.sendEmail(mail);
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    return out({ ok: false, error: String(err && err.message ? err.message : err).slice(0, 200), left: MailApp.getRemainingDailyQuota() });
  }
  return out({ ok: true, left: MailApp.getRemainingDailyQuota() });
}

/** Текстовая версия письма — для программ, которые не показывают HTML. */
function plain_(html) {
  return html
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, '\n$2: $1\n')
    .replace(/<br\s*\/?>/g, '\n').replace(/<\/div>/g, '\n').replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n').trim();
}

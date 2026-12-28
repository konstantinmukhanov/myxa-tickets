// Сквозная проверка афиши в Chromium: мини-приложение (book/) и сайт (afisha/, studio/). За API — настоящие Билеты.gs + Бронь.gs + Почтальон.gs.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { install, installMail, initData } = require('./gas');

const S = install();
const src = ['Билеты.gs', 'Бронь.gs'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'apps-script', f), 'utf8')).join('\n');
vm.runInThisContext(src, { filename: 'Билеты.gs+Бронь.gs' });
let NOW = 0;
const at = (s) => { NOW = Utilities.parseDate(s, 'Europe/Belgrade', 'dd.MM.yyyy HH:mm').getTime(); Object.keys(S.cache).forEach((k) => { if (/^rb_public/.test(k)) delete S.cache[k]; }); };
at('10.01.2027 12:00');
globalThis.rbNowMs_ = () => NOW;
globalThis.tkToday_ = () => Number(Utilities.formatDate(new Date(NOW), 'Europe/Belgrade', 'yyyyMMdd'));
const TK_TOKEN = '111:TICKETS';
const RB_TOKEN = '222:REMINDER';
Object.assign(S.props, { TK_BOT_TOKEN: TK_TOKEN, BOT_TOKEN: RB_TOKEN, WEBAPP_URL: 'https://script.google.com/macros/s/ABC/exec', TK_SCANNER_URL: 'https://example.github.io/' });
const bot = (upd) => tkDoPost({ parameter: { tk: 'bot', key: S.props.TK_WEBHOOK_KEY }, postData: { contents: JSON.stringify(upd) } });
const K = { id: 111, first_name: 'Константин' };
const link = tkSetup();
bot({ update_id: 5, message: { chat: { id: 111, type: 'private' }, from: K, text: '/start inv_' + link.split('inv_')[1] } });
const tpl = 'https://docs.google.com/presentation/d/' + __makeTgTemplate() + '/edit';
const show = (code, title, date, time, cap, kind, url, o) => {
  const r = [code, title, date, time, cap, 2000, 6400, 'Studio MYXA', '', 5100, 'Нови-Сад, Максима Горког 53', '4–8 лет', 3600, kind, tpl, '', '', '', url || '', ''];
  Object.assign(r, o || {});
  return r;
};
[show('D-2001-18', 'Соловей', '20.01.2027', '18:00', 26, 'донат'),
  show('B-2101-16', 'Финдус и Рождество', '21.01.2027', '16:00', 26, 'да'),
  show('B-2101-18', 'Финдус и Рождество', '21.01.2027', '18:00', 26, 'да', 'https://tickets.example/findus'),
  show('B-2301-18', 'Финдус и Рождество', '23.01.2027', '18:00', 22, 'да', 'https://tickets.example/findus23'),
  show('L-2201-15', 'Почтальон для Клауса', '22.01.2027', '15:00', '', 'онлайн', 'https://tickets.example/klaus', { 5: 2500, 6: 8000, 9: 6750, 12: '', 7: 'KC Grad', 10: 'Braće Krsmanović 4, Beograd', 11: '7–12 лет' }),
].forEach((r) => S.sheets['Показы'].appendRow(r));
const appUrl = rbSetup().replace('https://konstantinmukhanov.github.io/myxa-tickets/', 'https://pages.test/');
const plays = S.sheets['Спектакли'].rows;
Object.assign(plays.find((r) => r[0] === 'Соловей'), { 2: 'Сказка Андерсена в театре предметов.', 3: '40 минут' });
plays.push(['Оловянный солдатик', 'studio/findus.jpg', 'История стойкого солдатика и бумажной балерины. '.repeat(6) + '\n\nЧитают двое', '50 минут', '6+ лет'], ['Муми-тролль и комета', '', 'Кукольный спектакль.', '', '']); // показов нет — репертуар
// часть мест уже занята: 22 продано на 21.01 18:00 и все на 23.01
const tk = S.sheets['Билеты'];
for (let i = 0; i < 22; i++) tk.appendRow(['X' + i, 'B-2101-18', 'обычный', 2000, 'продан', 'b', new Date(), new Date(), 'К', '', '', '']);
for (let i = 0; i < 22; i++) tk.appendRow(['Y' + i, 'B-2301-18', 'обычный', 2000, 'продан', 'b', new Date(), new Date(), 'К', '', '', '']);

const ANNA = { id: 901, first_name: 'Анна', last_name: 'Петрова', username: 'anna_p' };
const nb = (s) => String(s).replace(/\u00a0/g, ' ');
const bookings = () => S.sheets['Брони'].rows.slice(1).filter((r) => r && r[0]);

(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  const root = path.join(__dirname, '..');
  const apiCalls = [];
  let hang = 0;
  const mk = async (viewport) => {
    const ctx = await browser.newContext({ viewport: viewport || { width: 390, height: 844 }, deviceScaleFactor: 2 });
    await ctx.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.host === 'script.google.com') {
        apiCalls.push(u.href);
        if (hang > 0 && u.searchParams.get('tk') === 'rb') { hang--; return; } // запрос «повис»: ответа не будет
        const out = tkDoPost({ parameter: { tk: u.searchParams.get('tk') }, postData: { contents: r.request().postData() } });
        return r.fulfill({ contentType: 'application/json', body: out ? out.content : 'ok', headers: { 'Access-Control-Allow-Origin': '*' } });
      }
      let p = u.pathname.replace(/\/$/, '/index.html');
      if (u.host === 'konstantinmukhanov.github.io') p = p.replace('/myxa-tickets', '');
      else if (u.host !== 'pages.test') return r.fulfill({ body: '' });
      p = p.replace(/^\/stand\//, '/');
      const file = path.join(root, p);
      const type = { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.css': 'text/css', '.js': 'text/javascript' }[path.extname(p)] || 'text/html';
      return fs.existsSync(file) ? r.fulfill({ contentType: type, body: fs.readFileSync(file) }) : r.fulfill({ status: 404, body: '' });
    });
    return ctx;
  };
  const shots = path.join(__dirname, 'shots');
  fs.mkdirSync(shots, { recursive: true });
  const errors = [];
  const watch = (p) => { p.on('pageerror', (e) => errors.push(e.message)); return p; };
  const shot = (p, n) => p.screenshot({ path: path.join(shots, n + '.png'), fullPage: true });
  const check = (cond, msg) => { if (!cond) throw new Error(msg); };

  /* ---------- мини-приложение ---------- */
  const ctx = await mk();
  await ctx.addInitScript(({ initData }) => {
    const mb = { text: '', shown: false, enabled: true, cb: null };
    window.__mb = mb;
    window.Telegram = { WebApp: {
      initData, initDataUnsafe: {}, ready() {}, expand() {}, close() { window.__closed = true; },
      setHeaderColor() {}, setBackgroundColor() {}, isVersionAtLeast: () => true, openLink(u) { window.__opened = u; },
      requestWriteAccess(cb) { window.__asked = (window.__asked || 0) + 1; cb(true); },
      showConfirm(t, cb) { cb(true); }, showAlert(t) { window.__alert = t; },
      HapticFeedback: { notificationOccurred() {} },
      BackButton: { show() {}, hide() {}, onClick() {} },
      MainButton: {
        setParams() {}, setText(t) { mb.text = t; }, show() { mb.shown = true; }, hide() { mb.shown = false; },
        enable() { mb.enabled = true; }, disable() { mb.enabled = false; }, showProgress() {}, hideProgress() {},
        onClick(cb) { mb.cb = cb; },
      },
    } };
  }, { initData: initData(RB_TOKEN, ANNA) });
  const page = watch(await ctx.newPage());

  await page.goto(appUrl);
  await page.waitForSelector('#list:not(.hidden)');
  const list = nb(await page.textContent('#shows'));
  check(/чт, 21 января · 16:00/.test(list) && /Свободно 4 места из 26/.test(list) && /Вход за донат/.test(list) && /40 минут/.test(list), 'афиша: ' + list);
  check(/Для брони мест нет/.test(list), 'наши места кончились, онлайн-продажа осталась');
  check(/Билеты только онлайн/.test(list) && /2 500на 1, дин\.6 750на 38 000на 4/.test(list), 'цены у показа только онлайн: ' + list);
  check(!(await page.$('[data-book="L-2201-15"]')), 'кнопки брони у показа только онлайн нет');
  check(await page.$$eval('[data-buy]', (a) => a.length) === 3, 'кнопки «Купить онлайн»');
  await page.waitForFunction(() => document.querySelectorAll('#list .blob').length > 1);
  const spots = await page.$$eval('#list .card', (a) => a.filter((c) => c.querySelector('.btn')).map((c) => c.querySelectorAll('.paint').length));
  check(spots.length && spots.every((n) => n === 1), 'один мазок на карточку: ' + spots);
  check(!(await page.$('#list .hold')) && !/выкупить/.test(list), 'в афише срока выкупа нет: он в форме брони');
  const rep = nb(await page.textContent('#rep'));
  check(/Наш репертуар/.test(rep) && /Оловянный солдатик/.test(rep) && /6\+ лет · 50 минут/.test(rep) && /Муми-тролль/.test(rep), 'репертуар: ' + rep);
  check(!/Соловей|Финдус|Клаус/.test(rep), 'спектакли с показами в репертуаре не повторяются');
  check(await page.$$eval('#rep button:not(.more), #rep a', (a) => a.length) === 0 && !/Оловянный/.test(list), 'забронировать из репертуара нельзя');
  check(await page.$$eval('button.more:not(.hidden)', (a) => a.length) === 1, '«Подробнее» только у длинного описания');
  await shot(page, 'b1-list');
  const more = page.locator('#rep button.more:not(.hidden)');
  const h0 = await page.locator('#rep .about').first().evaluate((p) => p.clientHeight);
  await more.click();
  check((await more.textContent()) === 'Свернуть' && await page.locator('#rep .about').first().evaluate((p) => p.clientHeight) > h0 * 2, 'описание раскрылось');
  await shot(page, 'b1-more');
  await more.click();
  check((await more.textContent()) === 'Подробнее' && await page.locator('#rep .about').first().evaluate((p) => p.clientHeight) === h0, 'описание свернулось');
  await page.click('[data-buy="L-2201-15"]');
  check(await page.evaluate(() => window.__opened) === 'https://tickets.example/klaus', 'покупка открывается из Telegram');

  await page.click('[data-book="B-2101-16"]');
  await page.waitForSelector('#form:not(.hidden)');
  check((await page.inputValue('#name')) === 'Анна Петрова' && /@anna_p/.test(await page.textContent('#nick')), 'имя и ник подставлены');
  check(!(await page.isVisible('#email')), 'в Telegram email не спрашиваем');
  await page.click('button[data-k="3"][data-d="1"]');
  await page.click('button[data-k="1"][data-d="1"]');
  check(await page.isDisabled('button[data-k="4"][data-d="1"]'), '4 + 4 > 6 мест — «+» выключен');
  check(nb(await page.textContent('#tSum')) === '7 100 дин.', 'сумма');
  check(nb(await page.evaluate(() => window.__mb.text)) === 'Забронировать · 7 100 дин.', 'главная кнопка');
  check(await page.isVisible('#fHold .hold'), 'срок выкупа в форме');
  await shot(page, 'b2-form');
  await page.evaluate(() => window.__mb.cb());
  await page.waitForSelector('#done:not(.hidden)');
  check(/до пн, 11 января в 12:00/.test(await page.textContent('#dText')), 'готово');
  check(await page.evaluate(() => window.__asked) === 1, 'разрешение писать спрошено');
  await shot(page, 'b3-done');
  await page.click('#moreBtn');
  await page.waitForSelector('#mine:not(.hidden)');
  // запись за донат
  await page.click('[data-book="D-2001-18"]');
  await page.waitForSelector('#form:not(.hidden)');
  check(await page.isDisabled('button[data-k="p"][data-d="-1"]'), 'меньше одного нельзя');
  await page.click('button[data-k="p"][data-d="1"]');
  await page.click('button[data-k="p"][data-d="1"]');
  check((await page.evaluate(() => window.__mb.text)) === 'Записаться · 3 человека', 'кнопка записи');
  check(!(await page.isVisible('#fHold')), 'за донат срока выкупа нет');
  await shot(page, 'b6-donate');
  await page.evaluate(() => window.__mb.cb());
  await page.waitForSelector('#done:not(.hidden)');
  check(/3 человека, вход за донат/.test(await page.textContent('#dText')), 'записан');
  await page.click('#moreBtn');
  await page.waitForSelector('#mine:not(.hidden)');
  const mine = await page.textContent('#mine');
  check(/Ждёт оплаты до пн, 11 января в 12:00/.test(mine) && /Вход за донат/.test(mine), 'мои билеты: ' + mine);
  await shot(page, 'b4-mine');
  for (let left = 2; left > 0; left--) {
    await page.click('button[data-cancel]');
    await page.waitForFunction((n) => !document.querySelector('#list').classList.contains('hidden') && document.querySelectorAll('button[data-cancel]').length === n, left - 1);
  }
  check(bookings().every((r) => r[12] === 'отменена'), 'обе отменены');
  await page.click('[data-book="B-2101-18"]');
  await page.click('button[data-k="3"][data-d="1"]');
  check(await page.isDisabled('button[data-k="2"][data-d="1"]'), 'свободно 4: после 3 мест «на 2» уже нельзя');
  await page.click('#backBtn');
  at('20.01.2027 18:30');
  await page.reload();
  await page.waitForSelector('#list:not(.hidden)');
  check(/Бронь закрыта, билеты на входе/.test(await page.textContent('#shows')), 'закрыто');
  await shot(page, 'b5-closed');

  /* ---------- сайт без email ---------- */
  at('10.01.2027 12:00');
  const site = await mk();
  const p = watch(await site.newPage());
  await p.goto('https://pages.test/studio/?src=meta');
  await p.waitForSelector('#list:not(.hidden)');
  check((await p.getAttribute('[data-book="B-2101-16"]', 'href')) === 'https://t.me/myxa_reminder_bot/afisha?startapp=B-2101-16', 'email выключен — сразу Telegram');
  await p.waitForTimeout(300);
  const hits = () => S.sheets['Переходы'].rows.slice(1).filter((r) => r && r[0]);
  check(hits().some((r) => r[1] === 'открыл страницу' && r[2] === 'meta' && r[3] === 'afisha'), 'счётчик');

  /* ---------- сайт с email ---------- */
  installMail(S, 100);
  S.props.RB_PHONE = '+381 00 000 000';
  await p.goto('https://pages.test/afisha/?api=' + encodeURIComponent('https://script.google.com/macros/s/EVIL/exec?tk=rb'));
  await p.waitForSelector('#list:not(.hidden)');
  check(!apiCalls.some((u) => u.includes('EVIL')), 'чужой сервер из адреса страницы не принимаем');
  await shot(p, 's1-site');
  await p.click('[data-book="B-2101-16"]');
  await p.waitForSelector('#where:not(.hidden)');
  check((await p.getAttribute('#wTg', 'href')).endsWith('startapp=B-2101-16'), 'ссылка в Telegram');
  await shot(p, 's2-where');
  await p.click('#wMail');
  await p.fill('#name', 'Мария');
  await p.click('button[data-k="2"][data-d="1"]');
  check(await p.isDisabled('#submit'), 'без email нельзя');
  await p.fill('#email', 'maria@example.com');
  await p.fill('#contact', '+381 11 222 333');
  await shot(p, 's3-form');
  await p.click('#submit');
  await p.waitForSelector('#codeBox:not(.hidden)');
  const code = S.mails[0].subject.slice(0, 6);
  await p.fill('#code', code === '111111' ? '222222' : '111111');
  await p.click('#cSubmit');
  await p.waitForSelector('#cErr:not(.hidden)');
  await shot(p, 's4-code');
  await p.fill('#code', code);
  await p.press('#code', 'Enter');
  await p.waitForSelector('#done:not(.hidden)');
  check(/maria@example\.com/.test(await p.textContent('#dNote')), 'куда ушло письмо');
  await shot(p, 's5-done');
  await p.click('#dMy');
  await p.waitForSelector('#my:not(.hidden)');
  check(/Ждёт оплаты/.test(await p.textContent('#my')) && /Viber/.test(await p.textContent('#my')), 'моя бронь');
  await shot(p, 's6-my-wait');
  const id = bookings().find((r) => r[24] === 'maria@example.com')[0];
  bot({ update_id: 900, callback_query: { id: 'q', from: K, data: 'rb|okok|' + id, message: { chat: { id: 111 }, message_id: 7 } } });
  tkRunJobs();
  await p.reload();
  await p.waitForSelector('#my:not(.hidden)');
  check(await p.$('#my .qr img') && !(await p.$('#mCancel')), 'билет с QR, отменить выкупленную нельзя');
  await shot(p, 's7-my-ticket');

  // напоминания: по ссылке внизу письма, выключить и включить обратно
  const rem = S.mails[S.mails.length - 1].htmlBody.match(/href="([^"]*#remind)"/)[1];
  await p.goto(rem.replace('https://konstantinmukhanov.github.io/myxa-tickets/', 'https://pages.test/'));
  await p.reload();
  await p.waitForSelector('#mRem');
  check(await p.evaluate(() => { const r = document.getElementById('mRem').getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; }), 'переключатель сразу на экране');
  check(await p.textContent('#mRem') === 'Не присылать напоминания', 'напоминания включены');
  await shot(p, 's9-remind-on');
  await p.click('#mRem');
  await p.waitForFunction(() => document.getElementById('mRem').textContent === 'Включить напоминания' && !document.getElementById('mRem').disabled);
  check(/выключены/.test(await p.textContent('#mRemText')), 'выключены');
  await shot(p, 's9-remind-off');
  await p.reload();
  await p.waitForSelector('#mRem');
  check(await p.textContent('#mRem') === 'Включить напоминания', 'выбор сохранился');
  await p.click('#mRem');
  await p.waitForFunction(() => document.getElementById('mRem').textContent === 'Не присылать напоминания');

  // запись за донат по email и отмена по ссылке
  await p.click('#mList');
  await p.waitForSelector('#list:not(.hidden)');
  check(!p.url().includes('my='), 'ключ убран из адреса');
  await p.click('[data-book="D-2001-18"]');
  await p.click('#wMail');
  await p.fill('#email', 'oleg@example.com');
  await p.fill('#name', 'Олег');
  await p.click('#submit');
  await p.waitForSelector('#codeBox:not(.hidden)');
  await p.fill('#code', S.mails[S.mails.length - 1].subject.slice(0, 6));
  await p.click('#cSubmit');
  await p.waitForSelector('#done:not(.hidden)');
  await p.click('#dMy');
  await p.waitForSelector('#mCancel');
  await p.click('#mCancel');
  check(/Да, не приду/.test(await p.textContent('#mCancel')), 'второе нажатие подтверждает');
  await p.click('#mCancel');
  await p.waitForFunction(() => /Запись отменена/.test(document.querySelector('#myBox').textContent));
  await p.goto('https://pages.test/afisha/?my=ABC');
  await p.waitForSelector('#fatal:not(.hidden)');

  // стенд берёт сервер из адреса; узкий и широкий экран без горизонтальной прокрутки
  await p.goto('https://pages.test/stand/afisha/?api=' + encodeURIComponent('https://script.google.com/macros/s/STAND/exec?tk=rb'));
  await p.waitForSelector('#list:not(.hidden)');
  check(apiCalls.some((u) => u.includes('/STAND/')) && await p.$('.stand'), 'стенд');
  for (const w of [320, 1200]) {
    await p.setViewportSize({ width: w, height: 800 });
    check(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'ширина ' + w);
    await shot(p, 's8-' + w);
  }
  // запрос повис: страница сама повторяет, а если не вышло — предлагает попробовать ещё раз
  await p.addInitScript(() => { window.__WAIT = { read: 300, again: 300, write: 300 }; });
  hang = 1;
  await p.reload();
  await p.waitForSelector('#list:not(.hidden)');
  hang = 2;
  await p.reload();
  await p.waitForSelector('#fatal:not(.hidden) button');
  await p.click('#fatal button');
  await p.waitForSelector('#list:not(.hidden)');
  fs.writeFileSync(path.join(shots, 'letter.html'), '<meta charset="utf-8">' + S.mails.map((m) => '<h3>' + m.subject + '</h3>' + m.htmlBody).join(''));
  const lp = await site.newPage();
  await lp.goto('file://' + path.join(shots, 'letter.html')).catch(() => {});
  await lp.setContent(S.mails.map((m) => '<p>' + m.subject + '</p>' + m.htmlBody).join(''));
  await shot(lp, 'm1-letters');
  check(!errors.length, 'ошибки на странице: ' + errors.join('; '));
  await browser.close();
  console.info('UI афиши: всё работает. Снимки — test/shots/');
})().catch((e) => { process.stderr.write(String(e.stack) + '\n'); process.exit(1); });

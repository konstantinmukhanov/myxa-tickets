/*
 * Афиша Studio MYXA — одна программа для мини-приложения Telegram (book/) и сайта (afisha/, studio/).
 * В Telegram зритель узнаётся по подписи initData, и билет приходит в чат с ботом.
 * На сайте зритель выбирает: перейти в Telegram или получить билет на email (подтверждает адрес кодом из письма).
 * Сервер — «Бронь.gs» (запросы ?tk=rb, v: 2).
 */
(function () {
  'use strict';
  var DEFAULT_API = 'https://script.google.com/macros/s/AKfycbxsSUvgjH8zsUwrFAwN3q1uY-R_FeZPDn1v2sjWb8JHcCh8BfxuBrh6zXRiGmVv4wL8XA/exec?tk=rb';
  var q = new URLSearchParams(location.search);
  var tg = window.Telegram && window.Telegram.WebApp;
  var initData = (tg && tg.initData) || '';
  if (!initData) tg = null; // открыли в обычном браузере
  var stand = location.pathname.indexOf('/stand/') >= 0;
  // чужой сервер в адресе страницы не принимаем: иначе по поддельной ссылке можно собирать адреса зрителей
  var api = q.get('api') || '';
  var API = (tg || stand) && /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec\?tk=rb$/.test(api) ? api : DEFAULT_API;
  var startParam = (tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param) || q.get('view') || q.get('show') || '';
  var state = { shows: [], mine: [], me: {}, plays: {}, contacts: [], bot: '', app: 'afisha', email: false, show: null, n: {}, people: 1, busy: false };

  /* ---------- разметка ---------- */
  document.getElementById('app').innerHTML =
    (stand ? '<div class="stand">Тестовый стенд: билеты ненастоящие</div>' : '') +
    '<main class="wrap">' +
    '<header id="head" class="bar"><div class="studio">Studio MYXA</div><h1>Афиша</h1></header>' +
    '<div id="loading" class="msg">Загружаю афишу…</div>' +
    '<div id="fatal" class="msg hidden"></div>' +
    '<section id="list" class="wrap hidden" style="padding:0"><div id="mine" class="card mine hidden"><h2>Мои билеты</h2><div id="mineList"></div></div>' +
      '<div id="shows"></div><div id="rep"></div></section>' +
    '<section id="where" class="hidden"><div class="card">' +
      '<button class="back" data-go="list" type="button">← Афиша</button>' +
      '<div><b id="wTitle"></b><div class="sub" id="wWhen"></div></div><h3 style="margin:0">Куда прислать билет?</h3>' +
      '<a class="btn wide" id="wTg" href="#">В Telegram</a><button class="btn wide" id="wMail" type="button">На email</button>' +
      '<p class="note">Туда же придёт напоминание за сутки до спектакля.</p></div></section>' +
    '<section id="form" class="hidden"><form class="card" id="f" novalidate>' +
      '<button class="back" id="backBtn" data-go="list" type="button">← Афиша</button>' +
      '<div><b id="fTitle"></b><div class="sub" id="fWhen"></div></div>' +
      '<div><label for="name">Как к вам обращаться</label><input type="text" id="name" maxlength="60" autocomplete="name"><div class="sub" id="nick"></div></div>' +
      '<div class="mail"><label for="email">Email: сюда придёт билет</label><input type="email" id="email" maxlength="100" autocomplete="email" inputmode="email"></div>' +
      '<div class="mail"><label for="contact">Телефон или @ник в Telegram, если хотите</label><input type="text" id="contact" maxlength="40" autocomplete="tel"></div>' +
      '<div id="kinds"></div>' +
      '<div class="total"><span id="tSeats"></span><span id="tSum"></span></div>' +
      '<div id="fHold"></div><div class="note" id="fNote"></div>' +
      '<div class="note mail">Email и телефон нужны только для этой брони. Рекламу не присылаем, через месяц после спектакля данные удаляем.</div>' +
      '<div class="err hidden" id="fErr" role="alert"></div>' +
      '<button class="btn wide" id="submit" type="submit" disabled></button></form></section>' +
    '<section id="codeBox" class="hidden"><form class="card" id="cf" novalidate>' +
      '<button class="back" data-go="form" type="button">← Изменить данные</button>' +
      '<div><h2>Код из письма</h2><div class="sub" id="cText"></div></div>' +
      '<div><label for="code">6 цифр</label><input type="text" id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7"></div>' +
      '<div class="err hidden" id="cErr" role="alert"></div>' +
      '<button class="btn wide" id="cSubmit" type="submit" disabled></button>' +
      '<button class="btn ghost" id="cAgain" type="button">Прислать новый код</button>' +
      '<p class="note">Если письма нет пару минут, посмотрите в папке «Спам».</p></form></section>' +
    '<section id="done" class="hidden"><div class="card done"><h2 id="dHead"></h2><div id="dText"></div><p class="note" id="dNote"></p>' +
      '<div class="row"><a class="btn hidden" id="dMy" href="#">Моя бронь</a><button class="btn" id="closeBtn" type="button">Готово</button>' +
      '<button class="btn ghost" id="moreBtn" type="button">К афише</button></div></div></section>' +
    '<section id="my" class="hidden"><div class="card" id="myBox"></div></section>' +
    '</main>';

  var $ = function (id) { return document.getElementById(id); };
  var SCREENS = ['loading', 'fatal', 'list', 'where', 'form', 'codeBox', 'done', 'my'];

  if (tg) {
    tg.ready();
    tg.expand();
    try { tg.setHeaderColor('#ffffff'); tg.setBackgroundColor('#ffffff'); } catch (e) {}
  }

  /* ---------- помощники ---------- */
  function money(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0'); }
  function plural(n, a, b, c) { var x = Math.abs(n) % 100, y = x % 10; if (x > 10 && x < 20) return c; if (y === 1) return a; if (y >= 2 && y <= 4) return b; return c; }
  function seats(n) { return n + ' ' + plural(n, 'место', 'места', 'мест'); }
  function people(n) { return n + ' ' + plural(n, 'человек', 'человека', 'человек'); }
  function forWhom(k) { return 'на ' + k + ' ' + (k === 1 ? 'человека' : 'человек'); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function kindOf(s) { return s.kind || 'buy'; }
  function find(code) { return state.shows.filter(function (s) { return s.code === code; })[0]; }
  function screen(id) {
    SCREENS.forEach(function (x) { $(x).classList.toggle('hidden', x !== id); });
    window.scrollTo(0, 0);
    if (!tg) return;
    if (id === 'form') tg.BackButton.show(); else { tg.BackButton.hide(); tg.MainButton.hide(); }
  }
  function fatal(text, again) {
    $('fatal').innerHTML = '<p>' + esc(text) + '</p>' + (again ? '<button class="btn" type="button">Попробовать ещё раз</button>' : '');
    if (again) $('fatal').querySelector('button').onclick = again;
    if (again) paint($('fatal').querySelector('button'), tint);
    screen('fatal');
  }
  function err(id, text) {
    $(id).textContent = text || '';
    $(id).classList.toggle('hidden', !text);
    if (text && tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred('error');
  }
  function call(body) {
    body.v = 2;
    if (initData) body.initData = initData;
    // Google изредка «подвешивает» запрос. Чтение повторяем сами; бронь и отмену — нет: они могли сохраниться
    var read = ['public', 'init', 'view'].indexOf(body.action) >= 0;
    var ask = function (ms) {
      var ctl = window.AbortController ? new AbortController() : null;
      var timer;
      var late = new Promise(function (ok, no) {
        timer = setTimeout(function () { var e = new Error('timeout'); e.late = true; no(e); if (ctl) ctl.abort(); }, ms);
      });
      var got = fetch(API, { method: 'POST', credentials: 'omit', signal: ctl ? ctl.signal : undefined, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })
        .then(function (r) { return r.json(); });
      return Promise.race([got, late]).then(function (r) { clearTimeout(timer); return r; }, function (e) { clearTimeout(timer); throw e; });
    };
    if (!read) return ask(WAIT.write);
    return ask(WAIT.read).catch(function () { return ask(WAIT.again); });
  }
  var WAIT = { read: 12000, again: 25000, write: 60000 };
  try { if (stand && window.__WAIT) WAIT = window.__WAIT; } catch (e) {}
  function noNet(e) {
    if (!e || !e.late) return 'Нет связи. Проверьте интернет и попробуйте ещё раз.';
    return 'Сервер долго не отвечает. Проверьте ' + (tg ? 'чат с ботом' : 'почту') + ': если там нет сообщения, попробуйте ещё раз.';
  }

  /** Подтверждение: окно Telegram, а на сайте — второе нажатие на ту же кнопку. */
  function sure(btn, text, again, go) {
    if (tg && tg.showConfirm) return tg.showConfirm(text, function (yes) { if (yes) go(); });
    if (btn.getAttribute('data-sure')) return go();
    btn.setAttribute('data-sure', '1');
    btn.textContent = again;
  }

  /* ---------- счётчик переходов (только сайт) ---------- */
  var store = null;
  try { store = window.sessionStorage; } catch (e) {}
  function get(k) { try { return (store && store.getItem(k)) || ''; } catch (e) { return ''; } }
  function put(k, v) { try { if (store) store.setItem(k, v); } catch (e) {} }
  var src = q.get('src') || q.get('utm_source') || get('myxa_src');
  if (src) put('myxa_src', src);
  var fb = q.has('fbclid') || get('myxa_fb') === '1';
  if (fb) put('myxa_fb', '1');
  var sid = get('myxa_sid');
  if (!sid) { sid = Math.random().toString(36).slice(2, 10); put('myxa_sid', sid); }
  function hit(ev, s) {
    if (tg) return;
    var ref = '';
    try { ref = document.referrer ? new URL(document.referrer).hostname : ''; } catch (e) {}
    if (ref === location.hostname) ref = '';
    var body = JSON.stringify({
      ev: ev, src: src, show: s ? s.code : 'afisha', slot: s ? s.date + ' ' + s.time : '', sid: sid, ref: ref, fb: fb ? '1' : '0',
      dev: /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? 'телефон' : 'компьютер',
    });
    try { fetch(API.replace('?tk=rb', '?tk=hit'), { method: 'POST', credentials: 'omit', keepalive: true, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: body }).catch(function () {}); } catch (e) {}
  }

  /* ---------- кнопки-кляксы ---------- */
  // Одна клякса на карточку, на случайной кнопке; остальные кнопки строгие. Выбор держится, пока афиша открыта.
  // Порядок цветов — как у картинок в app/paint (templates/make_paint.py).
  var PAINT = [['#e3202b', 1], ['#1f55e0', 1], ['#ffc917', 0], ['#d61c86', 1], ['#0e8241', 1], ['#ff7a1a', 0], ['#14bdc4', 0], ['#7434db', 1]];
  var paintSrc = (document.querySelector('script[src*="app/app.js"]') || { src: '' }).src;
  var paintDir = paintSrc.replace(/app\.js.*$/, 'paint/'), paintV = (paintSrc.match(/\?.*$/) || [''])[0];
  var tint = Math.floor(Math.random() * PAINT.length), picks = {};
  /** Красит одну кнопку. Пока картинка не пришла, кнопка — цветной прямоугольник. */
  function paint(b, color) {
    var wide = b.classList.contains('wide');
    var n = color % (wide ? 4 : PAINT.length);
    var url = paintDir + (wide ? 'w' : 'b') + n + '.webp' + paintV;
    b.classList.add('paint');
    b.setAttribute('data-paint', n);
    b.style.setProperty('--paint', PAINT[n][0]);
    b.style.color = PAINT[n][1] ? '#fff' : '#111';
    var img = new Image();
    img.onload = function () { b.style.setProperty('--blob', 'url("' + url + '")'); b.classList.add('blob'); };
    img.src = url;
  }
  /** Оттенок цвета в градусах (OKLab) и его насыщенность: [r, g, b] 0…255 — одна точка или среднее по картинке. */
  function oklab(r, g, b) {
    var c = [r, g, b].map(function (x) { x /= 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
    var l = Math.cbrt(0.4122 * c[0] + 0.5363 * c[1] + 0.0514 * c[2]), m = Math.cbrt(0.2119 * c[0] + 0.6807 * c[1] + 0.1074 * c[2]), k = Math.cbrt(0.0883 * c[0] + 0.2817 * c[1] + 0.63 * c[2]);
    return [1.978 * l - 2.4286 * m + 0.4506 * k, 0.0259 * l + 0.7828 * m - 0.8087 * k];
  }
  function hueOf(ab) { return (Math.atan2(ab[1], ab[0]) * 180 / Math.PI + 360) % 360; }
  var paintHues = PAINT.map(function (p) { return hueOf(oklab(parseInt(p[0].slice(1, 3), 16), parseInt(p[0].slice(3, 5), 16), parseInt(p[0].slice(5, 7), 16))); });

  // Тон картинок с Диска посчитан заранее (id файла → оттенок); у новых картинок страница считает его сама.
  var TONES = {
    '1OXfiEUgADYKzqC2ETbPp6AnREicoyCGr': 67, '1rJHQOzfqt0xFqa13_y1_6TvO8YorWU-P': 69, '1Wy0-ZE2LgPIisiIkcy03Fb2I8739zY4s': 84,
    '1Os7ToZbxypuI07YRO33sazSRy27UMFsW': 22, '1NCet1p0FGRbAZyU373-qgf7NhjS5JrHW': 238, '13_05iqwjCU3lE_J1DSFKodtyIeRsUXWg': 9,
    '1_tfXkRzUypHxQ90jOQPsu0mcQ339nL2x': 71, '1riYnrV3C8ArqxDjZGqVN7WrYq8bKVRHK': 85
  };
  /** Оттенок картинки → done(градусы или null, если картинка серая или прочитать её нельзя). */
  function toneOf(src, done) {
    if (!src) return done(null);
    if (src in TONES) return done(TONES[src]);
    var drive = src.match(/drive\.google\.com\/thumbnail\?id=([\w-]+)/);
    if (drive && drive[1] in TONES) return done(TONES[drive[1]]);
    var img = new Image(), over = false;
    var end = function (tone) { if (over) return; over = true; TONES[src] = tone; done(tone); };
    img.crossOrigin = 'anonymous';
    img.onerror = function () { end(null); };
    img.onload = function () {
      try {
        var c = document.createElement('canvas'); c.width = 48; c.height = 22;
        var x = c.getContext('2d'); x.drawImage(img, 0, 0, 48, 22);
        var d = x.getImageData(0, 0, 48, 22).data, a = 0, b = 0;
        for (var i = 0; i < d.length; i += 4) { var q = oklab(d[i], d[i + 1], d[i + 2]); a += q[0]; b += q[1]; }
        end(Math.sqrt(a * a + b * b) / (d.length / 4) < 0.0003 ? null : hueOf([a, b]));
      } catch (e) { end(null); }
    };
    setTimeout(function () { end(null); }, 4000);
    img.src = drive ? 'https://lh3.googleusercontent.com/d/' + drive[1] + '=w96' : src;
  }
  /** Краска, самая далёкая от тона картинки; цвет taken (у карточки выше) не повторяется. */
  function contrast(tone, taken) {
    var far = function (n) { var d = Math.abs(paintHues[n] - tone) % 360; return d > 180 ? 360 - d : d; };
    return PAINT.map(function (p, n) { return n; }).filter(function (n) { return n !== taken; }).sort(function (a, b) { return far(b) - far(a); })[0];
  }

  /** По кляксе на карточку: кнопка случайная, цвет — в контраст к тону картинки. */
  function paintCards(root) {
    var cards = Array.prototype.filter.call(root.querySelectorAll('.card'), function (c) { return c.querySelector('[data-book], [data-buy], .btn:not(.ghost)'); });
    (function next(i, taken) {
      var card = cards[i];
      if (!card) return;
      var all = card.querySelectorAll('[data-book], [data-buy], .btn:not(.ghost)'), pic = card.querySelector('img');
      var id = function (b) { return (b.getAttribute('data-book') || '') + '|' + (b.getAttribute('data-buy') || '') + '|' + b.textContent; };
      var key = (card.querySelector('h2') || card).textContent;
      var b = Array.prototype.filter.call(all, function (x) { return id(x) === picks[key]; })[0] || all[Math.floor(Math.random() * all.length)];
      picks[key] = id(b);
      toneOf(pic && pic.getAttribute('src'), function (tone) {
        var n = tone === null ? (tint + i) % PAINT.length : contrast(tone, taken);
        if (n === taken) n = (n + 1) % PAINT.length;
        paint(b, n);
        next(i + 1, card.classList.contains('mine') ? taken : n);
      });
    })(0, -1);
  }

  /* ---------- афиша ---------- */
  function load() {
    screen('loading');
    return call({ action: tg ? 'init' : 'public' }).then(function (r) {
      if (!r.ok) return fatal(r.message || 'Не удалось загрузить афишу. Обновите страницу.');
      state.shows = r.shows;
      state.plays = r.plays || {};
      state.mine = r.mine || [];
      state.me = r.me || {};
      state.contacts = r.contacts || [];
      state.bot = r.bot || '';
      state.app = r.app || state.app;
      state.email = !!r.email;
      var target = startParam && find(startParam);
      var first = !!startParam;
      var wantMine = startParam === 'my';
      startParam = '';
      if (first && target && target.open && target.free > 0) return choose(target);
      renderList();
      if (wantMine && state.mine.length) $('mine').scrollIntoView();
    }).catch(function () { fatal('Не удалось загрузить афишу. Проверьте интернет и попробуйте ещё раз.', load); });
  }

  function mineHtml(b) {
    var going = b.kind === 'donate';
    var html = '<div class="b"><div><b>' + esc(b.title) + '</b>, ' + esc(b.when) + '</div><div>' + esc(b.list) +
      (going ? '' : ' — ' + seats(b.seats) + (b.gift ? '' : ', ' + money(b.sum) + ' дин.')) + '</div>';
    if (b.paid) return html + '<div class="st good">' + (b.gift ? '🎁 Подарок' : 'Выкуплена') + ' — билеты в чате с ботом</div></div>';
    html += going ? '<div class="st good">Вход за донат — билет в чате с ботом</div>' : '<div class="st wait">Ждёт оплаты до ' + esc(b.deadline) + '</div>';
    return html + '<div class="row">' + (going ? '' : (b.contact ? [b.contact] : state.contacts).map(function (c) { return '<a class="btn" href="' + esc(c.url) + '">' + esc(c.label) + '</a>'; }).join('')) +
      '<button class="btn ghost" data-cancel="' + esc(b.id) + '" type="button">' + (going ? 'Не приду' : 'Отменить бронь') + '</button></div></div>';
  }

  function slotHtml(s) {
    var kind = kindOf(s);
    var acts = '';
    var free;
    var low = false;
    if (kind === 'link') free = 'Билеты только онлайн';
    else if (!s.free) free = s.link ? 'Для брони мест нет' : 'Все места заняты';
    else if (!s.open) free = kind === 'donate' ? 'Запись закрыта' : s.link ? 'Бронь закрыта' : 'Бронь закрыта, билеты на входе';
    else {
      free = 'Свободно ' + seats(s.free) + ' из ' + s.cap;
      low = s.free <= 6;
      var verb = kind === 'donate' ? 'Записаться' : 'Забронировать';
      // на сайте без email выбирать не из чего — сразу открываем Telegram
      acts = !tg && !state.email && state.bot ? '<a class="btn" data-book="' + esc(s.code) + '" href="' + esc(botUrl(s)) + '">' + verb + '</a>'
        : '<button class="btn" data-book="' + esc(s.code) + '" type="button">' + verb + '</button>';
    }
    if (s.link) acts += '<a class="btn' + (acts ? ' ghost' : '') + '" data-buy="' + esc(s.code) + '" href="' + esc(s.link) + '" target="_blank" rel="noopener">Купить онлайн</a>';
    return '<div class="slot"><div><div class="when">' + esc(s.day) + ' · ' + esc(s.time) + '</div><div class="free' + (low ? ' low' : '') + '">' + free + '</div></div>' +
      '<div class="acts">' + acts + '</div></div>';
  }

  /** Срок выкупа: только в форме брони, прямо перед кнопкой. */
  var HOLD = '<div class="hold"><b>Бронь нужно выкупить в течение суток</b>Наличными и не позже чем за 2 часа до начала, иначе места освободятся. Кому написать, будет в подтверждении брони.</div>';

  /** Карточка спектакля: в афише — с ценами и показами, в репертуаре — только о спектакле. */
  function playHtml(title, play, meta, place, more) {
    return '<article class="card play">' + (play.img ? '<img src="' + esc(play.img) + '" alt="" width="982" height="451" loading="lazy">' : '') + '<div class="in">' +
      '<div><div class="title-row"><h2>' + esc(title) + '</h2>' + (meta ? '<span class="meta">' + meta + '</span>' : '') + '</div>' +
      (place ? '<div class="meta">' + esc(place) + '</div>' : '') + '</div>' +
      (play.about ? '<div><p class="about clip">' + esc(play.about) + '</p><button class="more hidden" type="button" aria-expanded="false">Подробнее</button></div>' : '') + more + '</div></article>';
  }

  /** Длинные описания свёрнуты до трёх строк; кнопка — только там, где что-то скрыто. */
  function clipAbouts() {
    Array.prototype.forEach.call(document.querySelectorAll('.about.clip'), function (p) {
      p.nextSibling.classList.toggle('hidden', p.scrollHeight <= p.clientHeight + 4);
    });
  }
  $('list').addEventListener('click', function (e) {
    var b = e.target.closest('button.more');
    if (!b) return;
    var open = b.previousSibling.classList.toggle('clip') === false;
    b.textContent = open ? 'Свернуть' : 'Подробнее';
    b.setAttribute('aria-expanded', String(open));
    if (!open) { var card = b.closest('.card'); if (card.getBoundingClientRect().top < 0) card.scrollIntoView(); }
  });
  window.addEventListener('resize', clipAbouts);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(clipAbouts);

  function renderList() {
    $('mine').classList.toggle('hidden', !state.mine.length);
    $('mineList').innerHTML = state.mine.map(mineHtml).join('');
    // карточка — спектакль на одной площадке с одними ценами
    var groups = {};
    var order = [];
    state.shows.forEach(function (s) {
      var k = JSON.stringify([s.title, kindOf(s), s.venue, s.addr, s.prices]);
      if (!groups[k]) { groups[k] = []; order.push(k); }
      groups[k].push(s);
    });
    $('shows').innerHTML = order.map(function (k) {
      var list = groups[k];
      var s = list[0];
      var kind = kindOf(s);
      var play = state.plays[s.title] || {};
      var meta = [s.age || play.age, play.dur].filter(Boolean).map(esc).join(' · ');
      var place = [s.venue, s.addr].filter(Boolean).join(', ');
      var money4 = kind === 'donate' ? '<div class="meta"><b style="color:var(--ink)">Вход за донат</b> — сумму выбираете сами</div>'
        : Object.keys(s.prices || {}).length ? '<div class="prices" aria-label="Цена билета в динарах">' + [1, 2, 3, 4].filter(function (n) { return s.prices[n]; }).map(function (n) {
          return '<div><b>' + money(s.prices[n]) + '</b>' + (n === 1 ? 'на 1, дин.' : 'на ' + n) + '</div>'; }).join('') + '</div>' : '';
      return playHtml(s.title, play, meta, place, money4 + '<div>' + list.map(slotHtml).join('') + '</div>');
    }).join('') || '<div class="msg">Ближайших спектаклей пока нет.</div>';
    // репертуар: спектакли из листа «Спектакли», на которые сейчас нет показов
    var rest = Object.keys(state.plays).filter(function (t) { return !state.shows.some(function (s) { return s.title === t; }); });
    $('rep').classList.toggle('hidden', !rest.length);
    $('rep').innerHTML = rest.length ? '<div><div class="bar"><h2>Наш репертуар</h2></div><div class="sub">Новые показы этих спектаклей пока не объявлены</div></div>' +
      rest.map(function (t) {
        var play = state.plays[t];
        return playHtml(t, play, [play.age, play.dur].filter(Boolean).map(esc).join(' · '), '', '');
      }).join('') : '';
    paintCards($('list'));
    screen('list');
    clipAbouts();
  }

  /* ---------- выбор канала ---------- */
  function botUrl(s) { return 'https://t.me/' + encodeURIComponent(state.bot) + '/' + encodeURIComponent(state.app) + '?startapp=' + encodeURIComponent(s.code); }

  function choose(s) {
    state.show = s;
    if (tg) return openForm(s);
    $('wTitle').textContent = s.title;
    $('wWhen').textContent = s.day + ', ' + s.time;
    $('wTg').href = botUrl(s);
    $('wTg').classList.toggle('hidden', !state.bot);
    $('wMail').classList.toggle('hidden', !state.email);
    if (!state.email && state.bot) $('wTg').textContent = 'Открыть Telegram';
    screen('where');
  }

  /* ---------- форма ---------- */
  function openForm(s) {
    var donate = kindOf(s) === 'donate';
    if (state.formFor !== s.code) { state.n = { 1: 0, 2: 0, 3: 0, 4: 0 }; state.people = 1; }
    state.formFor = s.code;
    $('fTitle').textContent = s.title;
    $('fWhen').textContent = s.day + ', ' + s.time + ' · свободно ' + seats(s.free);
    if (!$('name').value) $('name').value = state.me.name || '';
    $('nick').textContent = state.me.nick ? 'Telegram: ' + state.me.nick : '';
    Array.prototype.forEach.call(document.querySelectorAll('.mail'), function (el) { el.classList.toggle('hidden', !!tg); });
    $('fHold').innerHTML = donate ? '' : HOLD;
    $('fHold').classList.toggle('hidden', donate);
    $('fNote').textContent = donate ? 'Вход за донат. На всех один билет с QR, до ' + s.maxSeats + ' человек. Запись открыта до: ' + s.closesAt + '.'
      : 'В одной брони до ' + s.maxSeats + ' мест. Бронь открыта до: ' + s.closesAt + '.';
    err('fErr', '');
    var stepper = function (k, id, title, sub) {
      return '<div class="kind"><div>' + title + (sub ? '<div class="p">' + sub + '</div>' : '') + '</div>' +
        '<div class="step"><button type="button" data-k="' + k + '" data-d="-1" aria-label="' + title + ': меньше">−</button><b id="' + id + '" aria-live="polite">0</b>' +
        '<button type="button" data-k="' + k + '" data-d="1" aria-label="' + title + ': больше">+</button></div></div>';
    };
    $('kinds').innerHTML = donate ? stepper('p', 'np', 'Сколько человек придёт', 'вместе с детьми')
      : [1, 2, 3, 4].filter(function (k) { return s.prices[k]; }).map(function (k) { return stepper(k, 'n' + k, 'Билет ' + forWhom(k), money(s.prices[k]) + ' дин.'); }).join('');
    screen('form');
    if (tg) { // большая кнопка Телеграма кляксой быть не может — берёт цвет кляксы этой карточки
      var from = document.querySelector('[data-book="' + s.code + '"]');
      var spot = from && from.closest('.card').querySelector('[data-paint]');
      var tone = PAINT[(spot && spot.getAttribute('data-paint')) || 0];
      tg.MainButton.setParams({ color: tone[0], text_color: tone[1] ? '#ffffff' : '#111111' });
    }
    update();
  }

  $('kinds').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-k]');
    if (!b || b.disabled) return;
    var k = b.getAttribute('data-k');
    var d = Number(b.getAttribute('data-d'));
    if (k === 'p') state.people = Math.max(1, state.people + d);
    else state.n[k] = Math.max(0, state.n[k] + d);
    update();
  });

  function totals() {
    if (kindOf(state.show) === 'donate') return { seats: state.people, sum: 0, count: 1 };
    var t = { seats: 0, sum: 0, count: 0 };
    [1, 2, 3, 4].forEach(function (k) { t.seats += state.n[k] * k; t.sum += state.n[k] * (state.show.prices[k] || 0); t.count += state.n[k]; });
    return t;
  }

  function update() {
    var s = state.show;
    if (!s) return;
    var donate = kindOf(s) === 'donate';
    var t = totals();
    var room = Math.min(s.maxSeats, s.free);
    var set = function (k, id, value, step, min) {
      if (!$(id)) return;
      $(id).textContent = value;
      document.querySelector('button[data-k="' + k + '"][data-d="1"]').disabled = t.seats + step > room;
      document.querySelector('button[data-k="' + k + '"][data-d="-1"]').disabled = value <= min;
    };
    if (donate) set('p', 'np', state.people, 1, 1);
    else [1, 2, 3, 4].forEach(function (k) { set(k, 'n' + k, state.n[k], k, 0); });
    $('tSum').parentNode.classList.toggle('hidden', donate);
    $('tSeats').textContent = donate ? '' : seats(t.seats);
    $('tSum').textContent = donate ? '' : money(t.sum) + ' дин.';
    var can = t.count > 0 && t.seats <= room && $('name').value.trim() && !state.busy && (tg || /^\S+@\S+\.\S+$/.test($('email').value.trim()));
    var text = !t.count ? 'Выберите билеты' : !tg ? 'Подтвердить email' : donate ? 'Записаться · ' + people(t.seats) : 'Забронировать · ' + money(t.sum) + ' дин.';
    $('submit').textContent = state.busy ? 'Отправляю…' : text;
    $('submit').disabled = !can;
    if (tg) {
      tg.MainButton.setText(text);
      if (!t.count) tg.MainButton.hide();
      else { tg.MainButton.show(); if (can) tg.MainButton.enable(); else tg.MainButton.disable(); }
      $('submit').classList.add('hidden'); // в Telegram — большая кнопка внизу
    }
  }
  ['name', 'email'].forEach(function (id) { $(id).addEventListener('input', update); });

  function busy(on) {
    state.busy = on;
    if (tg) { if (on) tg.MainButton.showProgress(); else tg.MainButton.hideProgress(); }
    update();
    codeUpdate();
  }

  function request(action) {
    return {
      action: action, show: state.show.code, name: $('name').value.trim(), n: state.n, seats: state.people,
      src: src || (tg ? 'telegram' : 'сайт'),
      email: tg ? undefined : $('email').value.trim(), contact: tg ? undefined : $('contact').value.trim(),
    };
  }

  function seatsLeft(r) {
    if (r.error !== 'seats' || typeof r.free !== 'number') return;
    state.show.free = r.free;
    $('fWhen').textContent = state.show.day + ', ' + state.show.time + ' · свободно ' + seats(r.free);
  }

  function submit(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (state.busy || $('submit').disabled) return;
    err('fErr', '');
    if (!tg) return sendCode('fErr');
    var go = function (allowed) {
      if (!allowed) return err('fErr', 'Чтобы прислать билет, боту нужно разрешение писать вам. Нажмите кнопку ещё раз и разрешите.');
      busy(true);
      call(request('book')).then(function (r) {
        busy(false);
        if (!r.ok) { seatsLeft(r); update(); return err('fErr', r.message || 'Не получилось забронировать.'); }
        finish(r);
      }).catch(function (e) { busy(false); err('fErr', noNet(e)); });
    };
    if (tg.requestWriteAccess && tg.isVersionAtLeast && tg.isVersionAtLeast('6.9')) tg.requestWriteAccess(go);
    else go(true);
  }

  /* ---------- код из письма ---------- */
  function sendCode(errId) {
    busy(true);
    call(request('mail_code')).then(function (r) {
      busy(false);
      if (!r.ok) { seatsLeft(r); update(); return err(errId, r.message || 'Письмо не отправилось.'); }
      $('cText').textContent = 'Отправили на ' + r.email + '. Код действует ' + r.minutes + ' минут.';
      $('code').value = '';
      err('cErr', '');
      codeUpdate();
      screen('codeBox');
      $('code').focus();
    }).catch(function (e) { busy(false); err(errId, noNet(e)); });
  }

  function codeUpdate() {
    $('cSubmit').disabled = state.busy || $('code').value.replace(/\D/g, '').length !== 6;
    $('cSubmit').textContent = state.busy ? 'Проверяю…' : state.show && kindOf(state.show) === 'donate' ? 'Записаться' : 'Забронировать';
    $('cAgain').disabled = state.busy;
  }

  function submitCode(e) {
    e.preventDefault();
    if ($('cSubmit').disabled) return;
    err('cErr', '');
    busy(true);
    var body = request('mail_book');
    body.code = $('code').value;
    call(body).then(function (r) {
      busy(false);
      if (!r.ok) { seatsLeft(r); return err('cErr', r.message || 'Не получилось забронировать.'); }
      finish(r);
    }).catch(function (e) { busy(false); err('cErr', noNet(e)); });
  }

  /* ---------- готово ---------- */
  function finish(r) {
    var b = r.booking;
    var donate = b.kind === 'donate';
    state.formFor = '';
    $('dHead').textContent = donate ? 'Вы записаны' : 'Бронь принята';
    $('dText').innerHTML = '<p><b>' + esc(b.title) + '</b><br>' + esc(b.when) + '</p><p>' + (donate ? people(b.seats) + ', вход за донат'
      : esc(b.list) + ' — ' + seats(b.seats) + ', <b>' + money(b.sum) + ' дин.</b></p><p>Бронь действует до <b>' + esc(b.deadline) + '</b>.') + '</p>';
    var place = tg ? 'в чат с ботом' : 'на ' + $('email').value.trim();
    $('dNote').textContent = donate ? 'Билет с QR придёт ' + place + ' через пару минут.'
      : (tg ? 'Мы отправили сообщение ' : 'Мы отправили письмо ') + place + ': в нём срок брони и кому написать о выкупе.';
    $('dMy').classList.toggle('hidden', !r.key);
    if (r.key) $('dMy').href = myUrl(r.key);
    $('closeBtn').classList.toggle('hidden', !tg);
    screen('done');
    if (tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred('success');
  }

  function myUrl(key) { return '../afisha/?' + (stand && api ? 'api=' + encodeURIComponent(api) + '&' : '') + 'my=' + encodeURIComponent(key); }

  /* ---------- «Моя бронь» по ссылке из письма ---------- */
  function loadMy(key) {
    screen('loading');
    $('loading').textContent = 'Загружаю бронь…';
    call({ action: 'view', key: key }).then(function (r) {
      if (!r.ok) return fatal(r.message || 'Бронь не найдена.');
      renderMy(r, key);
    }).catch(function () { fatal('Не удалось загрузить бронь. Проверьте интернет и попробуйте ещё раз.', function () { loadMy(key); }); });
  }

  function renderMy(r, key) {
    var b = r.booking;
    var donate = b.kind === 'donate';
    var c = r.contact || {};
    var st = b.past ? ['', 'Спектакль уже начался или прошёл'] : b.wait ? ['wait', 'Ждёт оплаты до ' + b.deadline]
      : b.ready ? ['good', donate ? 'Вы записаны, вход за донат' : b.gift ? '🎁 Подарок' : 'Билеты выкуплены']
      : ['', (donate ? 'Запись ' : 'Бронь ') + b.status];
    var tel = String(c.phone || '').replace(/[^\d+]/g, '');
    $('myBox').innerHTML = '<div><h2>' + esc(b.title) + '</h2><div>' + esc(b.when) + '</div></div>' +
      '<div>' + esc(b.name) + ' · ' + esc(b.list) + (donate || b.gift ? '' : ', <b>' + money(b.sum) + ' дин.</b>') + '</div>' +
      '<div class="st ' + st[0] + '">' + esc(st[1]) + '</div>' +
      (b.wait && !b.past ? '<div><p style="margin:0 0 10px">Чтобы выкупить билеты наличными, напишите ' + (tel ? 'или позвоните ' : '') + esc(c.name || 'нам') + '.' +
        (tel ? ' Телефон: <b style="white-space:nowrap">' + esc(c.phone) + '</b>' + (c.apps ? ', на этом номере есть Viber и WhatsApp.' : '.') : '') + '</p><div class="row">' +
        (tel ? '<a class="btn" href="tel:' + esc(tel) + '">Позвонить</a>' : '') + (c.tg ? '<a class="btn ghost" href="' + esc(c.tg) + '">Написать в Telegram</a>' : '') + '</div></div>' : '') +
      (b.past ? '' : b.tickets.map(function (t) {
        return '<div class="qr"><img src="' + esc(t.qr) + '" alt="QR билета ' + esc(t.code) + '" width="240" height="240"><div class="c">' + esc(t.code) + '</div>' +
          '<div class="sub">Билет ' + forWhom(t.persons) + (t.used ? ' · уже прошли' : '') + '</div></div>';
      }).join('')) +
      (b.ready && !b.past ? '<div>Покажите QR на входе. Приходите за 10–15 минут до начала: после начала спектакля мы уже не сможем вас впустить.</div>' : '') +
      ((b.ready || b.wait) && !b.past ? '<div class="sub">' + esc(b.addr) + ' · <a href="' + esc(b.map) + '" target="_blank" rel="noopener">на карте</a></div>' : '') +
      '<div class="err hidden" id="mErr" role="alert"></div><div class="row">' +
      (b.canCancel ? '<button class="btn ghost" id="mCancel" type="button">' + (donate ? 'Не приду' : 'Отменить бронь') + '</button>' : '') +
      '<button class="btn ghost" id="mList" type="button">К афише</button></div>';
    paintCards($('my'));
    screen('my');
    $('mList').onclick = function () { history.replaceState(null, '', myUrl('').replace(/[?&]my=$/, '')); load(); };
    if (b.canCancel) $('mCancel').onclick = function () {
      var btn = this;
      sure(btn, 'Отменить?', donate ? 'Да, не приду: отдать место' : 'Да, отменить бронь', function () {
        btn.disabled = true;
        call({ action: 'view_cancel', key: key }).then(function (x) {
          if (!x.ok) { btn.disabled = false; return err('mErr', x.message || 'Не получилось отменить.'); }
          loadMy(key);
        }).catch(function (e) { btn.disabled = false; err('mErr', noNet(e)); });
      });
    };
  }

  /* ---------- нажатия ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-book],[data-buy],[data-cancel],[data-go]') : null;
    if (!t) return;
    if (t.hasAttribute('data-book')) {
      var s = find(t.getAttribute('data-book'));
      if (s) { hit('click', s); if (!t.href) choose(s); }
    } else if (t.hasAttribute('data-buy')) {
      hit('click', find(t.getAttribute('data-buy')));
      if (tg && tg.openLink) { e.preventDefault(); tg.openLink(t.href); }
    } else if (t.hasAttribute('data-go')) {
      if (t.getAttribute('data-go') === 'form') screen('form'); else renderList();
    } else {
      sure(t, 'Отменить? Места достанутся другим зрителям.', 'Да, отменить', function () {
        t.disabled = true;
        var fail = function (text) { t.disabled = false; if (tg && tg.showAlert) tg.showAlert(text); };
        call({ action: 'cancel', id: t.getAttribute('data-cancel') }).then(function (r) {
          if (!r.ok) return fail(r.message || 'Не получилось отменить.');
          load();
        }).catch(function (e) { fail(noNet(e)); });
      });
    }
  });
  $('wMail').addEventListener('click', function () { openForm(state.show); });
  $('f').addEventListener('submit', submit);
  $('cf').addEventListener('submit', submitCode);
  $('code').addEventListener('input', codeUpdate);
  $('cAgain').addEventListener('click', function () { sendCode('cErr'); });
  $('closeBtn').addEventListener('click', function () { if (tg) tg.close(); });
  $('moreBtn').addEventListener('click', load);
  if (tg) {
    tg.MainButton.onClick(submit);
    tg.BackButton.onClick(renderList);
  }

  ['wTg', 'submit', 'cSubmit', 'dMy', 'closeBtn'].forEach(function (id, i) { paint($(id), tint + i); });

  var my = q.get('my');
  if (my && !tg) return loadMy(my);
  // счётчик — после афиши: два запроса сразу заметно тормозят таблицу
  load().then(function () { hit('view'); });
})();

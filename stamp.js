// Метка версии в файлах apps-script: её показывает служебный бот (/version и «❓ Помощь» у админа).
// node stamp.js          — обновить дату у файлов, которые изменились;
// node stamp.js --check  — проверить, что метки свежие (последний шаг npm test).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LINE = /^const (TK|RB|BOT)_BUILD = 'версия (\d+) от ([^']+)'; \/\/ ([0-9a-f]{8})(.*)$/m;
const check = process.argv.includes('--check');
const now = new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Belgrade', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
let stale = 0;
const dir = path.join(__dirname, 'apps-script');
fs.readdirSync(dir).filter((f) => f.endsWith('.gs')).sort().forEach((f) => {
  const file = path.join(dir, f);
  const text = fs.readFileSync(file, 'utf8');
  const m = text.match(LINE);
  if (!m) return; // файл без метки
  const hash = crypto.createHash('sha256').update(text.replace(LINE, '')).digest('hex').slice(0, 8);
  if (hash === m[4]) return console.log(f + ': версия ' + m[2] + ' от ' + m[3]);
  stale++;
  if (check) return console.error('✗ ' + f + ' изменён, а метка старая: запустите node stamp.js');
  fs.writeFileSync(file, text.replace(LINE, () => 'const ' + m[1] + "_BUILD = 'версия " + m[2] + ' от ' + now + "'; // " + hash + m[5]));
  console.log(f + ': версия ' + m[2] + ' от ' + now + ' — обновлена');
});
if (check && stale) process.exit(1);

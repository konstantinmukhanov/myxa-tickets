#!/bin/sh
# Копия страниц версии 2 для тестового стенда: ветка main, папка stand/ (GitHub Pages отдаёт только main).
# Запуск из ветки v2: sh make_stand.sh /путь/к/рабочей/копии/main
set -e
[ -d "$1/.git" ] || [ -f "$1/.git" ] || { echo "Укажите рабочую копию ветки main"; exit 1; }
cd "$(dirname "$0")"
rm -rf "$1/stand"
mkdir -p "$1/stand/bilety"
cp -r app afisha book studio index.html "$1/stand/"
cp bilety/klaus.jpg "$1/stand/bilety/"
for f in book afisha studio; do
  sed -i 's#<title>#<meta name="robots" content="noindex">\n<title>[Тест] #' "$1/stand/$f/index.html"
done
echo "Готово: $1/stand"

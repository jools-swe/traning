#!/bin/bash
# =========================================================
# Lägger in senaste nedladdade versionen av appen i projektet,
# committar och pushar till GitHub.
#
# Kör:   bash ~/Documents/traning/uppdatera.sh "Vad som ändrats"
#
# Hittar själv det senaste i Hämtade filer som heter traning*:
#   traning.zip, traning (1).zip, traning, traning 2 osv.
# =========================================================
set -euo pipefail

PROJECT="$(cd "$(dirname "$0")" && pwd)"
DOWNLOADS="$HOME/Downloads"
MSG="${1:-Uppdatering}"

# Senast ändrade traning-fil eller -mapp i Hämtade filer
NEWEST="$(ls -td "$DOWNLOADS"/traning* 2>/dev/null | head -1 || true)"
if [ -z "$NEWEST" ]; then
  echo "❌ Hittar inget som heter traning… i Hämtade filer. Har du laddat ner zip-filen?"
  exit 1
fi
echo "📦 Hittade: $NEWEST"

TMP=""
cleanup() { [ -n "$TMP" ] && rm -rf "$TMP"; }
trap cleanup EXIT

if [[ "$NEWEST" == *.zip ]]; then
  TMP="$(mktemp -d)"
  unzip -q -o "$NEWEST" -d "$TMP"
  BASE="$TMP"
else
  BASE="$NEWEST"
fi

# Filerna kan ligga direkt i mappen eller i en undermapp "traning"
if [ -f "$BASE/app.js" ]; then
  SRC="$BASE"
elif [ -f "$BASE/traning/app.js" ]; then
  SRC="$BASE/traning"
else
  echo "❌ Hittar ingen app.js i $NEWEST – är det rätt fil?"
  exit 1
fi

VERSION="$(grep -o "APP_VERSION = '[^']*'" "$SRC/app.js" | cut -d"'" -f2 || true)"
echo "🔢 Version: ${VERSION:-okänd}"

cp -R "$SRC"/. "$PROJECT"/

cd "$PROJECT"
git add -A
if git diff --cached --quiet; then
  echo "ℹ️  Inget nytt att committa – projektet har redan den här versionen."
else
  git status --short
  git commit -q -m "$MSG"
  git push -q
  echo "✅ Pushat: $MSG"
fi

# Städa i Hämtade filer så nästa nedladdning får ett rent namn
rm -rf "$NEWEST"
echo "🧹 Tog bort $NEWEST"
echo "📱 Vänta någon minut, stäng appen helt och öppna igen. Leta efter: Version ${VERSION:-?}"

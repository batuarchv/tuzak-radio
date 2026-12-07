#!/usr/bin/env bash
# Siteyi, paneli ve API'yi DigitalOcean sunucusuna gönderir (kendi bilgisayarından çalıştır).
#   SUNUCU=root@1.2.3.4 bash sunucu/dagit.sh            # hepsi
#   SUNUCU=root@1.2.3.4 bash sunucu/dagit.sh api        # sadece API
#   SUNUCU=root@1.2.3.4 bash sunucu/dagit.sh site       # sadece site + panel
#
# Derleme bu bilgisayarda yapılır (1 GB RAM'li sunucu derlemeyle uğraşmasın), hazır dosyalar gider.
# Önce testler çalışır; geçmezse hiçbir şey gönderilmez.
set -euo pipefail

: "${SUNUCU:?SUNUCU=root@<ip> vermelisin}"
NE="${1:-hepsi}"
KOK="$(cd "$(dirname "$0")/.." && pwd)"
cd "$KOK"

if [ "$NE" = hepsi ] || [ "$NE" = site ]; then
  echo "== Site derleniyor (önce yayın planı testleri)"
  (cd web && npm ci --silent && npm test && npm run build)
  echo "== Panel derleniyor"
  (cd admin && npm ci --silent && npm run build)
fi
if [ "$NE" = hepsi ] || [ "$NE" = api ]; then
  echo "== API testleri"
  (cd sunucu && npm ci --silent && npm test)
  node worker/test/premiyer.test.mjs
  node worker/test/push.test.mjs
  node worker/test/sarkilar.test.mjs
fi

if [ "$NE" = hepsi ] || [ "$NE" = site ]; then
  echo "== Site ve panel gönderiliyor"
  # Önce yeni dosyalar, en son index.html: yarım güncellemede eski sayfa yeni olmayan dosyayı istemesin
  rsync -az --exclude index.html web/dist/ "$SUNUCU:/srv/tuzak/site/"
  rsync -az web/dist/index.html "$SUNUCU:/srv/tuzak/site/"
  rsync -az --exclude index.html admin/dist/ "$SUNUCU:/srv/tuzak/admin/"
  rsync -az admin/dist/index.html "$SUNUCU:/srv/tuzak/admin/"
  # Otomatik dağıtım (GitHub Actions) dagitici kullanıcısıyla yazar: dosyalar ona ait kalmalı, yoksa bir dahakine yazamaz
  ssh "$SUNUCU" 'if id dagitici >/dev/null 2>&1; then chown -R dagitici:dagitici /srv/tuzak/site /srv/tuzak/admin; fi'
fi

if [ "$NE" = hepsi ] || [ "$NE" = api ]; then
  echo "== API gönderiliyor"
  rsync -az --delete --relative worker/src worker/wrangler.toml "$SUNUCU:/srv/tuzak/kod/"
  rsync -az --delete --relative --exclude node_modules --exclude veri --exclude .env \
    sunucu/src sunucu/araclar sunucu/package.json sunucu/package-lock.json "$SUNUCU:/srv/tuzak/kod/"
  rsync -az sunucu/kurulum/tuzak-api.service "$SUNUCU:/etc/systemd/system/tuzak-api.service"
  rsync -az sunucu/kurulum/Caddyfile "$SUNUCU:/etc/caddy/Caddyfile"
  ssh "$SUNUCU" 'set -e
    cd /srv/tuzak/kod/sunucu && npm ci --omit=dev --silent
    chown -R root:root /srv/tuzak/kod
    systemctl daemon-reload
    systemctl enable --now tuzak-api >/dev/null
    systemctl restart tuzak-api
    caddy validate --config /etc/caddy/Caddyfile >/dev/null && systemctl reload caddy
    sleep 1
    curl -fsS -H "Host: tuzakradio.com" http://127.0.0.1:8787/api/time >/dev/null && echo "API çalışıyor"'
fi

# Eski sürümün artık kullanılmayan dosyaları (assets/*) bir süre kalır: açık sekmeler bozulmasın.
# Arada bir temizlemek için: ssh $SUNUCU 'find /srv/tuzak/site/assets -mtime +14 -delete'
echo "== Bitti"

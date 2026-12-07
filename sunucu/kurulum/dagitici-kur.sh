#!/usr/bin/env bash
# GitHub Actions'ın siteyi ve paneli gönderebilmesi için kısıtlı "dagitici" kullanıcısını kurar (root olarak, bir kere).
# Tekrar çalıştırmak zararsız; yeni anahtar verirsen eskisinin yerine geçer.
#   ssh tuzak "bash -s -- '$(cat ~/.ssh/tuzak_gha.pub)'" < sunucu/kurulum/dagitici-kur.sh
#   (anahtar tek tırnak içinde: ssh komutu uzak kabukta yeniden böler)
#
# Bu anahtarla girilince:
#   - kabuk yok, komut yok, port yönlendirme yok (authorized_keys'te restrict + rrsync)
#   - rrsync -wo: sadece /srv/tuzak altına dosya YAZABİLİR, okuyamaz
#   - dosya izinleri: sadece /srv/tuzak/site ve /srv/tuzak/admin dagitici'nin; kod/, /etc, API'ye dokunamaz
set -euo pipefail

[ "$(id -u)" = 0 ] || { echo "root olarak çalıştır"; exit 1; }
ANAHTAR="${1:?açık anahtar ver (ssh-ed25519 AAAA...)}"
case "$ANAHTAR" in ssh-ed25519\ *) ;; *) echo "ssh-ed25519 açık anahtarı bekleniyordu"; exit 1 ;; esac

echo "== rrsync"
RRSYNC="$(command -v rrsync || true)"
if [ -z "$RRSYNC" ]; then
  for d in /usr/share/doc/rsync/scripts/rrsync /usr/share/doc/rsync/scripts/rrsync.gz; do
    [ -f "$d" ] || continue
    case "$d" in *.gz) zcat "$d" > /usr/local/bin/rrsync ;; *) cp "$d" /usr/local/bin/rrsync ;; esac
    chmod 755 /usr/local/bin/rrsync
    RRSYNC=/usr/local/bin/rrsync
    break
  done
fi
[ -n "$RRSYNC" ] || { echo "rrsync bulunamadı (apt-get install rsync)"; exit 1; }
echo "   $RRSYNC"

echo "== Kullanıcı"
# Kabuk /bin/sh olmalı: sshd zorunlu komutu (rrsync) kullanıcının kabuğuyla çalıştırır. Etkileşimli giriş yine yok.
id dagitici >/dev/null 2>&1 || useradd --create-home --home-dir /home/dagitici --shell /bin/sh dagitici
passwd -l dagitici >/dev/null

echo "== Anahtar (sadece rrsync, yazma)"
install -d -m 700 -o dagitici -g dagitici /home/dagitici/.ssh
printf 'restrict,command="%s -wo /srv/tuzak" %s\n' "$RRSYNC" "$ANAHTAR" > /home/dagitici/.ssh/authorized_keys
chown dagitici:dagitici /home/dagitici/.ssh/authorized_keys
chmod 600 /home/dagitici/.ssh/authorized_keys

echo "== Klasör izinleri"
# /srv/tuzak ve kod/ root'ta kalır (dagitici yeni klasör açamaz, koda yazamaz); site ve admin dagitici'ye geçer.
chown root:root /srv/tuzak /srv/tuzak/kod
chmod 755 /srv/tuzak
chown -R dagitici:dagitici /srv/tuzak/site /srv/tuzak/admin
chmod -R u+rwX,go+rX,go-w /srv/tuzak/site /srv/tuzak/admin

echo "== sshd kontrolü"
if sshd -T 2>/dev/null | grep -Eiq '^(allowusers|allowgroups) '; then
  echo "!! sshd_config'te AllowUsers/AllowGroups var: dagitici'yi eklemezsen giriş reddedilir"
fi

echo
echo "Hazır. GitHub → Settings → Secrets → Actions → DAGITIM_KNOWN_HOSTS değeri:"
IP="$(hostname -I | awk '{print $1}')"
awk -v ip="$IP" '{print ip, $1, $2}' /etc/ssh/ssh_host_ed25519_key.pub

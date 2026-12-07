#!/usr/bin/env bash
# Sunucuyu bir kere hazırlar (Ubuntu 22.04/24.04, root olarak). Tekrar çalıştırmak zararsız.
#   scp sunucu/kurulum/kur.sh root@SUNUCU:/root/ && ssh root@SUNUCU bash /root/kur.sh
#
# Kurar: 2 GB swap, güvenlik duvarı (22/80/443), Node 24, Caddy, "tuzak" kullanıcısı ve klasörler.
# Site dosyalarını ve kodu göndermez: onu sunucu/dagit.sh yapar.
set -euo pipefail

[ "$(id -u)" = 0 ] || { echo "root olarak çalıştır"; exit 1; }
export DEBIAN_FRONTEND=noninteractive

echo "== Sistem güncelleniyor"
apt-get update -q
apt-get upgrade -yq
apt-get install -yq curl ca-certificates gnupg ufw rsync unattended-upgrades debian-keyring debian-archive-keyring apt-transport-https

echo "== Swap (1 GB RAM için 2 GB yedek)"
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -w vm.swappiness=10
  echo 'vm.swappiness=10' > /etc/sysctl.d/99-tuzak.conf
fi

echo "== Güvenlik duvarı"
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo "== Node 24"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 24 ]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -yq nodejs
fi

echo "== Caddy"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q
  apt-get install -yq caddy
fi

echo "== Kullanıcı ve klasörler"
id tuzak >/dev/null 2>&1 || useradd --system --home /srv/tuzak --shell /usr/sbin/nologin tuzak
mkdir -p /srv/tuzak/site /srv/tuzak/admin /srv/tuzak/kod /var/lib/tuzak /etc/tuzak
chown -R tuzak:tuzak /var/lib/tuzak
chmod 750 /var/lib/tuzak
if [ ! -f /etc/tuzak/api.env ]; then
  install -m 600 -o tuzak -g tuzak /dev/null /etc/tuzak/api.env
  echo "!! /etc/tuzak/api.env boş: R2 anahtarlarını ve VAPID_JWK'yı yaz (bkz. sunucu/.env.example)"
fi

echo
echo "Hazır. Sıradaki:"
echo "  1. Cloudflare Origin sertifikasını /etc/caddy/cf-origin.pem ve .key olarak koy (README → Sertifika)"
echo "  2. /etc/tuzak/api.env'i doldur"
echo "  3. Kendi bilgisayarından: SUNUCU=root@<ip> bash sunucu/dagit.sh"

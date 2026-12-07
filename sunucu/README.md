# Sunucu (DigitalOcean, Frankfurt)

Site, panel ve API Cloudflare yerine kendi sunucumuzda. **Medya (şarkı, klip, kapak) Cloudflare R2'de kalıyor**:
trafik ücreti sıfır, dinleyiciye en yakın noktadan gidiyor, sunucuya yük binmiyor.

```
dinleyici ─► Cloudflare (DNS + kalkan, ücretsiz) ─► DigitalOcean: Caddy ─┬─ /         site (statik)
                                                                         ├─ admin.    panel (statik)
                                                                         └─ /api/*    Node: worker/src (aynı kod)
dinleyici ─► medya.tuzakradio.com ─► Cloudflare R2 (değişmedi)
```

**API kodu tek:** `worker/src` hiç değişmeden Node'da çalışır. `sunucu/src` sadece Cloudflare'e özel parçaların
karşılığı: R2 → S3 API (aynı kovalar), Durable Objects → SQLite (`/var/lib/tuzak/kalici.sqlite`),
dakikalık cron → zamanlayıcı. Ayarlar `worker/wrangler.toml`'daki `[vars]`'tan okunur.
Panel girişi, oturum anahtarı, passkey'ler, şifreler zaten gizli kovada: taşımada hiçbiri değişmez.

## Dosyalar
| | |
|---|---|
| `src/sunucu.js` | HTTP sunucusu + dakikalık zamanlayıcı |
| `src/r2.js` | R2 kovaları (S3 API; testte yerel klasör) |
| `src/kalici.js` | Durable Object karşılığı (SQLite, alarmlar) |
| `araclar/abone-aktar.mjs` | Bildirim abonelerini Cloudflare'den taşır |
| `kurulum/kur.sh` | Sunucuyu bir kere hazırlar (swap, güvenlik duvarı, Node 24, Caddy) |
| `kurulum/Caddyfile` | HTTPS, statik site, `_headers` başlıkları, `/api` yönlendirmesi |
| `kurulum/tuzak-api.service` | API servisi (systemd) |
| `dagit.sh` | Derler, test eder, sunucuya gönderir |

Test: `cd sunucu && npm install && npm test` (gerçek R2'ye dokunmaz).

## Taşıma günü (sırayla)

**Hazırlık (canlı siteye dokunmaz):**
1. Sunucuyu hazırla: `scp sunucu/kurulum/kur.sh root@IP:/root/ && ssh root@IP bash /root/kur.sh`
2. **Sertifika:** Cloudflare → tuzakradio.com → SSL/TLS → Origin Server → Create Certificate
   (`tuzakradio.com, *.tuzakradio.com`, 15 yıl). Çıkan iki metni sunucuda
   `/etc/caddy/cf-origin.pem` ve `/etc/caddy/cf-origin.key` olarak kaydet (`chmod 640`, `chown root:caddy`).
3. **R2 anahtarı:** Cloudflare → R2 → Manage R2 API Tokens → Object Read & Write, sadece `tuzak-medya` ve `tuzak-gizli`.
   `/etc/tuzak/api.env`'e yaz (bkz. `.env.example`).
4. **VAPID_JWK:** Worker'daki gizli bildirim anahtarı. Cloudflare geri okumaya izin vermez: Mert'ten al, aynı dosyaya yaz.
5. Gönder: `SUNUCU=root@IP bash sunucu/dagit.sh`
6. Dene (DNS değişmeden, doğrudan sunucuya):
   `curl --resolve tuzakradio.com:443:IP -k https://tuzakradio.com/api/time`
   Tarayıcıda denemek için bilgisayarın `/etc/hosts`'una geçici olarak `IP tuzakradio.com admin.tuzakradio.com` ekle;
   radyoyu dinle, panele gir, sonra satırı sil.

**Geçiş (~5 dakika, gece, prömiyer olmayan bir saatte):**
7. **Aboneleri al:** panele sahip olarak girip `https://admin.tuzakradio.com/api/admin/bildirim/disa-aktar` aç
   → `tuzak-aboneler.json`. Sunucuya kopyala:
   `scp tuzak-aboneler.json root@IP:/tmp/ && ssh root@IP 'cd /srv/tuzak/kod/sunucu && sudo -u tuzak TUZAK_VERI=/var/lib/tuzak node araclar/abone-aktar.mjs /tmp/tuzak-aboneler.json && rm /tmp/tuzak-aboneler.json'`
8. Cloudflare → SSL/TLS → mod: **Full (strict)**.
9. Cloudflare → Workers → `tuzak-radyo-api` → Settings → Domains & Routes: **iki route'u sil**
   (yoksa `/api/*` istekleri hâlâ Worker'a gider).
10. Cloudflare → Workers & Pages → `tuzak-radyo` ve `tuzak-admin` → Custom domains: alan adlarını kaldır.
11. Cloudflare → DNS: `tuzakradio.com`, `www`, `admin` kayıtlarını **A → sunucu IP'si, Proxied (turuncu)** yap.
    `medya` kaydına **dokunma** (R2).
12. Kontrol: tuzakradio.com açılıyor, radyo çalıyor, dinleyici sayısı geliyor, panele giriş oluyor,
    `ssh root@IP journalctl -u tuzak-api -n 50` temiz.

**Geri dönüş (bir şey ters giderse):** 11 → 10 → 9'u geri al (DNS'i Pages'e, custom domain'leri ve route'ları geri ekle).
Worker ve Pages projeleri bir hafta silinmeden bekler; aynı R2 kovalarını kullandıkları için veri kaybı yok.
Taşımadan sonra yeni abone olanlar sadece sunucuda olur.

## Günlük işler
- Site ve panel: `main`'e birleşince GitHub Actions kendisi gönderir (`.github/workflows/site.yml`, aşağıya bak).
  Elle göndermek gerekirse: `SUNUCU=tuzak bash sunucu/dagit.sh site`.
- API: hâlâ elle: `SUNUCU=tuzak bash sunucu/dagit.sh api` (otomatik değil, bilerek).
- Kayıtlar: `journalctl -u tuzak-api -f`
- Yeniden başlat: `systemctl restart tuzak-api`
- Yedek: DigitalOcean → Droplet → Backups (haftalık). Asıl veri R2'de; sunucuda sadece aboneler ve
  günün zirvesi var (`/var/lib/tuzak`).
- `tools/` (şarkı yükleme, panel kodu) aynen çalışır: hepsi R2'ye yazar, sunucuyla işi yok.

## Otomatik dağıtım (site + panel)
GitHub Actions sunucuya root olarak girmez. Ayrı bir `dagitici` kullanıcısı var; anahtarı `rrsync -wo /srv/tuzak`'a
kilitli (sadece dosya yazar, komut çalıştıramaz, okuyamaz) ve dosya izinleri sadece `site/` ve `admin/`'e yazmasına
izin verir. Root anahtarı GitHub'a hiç gitmez.

Bir kere kurmak (kendi bilgisayarından, 22. portun açık olduğu bir ağda):
1. `ssh-keygen -t ed25519 -N "" -C github-actions -f ~/.ssh/tuzak_gha`
2. `ssh tuzak 'bash -s' -- "$(cat ~/.ssh/tuzak_gha.pub)" < sunucu/kurulum/dagitici-kur.sh`
   (sonunda `DAGITIM_KNOWN_HOSTS` satırını yazdırır)
3. GitHub → repo → Settings → Secrets and variables → Actions:
   `DAGITIM_SSH_ANAHTARI` = `~/.ssh/tuzak_gha` dosyasının tamamı, `DAGITIM_KNOWN_HOSTS` = 2. adımdaki satır.
   (`gh secret set DAGITIM_SSH_ANAHTARI < ~/.ssh/tuzak_gha` da olur.)
4. Actions → "Site ve panel" → Run workflow (main) ile dene.

Anahtarı iptal etmek: `ssh tuzak 'rm /home/dagitici/.ssh/authorized_keys'` ve secret'ı sil.

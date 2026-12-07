# Tuzak Radio — proje kuralları (Claude ve ekip için)

tuzakradio.com: Vonn'un crew'u için 7/24 senkron web radyosu. Herkes aynı anda aynı saniyeyi duyar;
sunucu yayın yapmaz, her telefon şarkıyı CDN'den indirip ortak bir yayın planına göre çalar.

**Nerede çalışıyor (Aralık 2026'dan beri):** site, panel ve API DigitalOcean sunucusunda (165.232.74.20, Frankfurt,
Caddy + Node). Medya Cloudflare R2'de (`medya.tuzakradio.com`). Alan adı, DNS ve R2 Cloudflare hesabında; sahibi Batu
(Mert'te sadece Analytics rolü). Eski Cloudflare Worker ve Pages projeleri artık trafik almıyor.

## Klasörler
- `web/` — ana site (React + Vite, PWA). Sunucuda `/srv/tuzak/site`.
  - `src/lib/schedule.js` — yayın planı (deterministik, günlük tohum). **Her cihaz aynı planı hesaplar.**
  - `src/lib/engine.js` — Web Audio motoru, saat senkronu, kayma düzeltme, hata politikası.
  - `src/lib/kart.js` — Instagram paylaşım kartı (canvas).
- `admin/` — yönetim paneli PWA (admin.tuzakradio.com, sunucuda `/srv/tuzak/admin`). Passkey + şifre girişi.
- `worker/` — API kodu (`/api/*`). Sunucuda `sunucu/` adaptörüyle Node'da çalışır (Cloudflare'e deploy edilmez):
  saat, dinleyici sayacı (Durable Object), prömiyer açma (cron), admin API, passkey doğrulama.
- `sunucu/` — DigitalOcean sunucusu (Frankfurt): `worker/src`'yi DEĞİŞTİRMEDEN Node'da çalıştıran adaptör
  (R2 → S3 API, Durable Objects → SQLite, cron → zamanlayıcı) + Caddy/systemd kurulumu. Medya R2'de kalır. Bkz. `sunucu/README.md`.
- `tools/` — Python araçları (şarkı hazırlama, klip, liste, R2 yükleme, bakım, panel kodları). Batu çalıştırır.
- `veri/` — şarkı/jenerik tabloları (CSV, `;` ayraçlı), ayarlar.

## Asla
- `.env`, R2 anahtarı, şifre, kayıt kodu commit etme. `hazir/`, `malzeme/` repoya girmez.
- Prömiyeri gelmemiş şarkının sesini/klibini açık kovaya koyma (bkz. README "prömiyer güvenliği").
- `main`'e doğrudan push etme: dal aç → Pull Request → onay → birleştir. `main` = canlı site.
- `worker/`, `sunucu/` ve `tools/` değişiklikleri Batu'nun onayı olmadan birleşmez (güvenlik ve yayın akışı).
- DNS, Cloudflare ayarları ve sunucu kurulumu gibi dışa dönük değişiklikleri sormadan yapma.

## Dikkat
- `schedule.js`'te sıralamayı etkileyen her değişiklik, deploy anında herkesin duyduğu şarkıyı değiştirir.
  Liste değişiklikleri gece yarısına ertelenir (`previous`/`effectiveFrom`); bu mantığı bozma. Değiştirince `cd web && npm test`.
- iPhone: ses `start()` tıklamanın içinde, araya await girmeden başlamalı. Arka plan, kilit ekranı, kulaklık çıkarma davranışları hassas.
- `playbackRate` sık değişirse Chrome'da tıkırtı yapar (engine.js'teki histerezis bu yüzden var).
- Kod ve yorumlar Türkçe; değişken adları da çoğunlukla Türkçe. Bu tarza uy.

## Komutlar
- Ana site yerelde: `cd web && npm install && npm run dev` (gerçek medyayı medya.tuzakradio.com'dan çeker)
- Panel yerelde: `cd admin && npm install && npm run dev` (API olmadan sadece arayüz)
- Testler: `cd sunucu && npm test` · `cd web && npm test` · `node worker/test/admin.test.mjs` · `node worker/test/premiyer.test.mjs` · `node worker/test/push.test.mjs` · `node worker/test/sarkilar.test.mjs`
- Deploy: `main`'e birleşmek yayınlamaz. Birleşince: `SUNUCU=tuzak bash sunucu/dagit.sh` (test eder, derler, rsync ile gönderir).
  `tuzak` = `~/.ssh/config`'teki takma ad (root@165.232.74.20, anahtar `~/.ssh/tuzak_do`). SSH 22. portta;
  bazı ağlar (okul Wi-Fi'ı) 22'yi kapatıyor, o zaman telefon hotspot'u gerekir.
- Sunucu: `ssh tuzak journalctl -u tuzak-api -f` · `systemctl restart tuzak-api` · ayarlar `/etc/tuzak/api.env` (R2 anahtarı).

# Tuzak Radio — proje kuralları (Claude ve ekip için)

tuzakradio.com: Vonn'un crew'u için 7/24 senkron web radyosu. Herkes aynı anda aynı saniyeyi duyar;
sunucu yayın yapmaz, her telefon şarkıyı CDN'den indirip ortak bir yayın planına göre çalar.

## Klasörler
- `web/` — ana site (React + Vite, PWA). Cloudflare Pages projesi `tuzak-radyo`.
  - `src/lib/schedule.js` — yayın planı (deterministik, günlük tohum). **Her cihaz aynı planı hesaplar.**
  - `src/lib/engine.js` — Web Audio motoru, saat senkronu, kayma düzeltme, hata politikası.
  - `src/lib/kart.js` — Instagram paylaşım kartı (canvas).
- `admin/` — yönetim paneli PWA (admin.tuzakradio.com, Pages projesi `tuzak-admin`). Passkey + şifre girişi.
- `worker/` — Cloudflare Worker (`tuzakradio.com/api/*`, `admin.tuzakradio.com/api/*`):
  saat, dinleyici sayacı (Durable Object), prömiyer açma (cron), admin API, passkey doğrulama.
- `sunucu/` — DigitalOcean sunucusu (Frankfurt): `worker/src`'yi DEĞİŞTİRMEDEN Node'da çalıştıran adaptör
  (R2 → S3 API, Durable Objects → SQLite, cron → zamanlayıcı) + Caddy/systemd kurulumu. Medya R2'de kalır. Bkz. `sunucu/README.md`.
- `tools/` — Python araçları (şarkı hazırlama, klip, liste, R2 yükleme, bakım, panel kodları). Sadece Mert çalıştırır.
- `veri/` — şarkı/jenerik tabloları (CSV, `;` ayraçlı), ayarlar.

## Asla
- `.env`, R2 anahtarı, şifre, kayıt kodu commit etme. `hazir/`, `malzeme/` repoya girmez.
- Prömiyeri gelmemiş şarkının sesini/klibini açık kovaya koyma (bkz. README "prömiyer güvenliği").
- `main`'e doğrudan push etme: dal aç → Pull Request → onay → birleştir. `main` = canlı site.
- `worker/` ve `tools/` değişiklikleri Mert'in onayı olmadan birleşmez (güvenlik ve yayın akışı).

## Dikkat
- `schedule.js`'te sıralamayı etkileyen her değişiklik, deploy anında herkesin duyduğu şarkıyı değiştirir.
  Liste değişiklikleri gece yarısına ertelenir (`previous`/`effectiveFrom`); bu mantığı bozma. Değiştirince `cd web && npm test`.
- iPhone: ses `start()` tıklamanın içinde, araya await girmeden başlamalı. Arka plan, kilit ekranı, kulaklık çıkarma davranışları hassas.
- `playbackRate` sık değişirse Chrome'da tıkırtı yapar (engine.js'teki histerezis bu yüzden var).
- Kod ve yorumlar Türkçe; değişken adları da çoğunlukla Türkçe. Bu tarza uy.

## Komutlar
- Ana site yerelde: `cd web && npm install && npm run dev` (gerçek medyayı medya.tuzakradio.com'dan çeker)
- Panel yerelde: `cd admin && npm install && npm run dev` (API olmadan sadece arayüz)
- Testler: `cd sunucu && npm test` · `cd web && npm test` · `node worker/test/admin.test.mjs` · `node worker/test/premiyer.test.mjs` · `node worker/test/push.test.mjs`
- Deploy: `main`'e birleşince Cloudflare Pages otomatik yayınlar. Worker: `cd worker && npx wrangler deploy` (sadece Mert).

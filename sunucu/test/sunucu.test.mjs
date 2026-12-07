// Sunucu (DigitalOcean) uçtan uca testi: node test/sunucu.test.mjs
// Gerçek R2'ye dokunmaz: kovalar geçici bir klasörde (R2_YEREL), kalıcı veri geçici SQLite'ta.
import assert from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';

const gecici = mkdtempSync(path.join(os.tmpdir(), 'tuzak-sunucu-'));
process.env.R2_YEREL = path.join(gecici, 'r2');
process.env.TUZAK_VERI = path.join(gecici, 'veri');
process.env.TUZAK_ENV = path.join(gecici, 'yok.env');
delete process.env.VAPID_JWK;

const { ortamKur, sunucuKur } = await import('../src/sunucu.js');
const { default: worker } = await import('../../worker/src/index.js');

const b64u = (b) => Buffer.from(b).toString('base64url');
let { env, db } = await ortamKur();
const sunucu = sunucuKur(env);
await new Promise((r) => sunucu.listen(0, '127.0.0.1', r));
const port = sunucu.address().port;

// Caddy gibi: Host başlığı gerçek alan adı, bağlantı yerel porta.
// (fetch Host başlığını değiştirmeye izin vermiyor; bu yüzden http.request)
const istek = (yol, { host = 'tuzakradio.com', method = 'GET', headers = {}, body } = {}) => new Promise((coz, red) => {
  const r = http.request({ host: '127.0.0.1', port, path: yol, method, headers: { ...headers, Host: host } }, (cevap) => {
    const parcalar = [];
    cevap.on('data', (p) => parcalar.push(p));
    cevap.on('end', () => {
      const h = new Headers();
      for (const [k, v] of Object.entries(cevap.headers)) for (const tek of [].concat(v)) h.append(k, tek);
      coz(new Response([204, 304].includes(cevap.statusCode) ? null : Buffer.concat(parcalar), { status: cevap.statusCode, headers: h }));
    });
  });
  r.on('error', red);
  if (body !== undefined) r.write(body);
  r.end();
});
const ADMIN = 'admin.tuzakradio.com';
const SITE = 'https://tuzakradio.com';
let gecen = 0;
const test = async (ad, fn) => { await fn(); gecen++; console.log(`  ✓ ${ad}`); };

try {
  await test('saat', async () => {
    const r = await istek('/api/time');
    assert.equal(r.status, 200);
    const { now } = await r.json();
    assert.ok(Math.abs(now - Date.now()) < 2000);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  });

  await test('CORS: izinli site evet, yabancı site hayır', async () => {
    const r = await istek('/api/time', { headers: { Origin: SITE } });
    assert.equal(r.headers.get('access-control-allow-origin'), SITE);
    const y = await istek('/api/time', { headers: { Origin: 'https://kotu.example' } });
    assert.equal(y.headers.get('access-control-allow-origin'), null);
    const o = await istek('/api/ping', { method: 'OPTIONS', headers: { Origin: SITE } });
    assert.equal(o.status, 204);
  });

  await test('dinleyici sayacı (ping → sayı)', async () => {
    for (const id of ['aaaaaaaa1', 'bbbbbbbb2', 'aaaaaaaa1']) {
      const r = await istek('/api/ping', { method: 'POST', headers: { Origin: SITE, 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
      assert.equal(r.status, 200);
    }
    const { n } = await (await istek('/api/dinleyici')).json();
    assert.equal(n, 2);
    const k = await istek('/api/ping', { method: 'POST', headers: { Origin: 'https://kotu.example' }, body: '{"id":"cccccccc3"}' });
    assert.equal(k.status, 403);
  });

  await test('panel sadece admin adresinde', async () => {
    const r = await istek('/api/admin/ben', { host: 'tuzakradio.com' });
    assert.equal(r.status, 404);
    const y = await istek('/api/admin/ben', { host: ADMIN });
    assert.equal(y.status, 401);
  });

  await test('kayıt kodu (panel_kodu.py biçimi) kabul ediliyor', async () => {
    const kod = 'TESTKOD9';
    const hash = b64u(crypto.createHash('sha256').update(kod).digest());
    await env.GIZLI.put('admin/kayit-kodu.json', JSON.stringify({ hash, exp: new Date(Date.now() + 60000).toISOString(), rol: 'sahip' }));
    const r = await istek('/api/admin/giris/kayit-baslat', { host: ADMIN, method: 'POST', headers: { 'X-Tuzak': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ kod }) });
    const d = await r.json();
    assert.equal(r.status, 200, JSON.stringify(d));
    assert.equal(d.secenekler.rp.id, ADMIN);
    const x = await istek('/api/admin/giris/kayit-baslat', { host: ADMIN, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kod }) });
    assert.equal(x.status, 403, 'X-Tuzak başlığı olmadan reddedilmeli');
  });

  await test('şifreyle giriş: çerez gelir, çerezle oturum açılır', async () => {
    const tuz = crypto.randomBytes(16);
    const tur = 1000;
    const hash = crypto.pbkdf2Sync('gizli-sifre', tuz, tur, 32, 'sha256');
    await env.GIZLI.put('admin/sifreler.json', JSON.stringify({ kisiler: [{ ad: 'deneme', rol: 'sahip', tuz: b64u(tuz), tur, hash: b64u(hash) }] }));
    const yanlis = await istek('/api/admin/giris/sifre', { host: ADMIN, method: 'POST', headers: { 'X-Tuzak': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ ad: 'deneme', sifre: 'yanlis' }) });
    assert.equal(yanlis.status, 401);
    const r = await istek('/api/admin/giris/sifre', { host: ADMIN, method: 'POST', headers: { 'X-Tuzak': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ ad: 'deneme', sifre: 'gizli-sifre' }) });
    assert.equal(r.status, 200);
    const cerez = r.headers.get('set-cookie');
    assert.match(cerez, /tz_oturum=.+HttpOnly/i);
    const ben = await istek('/api/admin/ben', { host: ADMIN, headers: { Cookie: cerez.split(';')[0] } });
    assert.equal(ben.status, 200);
    assert.deepEqual({ ...(await ben.json()), kilit: undefined }, { ad: 'deneme', rol: 'sahip', kilit: undefined });
  });

  const abone = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/deneme-123',
    keys: { p256dh: b64u(crypto.createECDH('prime256v1').generateKeys()), auth: b64u(crypto.randomBytes(16)) },
  };
  await test('bildirim aboneliği kaydediliyor', async () => {
    const r = await istek('/api/push/abone', { method: 'POST', headers: { Origin: SITE, 'Content-Type': 'application/json' }, body: JSON.stringify({ abone }) });
    assert.equal(r.status, 200, await r.clone().text());
    const say = await (await env.BILDIRIM.get(env.BILDIRIM.idFromName('tek')).fetch('https://do/sayi')).json();
    assert.equal(say.site, 1);
    const k = await (await istek('/api/push/anahtar')).json();
    assert.ok(k.anahtar.length > 40, 'VAPID_PUBLIC wrangler.toml\'dan gelmeli');
  });

  await test('sunucu yeniden başlayınca aboneler ve zirve kalıyor', async () => {
    db.close();
    ({ env, db } = await ortamKur());
    const say = await (await env.BILDIRIM.get(env.BILDIRIM.idFromName('tek')).fetch('https://do/sayi')).json();
    assert.equal(say.site, 1);
    const sayi = await (await env.DINLEYICI.get(env.DINLEYICI.idFromName('tek')).fetch('https://do/sayi')).json();
    assert.equal(sayi.n, 0, 'anlık dinleyici bellekte; yeniden başlayınca sıfırlanır');
    assert.equal(sayi.bugunEnCok, 2, 'günün zirvesi kalıcı');
  });

  await test('prömiyer: zamanı gelince gizli kovadan açık kovaya kopyalanıyor', async () => {
    const at = new Date(Date.now() + 30000).toISOString(); // 30 sn sonra: ses de açılma penceresinde
    await env.GIZLI.put('audio/yeni-sarki.mp3', Buffer.from('ses-verisi'), { httpMetadata: { contentType: 'audio/mpeg', cacheControl: 'public, max-age=86400' } });
    await env.GIZLI.put('covers/yeni-sarki.jpg', Buffer.from('kapak'), { httpMetadata: { contentType: 'image/jpeg' } });
    await env.GIZLI.put('premieres.json', JSON.stringify({ premieres: [{ trackId: 'yeni-sarki', at, keys: ['covers/yeni-sarki.jpg', 'audio/yeni-sarki.mp3'] }] }));
    assert.equal(await env.MEDYA.get('audio/yeni-sarki.mp3'), null);
    await worker.scheduled({ cron: '* * * * *', scheduledTime: Date.now() }, env, { waitUntil: (p) => p });
    // waitUntil'e verilen işlerin bitmesini bekle
    for (let i = 0; i < 50 && !(await env.MEDYA.get('audio/yeni-sarki.mp3')); i++) await new Promise((r) => setTimeout(r, 20));
    const ses = await env.MEDYA.get('audio/yeni-sarki.mp3');
    assert.ok(ses, 'ses açık kovaya kopyalanmalı');
    assert.equal(await ses.text(), 'ses-verisi');
    assert.equal(ses.httpMetadata.contentType, 'audio/mpeg');
    const m = await (await env.GIZLI.get('premieres.json')).json();
    assert.ok(m.premieres[0].released, 'prömiyer açıldı olarak işaretlenmeli');
  });

  await test('prömiyeri gelmemiş dosya açılmıyor', async () => {
    const at = new Date(Date.now() + 3 * 3600000).toISOString();
    await env.GIZLI.put('audio/gelecek.mp3', Buffer.from('x'));
    await env.GIZLI.put('premieres.json', JSON.stringify({ premieres: [{ trackId: 'gelecek', at, keys: ['audio/gelecek.mp3'] }] }));
    await worker.scheduled({ cron: '* * * * *', scheduledTime: Date.now() }, env, { waitUntil: (p) => p });
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(await env.MEDYA.get('audio/gelecek.mp3'), null);
  });

  await test('panel geçmişi: özel bilgiler (customMetadata) okunuyor', async () => {
    await env.GIZLI.put('admin/gecmis/1-durum.json', '{}', { customMetadata: { dosya: 'durum.json', kim: 'deneme', zaman: '1' } });
    const r = await env.GIZLI.list({ prefix: 'admin/gecmis/', include: ['customMetadata'] });
    assert.equal(r.objects[0].customMetadata.kim, 'deneme');
  });

  await test('alarm: sırayla çalışıyor ve yeniden başlayınca kuruluyor', async () => {
    const { veritabani, adAlani } = await import('../src/kalici.js');
    const dosya = path.join(gecici, 'alarm.sqlite');
    let calisti = 0;
    class Deneme {
      constructor(state) { this.state = state; }
      async fetch() { await this.state.storage.setAlarm(Date.now() + 200); return new Response('ok'); }
      async alarm() { calisti++; }
    }
    const db1 = veritabani(dosya);
    await adAlani(db1, 'Deneme', Deneme, {}).get('a').fetch('https://do/x');
    db1.close(); // alarm çalmadan "sunucu kapandı"
    const db2 = veritabani(dosya);
    adAlani(db2, 'Deneme', Deneme, {}).bekleyenleriUyandir();
    await new Promise((r) => setTimeout(r, 400));
    assert.ok(calisti >= 1, 'yeniden başlayınca alarm çalmalı');
    db2.close();
  });

  await test('aboneleri taşıma: dışa aktar → içe aktar, kopya oluşmuyor', async () => {
    const { execFileSync } = await import('node:child_process');
    const { writeFileSync } = await import('node:fs');
    const disa = await (await env.BILDIRIM.get('tek').fetch('https://do/disa-aktar')).json();
    assert.equal(disa.aboneler.length, 1);
    const json = path.join(gecici, 'aboneler.json');
    writeFileSync(json, JSON.stringify(disa));
    const yeniVeri = path.join(gecici, 'yeni-veri');
    const cikti = execFileSync(process.execPath, ['araclar/abone-aktar.mjs', json], {
      cwd: path.join(path.dirname(new URL(import.meta.url).pathname), '..'), env: { ...process.env, TUZAK_VERI: yeniVeri }, encoding: 'utf8',
    });
    assert.match(cikti, /1 abone aktarıldı/);
    const { veritabani, adAlani } = await import('../src/kalici.js');
    const { Bildirimler } = await import('../../worker/src/push.js');
    const db3 = veritabani(path.join(yeniVeri, 'kalici.sqlite'));
    const ns = adAlani(db3, 'Bildirimler', Bildirimler, {});
    // Aynı cihaz yeni sunucuda tekrar abone olursa ikinci kayıt açılmamalı (anahtar Worker'la aynı)
    await ns.get('tek').fetch('https://do/abone', { method: 'POST', body: JSON.stringify({ abone, tag: 'site' }) });
    const say = await (await ns.get('tek').fetch('https://do/sayi')).json();
    assert.equal(say.site, 1);
    db3.close();
  });

  await test('büyük istek reddediliyor', async () => {
    const r = await istek('/api/admin/giris/sifre', { host: ADMIN, method: 'POST', headers: { 'X-Tuzak': '1' }, body: 'x'.repeat(70 * 1024) });
    assert.equal(r.status, 413);
  });

  console.log(`\n${gecen} test geçti.`);
} finally {
  sunucu.close();
  try { db.close(); } catch {}
  rmSync(gecici, { recursive: true, force: true });
}
process.exit(0);

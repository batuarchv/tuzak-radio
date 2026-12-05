// Bildirim testi: şifreleme (tarayıcı gibi çözerek), VAPID imzası, parti parti gönderim, prömiyer zamanlaması
// node test/push.test.mjs
import assert from 'node:assert';
import { Bildirimler, _test } from '../src/push.js';
const { sifrele, b64u } = _test;
const enc = new TextEncoder();

async function hkdf(salt, ikm, info, len) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8));
}
// sahte tarayıcı: abonelik anahtarları + RFC 8291 çözücü
async function tarayici() {
  const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const uaPub = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return {
    keys: { p256dh: b64u.enc(uaPub), auth: b64u.enc(auth) },
    async coz(body) {
      const salt = body.slice(0, 16); const idlen = body[20]; const asPub = body.slice(21, 21 + idlen); const ct = body.slice(21 + idlen);
      const asKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
      const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, ua.privateKey, 256));
      const info = new Uint8Array([...enc.encode('WebPush: info\0'), ...uaPub, ...asPub]);
      const ikm = await hkdf(auth, ecdh, info, 32);
      const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
      const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
      const k = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
      const p = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, k, ct));
      assert.equal(p[p.length - 1], 2, 'son kayıt ayracı');
      return JSON.parse(new TextDecoder().decode(p.slice(0, -1)));
    },
  };
}

// 1) şifrele → çöz
const t = await tarayici();
const govde = await sifrele(JSON.stringify({ baslik: 'Şimdi Tuzak\'ta 🔥' }), t.keys.p256dh, t.keys.auth);
assert.deepEqual(await t.coz(govde), { baslik: 'Şimdi Tuzak\'ta 🔥' });

// 2) Durable Object: 95 abone, parti parti gönderim, biten abonelik silinir, VAPID imzası doğru
const vk = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const jwk = await crypto.subtle.exportKey('jwk', vk.privateKey);
const pub = b64u.enc(new Uint8Array(await crypto.subtle.exportKey('raw', vk.publicKey)));
const env = { VAPID_JWK: JSON.stringify(jwk), VAPID_PUBLIC: pub };
const m = new Map(); let alarm = null;
const storage = {
  async get(k) { return m.get(k); }, async put(k, v) { m.set(k, structuredClone(v)); },
  async delete(k) { (Array.isArray(k) ? k : [k]).forEach((x) => m.delete(x)); },
  async list({ prefix, limit, startAfter }) {
    const keys = [...m.keys()].filter((k) => k.startsWith(prefix)).sort().filter((k) => !startAfter || k > startAfter).slice(0, limit ?? 1e9);
    return new Map(keys.map((k) => [k, m.get(k)]));
  },
  async setAlarm(x) { alarm = x; },
};
const d = new Bildirimler({ storage }, env);
const call = (yol, body) => d.fetch(new Request(`https://do${yol}`, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined })).then((r) => r.json());
const tarayicilar = [];
for (let i = 0; i < 95; i++) {
  const tr = await tarayici(); tarayicilar.push(tr);
  await call('/abone', { abone: { endpoint: `https://push.ornek.com/${i}`, keys: tr.keys }, tag: 'site' });
}
const admin = await tarayici();
await call('/abone', { abone: { endpoint: 'https://push.ornek.com/admin', keys: admin.keys }, tag: 'admin' });
assert.equal((await call('/abone', { abone: { endpoint: 'http://kotu', keys: admin.keys } })).hata, 'geçersiz abonelik');
let s = await call('/sayi'); assert.equal(s.site, 95); assert.equal(s.admin, 1);

const gelen = []; let aynıAnda = 0;
globalThis.fetch = async (url, opt) => {
  const i = url.split('/').pop();
  const [tt, kk] = opt.headers.Authorization.replace('vapid ', '').split(', ');
  const jwt = tt.slice(2).split('.');
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, vk.publicKey, b64u.dec(jwt[2]), enc.encode(`${jwt[0]}.${jwt[1]}`));
  assert.ok(ok, 'VAPID imzası'); assert.equal(kk.slice(2), pub);
  assert.equal(JSON.parse(new TextDecoder().decode(b64u.dec(jwt[1]))).aud, 'https://push.ornek.com');
  const tr = i === 'admin' ? admin : tarayicilar[+i];
  gelen.push([i, await tr.coz(opt.body)]);
  return new Response(null, { status: i === '7' ? 410 : 201 });
};
await call('/gonder', { veri: { baslik: 'Duyuru', mesaj: 'deneme' }, tag: 'site', kim: 'Mert' });
let tur = 0;
while (m.get('is') && tur++ < 10) await d.alarm();
assert.equal(gelen.length, 95, 'herkese gitti'); assert.ok(!gelen.some(([i]) => i === 'admin'), 'admin almadı');
s = await call('/sayi'); assert.equal(s.site, 94, 'biten abonelik silindi'); assert.equal(s.son.gonderilen, 94);
assert.ok(tur >= 3, 'parti parti');

// 3) prömiyer: 10 dk kala ve başlangıçta birer kez
gelen.length = 0;
const at = new Date(Date.now() + 9 * 60000).toISOString();
const p = [{ trackId: 'yeni', at, title: 'Yeni Şarkı', artist: 'VONN' }];
await call('/premiyer', { premiyerler: p }); while (m.get('is')) await d.alarm();
assert.equal(gelen.length, 94); assert.match(gelen[0][1].baslik, /10 dakika/); assert.match(gelen[0][1].mesaj, /VONN – Yeni Şarkı/);
gelen.length = 0;
await call('/premiyer', { premiyerler: p }); while (m.get('is')) await d.alarm();
assert.equal(gelen.length, 0, 'ikinci kez gitmez');
const real = Date.now; Date.now = () => real() + 9 * 60000 + 1000;
await call('/premiyer', { premiyerler: p }); while (m.get('is')) await d.alarm();
assert.match(gelen[0][1].baslik, /Şimdi/);
Date.now = real;
console.log('bildirim testleri geçti');

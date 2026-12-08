// Passkey girişi + admin API + dinleyici sayacı testi: node test/admin.test.mjs
import assert from 'node:assert';
import { adminIstek, siteDogrula } from '../src/admin.js';
import { Dinleyiciler } from '../src/dinleyici.js';
import { b64u, _test } from '../src/passkey.js';

// --- sahte R2 ---
function bucket() {
  const m = new Map(); const meta = new Map();
  return { m,
    async get(k) { if (!m.has(k)) return null; const v = m.get(k); return { json: async () => JSON.parse(v), text: async () => v }; },
    async put(k, v, o = {}) { m.set(k, typeof v === 'string' ? v : String(v)); meta.set(k, o.customMetadata); },
    async delete(k) { m.delete(k); },
    async list({ prefix }) { return { truncated: false, objects: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, customMetadata: meta.get(key) })) }; } };
}
const env = { ADMIN_HOST: 'admin.tuzakradio.com', GIZLI: bucket(), MEDYA: bucket(),
  DINLEYICI: { idFromName: () => 1, get: () => ({ fetch: async () => Response.json({ n: 3, bugunEnCok: 5 }) }) } };
const enc = new TextEncoder();
const sha = async (d) => new Uint8Array(await crypto.subtle.digest('SHA-256', d));

// --- minik CBOR yazıcı ---
function cbor(v) {
  const hd = (maj, n) => n < 24 ? [maj << 5 | n] : n < 256 ? [maj << 5 | 24, n] : [maj << 5 | 25, n >> 8, n & 255];
  if (typeof v === 'number') return Uint8Array.from(v >= 0 ? hd(0, v) : hd(1, -1 - v));
  if (typeof v === 'string') { const b = enc.encode(v); return new Uint8Array([...hd(3, b.length), ...b]); }
  if (v instanceof Uint8Array) return new Uint8Array([...hd(2, v.length), ...v]);
  if (v instanceof Map) { const parts = [...v].flatMap(([k, x]) => [...cbor(k), ...cbor(x)]); return new Uint8Array([...hd(5, v.size), ...parts]); }
  throw new Error('cbor');
}

// --- sahte telefon (ES256 passkey) ---
const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
const credId = crypto.getRandomValues(new Uint8Array(16));
let counter = 0;
async function authData(withCred) {
  const rp = await sha(enc.encode('admin.tuzakradio.com'));
  const flags = 0x01 | 0x04 | (withCred ? 0x40 : 0);
  const cnt = new Uint8Array(4); new DataView(cnt.buffer).setUint32(0, ++counter);
  let out = [...rp, flags, ...cnt];
  if (withCred) {
    const cose = new Map([[1, 2], [3, -7], [-1, 1], [-2, b64u.dec(pub.x)], [-3, b64u.dec(pub.y)]]);
    out = [...out, ...new Uint8Array(16), 0, 16, ...credId, ...cbor(cose)];
  }
  return new Uint8Array(out);
}
function rawToDer(raw) {
  const int = (b) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; b = b.slice(i); if (b[0] & 0x80) b = new Uint8Array([0, ...b]); return [0x02, b.length, ...b]; };
  const body = [...int(raw.slice(0, 32)), ...int(raw.slice(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}
const cd = (type, challenge, origin = 'https://admin.tuzakradio.com') => enc.encode(JSON.stringify({ type, challenge, origin }));

async function api(yol, { method = 'POST', body, cookie, host = 'admin.tuzakradio.com', baslik = true } = {}) {
  const url = new URL(`https://${host}/api/admin${yol}`);
  const headers = {};
  if (baslik) headers['X-Tuzak'] = '1';
  if (cookie) headers.Cookie = cookie;
  if (body) headers['Content-Type'] = 'application/json';
  const r = await adminIstek(new Request(url, { method, headers, body: body ? JSON.stringify(body) : undefined }), env, url);
  return { status: r.status, data: await r.json(), cookie: (r.headers.get('Set-Cookie') || '').split(';')[0] };
}

// giriş yokken kilitli
assert.equal((await api('/durum', { method: 'GET' })).status, 401);
assert.equal((await api('/giris/baslat')).data.kayitYok, true);

// kayıt kodu (panel_kodu.py'nin yaptığı)
const KOD = 'ABCD2345';
const kodYaz = async () => env.GIZLI.put('admin/kayit-kodu.json', JSON.stringify({ hash: b64u.enc(await sha(enc.encode(KOD))), exp: new Date(Date.now() + 9e5).toISOString() }));
await kodYaz();
assert.equal((await api('/giris/kayit-baslat', { body: { kod: 'YANLIS00' } })).status, 400);
let r = await api('/giris/kayit-baslat', { body: { kod: 'abcd2345' } });
assert.equal(r.status, 200, JSON.stringify(r.data));
const reg = r.data;
const att = cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', await authData(true)]]));
r = await api('/giris/kayit-bitir', { body: { token: reg.token, kod: KOD, ad: 'Telefonum', credential: {
  id: b64u.enc(credId), response: { clientDataJSON: b64u.enc(cd('webauthn.create', reg.secenekler.challenge)), attestationObject: b64u.enc(att) } } } });
assert.equal(r.status, 200, JSON.stringify(r.data));
let cookie = r.cookie;
assert.ok(cookie.startsWith('tz_oturum='));
assert.equal(env.GIZLI.m.has('admin/kayit-kodu.json'), false, 'kod harcandı');
assert.equal((await api('/durum', { method: 'GET', cookie })).status, 200);

// parmak iziyle giriş
async function giris(mutate = {}) {
  const s = (await api('/giris/baslat')).data;
  const cdRaw = cd('webauthn.get', mutate.challenge || s.secenekler.challenge, mutate.origin);
  const ad = await authData(false);
  if (mutate.counter != null) { new DataView(ad.buffer).setUint32(33, mutate.counter); }
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, new Uint8Array([...ad, ...(await sha(cdRaw))])));
  return api('/giris/bitir', { body: { token: s.token, credential: { id: b64u.enc(credId), response: {
    clientDataJSON: b64u.enc(cdRaw), authenticatorData: b64u.enc(ad), signature: b64u.enc(rawToDer(sig)) } } } });
}
r = await giris(); assert.equal(r.status, 200, JSON.stringify(r.data)); cookie = r.cookie;
assert.equal((await giris({ origin: 'https://kotu.com' })).status, 401, 'yanlış origin');
assert.equal((await giris({ challenge: 'baska' })).status, 401, 'yanlış challenge');
assert.equal((await giris({ counter: 1 })).status, 401, 'geri giden sayaç');

// sahte çerez / başlıksız istek / yanlış host
assert.equal((await api('/durum', { method: 'GET', cookie: cookie.slice(0, -3) + 'xyz' })).status, 401);
assert.equal((await api('/bakim', { body: { bakim: true }, cookie, baslik: false })).status, 403);
assert.equal((await api('/durum', { method: 'GET', cookie, host: 'tuzakradio.com' })).status, 404);

// bakım + crew
r = await api('/bakim', { body: { bakim: true, mesaj: 'deneme' }, cookie });
assert.equal(r.status, 200); assert.equal(JSON.parse(env.MEDYA.m.get('durum.json')).bakim, true);
r = await api('/site', { method: 'PUT', body: { crew: [{ name: 'Vonn', spotify: 'https://open.spotify.com/intl-tr/artist/x?si=1' }] }, cookie });
assert.equal(r.status, 200); assert.equal(r.data.site.crew[0].spotify, 'https://open.spotify.com/artist/x');
assert.ok(siteDogrula({ crew: [{ name: 'A', instagram: 'https://kotu.com' }] }).hata);

// geçmiş + geri alma: crew'u değiştir, sonra geri al
const ilkCrew = env.MEDYA.m.get('data/site.json');
await api('/site', { method: 'PUT', body: { crew: [{ name: 'Yanlış' }] }, cookie });
let g = (await api('/gecmis', { method: 'GET', cookie })).data.gecmis;
assert.equal(g[0].baslik, 'Crew');
await api('/geri-al', { body: { key: g[0].key }, cookie });
assert.equal(env.MEDYA.m.get('data/site.json'), ilkCrew, 'geri alındı');

// yardımcı cihaz: kilitliyken hiçbir şey yapamaz, sahip işlerine giremez
const kp2 = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const pub2 = await crypto.subtle.exportKey('jwk', kp2.publicKey);
const cred2 = crypto.getRandomValues(new Uint8Array(16));
await env.GIZLI.put('admin/kayit-kodu.json', JSON.stringify({ hash: b64u.enc(await sha(enc.encode(KOD))), exp: new Date(Date.now() + 9e5).toISOString(), rol: 'yardimci' }));
r = await api('/giris/kayit-baslat', { body: { kod: KOD } });
{
  const rp = await sha(enc.encode('admin.tuzakradio.com'));
  const cose = new Map([[1, 2], [3, -7], [-1, 1], [-2, b64u.dec(pub2.x)], [-3, b64u.dec(pub2.y)]]);
  const ad2 = new Uint8Array([...rp, 0x45, 0, 0, 0, 1, ...new Uint8Array(16), 0, 16, ...cred2, ...cbor(cose)]);
  const att2 = cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', ad2]]));
  r = await api('/giris/kayit-bitir', { body: { token: r.data.token, kod: KOD, ad: 'Vonn', credential: { id: b64u.enc(cred2), response: {
    clientDataJSON: b64u.enc(cd('webauthn.create', r.data.secenekler.challenge)), attestationObject: b64u.enc(att2) } } } });
}
assert.equal(r.status, 200, JSON.stringify(r.data));
const yCookie = r.cookie;
assert.equal((await api('/ben', { method: 'GET', cookie: yCookie })).data.rol, 'yardimci');
assert.equal((await api('/cihazlar', { method: 'GET', cookie: yCookie })).status, 403, 'yardımcı cihazları göremez');
assert.equal((await api('/gecmis', { method: 'GET', cookie: yCookie })).status, 403);
assert.equal((await api('/bakim', { body: { bakim: false }, cookie: yCookie })).status, 200, 'kilitsizken çalışır');
await api('/kilit', { body: { kilitli: true }, cookie });
assert.equal((await api('/bakim', { body: { bakim: true }, cookie: yCookie })).status, 423, 'kilitliyken yardımcı durur');
assert.equal((await api('/durum', { method: 'GET', cookie })).status, 200, 'sahip etkilenmez');
assert.equal((await api('/kilit', { body: { kilitli: false }, cookie: yCookie })).status, 423);
await api('/kilit', { body: { kilitli: false }, cookie });

// son sahip cihazı silinemez
r = await api('/cihazlar', { method: 'GET', cookie });
assert.equal(r.data.cihazlar.length, 2);
const sahipC = r.data.cihazlar.find((c) => c.rol === 'sahip');
assert.equal((await api('/cihazlar', { method: 'DELETE', body: { id: sahipC.id }, cookie })).status, 400);
const yrd = r.data.cihazlar.find((c) => c.rol === 'yardimci');
assert.equal((await api('/cihazlar', { method: 'DELETE', body: { id: yrd.id }, cookie })).status, 200);
assert.equal((await api('/durum', { method: 'GET', cookie: yCookie })).status, 401, 'silinen cihazın oturumu biter');

// yanlış kod 5 kere → kod iptal
await kodYaz();
for (let i = 0; i < 5; i++) await api('/giris/kayit-baslat', { body: { kod: 'YANLIS00' } });
assert.match((await api('/giris/kayit-baslat', { body: { kod: KOD } })).data.hata, /fazla/);

// sayaç
const store = new Map(); const d = new Dinleyiciler({ storage: { get: async (k) => store.get(k), put: async (k, v) => store.set(k, v) } });
const ping = (id) => d.fetch(new Request('https://do/ping', { method: 'POST', body: JSON.stringify({ id }) }));
await ping('aaaaaaaa1'); await ping('aaaaaaaa2'); await ping('aaaaaaaa1'); await ping('KÖTÜ id');
let s = await d.fetch(new Request('https://do/sayi')).then((x) => x.json());
assert.equal(s.n, 2);
const realNow = Date.now; Date.now = () => realNow() + 7 * 60 * 1000;
s = await d.fetch(new Request('https://do/sayi')).then((x) => x.json());
assert.equal(s.n, 0); assert.equal(s.bugunEnCok, 2);
Date.now = realNow;
console.log('passkey + admin + sayaç testleri geçti');

// ---- şarkılar: ekle / çıkar / gizle ----
{
  const gercekFetch = globalThis.fetch;
  const pl = { tracks: Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, title: `Şarkı ${i}`, artist: 'VONN', cover: `covers/s${i}.jpg` })),
    premieres: [{ trackId: 's39', at: new Date(Date.now() + 864e5).toISOString() }] };
  globalThis.fetch = async (u) => (String(u).includes('/data/playlist.json') ? Response.json(pl) : new Response('yok', { status: 404 }));
  let x = await api('/sarkilar', { method: 'GET', cookie });
  assert.equal(x.status, 200, JSON.stringify(x.data));
  assert.equal(x.data.sarkilar.length, 40);
  assert.equal(x.data.sarkilar.find((t) => t.id === 's39').kilitli, true);
  assert.equal(x.data.bekliyor, null);
  const sonra = new Date(Date.now() + 7 * 864e5 + 3 * 3600e3).toISOString().slice(0, 10);
  x = await api('/sarkilar', { method: 'PUT', cookie, body: { cikan: ['s1'], gizli: { s2: sonra } } });
  assert.equal(x.status, 200, JSON.stringify(x.data));
  const ayar = JSON.parse(env.MEDYA.m.get('data/liste-ayar.json'));
  assert.equal(ayar.surumler.length, 1);
  assert.deepEqual(ayar.surumler[0].cikan, ['s1']);
  x = await api('/sarkilar', { method: 'GET', cookie });
  assert.ok(x.data.bekliyor, 'birkaç dakika içinde başlayacak');
  assert.deepEqual(x.data.istenen.cikan, ['s1']);
  assert.deepEqual(x.data.simdi.cikan, []);
  assert.equal((await api('/sarkilar', { method: 'PUT', cookie, body: { cikan: ['s39'] } })).status, 400, 'prömiyerli şarkı çıkmaz');
  // geri al: önceki hâl (boş) yeni değişiklik olarak yazılır → bekleyen sürüm kalkar
  const g = (await api('/gecmis', { method: 'GET', cookie })).data.gecmis.find((y) => y.dosya === 'data/liste-ayar.json');
  assert.ok(g && /Şarkılar/.test(g.baslik), JSON.stringify(g));
  assert.equal((await api('/geri-al', { cookie, body: { key: g.key } })).status, 200);
  assert.deepEqual(JSON.parse(env.MEDYA.m.get('data/liste-ayar.json')).surumler, []);
  globalThis.fetch = gercekFetch;
  console.log('şarkı API testleri geçti');
}

// ---- şifreyle giriş (panel_sifre.py'nin yazdığı biçimde) ----
{
  const { createHash, pbkdf2Sync, randomBytes } = await import('node:crypto');
  const tuz = randomBytes(16);
  const h = pbkdf2Sync('cok-gizli-sifre', tuz, 100000, 32, 'sha256');
  await env.GIZLI.put('admin/sifreler.json', JSON.stringify({ kisiler: [{ ad: 'mert', rol: 'sahip', tuz: b64u.enc(tuz), hash: b64u.enc(h), tur: 100000, degisti: Date.now() - 1000 }] }));
  _test.reset();
  let x = await api('/giris/sifre', { body: { ad: 'Mert', sifre: 'yanlis' } });
  assert.equal(x.status, 401);
  x = await api('/giris/sifre', { body: { ad: 'mert', sifre: 'cok-gizli-sifre' } });
  assert.equal(x.status, 200, JSON.stringify(x.data));
  const sc = x.cookie;
  assert.equal((await api('/ben', { method: 'GET', cookie: sc })).data.rol, 'sahip');
  // şifre değişince eski oturum biter
  const s = JSON.parse(env.GIZLI.m.get('admin/sifreler.json')); s.kisiler[0].degisti = Date.now() + 1000;
  await env.GIZLI.put('admin/sifreler.json', JSON.stringify(s)); _test.reset();
  assert.equal((await api('/ben', { method: 'GET', cookie: sc })).status, 401, 'şifre değişince oturum kapanır');
  // 5 yanlış → kilit
  for (let i = 0; i < 5; i++) await api('/giris/sifre', { body: { ad: 'mert', sifre: 'yanlis' } });
  x = await api('/giris/sifre', { body: { ad: 'mert', sifre: 'cok-gizli-sifre' } });
  assert.equal(x.status, 429, 'kilitlendi');
  console.log('şifre testleri geçti');
}

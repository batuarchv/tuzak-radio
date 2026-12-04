// Admin paneli girişi: passkey (parmak izi / yüz / ekran kilidi). Şifre yok.
//
// - Kayıtlı anahtarlar gizli kovada: admin/kimlik.json (sadece açık anahtarlar; gizli anahtar telefondan çıkmaz)
// - Yeni cihaz kaydı için tek kullanımlık kod: bilgisayarda `python tools/panel_kodu.py` → admin/kayit-kodu.json
//   (15 dk geçerli, 5 yanlış denemede iptal)
// - Oturum: imzalı çerez (HttpOnly, Secure, SameSite=Strict), 30 gün. İmza anahtarı ilk kullanımda
//   üretilip gizli kovada saklanır (admin/sir.json).
//
// WebAuthn doğrulaması burada elle yapılır: istemci verisi (tip, challenge, origin), rpId özeti,
// kullanıcı doğrulandı (UV) bayrağı ve imza. Sadece ES256 ve RS256 kabul edilir.

const RP_NAME = 'Tuzak Panel';
const OTURUM_GUN = 30;
const CHALLENGE_MS = 3 * 60 * 1000;
const enc = new TextEncoder();

// ---------- yardımcılar ----------
export const b64u = {
  enc(bytes) {
    let s = '';
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  dec(str) {
    const s = String(str).replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(s + '==='.slice((s.length + 3) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  },
};
const sha256 = async (data) => new Uint8Array(await crypto.subtle.digest('SHA-256', data));
const rastgele = (n) => crypto.getRandomValues(new Uint8Array(n));
function esit(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
const concat = (...arrs) => {
  const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
};

// Küçük CBOR okuyucu (WebAuthn'ın kullandığı kadarı)
export function cborDecode(bytes) {
  let pos = 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  function uint(info) {
    if (info < 24) return info;
    if (info === 24) return view.getUint8(pos++);
    if (info === 25) { const v = view.getUint16(pos); pos += 2; return v; }
    if (info === 26) { const v = view.getUint32(pos); pos += 4; return v; }
    if (info === 27) { const v = Number(view.getBigUint64(pos)); pos += 8; return v; }
    throw new Error('cbor');
  }
  function item() {
    const b = view.getUint8(pos++);
    const major = b >> 5;
    const info = b & 31;
    switch (major) {
      case 0: return uint(info);
      case 1: return -1 - uint(info);
      case 2: { const n = uint(info); const v = bytes.slice(pos, pos + n); pos += n; return v; }
      case 3: { const n = uint(info); const v = new TextDecoder().decode(bytes.slice(pos, pos + n)); pos += n; return v; }
      case 4: { const n = uint(info); const a = []; for (let i = 0; i < n; i++) a.push(item()); return a; }
      case 5: { const n = uint(info); const m = new Map(); for (let i = 0; i < n; i++) { const k = item(); m.set(k, item()); } return m; }
      case 7: if (info === 20) return false; if (info === 21) return true; if (info === 22) return null; throw new Error('cbor');
      default: throw new Error('cbor');
    }
  }
  const v = item();
  return { value: v, length: pos };
}

function authDataOku(ad) {
  if (ad.length < 37) throw new Error('authData kısa');
  const flags = ad[32];
  const out = {
    rpIdHash: ad.slice(0, 32),
    up: !!(flags & 0x01),
    uv: !!(flags & 0x04),
    at: !!(flags & 0x40),
    signCount: new DataView(ad.buffer, ad.byteOffset + 33, 4).getUint32(0),
  };
  if (out.at) {
    const idLen = new DataView(ad.buffer, ad.byteOffset + 53, 2).getUint16(0);
    out.credId = ad.slice(55, 55 + idLen);
    const { value } = cborDecode(ad.slice(55 + idLen));
    out.cose = value;
  }
  return out;
}

function coseToJwk(cose) {
  const kty = cose.get(1);
  const alg = cose.get(3);
  if (kty === 2 && alg === -7 && cose.get(-1) === 1) {
    return { alg: -7, jwk: { kty: 'EC', crv: 'P-256', x: b64u.enc(cose.get(-2)), y: b64u.enc(cose.get(-3)), ext: true } };
  }
  if (kty === 3 && alg === -257) {
    return { alg: -257, jwk: { kty: 'RSA', n: b64u.enc(cose.get(-1)), e: b64u.enc(cose.get(-2)), alg: 'RS256', ext: true } };
  }
  throw new Error('desteklenmeyen anahtar türü');
}

// ES256 imzası DER gelir; WebCrypto r||s (64 bayt) ister
function derToRaw(der) {
  let p = 2;
  if (der[0] !== 0x30) throw new Error('imza');
  if (der[1] & 0x80) p = 2 + (der[1] & 0x7f);
  const oku = () => {
    if (der[p++] !== 0x02) throw new Error('imza');
    const n = der[p++];
    let v = der.slice(p, p + n);
    p += n;
    while (v.length > 32 && v[0] === 0) v = v.slice(1);
    if (v.length > 32) throw new Error('imza');
    const out = new Uint8Array(32);
    out.set(v, 32 - v.length);
    return out;
  };
  return concat(oku(), oku());
}

async function imzaDogrula(kayit, veri, imza) {
  if (kayit.alg === -7) {
    const key = await crypto.subtle.importKey('jwk', kayit.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, derToRaw(imza), veri);
  }
  if (kayit.alg === -257) {
    const key = await crypto.subtle.importKey('jwk', kayit.jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, imza, veri);
  }
  return false;
}

// ---------- depolama ----------
let kimlikCache = null; // { at, data }
async function kimlikOku(env, taze) {
  if (!taze && kimlikCache && Date.now() - kimlikCache.at < 30000) return kimlikCache.data;
  const o = await env.GIZLI.get('admin/kimlik.json');
  const data = o ? await o.json() : { anahtarlar: [] };
  kimlikCache = { at: Date.now(), data };
  return data;
}
async function kimlikYaz(env, data) {
  await env.GIZLI.put('admin/kimlik.json', JSON.stringify(data, null, 2), { httpMetadata: { contentType: 'application/json' } });
  kimlikCache = { at: Date.now(), data };
}

let sirCache = null;
async function hmacKey(env) {
  if (!sirCache) {
    let o = await env.GIZLI.get('admin/sir.json');
    let sir;
    if (o) sir = (await o.json()).sir;
    if (!sir) {
      sir = b64u.enc(rastgele(32));
      await env.GIZLI.put('admin/sir.json', JSON.stringify({ sir }), { httpMetadata: { contentType: 'application/json' } });
    }
    sirCache = await crypto.subtle.importKey('raw', b64u.dec(sir), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  }
  return sirCache;
}
export async function imzala(env, obj) {
  const p = b64u.enc(enc.encode(JSON.stringify(obj)));
  const s = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(env), enc.encode(p)));
  return `${p}.${b64u.enc(s)}`;
}
async function coz(env, token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [p, s] = token.split('.');
  let ok = false;
  try { ok = await crypto.subtle.verify('HMAC', await hmacKey(env), b64u.dec(s), enc.encode(p)); } catch { return null; }
  if (!ok) return null;
  try { return JSON.parse(new TextDecoder().decode(b64u.dec(p))); } catch { return null; }
}

function cerezAl(req, ad) {
  const c = req.headers.get('Cookie') || '';
  for (const part of c.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === ad) return v.join('=');
  }
  return null;
}
export const oturumCerezi = (deger, saniye) =>
  `tz_oturum=${deger}; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=${saniye}`;

// ---------- dışa açık ----------
export async function oturum(req, env) {
  const t = cerezAl(req, 'tz_oturum');
  if (!t) return null;
  const o = await coz(env, t);
  if (!o || o.tip !== 'oturum' || !o.exp || o.exp < Date.now()) return null;
  if (String(o.cid).startsWith('sifre:')) {
    const s = await sifrelerOku(env);
    const kisi = (s.kisiler || []).find((x) => `sifre:${x.ad}` === o.cid);
    if (!kisi || (kisi.degisti && o.iat && o.iat < kisi.degisti)) return null; // silindi ya da şifre değişti
    return { ad: kisi.ad, cid: o.cid, rol: kisi.rol === 'yardimci' ? 'yardimci' : 'sahip' };
  }
  const k = await kimlikOku(env);
  const kayit = (k.anahtarlar || []).find((a) => a.id === o.cid);
  if (!kayit) return null; // anahtar silindiyse oturum da biter
  return { ad: kayit.ad || 'admin', cid: o.cid, rol: kayit.rol === 'yardimci' ? 'yardimci' : 'sahip' };
}

const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
});

async function kodKontrol(env, kod, harca) {
  const o = await env.GIZLI.get('admin/kayit-kodu.json');
  if (!o) return { hata: 'Kayıt kodu yok. Bilgisayarda: python tools/panel_kodu.py' };
  const k = await o.json();
  if (!k.hash || !k.exp || Date.parse(k.exp) < Date.now()) return { hata: 'Kodun süresi dolmuş, yenisini al.' };
  if ((k.yanlis || 0) >= 5) return { hata: 'Çok fazla yanlış deneme, yeni kod al.' };
  const h = b64u.enc(await sha256(enc.encode(String(kod || '').replace(/[\s-]+/g, '').toUpperCase())));
  if (!esit(enc.encode(h), enc.encode(k.hash))) {
    k.yanlis = (k.yanlis || 0) + 1;
    await env.GIZLI.put('admin/kayit-kodu.json', JSON.stringify(k), { httpMetadata: { contentType: 'application/json' } });
    return { hata: 'Kod yanlış.' };
  }
  if (harca) await env.GIZLI.delete('admin/kayit-kodu.json');
  return { rol: k.rol === 'sahip' ? 'sahip' : 'yardimci' };
}

export async function girisIstek(req, env, url, yol) {
  const rpId = url.hostname;
  const origin = `https://${url.hostname}`;
  const body = await req.json().catch(() => ({}));

  if (yol === '/giris/kayit-baslat') {
    const { hata } = await kodKontrol(env, body.kod, false);
    if (hata) return json({ hata }, 400);
    const k = await kimlikOku(env, true);
    const challenge = b64u.enc(rastgele(32));
    const userId = k.userId || b64u.enc(rastgele(16));
    return json({
      token: await imzala(env, { tip: 'kayit', challenge, userId, exp: Date.now() + CHALLENGE_MS }),
      secenekler: {
        challenge,
        rp: { id: rpId, name: RP_NAME },
        user: { id: userId, name: 'tuzak-admin', displayName: 'Tuzak Admin' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        attestation: 'none',
        timeout: CHALLENGE_MS,
        excludeCredentials: (k.anahtarlar || []).map((a) => ({ type: 'public-key', id: a.id })),
      },
    });
  }

  if (yol === '/giris/kayit-bitir') {
    const t = await coz(env, body.token);
    if (!t || t.tip !== 'kayit' || t.exp < Date.now()) return json({ hata: 'Süre doldu, tekrar dene.' }, 400);
    const kodSonuc = await kodKontrol(env, body.kod, false);
    if (kodSonuc.hata) return json({ hata: kodSonuc.hata }, 400);
    try {
      const cred = body.credential || {};
      const cdRaw = b64u.dec(cred.response.clientDataJSON);
      const cd = JSON.parse(new TextDecoder().decode(cdRaw));
      if (cd.type !== 'webauthn.create' || cd.challenge !== t.challenge || cd.origin !== origin) throw new Error('istemci verisi');
      const att = cborDecode(b64u.dec(cred.response.attestationObject)).value;
      const ad = authDataOku(att.get('authData'));
      if (!esit(ad.rpIdHash, await sha256(enc.encode(rpId)))) throw new Error('rpId');
      if (!ad.up || !ad.uv) throw new Error('kullanıcı doğrulanmadı');
      if (!ad.at) throw new Error('anahtar yok');
      const { alg, jwk } = coseToJwk(ad.cose);
      const id = b64u.enc(ad.credId);
      const k = await kimlikOku(env, true);
      k.userId = t.userId;
      k.anahtarlar = (k.anahtarlar || []).filter((a) => a.id !== id);
      const ad_ = String(body.ad || '').trim().slice(0, 40) || `Cihaz ${k.anahtarlar.length + 1}`;
      // İlk kayıtlı cihaz her zaman sahip; sonrakiler kodda ne yazıyorsa (varsayılan yardımcı)
      const rol = k.anahtarlar.some((a) => a.rol === 'sahip' || !a.rol) ? kodSonuc.rol : 'sahip';
      k.anahtarlar.push({ id, alg, jwk, signCount: ad.signCount, ad: ad_, rol, eklendi: new Date().toISOString() });
      await kimlikYaz(env, k);
      await kodKontrol(env, body.kod, true); // kod harcandı
      const oturumT = await imzala(env, { tip: 'oturum', cid: id, exp: Date.now() + OTURUM_GUN * 86400000 });
      return json({ ok: true, ad: ad_ }, 200, { 'Set-Cookie': oturumCerezi(oturumT, OTURUM_GUN * 86400) });
    } catch (e) {
      return json({ hata: `Kayıt doğrulanamadı (${e.message})` }, 400);
    }
  }

  if (yol === '/giris/baslat') {
    const k = await kimlikOku(env, true);
    if (!(k.anahtarlar || []).length) return json({ hata: 'Henüz kayıtlı cihaz yok.', kayitYok: true }, 400);
    const challenge = b64u.enc(rastgele(32));
    return json({
      token: await imzala(env, { tip: 'giris', challenge, exp: Date.now() + CHALLENGE_MS }),
      secenekler: { challenge, rpId, userVerification: 'required', timeout: CHALLENGE_MS, allowCredentials: [] },
    });
  }

  if (yol === '/giris/bitir') {
    const t = await coz(env, body.token);
    if (!t || t.tip !== 'giris' || t.exp < Date.now()) return json({ hata: 'Süre doldu, tekrar dene.' }, 400);
    try {
      const cred = body.credential || {};
      const k = await kimlikOku(env, true);
      const kayit = (k.anahtarlar || []).find((a) => a.id === cred.id);
      if (!kayit) throw new Error('bu cihaz kayıtlı değil');
      const cdRaw = b64u.dec(cred.response.clientDataJSON);
      const cd = JSON.parse(new TextDecoder().decode(cdRaw));
      if (cd.type !== 'webauthn.get' || cd.challenge !== t.challenge || cd.origin !== origin) throw new Error('istemci verisi');
      const adRaw = b64u.dec(cred.response.authenticatorData);
      const ad = authDataOku(adRaw);
      if (!esit(ad.rpIdHash, await sha256(enc.encode(rpId)))) throw new Error('rpId');
      if (!ad.up || !ad.uv) throw new Error('kullanıcı doğrulanmadı');
      const ok = await imzaDogrula(kayit, concat(adRaw, await sha256(cdRaw)), b64u.dec(cred.response.signature));
      if (!ok) throw new Error('imza');
      if (ad.signCount && kayit.signCount && ad.signCount <= kayit.signCount) throw new Error('kopyalanmış anahtar şüphesi');
      if (ad.signCount !== kayit.signCount) {
        kayit.signCount = ad.signCount;
        kayit.sonGiris = new Date().toISOString();
        await kimlikYaz(env, k);
      }
      const oturumT = await imzala(env, { tip: 'oturum', cid: kayit.id, exp: Date.now() + OTURUM_GUN * 86400000 });
      return json({ ok: true, ad: kayit.ad }, 200, { 'Set-Cookie': oturumCerezi(oturumT, OTURUM_GUN * 86400) });
    } catch (e) {
      return json({ hata: `Giriş doğrulanamadı (${e.message})` }, 401);
    }
  }

  if (yol === '/giris/sifre') return sifreIleGir(env, body);

  if (yol === '/giris/cikis') return json({ ok: true }, 200, { 'Set-Cookie': oturumCerezi('', 0) });

  return null;
}

export async function cihazlar(env) {
  const k = await kimlikOku(env, true);
  const s = await sifrelerOku(env, true);
  return [
    ...(k.anahtarlar || []).map(({ id, ad, rol, eklendi, sonGiris }) => ({ id, ad, tur: 'passkey', rol: rol === 'yardimci' ? 'yardimci' : 'sahip', eklendi, sonGiris })),
    ...(s.kisiler || []).map(({ ad, rol, eklendi, sonGiris }) => ({ id: `sifre:${ad}`, ad, tur: 'sifre', rol: rol === 'yardimci' ? 'yardimci' : 'sahip', eklendi, sonGiris })),
  ];
}
export async function cihazSil(env, id) {
  if (String(id).startsWith('sifre:')) {
    const s = await sifrelerOku(env, true);
    s.kisiler = (s.kisiler || []).filter((x) => `sifre:${x.ad}` !== id);
    await sifrelerYaz(env, s);
    return;
  }
  const k = await kimlikOku(env, true);
  k.anahtarlar = (k.anahtarlar || []).filter((a) => a.id !== id);
  await kimlikYaz(env, k);
  return k.anahtarlar.length;
}

// ---------- şifreyle giriş (parmak izi / Face ID olmayan yerler için) ----------
// Şifreler bilgisayardan eklenir: python tools/panel_sifre.py <ad>  (PBKDF2-SHA256, 100.000 tur, tuzlu)
// 5 yanlış denemede o isim 15 dk kilitlenir.
let sifreCache = null;
async function sifrelerOku(env, taze) {
  if (!taze && sifreCache && Date.now() - sifreCache.at < 30000) return sifreCache.data;
  const o = await env.GIZLI.get('admin/sifreler.json');
  const data = o ? await o.json() : { kisiler: [] };
  sifreCache = { at: Date.now(), data };
  return data;
}
async function sifrelerYaz(env, data) {
  await env.GIZLI.put('admin/sifreler.json', JSON.stringify(data, null, 2), { httpMetadata: { contentType: 'application/json' } });
  sifreCache = { at: Date.now(), data };
}
async function pbkdf2(sifre, tuz, tur) {
  const key = await crypto.subtle.importKey('raw', enc.encode(sifre), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: tuz, iterations: tur }, key, 256));
}

export async function sifreIleGir(env, body) {
  const ad = String(body.ad || '').trim().toLowerCase().slice(0, 40);
  const sifre = String(body.sifre || '');
  if (!ad || !sifre) return json({ hata: 'Ad ve şifre gerekli.' }, 400);
  const denO = await env.GIZLI.get('admin/sifre-deneme.json');
  const deneme = denO ? await denO.json() : {};
  const d = deneme[ad] || { n: 0, kilit: 0 };
  if (d.kilit > Date.now()) return json({ hata: `Çok fazla yanlış deneme. ${Math.ceil((d.kilit - Date.now()) / 60000)} dk sonra tekrar dene.` }, 429);
  const s = await sifrelerOku(env, true);
  const kisi = (s.kisiler || []).find((x) => x.ad.toLowerCase() === ad);
  // Kişi yoksa da aynı süre hesap yap (isim var mı yok mu belli olmasın)
  const tuz = kisi ? b64u.dec(kisi.tuz) : rastgele(16);
  const h = await pbkdf2(sifre, tuz, kisi ? kisi.tur : 100000);
  const ok = !!kisi && esit(h, b64u.dec(kisi.hash));
  if (!ok) {
    d.n += 1;
    if (d.n >= 5) { d.kilit = Date.now() + 15 * 60000; d.n = 0; }
    deneme[ad] = d;
    await env.GIZLI.put('admin/sifre-deneme.json', JSON.stringify(deneme), { httpMetadata: { contentType: 'application/json' } });
    return json({ hata: 'Ad ya da şifre yanlış.' }, 401);
  }
  if (deneme[ad]) {
    delete deneme[ad];
    await env.GIZLI.put('admin/sifre-deneme.json', JSON.stringify(deneme), { httpMetadata: { contentType: 'application/json' } });
  }
  kisi.sonGiris = new Date().toISOString();
  await sifrelerYaz(env, s);
  const t = await imzala(env, { tip: 'oturum', cid: `sifre:${kisi.ad}`, iat: Date.now(), exp: Date.now() + OTURUM_GUN * 86400000 });
  return json({ ok: true, ad: kisi.ad }, 200, { 'Set-Cookie': oturumCerezi(t, OTURUM_GUN * 86400) });
}

export const _test = { cborDecode, authDataOku, coseToJwk, derToRaw, reset() { kimlikCache = null; sirCache = null; sifreCache = null; } };

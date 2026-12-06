// Bildirimler (Web Push): prömiyer hatırlatması + panelden "herkese mesaj".
//
// - Abonelikler Durable Object'te (Bildirimler) saklanır: tarayıcının verdiği adres + şifreleme anahtarı.
//   İsim, e-posta, IP tutulmaz.
// - Gönderim RFC 8291 (aes128gcm) şifreleme + VAPID (RFC 8292) imzası ile, ek kütüphane yok.
// - Ücretsiz planda bir çalışmada en fazla 50 dış istek yapılabildiği için gönderim 40'lık
//   partiler halinde, Durable Object alarmlarıyla sırayla yapılır (her alarm yeni bir çalışma).
// - VAPID gizli anahtarı: `npx wrangler secret put VAPID_JWK` (JWK, JSON). Açık anahtar: wrangler.toml VAPID_PUBLIC.

const PARTI = 40;
const enc = new TextEncoder();

const b64u = {
  enc(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let s = '';
    for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  dec(str) {
    const s = String(str).replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(s + '==='.slice((s.length + 3) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  },
};
const concat = (...a) => {
  const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of a) { out.set(x, o); o += x.length; }
  return out;
};

async function hkdf(salt, ikm, info, len) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8));
}

// RFC 8291: yükü aboneye özel şifrele
export async function sifrele(payload, p256dh, auth) {
  const uaPublic = b64u.dec(p256dh);
  const authSecret = b64u.dec(auth);
  const as = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const plain = concat(enc.encode(payload), new Uint8Array([2])); // tek kayıt, son ayraç
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plain));
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, ct);
}

let vapidKey = null;
async function vapidImza(env, endpoint) {
  if (!vapidKey) {
    const jwk = JSON.parse(env.VAPID_JWK);
    vapidKey = await crypto.subtle.importKey('jwk', { ...jwk, key_ops: ['sign'] }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  }
  const h = b64u.enc(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const p = b64u.enc(enc.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: 'https://tuzakradio.com',
  })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, vapidKey, enc.encode(`${h}.${p}`));
  return `vapid t=${h}.${p}.${b64u.enc(sig)}, k=${env.VAPID_PUBLIC}`;
}

export async function pushGonder(env, abone, veri) {
  const body = await sifrele(JSON.stringify(veri), abone.keys.p256dh, abone.keys.auth);
  return fetch(abone.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidImza(env, abone.endpoint),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(veri.ttl || 3600),
      Urgency: 'high',
    },
    body,
  });
}

function aboneGecerli(s) {
  if (!s || typeof s.endpoint !== 'string' || !s.keys) return false;
  let u;
  try { u = new URL(s.endpoint); } catch { return false; }
  if (u.protocol !== 'https:' || s.endpoint.length > 1000) return false;
  try {
    return b64u.dec(s.keys.p256dh).length === 65 && b64u.dec(s.keys.auth).length === 16;
  } catch { return false; }
}

async function anahtar(endpoint) {
  return `abone:${b64u.enc(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(endpoint))))}`;
}

export class Bildirimler {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(req) {
    const url = new URL(req.url);
    const st = this.state.storage;
    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};

    if (url.pathname === '/abone') {
      if (!aboneGecerli(body.abone)) return Response.json({ hata: 'geçersiz abonelik' }, { status: 400 });
      const tag = body.tag === 'admin' ? 'admin' : 'site';
      const { endpoint, keys } = body.abone;
      await st.put(await anahtar(endpoint), { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth }, tag, at: Date.now() });
      return Response.json({ ok: true });
    }
    if (url.pathname === '/iptal') {
      if (typeof body.endpoint === 'string') await st.delete(await anahtar(body.endpoint));
      return Response.json({ ok: true });
    }
    if (url.pathname === '/sayi') {
      const say = { site: 0, admin: 0 };
      const hepsi = await st.list({ prefix: 'abone:' });
      for (const a of hepsi.values()) say[a.tag === 'admin' ? 'admin' : 'site']++;
      return Response.json({ ...say, son: (await st.get('son')) || null, suren: (await st.get('is')) ? true : false });
    }
    if (url.pathname === '/disa-aktar') {
      const hepsi = await st.list({ prefix: 'abone:' });
      return Response.json({ aboneler: [...hepsi.values()], gonderildi: (await st.get('premiyer-gonderildi')) || {} });
    }
    if (url.pathname === '/gonder') {
      await this.isEkle({ veri: body.veri, tag: body.tag === 'admin' ? 'admin' : 'site', kim: body.kim || '' });
      return Response.json({ ok: true });
    }
    if (url.pathname === '/premiyer') {
      // Prömiyerden 10 dk önce ve başladığında, her biri bir kez
      const now = Date.now();
      const gonderildi = (await st.get('premiyer-gonderildi')) || {};
      let degisti = false;
      for (const p of body.premiyerler || []) {
        const at = Date.parse(p.at);
        if (!Number.isFinite(at)) continue;
        const asamalar = [
          { k: `${p.trackId}|${p.at}|10dk`, t: at - 10 * 60000, baslik: '10 dakika sonra Tuzak\'ta 🔴', mesaj: `${p.artist} – ${p.title} ilk kez burada.` },
          { k: `${p.trackId}|${p.at}|basladi`, t: at, baslik: 'Şimdi Tuzak\'ta: ilk kez 🔥', mesaj: `${p.artist} – ${p.title}` },
        ];
        for (const a of asamalar) {
          if (gonderildi[a.k] || now < a.t || now > a.t + 5 * 60000) continue;
          gonderildi[a.k] = now;
          degisti = true;
          await this.isEkle({ veri: { baslik: a.baslik, mesaj: a.mesaj, url: '/#premiyer', tag: `premiyer-${p.trackId}`, ttl: 900 }, tag: 'site', kim: 'otomatik' });
        }
      }
      if (degisti) {
        // 30 günden eski kayıtları temizle
        for (const [k, v] of Object.entries(gonderildi)) if (now - v > 30 * 86400000) delete gonderildi[k];
        await st.put('premiyer-gonderildi', gonderildi);
      }
      return Response.json({ ok: true });
    }
    return new Response('Yok', { status: 404 });
  }

  async isEkle(is) {
    const st = this.state.storage;
    const kuyruk = (await st.get('kuyruk')) || [];
    kuyruk.push({ ...is, eklendi: Date.now() });
    await st.put('kuyruk', kuyruk.slice(-20));
    if (!(await st.get('is'))) await this.siradaki();
  }

  async siradaki() {
    const st = this.state.storage;
    const kuyruk = (await st.get('kuyruk')) || [];
    const is = kuyruk.shift();
    await st.put('kuyruk', kuyruk);
    if (!is) { await st.delete('is'); return; }
    await st.put('is', { ...is, imlec: null, gonderilen: 0, silinen: 0, hata: 0, basladi: Date.now() });
    await st.setAlarm(Date.now() + 50);
  }

  async alarm() {
    const st = this.state.storage;
    const is = await st.get('is');
    if (!is) return;
    const secenek = { prefix: 'abone:', limit: PARTI };
    if (is.imlec) secenek.startAfter = is.imlec;
    const parti = await st.list(secenek);
    const sil = [];
    await Promise.all([...parti].map(async ([k, a]) => {
      if (a.tag !== is.tag) return;
      try {
        const r = await pushGonder(this.env, a, is.veri);
        if (r.status === 404 || r.status === 410) sil.push(k); // abonelik bitmiş (izin kaldırıldı / uygulama silindi)
        else if (r.ok) is.gonderilen++;
        else is.hata++;
      } catch { is.hata++; }
    }));
    if (sil.length) { await st.delete(sil); is.silinen += sil.length; }
    const keys = [...parti.keys()];
    if (keys.length === PARTI) {
      is.imlec = keys[keys.length - 1];
      await st.put('is', is);
      await st.setAlarm(Date.now() + 200);
    } else {
      await st.put('son', { baslik: is.veri.baslik, tag: is.tag, kim: is.kim, gonderilen: is.gonderilen, silinen: is.silinen, hata: is.hata, bitti: Date.now() });
      await st.delete('is');
      await this.siradaki();
    }
  }
}

export const bildirimDO = (env) => env.BILDIRIM.get(env.BILDIRIM.idFromName('tek'));
export const _test = { sifrele, b64u, aboneGecerli };

// Panel ↔ Worker. Giriş passkey (parmak izi) ile; oturum 30 gün HttpOnly çerezde.
import { b64uDec, b64uEnc } from './b64.js';

export class OturumHatasi extends Error {}
export class KilitHatasi extends Error {}

async function istek(yol, { method = 'GET', body } = {}) {
  const res = await fetch(`/api/admin${yol}`, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json', 'X-Tuzak': '1' } : { 'X-Tuzak': '1' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const ct = res.headers.get('Content-Type') || '';
  if (res.status === 401 && !yol.startsWith('/giris/')) throw new OturumHatasi('Giriş gerekli');
  if (res.status === 423) throw new KilitHatasi('Panel şu an kapalı');
  if (!ct.includes('application/json')) throw new Error(`Sunucu cevap vermedi (${res.status})`);
  const data = await res.json();
  if (!res.ok) { const e = new Error(data.hata || `Hata ${res.status}`); e.data = data; throw e; }
  return data;
}

export const api = {
  ben: () => istek('/ben'),
  durum: () => istek('/durum'),
  bakim: (bakim, mesaj) => istek('/bakim', { method: 'POST', body: { bakim, mesaj } }),
  site: () => istek('/site'),
  siteKaydet: (site) => istek('/site', { method: 'PUT', body: site }),
  sarkilar: () => istek('/sarkilar'),
  sarkilarKaydet: (cikan, gizli) => istek('/sarkilar', { method: 'PUT', body: { cikan, gizli } }),
  cihazlar: () => istek('/cihazlar'),
  cihazSil: (id) => istek('/cihazlar', { method: 'DELETE', body: { id } }),
  cikis: () => istek('/giris/cikis', { method: 'POST', body: {} }),
  kilit: (kilitli) => istek('/kilit', { method: 'POST', body: { kilitli } }),
  gecmis: () => istek('/gecmis'),
  geriAl: (key) => istek('/geri-al', { method: 'POST', body: { key } }),
  bildirim: () => istek('/bildirim'),
  bildirimGonder: (baslik, mesaj, test) => istek('/bildirim/gonder', { method: 'POST', body: { baslik, mesaj, test } }),
  bildirimAbone: (abone) => istek('/bildirim/abone', { method: 'POST', body: { abone } }),
};

export const sifreIleGir = (ad, sifre) => istek('/giris/sifre', { method: 'POST', body: { ad, sifre } });

export const passkeyVar = () => !!(window.PublicKeyCredential && navigator.credentials);

export async function parmakIziyleGir() {
  const { token, secenekler } = await istek('/giris/baslat', { method: 'POST', body: {} });
  const c = await navigator.credentials.get({
    publicKey: { ...secenekler, challenge: b64uDec(secenekler.challenge), allowCredentials: [] },
  });
  return istek('/giris/bitir', { method: 'POST', body: { token, credential: {
    id: c.id,
    response: {
      clientDataJSON: b64uEnc(c.response.clientDataJSON),
      authenticatorData: b64uEnc(c.response.authenticatorData),
      signature: b64uEnc(c.response.signature),
    },
  } } });
}

export async function cihazKaydet(kod, ad) {
  const { token, secenekler } = await istek('/giris/kayit-baslat', { method: 'POST', body: { kod } });
  const c = await navigator.credentials.create({
    publicKey: {
      ...secenekler,
      challenge: b64uDec(secenekler.challenge),
      user: { ...secenekler.user, id: b64uDec(secenekler.user.id) },
      excludeCredentials: secenekler.excludeCredentials.map((x) => ({ ...x, id: b64uDec(x.id) })),
    },
  });
  return istek('/giris/kayit-bitir', { method: 'POST', body: { token, kod, ad, credential: {
    id: c.id,
    response: {
      clientDataJSON: b64uEnc(c.response.clientDataJSON),
      attestationObject: b64uEnc(c.response.attestationObject),
    },
  } } });
}

// Yayın akışı için: ana sitenin listesi ve sunucu saati
export async function yayinVerisi() {
  const t0 = Date.now();
  const [pl, saat] = await Promise.all([
    fetch(`https://tuzakradio.com/data/playlist.json?_t=${t0}`, { cache: 'no-store' }).then((r) => r.json()),
    fetch('/api/time', { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
  ]);
  const t1 = Date.now();
  const offset = saat && saat.now ? saat.now - (t0 + t1) / 2 : 0;
  return { pl, offset };
}

// Bu cihazı (panel uygulaması) test bildirimleri için kaydet
export async function buCihazaBildirim(anahtar) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('Bu tarayıcı bildirim desteklemiyor. iPhone\'da paneli ana ekrana ekleyip oradan aç.');
  const izin = await Notification.requestPermission();
  if (izin !== 'granted') throw new Error('Bildirim izni verilmedi.');
  const reg = (await navigator.serviceWorker.getRegistration()) || (await navigator.serviceWorker.register('/sw.js'));
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uDec(anahtar) });
  await api.bildirimAbone(sub.toJSON());
}

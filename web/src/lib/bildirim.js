// Prömiyer bildirimleri (Web Push) — tarayıcı tarafı
import { API_BASE } from './config.js';
import { isIOS } from './engine.js';

export const standalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

function b64uDec(str) {
  const s = str.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// 'yok' (tarayıcı desteklemiyor) | 'ios-kur' (iPhone: önce ana ekrana ekle) | 'reddedildi' | 'kapali' | 'acik'
export async function bildirimDurumu() {
  const destek = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (!destek) return isIOS() && !standalone() ? 'ios-kur' : 'yok';
  if (Notification.permission === 'denied') return 'reddedildi';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && (await reg.pushManager.getSubscription());
  return sub && Notification.permission === 'granted' ? 'acik' : 'kapali';
}

export async function bildirimAc() {
  const izin = await Notification.requestPermission();
  if (izin !== 'granted') return izin === 'denied' ? 'reddedildi' : 'kapali';
  const reg = (await navigator.serviceWorker.getRegistration()) || (await navigator.serviceWorker.register('/sw.js'));
  await navigator.serviceWorker.ready;
  const { anahtar } = await fetch(`${API_BASE}/api/push/anahtar`).then((r) => r.json());
  if (!anahtar) throw new Error('Bildirimler henüz hazır değil.');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uDec(anahtar) });
  const r = await fetch(`${API_BASE}/api/push/abone`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ abone: sub.toJSON() }),
  });
  if (!r.ok) throw new Error('Kayıt olmadı, tekrar dene.');
  return 'acik';
}

export async function bildirimKapat() {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && (await reg.pushManager.getSubscription());
  if (sub) {
    fetch(`${API_BASE}/api/push/iptal`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }),
    }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  }
  return 'kapali';
}

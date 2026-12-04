// Beta test kaydı: iPhone'da uzun süreli dinlemede ne olduğunu yazar.
// Sadece ?test ile açılmışsa çalışır (bir kez açınca o cihazda açık kalır, ?test=0 kapatır).
// Hiçbir yere gönderilmez; testçi panelden raporu kopyalayıp yollar.

const KEY = 'tuzak-test-log';
const MAX_EVENTS = 300;

function detectEnabled() {
  try {
    const q = new URLSearchParams(location.search);
    if (q.has('test')) {
      const on = q.get('test') !== '0';
      localStorage.setItem('tuzak-test', on ? '1' : '0');
      return on;
    }
    return localStorage.getItem('tuzak-test') === '1';
  } catch {
    return false;
  }
}

export const enabled = typeof window !== 'undefined' && detectEnabled();

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && Array.isArray(s.events)) return s;
  } catch { /* bozuk */ }
  return fresh();
}

function fresh() {
  return {
    since: Date.now(),
    ua: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    listenMs: 0, silentMs: 0, longestSilenceMs: 0, silences: 0,
    sleeps: 0, longestSleepMs: 0, interruptions: 0, recovers: 0, fileErrors: 0, jumps: 0,
    events: [],
  };
}

const st = enabled ? load() : fresh();
let lastTick = 0;
let silentSince = 0;
let dirty = false;
const listeners = new Set();
let syncSource = null;
const driftHist = [];

// Motor kendini buraya bağlar: panel anlık senkron farkını okur
export function setSyncSource(fn) { syncSource = fn; }

export function syncNow() {
  const s = syncSource ? syncSource() : null;
  if (s && s.drift != null) {
    driftHist.push(s.drift);
    if (driftHist.length > 10) driftHist.shift();
  } else if (s && !s.running) {
    driftHist.length = 0;
  }
  const avg = driftHist.length ? driftHist.reduce((a, b) => a + b, 0) / driftHist.length : null;
  return s ? { ...s, driftAvg: avg } : null;
}

function save() {
  if (!enabled || !dirty) return;
  dirty = false;
  try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* dolu */ }
}

if (enabled) {
  setInterval(save, 10000);
  document.addEventListener('visibilitychange', () => {
    log('ekran', document.visibilityState === 'hidden' ? 'arka plan / kilit' : 'öne geldi');
    save();
  });
  window.addEventListener('pagehide', save);
}

export function log(type, detail = '') {
  if (!enabled) return;
  st.events.push({ t: Date.now(), type, detail: String(detail).slice(0, 120) });
  if (st.events.length > MAX_EVENTS) st.events.splice(0, st.events.length - MAX_EVENTS);
  if (type === 'kesinti') st.interruptions++;
  if (type === 'toparlama') st.recovers++;
  if (type === 'dosya-hatası') st.fileErrors++;
  if (type === 'atlama') st.jumps++;
  dirty = true;
  listeners.forEach((f) => f());
}

// Motor her tick'te çağırır. audible: şu an duyulması gereken ses gerçekten çalıyor mu
export function tick({ running, shouldPlay, audible }) {
  if (!enabled) return;
  const nowMs = Date.now();
  if (!running) { lastTick = 0; silentSince = 0; return; }
  if (lastTick) {
    const gap = nowMs - lastTick;
    if (gap > 4000) {
      // JS bu kadar süre hiç çalışmadı (iOS arka planda sayfayı dondurdu)
      st.sleeps++;
      st.longestSleepMs = Math.max(st.longestSleepMs, gap);
      log('js-uyudu', `${(gap / 1000).toFixed(1)} sn`);
    }
    st.listenMs += Math.min(gap, 4000);
    if (shouldPlay && !audible) {
      if (!silentSince) silentSince = nowMs;
      st.silentMs += Math.min(gap, 4000);
    }
  }
  if ((audible || !shouldPlay) && silentSince) {
    const d = nowMs - silentSince;
    silentSince = 0;
    if (d > 2000) {
      st.silences++;
      st.longestSilenceMs = Math.max(st.longestSilenceMs, d);
      log('sessizlik', `${(d / 1000).toFixed(1)} sn`);
    }
  }
  lastTick = nowMs;
  dirty = true;
}

export function snapshot() {
  return { ...st, silentNowMs: silentSince ? Date.now() - silentSince : 0 };
}

export function reset() {
  Object.assign(st, fresh());
  dirty = true;
  save();
  listeners.forEach((f) => f());
}

export function subscribe(f) {
  listeners.add(f);
  return () => listeners.delete(f);
}

const fmt = (ms) => {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h} sa ${m} dk` : m ? `${m} dk ${s % 60} sn` : `${s} sn`;
};
export { fmt };

export function report(extra = []) {
  const s = snapshot();
  const time = (t) => new Date(t).toLocaleString('tr-TR', { hour12: false });
  return [
    'TUZAK RADIO TEST RAPORU',
    `Cihaz: ${s.ua}`,
    `Başlangıç: ${time(s.since)}`,
    `Dinleme: ${fmt(s.listenMs)} · Sessiz kalan: ${fmt(s.silentMs)} (${s.silences} kez, en uzun ${fmt(s.longestSilenceMs)})`,
    `JS uyudu: ${s.sleeps} kez (en uzun ${fmt(s.longestSleepMs)}) · Kesinti: ${s.interruptions} · Toparlama: ${s.recovers}`,
    `Dosya hatası: ${s.fileErrors} · Senkron atlaması: ${s.jumps}`,
    ...extra,
    '',
    ...s.events.slice(-80).map((e) => `${time(e.t)}  ${e.type}  ${e.detail}`),
  ].join('\n');
}

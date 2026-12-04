// Ses motoru: yayın planını (schedule.js) Web Audio ile çalar.
//
// iPhone ve kilit ekranı için önlemler:
// 1) Sabit "ses yuvaları": Play'e basıldığı anda 6 <audio> öğesi kilidi açılır ve hep onlar
//    kullanılır. iOS, dokunuş olmadan yeni bir ses öğesinin çalmasına izin vermiyor.
// 2) Sessiz döngü: Ayrı bir öğe sürekli sessizlik çalar. iOS sayfayı "müzik çalıyor" sayar ve
//    arka planda kapatmaz. Ayrıca navigator.audioSession = 'playback' (sessiz moda da takılmaz).
// 3) Zamanlanmış zarf: Ses seviyesi ve filtre değişimleri ses saatine önceden yazılır. Telefon
//    kilitliyken JS uyusa bile geçişler tam zamanında olur.
// 4) Önceden başlatma: Her dosyanın başında 2 sn sessizlik var. Sıradaki şarkı sessizce erken
//    başlatılır, JS'in tam o saniyede uyanık olması gerekmez.
// 5) Kesinti olursa (telefon çaldı, Siri vs.) ses yeniden başlatılır ve plan tekrar yazılır.

import {
  itemsInWindow, gainAt, mediaTimeAt, rateAt, highpassAt, lowpassAt, nowPlaying, pickSubstitute,
} from './schedule.js';
import { now } from './clock.js';
import * as diag from './diag.js';

const LOOKAHEAD_MS = 25000; // 25 sn sonrasını önceden yükle
const TICK_MS = 250;

// Dinleyici sayımı için rastgele cihaz kimliği (kişisel bilgi değil; aynı telefon iki kere sayılmasın diye)
let _cihaz = null;
function cihazId() {
  if (_cihaz) return _cihaz;
  try { _cihaz = localStorage.getItem('tuzak-cihaz'); } catch { /* yok */ }
  if (!_cihaz || !/^[a-z0-9]{8,32}$/.test(_cihaz)) {
    _cihaz = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => (b % 36).toString(36)).join('');
    try { localStorage.setItem('tuzak-cihaz', _cihaz); } catch { /* yok */ }
  }
  return _cihaz;
}
const SLOT_COUNT = 6;
const MAX_PREROLL_MS = 1800;
const CURVE_STEP_S = 0.03;

export function resolveMedia(base, path) {
  if (!path) return null;
  if (/^https?:\/\//.test(path) || path.startsWith('/') || path.startsWith('blob:')) return path;
  return base.replace(/\/?$/, '/') + path;
}

// 1 saniyelik sessiz WAV (dosya indirmeye gerek yok)
let silentUrl = null;
function silentWav() {
  if (silentUrl) return silentUrl;
  const sr = 8000;
  const n = sr;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  silentUrl = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  return silentUrl;
}

function isIOS() {
  return /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export class RadioEngine {
  constructor({ playlist, mediaBase, onChange, apiBase, volume }) {
    this.playlist = playlist;
    this.mediaBase = mediaBase;
    this.onChange = onChange || (() => {});
    this.voices = new Map();
    this.slots = [];
    this.ctx = null;
    this.running = false;
    this.lastNowId = null;
    this._boundTick = () => this._tick();
    this._openerToken = 0;
    this.apiBase = apiBase || '';
    this.volume = volume == null ? 1 : volume;
    this.net = 'ok'; // 'ok' | 'bekliyor' (dosya gelmiyor) | 'offline'
    this._bufferingSince = 0;
  }

  // Yeni liste geldiğinde: planda aynen duran parçalar (aynı şarkı, aynı başlangıç) kesilmeden sürer,
  // sadece değişenler yeniden kurulur. (5_liste değişiklikleri zaten gece yarısına erteler.)
  setPlaylist(pl) {
    this.playlist = pl;
    if (!this.running) return;
    const t = this._t();
    const fresh = new Map(itemsInWindow(pl, t - 1000, t + LOOKAHEAD_MS).map((it) => [this._key(it), it]));
    for (const [key, v] of [...this.voices.entries()]) {
      const it = fresh.get(key);
      if (!it) { this._dropVoice(key); continue; }
      if (v.orig) v.orig = it; else v.it = it;
      this._schedule(v);
    }
  }

  // DİKKAT: Play butonunun tıklamasında, araya await girmeden çağrılmalı (iOS kilidi).
  start() {
    if (this.running) return Promise.resolve();
    try {
      if (navigator.audioSession) navigator.audioSession.type = 'playback';
    } catch { /* desteklenmiyor */ }

    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'playback' });
      this.master = this.ctx.createGain();
      this.master.gain.value = this._gainFor(this.volume);
      this.master.connect(this.ctx.destination);
      this.liveBus = this.ctx.createGain();
      this.liveBus.connect(this.master);
      for (let i = 0; i < SLOT_COUNT; i++) this.slots.push(this._makeSlot());
      this.keepAlive = new Audio();
      this.keepAlive.loop = true;
      this.keepAlive.setAttribute('playsinline', '');
      this.keepAlive.addEventListener('pause', () => this._onExternalPause(this.keepAlive));
      // Kulaklık/hoparlör değişimi (test kaydı için)
      try {
        navigator.mediaDevices && navigator.mediaDevices.addEventListener('devicechange', () => diag.log('ses-cihazı', 'değişti'));
      } catch { /* yok */ }
      this.ctx.onstatechange = () => {
        if (this.ctx.state !== 'running') this._lastInterrupt = performance.now();
        if (this.running && this.ctx.state !== 'running') diag.log('kesinti', `ses motoru: ${this.ctx.state}`);
        this._recover();
      };
    }

    // Kilitleri aç: hepsi bu dokunuşun içinde
    this.keepAlive.src = silentWav();
    this.keepAlive.play().catch(() => {});
    for (const s of this.slots) {
      if (s.busy) continue;
      s.el.src = silentWav();
      s.el.play().then(() => { if (!s.busy) { s.el._ourPause = !s.el.paused; s.el.pause(); } }).catch(() => {});
    }
    const resumed = this.ctx.resume();
    // Açılış jenerği yarım kaldıysa yayın kısık kalmasın (kilit ekranından ▶ jeneriksiz başlar)
    this.liveBus.gain.cancelScheduledValues(0);
    this.liveBus.gain.setValueAtTime(1, this.ctx.currentTime);
    diag.log('başlat', '');

    this.running = true;
    this.timer = setInterval(this._boundTick, TICK_MS);
    document.addEventListener('visibilitychange', this._onVisible = () => this._recover());
    window.addEventListener('pageshow', this._onVisible);
    window.addEventListener('online', this._onOnline = () => { diag.log('internet', 'geri geldi'); this._recover(); });
    window.addEventListener('offline', this._onOffline = () => { diag.log('internet', 'kesildi'); this._tick(); });
    this._setupMediaSession();
    return resumed.then(() => {
      this._tick();
      this.onChange();
    });
  }

  // Anlık dinleyici sayısı için "buradayım" sinyali: şarkı değişince ve en geç 4 dk'da bir.
  // Kilit ekranında da çalışır (sıradaki şarkıyı başlatmak için bu döngü zaten dönüyor).
  _ping(npKey) {
    const nowMs = Date.now();
    if (npKey === this._pingKey && nowMs - (this._pingAt || 0) < 4 * 60000) return;
    if (nowMs - (this._pingAt || 0) < 20000) return; // kısa parçalar arka arkaya gelirse sıkma
    this._pingKey = npKey;
    this._pingAt = nowMs;
    fetch(`${this.apiBase}/api/ping`, {
      method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: cihazId() }),
    }).catch(() => {});
  }

  // Ses seviyesi (0–1). Web Audio üzerinden: iPhone'da da çalışır (orada <audio>.volume yok sayılır).
  // Kulak logaritmik duyduğu için kare eğrisi: kaydırıcının ortası gerçekten "yarı ses" gibi gelir.
  _gainFor(v) { const x = Math.min(1, Math.max(0, v == null ? 1 : v)); return x * x; }
  setVolume(v) {
    this.volume = v;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this._gainFor(v), this.ctx.currentTime, 0.04);
  }

  stop() {
    if (this.running) diag.log('durdur', '');
    this.running = false;
    diag.tick({ running: false });
    clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this._onVisible);
    window.removeEventListener('pageshow', this._onVisible);
    window.removeEventListener('online', this._onOnline);
    window.removeEventListener('offline', this._onOffline);
    this.net = 'ok';
    this._bufferingSince = 0;
    for (const key of [...this.voices.keys()]) this._dropVoice(key);
    this._openerToken++; // bekleyen açılış jenerği iptal
    clearTimeout(this._openerTimer);
    if (this._openerResolve) this._openerResolve();
    if (this.openerSlot) this._releaseSlot(this.openerSlot);
    this.openerSlot = null;
    if (this.keepAlive) { this.keepAlive._ourPause = !this.keepAlive.paused; this.keepAlive.pause(); }
    if (this.ctx) this.ctx.suspend();
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
    this.onChange();
  }

  // Sesi biz durdurmadıysak kim durdurdu?
  // - Telefon araması / Siri: iOS ses motorunu da "interrupted" yapar → bekleriz, bitince _recover devam ettirir.
  // - Kulaklık çıktı, araba bağlantısı koptu, Denetim Merkezi: sadece ses öğesi durur → radyoyu
  //   DURDURURUZ. Yoksa motor sesi yeniden başlatır ve müzik telefonun hoparlöründen patlar.
  _onExternalPause(el) {
    if (el._ourPause) { el._ourPause = false; return; }
    if (!this.running || el.ended || (el !== this.keepAlive && el.src.startsWith('data:'))) return;
    const slot = this.slots.find((x) => x.el === el);
    if (slot && !slot.busy) return;
    if (this._extPauseTimer) return;
    this._extPauseTimer = setTimeout(() => {
      this._extPauseTimer = null;
      if (!this.running) return;
      const st = this.ctx && this.ctx.state;
      const recentlyInterrupted = performance.now() - (this._lastInterrupt || -1e9) < 2500;
      if ((st && st !== 'running') || recentlyInterrupted) {
        diag.log('kesinti', `ses durdu, motor: ${st} (arama/Siri olabilir)`);
        return; // _recover halleder
      }
      diag.log('dış-durdurma', 'kulaklık çıktı ya da sistem durdurdu → radyo durduruldu');
      this.stop();
    }, 400);
  }

  // Telefon kesintisi, sekme değişimi vs. sonrası: sesi aç, planı yeniden yaz
  _recover() {
    if (!this.running || !this.ctx) return;
    diag.log('toparlama', `${this.ctx.state}, sessiz döngü ${this.keepAlive && this.keepAlive.paused ? 'durmuş' : 'çalışıyor'}`);
    if (this.ctx.state !== 'running') {
      this.ctx.resume().then(() => this._rescheduleAll()).catch(() => {});
    } else {
      this._rescheduleAll();
    }
    if (this.keepAlive && this.keepAlive.paused) this.keepAlive.play().catch(() => {});
    this._tick();
  }

  _makeSlot() {
    const el = new Audio();
    el.crossOrigin = 'anonymous';
    el.preload = 'auto';
    el.setAttribute('playsinline', '');
    el.preservesPitch = true; // hızlandırmada perde bozulmasın
    const src = this.ctx.createMediaElementSource(el);
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 10;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 20000;
    const g = this.ctx.createGain();
    g.gain.value = 0;
    src.connect(hp).connect(lp).connect(g);
    // Kilit ekranında da gelen olay: çalarken saniyede ~4 kez motoru dürter
    el.addEventListener('timeupdate', () => { if (this.running) this._tickSoon(); });
    el.addEventListener('pause', () => this._onExternalPause(el));
    return { el, src, hp, lp, g, busy: false, outlet: null };
  }

  _tickSoon() {
    const t = performance.now();
    if (this._lastTick && t - this._lastTick < TICK_MS * 0.8) return;
    this._tick();
  }

  _acquireSlot(dest) {
    const s = this.slots.find((x) => !x.busy);
    if (!s) return null;
    s.busy = true;
    if (s.outlet) s.g.disconnect();
    s.g.connect(dest);
    s.outlet = dest;
    return s;
  }

  _releaseSlot(s) {
    s.el._ourPause = !s.el.paused;
    s.el.pause();
    s.el.onended = null;
    s.el.onerror = null;
    const t = this.ctx.currentTime;
    for (const p of [s.g.gain, s.hp.frequency, s.lp.frequency]) p.cancelScheduledValues(0);
    s.g.gain.setValueAtTime(0, t);
    s.hp.frequency.setValueAtTime(10, t);
    s.lp.frequency.setValueAtTime(20000, t);
    s.el.playbackRate = 1;
    s.el.src = silentWav(); // kilitli kalsın diye boş bırakmıyoruz
    s.busy = false;
  }

  // Play'e basınca: açılış sesi çalar, canlı yayın kısık bekler, sonra o anki yerinden girer.
  playOpener(jingle) {
    if (!jingle || !this.ctx) return Promise.resolve();
    const slot = this._acquireSlot(this.master);
    if (!slot) return Promise.resolve();
    this.openerSlot = slot;
    const token = ++this._openerToken;
    const t = this.ctx.currentTime;
    this.liveBus.gain.cancelScheduledValues(0);
    this.liveBus.gain.setValueAtTime(0.0001, t);
    slot.g.gain.cancelScheduledValues(0);
    slot.g.gain.setValueAtTime(1, t);
    return new Promise((resolve) => {
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        clearTimeout(this._openerTimer);
        this._openerResolve = null;
        if (token !== this._openerToken) { resolve(); return; } // durduruldu ya da yenisi başladı
        if (this.openerSlot === slot) {
          this.openerSlot = null;
          this._releaseSlot(slot);
        }
        if (this.running) {
          const t2 = this.ctx.currentTime;
          this.liveBus.gain.cancelScheduledValues(0);
          this.liveBus.gain.setValueAtTime(0.0001, t2);
          this.liveBus.gain.exponentialRampToValueAtTime(1, t2 + 1.5);
        }
        resolve();
      };
      slot.el._ourPause = false; // src değişimi pause olayı göndermez
      slot.el.src = resolveMedia(this.mediaBase, jingle.url);
      slot.el.onended = done;
      slot.el.onerror = done;
      const startAt = jingle.pad || 0;
      const go = () => {
        try { slot.el.currentTime = startAt; } catch { /* yok say */ }
        slot.el.play().catch(done);
      };
      if (slot.el.readyState >= 1) go();
      else slot.el.addEventListener('loadedmetadata', go, { once: true });
      this._openerResolve = done;
      this._openerTimer = setTimeout(done, (jingle.duration + 3) * 1000); // güvenlik
    });
  }

  _key(it) {
    return `${it.kind}:${it.id}:${it.start}`;
  }

  _createVoice(it) {
    const slot = this._acquireSlot(this.liveBus);
    if (!slot) return null;
    const path = it.kind === 'track' ? it.track.audio : it.jingle.url;
    const url = resolveMedia(this.mediaBase, path);
    const v = { it, slot, el: slot.el, url, started: false, retries: 0 };
    slot.el._ourPause = false; // src değişimi pause olayı göndermez
    slot.el.src = url;
    try { slot.el.currentTime = Math.max(0, it.offset - 2); } catch { /* metadata gelince */ }
    slot.el.load();
    slot.el.onerror = () => this._onVoiceError(v);
    this._schedule(v);
    return v;
  }

  // HATA POLİTİKASI (README → "Bir dosya gelmezse ne olur")
  // 1) İnternet yok: deneme hakkı harcanmaz, 3 sn'de bir denenir. Ekranda "İnternet yok".
  //    İnternet gelince şarkıya yayının o anından girilir.
  // 2) İnternet var ama dosya gelmiyor (404, sunucu hatası): 2 / 4 sn sonra tekrar dene.
  //    Hâlâ yoksa YEDEK ŞARKI: aynı süre boyunca başka bir şarkı çalınır (herkeste aynı yedek).
  //    Prömiyerde Worker birkaç dakika gecikebilir: yedeğe geçmeden önce ~1 dk denenir.
  // 3) Dosya bozuk (çözülemiyor): beklemeden yedek şarkı.
  // 4) Yedek de çalmazsa bir yedek daha denenir; o da olmazsa sessizlik + "Bağlanıyor…",
  //    sıradaki şarkı yine zamanında girer. Hiçbir durumda yayın akışından kopulmaz.
  _onVoiceError(v) {
    const key = this._key(v.orig || v.it);
    if (this.voices.get(key) !== v || !this.running) return;
    const err = v.el.error;
    const code = err ? err.code : 0;
    const decode = code === 3; // MEDIA_ERR_DECODE: dosya bozuk
    diag.log('dosya-hatası', `${v.it.kind === 'track' ? v.it.track.audio : v.it.jingle.url} (kod ${code}, deneme ${v.retries + 1})`);
    const retryLater = (ms) => setTimeout(() => {
      if (this.voices.get(key) !== v) return;
      v.el._ourPause = false;
      v.el.src = `${v.url}${v.url.includes('?') ? '&' : '?'}r=${v.retries}`;
      v.started = false;
    }, ms);

    if (navigator.onLine === false) { retryLater(3000); return; } // 1)

    // Prömiyer dosyası yoksa Worker'ın yedek tetiğini dürt (zamanlayıcı gecikmiş olabilir)
    if (v.it.premiere && v.retries === 0) fetch(`${this.apiBase}/api/time`, { cache: 'no-store' }).catch(() => {});

    const maxRetries = v.it.premiere ? 8 : 2;
    if (!decode && v.retries < maxRetries) {
      v.retries++;
      retryLater(Math.min(10000, 2000 * v.retries)); // 2)
      return;
    }
    // 2) / 3) → yedek şarkı (sadece şarkılarda; jenerik çalmazsa sessiz geçilir)
    if (v.it.kind !== 'track' || (v.subs || []).length >= 2) {
      diag.log('yedek-yok', 'bu bölüm sessiz geçecek');
      return;
    }
    const orig = v.orig || v.it;
    const tried = [...(v.subs || [])];
    const sub = pickSubstitute(this.playlist, orig, this._t(), tried);
    if (!sub) return;
    diag.log('yedek-şarkı', `${orig.track.title} yerine ${sub.track.title}`);
    v.orig = orig;
    v.subs = [...tried, sub.track.id];
    v.it = sub;
    v.url = resolveMedia(this.mediaBase, sub.track.audio);
    v.retries = 0;
    v.started = false;
    v.el._ourPause = false;
    v.el.src = v.url;
    this._schedule(v);
    this._updateMediaSession(sub);
    this.onChange();
  }

  // Klip için: bu parçanın sesi şu an gerçekten kaçıncı saniyede DUYULUYOR?
  // (ses öğesinin konumu − kulaklık gecikmesi). Ses takıldıysa 'stalled' döner, klip de bekler.
  audioPosition(item) {
    if (!item || !this.running) return null;
    const v = this.voices.get(this._key(item)) || [...this.voices.values()].find((x) => x.it === item);
    if (!v || !v.started) return null;
    const el = v.el;
    if (el.paused || el.readyState < 3) return { stalled: true };
    return { time: el.currentTime - this._lead() / 1000, stalled: false };
  }

  // Ekranda gösterilecek parça: yedeğe geçildiyse yedek
  displayItem(np) {
    if (!np) return np;
    const v = this.voices.get(this._key(np));
    return v && v.orig ? v.it : np;
  }

  // Bütün ses zarfını (seviye + filtreler) ses saatine önceden yazar
  _schedule(v) {
    const { it, slot } = v;
    const ctx = this.ctx;
    const t0 = this._t();
    const ctxNow = ctx.currentTime;
    const toCtx = (ms) => ctxNow + (ms - t0) / 1000;
    const from = Math.max(t0, it.start);
    const params = [slot.g.gain, slot.hp.frequency, slot.lp.frequency];
    for (const p of params) p.cancelScheduledValues(0);

    slot.g.gain.setValueAtTime(gainAt(it, t0), ctxNow);
    slot.hp.frequency.setValueAtTime(highpassAt(it, t0), ctxNow);
    slot.lp.frequency.setValueAtTime(lowpassAt(it, t0), ctxNow);
    if (from >= it.end) return;

    const curve = (fn, a, b, param) => {
      a = Math.max(a, t0 + 5); // şimdiki değerle çakışmasın
      if (b - a < 60) return;
      const n = Math.max(2, Math.ceil((b - a) / 1000 / CURVE_STEP_S));
      const arr = new Float32Array(n);
      for (let i = 0; i < n; i++) arr[i] = fn(it, a + ((b - a) * i) / (n - 1));
      try {
        param.setValueCurveAtTime(arr, toCtx(a), (b - a) / 1000);
      } catch { /* çakışma olursa bir sonraki planlamada düzelir */ }
    };

    // Ses seviyesi: giriş, sabit kısım, çıkış (olaylar üst üste binmesin diye ms paylarıyla)
    const inEnd = Math.min(it.end, it.start + it.fadeIn * 1000);
    const outStart = Math.max(inEnd + 5, Math.min(it.end, it.fadeOutStart), from);
    if (it.fadeIn > 0 && inEnd > from + 60) {
      curve(gainAt, Math.max(from, it.start), inEnd, slot.g.gain);
      if (outStart - inEnd > 10) slot.g.gain.setValueAtTime(1, toCtx(inEnd + 2));
    } else if (it.start > t0) {
      slot.g.gain.setValueAtTime(1, toCtx(it.start));
    }
    if (it.end > outStart + 60 && it.fadeOut > 0) curve(gainAt, outStart, it.end, slot.g.gain);
    slot.g.gain.setValueAtTime(0, toCtx(it.end + 2));

    // Filtreler sadece çıkışta değişir
    if (it.fadeOut > 0 && it.end > outStart + 60) {
      if (it.bassCut) curve(highpassAt, outStart, it.end, slot.hp.frequency);
      if (it.fx === 'filter') curve(lowpassAt, outStart, it.end, slot.lp.frequency);
    }
    v.scheduledAt = performance.now();
  }

  _rescheduleAll() {
    for (const v of this.voices.values()) this._schedule(v);
  }

  _dropVoice(key) {
    const v = this.voices.get(key);
    if (!v) return;
    this.voices.delete(key);
    this._releaseSlot(v.slot);
  }

  // Hoparlöre/kulaklığa giden yolun gecikmesi (bluetooth'ta 150-300 ms). Bu kadar önden çalarız ki
  // AirPods'la dinleyen de kablolu dinleyenle aynı anı duysun. Tarayıcı bildirmiyorsa 0.
  _lead() {
    const c = this.ctx;
    const l = c ? (c.outputLatency || 0) + (c.baseLatency || 0) : 0;
    return Number.isFinite(l) ? Math.min(0.5, Math.max(0, l)) * 1000 : 0;
  }

  _t() {
    return now() + this._lead();
  }

  // Test paneli: şu an çalan sesin yayın akışından farkı
  syncStats() {
    const t = this._t();
    const np = nowPlaying(this.playlist, t);
    const v = np && this.voices.get(this._key(np));
    let drift = null;
    if (v && v.started && !v.el.paused && v.el.readyState >= 2) {
      drift = (v.el.currentTime - Math.max(0, mediaTimeAt(v.it, t))) * 1000;
    }
    return { drift, lead: this._lead(), running: this.running && this.ctx && this.ctx.state === 'running' };
  }

  _tick() {
    if (!this.running || !this.ctx) return;
    this._lastTick = performance.now();
    const t = this._t();
    const items = itemsInWindow(this.playlist, t - 1000, t + LOOKAHEAD_MS);
    const live = new Set();

    for (const it of items) {
      const key = this._key(it);
      if (t >= it.end) continue;
      live.add(key);
      let v = this.voices.get(key);
      if (!v) {
        v = this._createVoice(it);
        if (!v) continue;
        this.voices.set(key, v);
      }
      const vi = v.it; // yedeğe geçildiyse yedek şarkı
      const rate = vi.rate || 1;
      const preroll = Math.min(MAX_PREROLL_MS, Math.max(0, ((vi.offset - 0.1) * 1000) / Math.max(rate, 1)));
      if (t < vi.start - preroll) continue;

      const expected = Math.max(0, mediaTimeAt(vi, t));
      const baseRate = rateAt(vi, t);
      const el = v.el;
      if (!v.started) {
        if (el.readyState < 1) continue; // iOS metadata gelmeden konumu yok sayar: şarkı başa sarardı
        v.started = true;
        try { el.currentTime = expected; } catch { /* yok say */ }
        el.playbackRate = baseRate;
        el.play().catch(() => { v.started = false; });
      } else if (!el.paused && el.readyState >= 2) {
        // Kayma düzeltme. Dikkat: playbackRate her değiştiğinde tarayıcının perde koruyucusu
        // devreye girip çıkıyor ve sesi birkaç ms atlatıyor → plak gibi "tık". Bu yüzden:
        // ölçümü yumuşat (currentTime titrek), eşikler arasında boşluk bırak (histerezis),
        // ve hızı en fazla 2 sn'de bir değiştir.
        const raw = el.currentTime - expected;
        if (Math.abs(raw) > 1.5) {
          diag.log('atlama', `${raw.toFixed(1)} sn kaymıştı`);
          el.currentTime = expected;
          el.playbackRate = baseRate;
          v.drift = 0; v.rateLvl = 0; v.rateAt = performance.now();
        } else {
          v.drift = v.drift == null ? raw : v.drift * 0.8 + raw * 0.2;
          const d = v.drift, ad = Math.abs(d);
          let lvl = v.rateLvl || 0; // 0: normal, 1: yavaş yakala, 2: hızlı yakala
          if (ad > 0.2) lvl = 2;
          else if (lvl === 2 && ad < 0.06) lvl = 1;
          else if (lvl === 0 && ad > 0.06) lvl = 1;
          else if (lvl === 1 && ad < 0.012) lvl = 0;
          const target = lvl === 0 ? baseRate : baseRate * (d > 0 ? (lvl === 2 ? 0.97 : 0.99) : (lvl === 2 ? 1.03 : 1.01));
          const nowMs = performance.now();
          const changed = Math.abs(el.playbackRate - target) > 1e-4;
          // Şarkının kendi hız değişimi (baseRate) beklemez; sadece bizim düzeltmemiz bekler
          if (changed && (lvl === 2 || !v.rateAt || nowMs - v.rateAt > 2000 || (v.rateLvl || 0) === lvl)) {
            el.playbackRate = target;
            if ((v.rateLvl || 0) !== lvl) v.rateAt = nowMs;
            v.rateLvl = lvl;
          }
        }
      } else if (el.paused && el.readyState >= 2 && !el.ended && !this._extPauseTimer) {
        el.play().catch(() => {});
      }
    }

    for (const key of [...this.voices.keys()]) if (!live.has(key)) this._dropVoice(key);

    const np = nowPlaying(this.playlist, t);
    const npKey = np ? this._key(np) : null;
    this._ping(npKey);
    // Bağlantı göstergesi: çalması gereken şarkı 1,5 sn'den uzun süredir veri bekliyorsa
    const cur = npKey && this.voices.get(npKey);
    const starving = !!cur && cur.started && t > np.start + 500 && t < np.end - 500 && !this.openerSlot &&
      (cur.el.readyState < 3 || cur.el.error);
    if (starving) this._bufferingSince = this._bufferingSince || performance.now();
    else this._bufferingSince = 0;
    const net = navigator.onLine === false ? 'offline'
      : this._bufferingSince && performance.now() - this._bufferingSince > 1500 ? 'bekliyor' : 'ok';
    if (net !== this.net) {
      if (net !== 'ok') diag.log('bağlantı', net);
      this.net = net;
      this.onChange();
    }
    this._updatePosition(this.displayItem(np), t);

    if (diag.enabled) {
      const nv = npKey && this.voices.get(npKey);
      const shouldPlay = !!np && t > np.start + 3000 && t < np.end - 1000 && !this.openerSlot;
      const audible = this.ctx.state === 'running' && !!nv && !nv.el.paused && nv.el.readyState >= 3;
      diag.tick({ running: true, shouldPlay, audible });
    }
    if (npKey !== this.lastNowId) {
      this.lastNowId = npKey;
      this._updateMediaSession(this.displayItem(np));
      this.onChange();
    }
  }

  _setupMediaSession() {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.playbackState = 'playing';
    try {
      navigator.mediaSession.setActionHandler('play', () => this.start());
      navigator.mediaSession.setActionHandler('pause', () => this.stop());
      navigator.mediaSession.setActionHandler('stop', () => this.stop());
      // Canlı yayın: ileri/geri sarma yok
      for (const a of ['seekbackward', 'seekforward', 'seekto', 'previoustrack', 'nexttrack']) {
        try { navigator.mediaSession.setActionHandler(a, null); } catch { /* yok say */ }
      }
    } catch { /* desteklenmiyor */ }
    this._updateMediaSession(nowPlaying(this.playlist, now()));
  }

  // Kilit ekranında şarkının kaçıncı saniyesinde olduğumuz (sarma kapalı: canlı yayın)
  _updatePosition(np, t) {
    if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
    const nowMs = performance.now();
    if (!np) return;
    if (this._posKey === this._key(np) && nowMs - (this._posAt || 0) < 5000) return;
    this._posKey = this._key(np);
    this._posAt = nowMs;
    const cue = np.track.cueIn || 0;
    const duration = Math.max(1, np.track.duration - cue);
    const position = Math.min(duration, Math.max(0, mediaTimeAt(np, t) - cue));
    try {
      navigator.mediaSession.setPositionState({ duration, position, playbackRate: 1 });
    } catch { /* desteklenmiyor */ }
  }

  _updateMediaSession(np) {
    if (!('mediaSession' in navigator) || !np) return;
    const tr = np.track;
    const art = resolveMedia(this.mediaBase, tr.cover);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: tr.title,
      artist: tr.artist,
      album: 'Tuzak Radio',
      artwork: art
        ? [{ src: art, sizes: '800x800', type: 'image/jpeg' }]
        : [{ src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' }],
    });
  }
}

export { isIOS };

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { mediaTimeAt } from '../lib/schedule.js';
import { now } from '../lib/clock.js';
import { resolveMedia } from '../lib/engine.js';
import { MEDIA_BASE } from '../lib/config.js';
import LiveIntro from './LiveIntro.jsx';
import ConcertSpin from './ConcertSpin.jsx';
import ShareCard from './ShareCard.jsx';
import * as diag from '../lib/diag.js';

function fmt(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

// Klip sessiz bir görsel katman: ses her zaman ana yayından gelir.
// Klip takılsa bile müzik durmaz; kayarsa yeniden sarılır.
// <video> öğesi hep aynı kalır: klipli şarkıdan klipli şarkıya geçerken PiP penceresi kapanmaz.
function ClipLayer({ item, enabled, onReady, videoRef, audioPos }) {
  const src = item && item.track.clip ? resolveMedia(MEDIA_BASE, item.track.clip) : null;
  const hlsRef = useRef(null);

  // Video öğesini boşaltmak (removeAttribute + load, hls.destroy) PiP penceresini kapatır.
  // Bu yüzden sadece klip kapanınca ya da klipsiz şarkıya geçilince boşaltılır; klipten klibe
  // geçerken aynı öğede kaynak değiştirilir (hls.js'te aynı örnekle loadSource).
  const empty = (video) => {
    if (hlsRef.current) { hlsRef.current.destroy(); hlsRef.current = null; }
    if (video) { video.removeAttribute('src'); video.load(); }
  };

  useEffect(() => () => empty(videoRef.current), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const video = videoRef.current;
    onReady(false);
    if (!video || !enabled) {
      // Klip modu kapandı: video öğesi DOM'dan kalktı, hls örneğini de bırak (yeni öğeye bağlanmasın)
      if (hlsRef.current) { hlsRef.current.destroy(); hlsRef.current = null; }
      return undefined;
    }
    if (hlsRef.current && hlsRef.current.media !== video) { hlsRef.current.destroy(); hlsRef.current = null; }
    if (!src) {
      // Klipsiz şarkıya geçildi: PiP açıksa kapat
      if (document.pictureInPictureElement === video) document.exitPictureInPicture().catch(() => {});
      if (video.webkitPresentationMode === 'picture-in-picture') video.webkitSetPresentationMode('inline');
      empty(video);
      return undefined;
    }
    let cancelled = false;
    // Yerleşik HLS sadece Apple'da (iPhone/Mac Safari, iPhone'daki tüm tarayıcılar).
    // Yeni Chrome/Android "maybe" diyor ama bizim byte-range .ts kliplerimizi açamıyor (hata 4) → hls.js.
    const ua = navigator.userAgent;
    const nativeHls = !!video.canPlayType('application/vnd.apple.mpegurl')
      && !(window.MediaSource && /Chrome|Chromium|Android|Firefox|Edg\//i.test(ua) && !/CriOS|FxiOS|EdgiOS/i.test(ua));
    if (nativeHls) {
      // Safari: yerleşik HLS. Her zaman 720p (1/index.m3u8).
      video.src = src.replace(/master\.m3u8$/, '1/index.m3u8');
    } else if (hlsRef.current) {
      hlsRef.current.loadSource(src); // aynı örnek: öğe boşalmaz, PiP açık kalır
    } else {
      // hls.js sadece klip lazım olunca yüklenir (site hızlı açılsın)
      import('hls.js').then(({ default: Hls }) => {
        if (cancelled || !Hls.isSupported()) return;
        // Her zaman 720p: en üst seviyeye kilitli, ekran boyutuna göre düşürme yok
        const hls = new Hls({ capLevelToPlayerSize: false, startLevel: -1, maxBufferLength: 20 });
        hlsRef.current = hls;
        hls.on(Hls.Events.MANIFEST_PARSED, (_e, d) => { hls.currentLevel = d.levels.length - 1; });
        hls.loadSource(src);
        hls.attachMedia(video);
      });
    }
    const clipOffset = item.track.clipOffset || 0;
    const sync = () => {
      // Klip sesin kendisini takip eder (ses takılırsa klip de bekler); ses bilgisi yoksa yayın saatini
      const ap = audioPos ? audioPos(item) : null;
      if (ap && ap.stalled) {
        if (!video.paused) video.pause();
        return;
      }
      const target = (ap ? ap.time : mediaTimeAt(item, now())) - clipOffset;
      if (target < 0 || (video.duration && target > video.duration)) {
        onReady(false);
        return;
      }
      const drift = video.currentTime - target;
      if (Math.abs(drift) > 0.4) {
        if (video.readyState >= 2) diag.log('klip-kayma', `${drift.toFixed(2)} sn, düzeltildi`);
        video.currentTime = target;
      }
      else if (Math.abs(drift) > 0.15) video.playbackRate = drift > 0 ? 0.92 : 1.08;
      else if (Math.abs(drift) > 0.025) video.playbackRate = drift > 0 ? 0.97 : 1.03;
      else video.playbackRate = 1;
      if (video.paused) video.play().catch(() => {});
      if (video.readyState >= 3) onReady(true);
    };
    const id = setInterval(sync, 250);
    video.addEventListener('loadedmetadata', sync);
    return () => {
      cancelled = true;
      clearInterval(id);
      video.removeEventListener('loadedmetadata', sync);
    };
  }, [src, enabled, item && item.start]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!enabled) return null;
  return <video ref={videoRef} className="clip" muted playsInline preload="auto" aria-hidden="true" />;
}

// Tag fontunda büyük "I" noktalı çiziliyor (İ gibi görünüyor); Türkçe doğru okunsun diye noktasız ı.
export function tagText(str) {
  return (str || '').replace(/I/g, 'ı');
}

// Başlık harf harf: her harfin gölgesi altındaki leopar deseninin rengini alır.
// Kelimeler bölünmesin diye her kelime kendi kutusunda (nowrap).
function TitleText({ text }) {
  const words = tagText(text).split(/(\s+)/);
  return words.map((w, i) => (/^\s+$/.test(w) ? ' ' : (
    <span className="w" key={i}>
      {Array.from(w).map((ch, j) => <span className="ch" key={j}>{ch}</span>)}
    </span>
  )));
}

// Arka plandaki 2x2 leopar karesinin rengi: sol üst turuncu, sağ üst yeşil, sol alt pembe, sağ alt mavi
const SHADOW = [['#e8891e', '#39b52a'], ['#ec1a6e', '#1fb3d6']];

function useTitleFx(ref, text) {
  // Uzun ad kelime ortasından bölünmesin: sığana kadar küçült
  useLayoutEffect(() => {
    const h = ref.current;
    if (!h) return undefined;
    const fit = () => {
      h.style.fontSize = '';
      let size = parseFloat(getComputedStyle(h).fontSize);
      const words = h.textContent.split(/\s+/);
      const probe = document.createElement('span');
      probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;font:inherit;letter-spacing:inherit';
      h.appendChild(probe);
      const widest = () => Math.max(...words.map((w) => { probe.textContent = w; return probe.offsetWidth; }));
      while (size > 28 && widest() > h.clientWidth - 6) { size -= 4; h.style.fontSize = `${size}px`; }
      probe.remove();
    };
    fit();
    if (document.fonts) document.fonts.ready.then(fit);
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [text]);

  // Gölge rengi: her harfin altındaki leopar karesinin rengi (kaydırınca, boyut değişince güncellenir)
  useEffect(() => {
    const h = ref.current;
    if (!h) return undefined;
    let raf = 0;
    const update = () => {
      raf = 0;
      const bg = document.querySelector('.bgs');
      const tile = (bg && parseFloat(getComputedStyle(bg).backgroundSize)) || 760;
      const half = tile / 2;
      const colorAt = (x, y) => {
        const col = ((x % tile) + tile) % tile < half ? 0 : 1;
        const row = ((y % tile) + tile) % tile < half ? 0 : 1;
        return SHADOW[row][col];
      };
      const chars = h.querySelectorAll('.ch');
      if (!chars.length) {
        const r = h.getBoundingClientRect();
        h.style.setProperty('--sh', colorAt(r.left + r.width / 2, r.top + r.height / 2));
        return;
      }
      for (const c of chars) {
        const r = c.getBoundingClientRect();
        const col = colorAt(r.left + r.width / 2, r.top + r.height / 2);
        if (c.style.getPropertyValue('--sh') !== col) c.style.setProperty('--sh', col);
      }
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(update); };
    update();
    if (document.fonts) document.fonts.ready.then(queue); // font yüklenip başlık küçülünce harfler yer değiştirir
    window.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', queue);
    return () => {
      window.removeEventListener('scroll', queue);
      window.removeEventListener('resize', queue);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [text]);
}

function pipSupported(video) {
  if (!video) return false;
  if (document.pictureInPictureEnabled && !video.disablePictureInPicture) return true;
  return typeof video.webkitSupportsPresentationMode === 'function' &&
    video.webkitSupportsPresentationMode('picture-in-picture');
}

async function togglePip(video) {
  try {
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
    else if (video.requestPictureInPicture) await video.requestPictureInPicture();
    else if (video.webkitSetPresentationMode) {
      video.webkitSetPresentationMode(video.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture');
    }
  } catch { /* tarayıcı izin vermedi */ }
}

// Ses ayarı: hoparlöre basınca sessiz/aç, kaydırıcıyla seviye. Kısınca site laf atar.
function SesAyari({ ses, onSes }) {
  const sonSes = useRef(ses > 0 ? ses : 1);
  if (ses > 0) sonSes.current = ses;
  const yuzde = Math.round(ses * 100);
  return (
    <div className="ses">
      <button type="button" className="ses-ikon" onClick={() => onSes(ses > 0 ? 0 : sonSes.current)} aria-label={ses > 0 ? 'Sesi kapat' : 'Sesi aç'}>
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" />
          {ses === 0 ? <path d="M17 9l5 6M22 9l-5 6" /> : (
            <>
              <path d="M16.5 8.5a5 5 0 0 1 0 7" />
              {ses > 0.5 && <path d="M19.5 5.5a9 9 0 0 1 0 13" />}
            </>
          )}
        </svg>
      </button>
      <input
        type="range" min="0" max="100" step="1" value={yuzde}
        onChange={(e) => onSes(Number(e.target.value) / 100)}
        aria-label="Ses seviyesi" style={{ '--dolu': `${yuzde}%` }}
      />
    </div>
  );
}

export default function NowPlaying({
  np, t, progress, playing, opening, jingleOn, klip, klipNote, net = 'ok', audioPos, onTogglePlay, onToggleKlip, premiere,
  ses = 1, onSes,
}) {
  const [clipReady, setClipReady] = useState(false);
  const [paylasim, setPaylasim] = useState(null); // açıldığı andaki şarkı (pencere açıkken şarkı değişse de kart aynı kalır)
  const videoRef = useRef(null);
  const titleRef = useRef(null);
  const tr = np ? np.track : null;
  useTitleFx(titleRef, tr ? tr.title : '');
  const cover = tr ? resolveMedia(MEDIA_BASE, tr.cover) : null;
  const isPremiere = premiere && premiere.phase !== 'countdown' && np && np.premiere;
  const showSpotify = np && np.premiere && np.premiere.spotifyUrl && t >= Date.parse(np.premiere.at) + 10 * 60000;

  let status = 'Dinlemek için bas';
  let sub = 'Canlı yayın: bastığında tam şu ana bağlanırsın';
  if (opening) status = 'Tuzak kuruluyor…';
  else if (playing && net === 'offline') { status = 'İnternet yok'; sub = 'Gelince yayının o anına bağlanır'; }
  else if (playing && net === 'bekliyor') { status = 'Bağlanıyor…'; sub = 'İnternet yavaş, yayın bekleniyor'; }
  else if (playing) { status = 'Tuzağa düştün'; sub = 'Herkes aynı anı duyuyor'; }
  // Ses kısılınca alt satır laf atar (yerleşim kaymasın diye ayrı satır değil, aynı satırın yerine)
  const laf = ses === 0 ? 'Sakın kısmaya çalışma demiştik 👀' : ses < 0.3 ? 'Müzik sesini sakın kısmaya çalışma.' : null;
  if (laf && !opening && net === 'ok') sub = laf;

  return (
    <section id="yayin" className="now">
      <div className="art">
        {cover ? (
          <img key={tr.id} src={cover} alt={`${tr.title} kapağı`} className="cover fade-in" />
        ) : (
          <div className="cover placeholder"><span>{tr ? tagText(tr.title) : 'tuzak'}</span></div>
        )}
        <div className={`clip-wrap ${clipReady ? 'on' : ''}`}>
          <ClipLayer item={np} enabled={klip && playing} onReady={setClipReady} videoRef={videoRef} audioPos={audioPos} />
        </div>
        {tr && tr.live ? (
          <ConcertSpin text={tr.concert || 'CANLI'} bpm={tr.bpm} />
        ) : (
          klip && clipReady && <div className="badge">KLİP OYNUYOR</div>
        )}
        {clipReady && pipSupported(videoRef.current) && (
          <button type="button" className="pip-btn" onClick={() => togglePip(videoRef.current)} aria-label="Küçük pencerede oynat">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <rect x="3" y="5" width="18" height="14" rx="1" /><rect x="12" y="12" width="7" height="5" fill="currentColor" stroke="none" />
            </svg>
          </button>
        )}
        <LiveIntro item={np} t={t} />
        {isPremiere && <div className="badge red">İLK KEZ TUZAK'TA</div>}
      </div>

      <div className="info">
        <div>
          <div className="eyebrow">{jingleOn ? 'Tuzak Radio' : np && np.substituteFor ? 'Yedek şarkı' : tr && tr.live ? 'Şu an canlı kayıt' : 'Şu an çalıyor'}</div>
          <h1 className="title" ref={titleRef}>{tr ? <TitleText text={tr.title} /> : '—'}</h1>
          <div className="artist">{tr ? tr.artist : ''}</div>
          {tr && !jingleOn && (
            <button type="button" className="paylas-btn" onClick={() => setPaylasim({ track: tr, cover, live: !!tr.live })}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5" /><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" /></svg>
              Kartı paylaş
            </button>
          )}
          {np && np.substituteFor && !jingleOn && (
            <div className="meta">“{np.substituteFor.title}” şu an yüklenemedi, yerine bu çalıyor</div>
          )}
          {tr && tr.producer && (
            <div className="meta">Prod. <strong>{tr.producer}</strong></div>
          )}
        </div>

        {progress && (
          <div className="progress">
            <div className="bar">
              <div className="fill" style={{ width: `${Math.min(100, (progress.pos / progress.len) * 100)}%` }} />
            </div>
            <div className="times"><span>{fmt(progress.pos)}</span><span>{fmt(progress.len)}</span></div>
          </div>
        )}

        <div className="controls">
          <button type="button" className="play" onClick={onTogglePlay} aria-label={playing ? 'Durdur' : 'Dinle'}>
            {playing || opening ? (
              <svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" /><rect x="14" y="5" width="4" height="14" /></svg>
            ) : (
              <svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
            )}
          </button>
          <div className="status">
            <div className={`status-main ${playing && net !== 'ok' ? 'net-bad' : ''}`}>{status}</div>
            <div className={`status-sub ${sub === laf ? 'laf' : ''}`}>{sub}</div>
          </div>
          {onSes && <SesAyari ses={ses} onSes={onSes} />}
          <button type="button" className={`klip-btn ${klip ? 'on' : ''}`} onClick={onToggleKlip} aria-pressed={klip}>
            KLİP MODU: {klip ? 'AÇIK' : 'KAPALI'}
            {klipNote && <small className="klip-note">{klipNote}</small>}
          </button>
        </div>

        {showSpotify && (
          <a className="spotify-btn" href={np.premiere.spotifyUrl} target="_blank" rel="noreferrer">ŞİMDİ SPOTIFY'DA</a>
        )}

      </div>
      {paylasim && <ShareCard track={paylasim.track} kapakUrl={paylasim.cover} canli={paylasim.live} onClose={() => setPaylasim(null)} />}
    </section>
  );
}

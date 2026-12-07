import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { mediaTimeAt } from '../lib/schedule.js';
import { now } from '../lib/clock.js';
import { resolveMedia } from '../lib/engine.js';
import { MEDIA_BASE } from '../lib/config.js';
import LiveIntro from './LiveIntro.jsx';
import Logo from './Logo.jsx';
import ShareCard from './ShareCard.jsx';
import * as diag from '../lib/diag.js';
import { useCam } from '../lib/cam.js';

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

// Başlık: kelimeler bölünmesin diye her kelime kendi kutusunda (nowrap).
function TitleText({ text }) {
  return (text || '').split(/(\s+)/).map((w, i) => (/^\s+$/.test(w) ? ' ' : <span className="w" key={i}>{w}</span>));
}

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

function OynatDugmesi({ playing, opening, onClick, className = 'play' }) {
  return (
    <button type="button" className={className} onClick={onClick} aria-label={playing || opening ? 'Durdur' : 'Dinle'}>
      {playing || opening ? (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6.5" y="5" width="3.6" height="14" rx="0.6" /><rect x="13.9" y="5" width="3.6" height="14" rx="0.6" /></svg>
      ) : (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.2v13.6a.6.6 0 0 0 .9.5l10.6-6.8a.6.6 0 0 0 0-1L8.9 4.7a.6.6 0 0 0-.9.5z" /></svg>
      )}
    </button>
  );
}

// Kapak görünmez olunca altta beliren küçük cam oynatıcı
function Dok({ gorunur, tr, cover, playing, opening, onTogglePlay }) {
  const ref = useRef(null);
  useCam(ref, { kenar: 18, guc: 40 });
  return (
    <div className={`dok-yer ${gorunur ? 'gorunur' : ''}`} aria-hidden={!gorunur}>
      <div className="cam dok" ref={ref}>
        <a href="#yayin" className="dok-sarki" tabIndex={gorunur ? 0 : -1}>
          {cover ? <img src={cover} alt="" className="dok-kapak" /> : <span className="dok-kapak" />}
          <span className="dok-yazi">
            <strong>{tr ? tr.title : 'Tuzak Radio'}</strong>
            <span>{tr ? tr.artist : ''}</span>
          </span>
        </a>
        <OynatDugmesi playing={playing} opening={opening} onClick={onTogglePlay} className="play kucuk" />
      </div>
    </div>
  );
}

// Kapağın alt şeridi koyu mu? Cam oynatıcı ona göre açık ya da koyu olur (yazılar okunsun diye).
// Bilinmiyorsa (kapak yok, yüklenmedi, CORS) null: cam sayfa temasına uyar (CSS'te .belirsiz).
function useKoyuAlt(src) {
  const [koyu, setKoyu] = useState(null);
  useEffect(() => {
    setKoyu(null);
    if (!src) return undefined;
    let iptal = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 24; c.height = 24;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, 24, 24);
        const d = ctx.getImageData(0, 17, 24, 7).data; // alttaki şerit: oynatıcının durduğu yer
        let l = 0;
        for (let i = 0; i < d.length; i += 4) l += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        if (!iptal) setKoyu(l / (d.length / 4) < 128);
      } catch { /* CORS yoksa bilinmiyor kalır */ }
    };
    img.src = src;
    return () => { iptal = true; };
  }, [src]);
  return koyu;
}

export default function NowPlaying({
  np, t, progress, playing, opening, jingleOn, klip, klipNote, net = 'ok', audioPos, onTogglePlay, onToggleKlip, premiere,
  ses = 1, onSes,
}) {
  const [clipReady, setClipReady] = useState(false);
  const [paylasim, setPaylasim] = useState(null); // açıldığı andaki şarkı (pencere açıkken şarkı değişse de kart aynı kalır)
  const [dok, setDok] = useState(false);
  const videoRef = useRef(null);
  const titleRef = useRef(null);
  const camRef = useRef(null);
  const artRef = useRef(null);
  useCam(camRef);
  const tr = np ? np.track : null;
  useTitleFx(titleRef, tr ? tr.title : '');
  const cover = tr ? resolveMedia(MEDIA_BASE, tr.cover) : null;
  const koyuAlt = useKoyuAlt(cover);
  const koyu = koyuAlt || (klip && clipReady);
  const isPremiere = premiere && premiere.phase !== 'countdown' && np && np.premiere;
  const showSpotify = np && np.premiere && np.premiere.spotifyUrl && t >= Date.parse(np.premiere.at) + 10 * 60000;

  // Kapak ekrandan çıkınca alttaki küçük oynatıcı görünür
  useEffect(() => {
    const el = artRef.current;
    if (!el) return undefined;
    const io = new IntersectionObserver(([g]) => setDok(!g.isIntersecting && g.boundingClientRect.top < 0));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Sadece bir şey ters gidince ya da bağlanırken yazı çıkar; normalde oynatıcı kendini anlatır
  let durum = null;
  if (opening) durum = 'Tuzak kuruluyor…';
  else if (playing && net === 'offline') durum = 'İnternet yok · gelince yayının o anına bağlanır';
  else if (playing && net === 'bekliyor') durum = 'Bağlanıyor…';
  const laf = ses === 0 ? 'Sakın kısmaya çalışma demiştik.' : ses < 0.3 ? 'Müzik sesini sakın kısmaya çalışma.' : null;
  const yuzde = progress ? Math.min(100, (progress.pos / progress.len) * 100) : 0;

  return (
    <section id="yayin" className="now">
      <div className="art" ref={artRef}>
        {cover ? (
          <img key={tr.id} src={cover} alt={`${tr.title} kapağı`} className="cover fade-in" />
        ) : (
          <div className="cover placeholder"><Logo /></div>
        )}
        <div className={`clip-wrap ${clipReady ? 'on' : ''}`}>
          <ClipLayer item={np} enabled={klip && playing} onReady={setClipReady} videoRef={videoRef} audioPos={audioPos} />
        </div>
        {tr && tr.live && <div className="konser">{(tr.concert || 'Canlı').split('·')[0].trim()}</div>}
        {isPremiere && <div className="badge">İlk kez Tuzak'ta</div>}
        {clipReady && pipSupported(videoRef.current) && (
          <button type="button" className="pip-btn" onClick={() => togglePip(videoRef.current)} aria-label="Küçük pencerede oynat">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <rect x="3" y="5" width="18" height="14" rx="2" /><rect x="12" y="12" width="7" height="5" rx="1" fill="currentColor" stroke="none" />
            </svg>
          </button>
        )}
        <LiveIntro item={np} t={t} />

        {/* Sıvı cam oynatıcı: kapağın üstünde yüzer */}
        <div className={`cam oynatici ${koyu ? 'koyu' : ''} ${!koyu && koyuAlt === null ? 'belirsiz' : ''}`} ref={camRef}>
          <OynatDugmesi playing={playing} opening={opening} onClick={onTogglePlay} />
          <div className="ilerleme" aria-hidden={!progress}>
            <div className="bar"><div className="fill" style={{ width: `${yuzde}%` }} /></div>
            <div className="times">
              <span>{progress ? fmt(progress.pos) : '0:00'}</span>
              <span>{progress ? fmt(progress.len) : ''}</span>
            </div>
          </div>
          {onSes && <SesAyari ses={ses} onSes={onSes} />}
          <button
            type="button" className={`ikon-btn klip-btn ${klip ? 'on' : ''}`} onClick={onToggleKlip} aria-pressed={klip}
            aria-label={klip ? 'Klibi kapat' : 'Klibi aç'} title={klipNote || (klip ? 'Klip açık' : 'Klip kapalı')}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <rect x="3" y="6" width="13" height="12" rx="2.5" /><path d="M16 10.5l5-3v9l-5-3" strokeLinejoin="round" />
              {!klip && <path d="M3 3l18 18" />}
            </svg>
          </button>
          {tr && !jingleOn && (
            <button type="button" className="ikon-btn" onClick={() => setPaylasim({ track: tr, cover, live: !!tr.live })} aria-label="Kartı paylaş">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 3.5v11M7.5 8 12 3.5 16.5 8" strokeLinecap="round" strokeLinejoin="round" /><path d="M6 12.5v6.5a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5v-6.5" strokeLinecap="round" /></svg>
            </button>
          )}
        </div>
      </div>

      <div className="info">
        <h1 className="title" ref={titleRef}>{tr ? <TitleText text={tr.title} /> : 'Tuzak Radio'}</h1>
        <div className="artist">{jingleOn ? 'Tuzak Radio' : tr ? tr.artist : ''}</div>
        {tr && tr.producer && <div className="meta">Prod. {tr.producer}</div>}
        {np && np.substituteFor && !jingleOn && (
          <div className="meta">“{np.substituteFor.title}” yüklenemedi, yerine bu çalıyor</div>
        )}
        {(durum || laf) && (
          <div className={`durum-yazi ${durum && playing && net !== 'ok' ? 'net-bad' : ''}`} role="status">{durum || laf}</div>
        )}
        {showSpotify && (
          <a className="spotify-btn" href={np.premiere.spotifyUrl} target="_blank" rel="noreferrer">Şimdi Spotify'da</a>
        )}
      </div>

      <Dok gorunur={dok} tr={tr} cover={cover} playing={playing} opening={opening} onTogglePlay={onTogglePlay} />
      {paylasim && <ShareCard track={paylasim.track} kapakUrl={paylasim.cover} canli={paylasim.live} onClose={() => setPaylasim(null)} />}
    </section>
  );
}

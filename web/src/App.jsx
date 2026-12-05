import { useEffect, useRef, useState } from 'react';
import {
  preparePlaylist, nowPlaying, premiereStatus, pickOpener, mediaTimeAt, currentJingle,
} from './lib/schedule.js';
import { now, syncClock } from './lib/clock.js';
import { RadioEngine } from './lib/engine.js';
import NowPlaying from './components/NowPlaying.jsx';
import Premiere from './components/Premiere.jsx';
import Crew from './components/Crew.jsx';
import InstallPrompt from './components/InstallPrompt.jsx';
import TestPanel from './components/TestPanel.jsx';
import Bildirim from './components/Bildirim.jsx';
import { enabled as testMode, setSyncSource } from './lib/diag.js';
import { MEDIA_BASE, API_BASE, PLAYLIST_URL } from './lib/config.js';


async function loadJson(url) {
  const res = await fetch(`${url}${url.includes('?') ? '&' : '?'}_t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${url} yüklenemedi`);
  return res.json();
}

function readClipPref() {
  try {
    const v = localStorage.getItem('tuzak-klip');
    if (v === '1') return true;
    if (v === '0') return false;
  } catch { /* depolama yok */ }
  return !autoClipOff();
}

// Mobil veride ya da veri tasarrufu açıkken klip kendiliğinden kapalı başlar.
// (iPhone bu bilgiyi vermiyor; orada klip açık başlar ama düşük kalitede gelir.)
function autoClipOff() {
  const c = navigator.connection;
  return !!(c && (c.saveData || c.type === 'cellular'));
}

// Bakım modu: medya sunucusundaki durum.json (tools/bakim.py yazar). Okunamazsa yayın devam eder.
// ?bakim=gec ile sahibi bakımdayken de siteyi görebilir.
const BAKIM_GEC = (() => {
  try {
    if (new URLSearchParams(location.search).get('bakim') === 'gec') sessionStorage.setItem('tuzak-bakim-gec', '1');
    return sessionStorage.getItem('tuzak-bakim-gec') === '1';
  } catch { return false; }
})();

// Yeni sürüm kontrolü: sitenin kendi sürümü (derlemede gömülü) ile sunucudaki /surum.json karşılaştırılır
const BU_SURUM = typeof __SURUM__ !== 'undefined' ? __SURUM__ : 'dev';
async function yeniSurumVarMi() {
  if (!import.meta.env.PROD) return false;
  try {
    const r = await fetch(`/surum.json?_t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return false;
    const { surum } = await r.json();
    return !!surum && surum !== BU_SURUM;
  } catch { return false; }
}

async function loadSite() {
  try {
    const res = await fetch(`${MEDIA_BASE}data/site.json`, { cache: 'no-store' });
    if (res.ok) { const d = await res.json(); if (d && Array.isArray(d.crew)) return d; }
  } catch { /* yedek */ }
  return loadJson('/data/site.json');
}

async function loadDurum() {
  try {
    const res = await fetch(`${MEDIA_BASE}durum.json`, { cache: 'no-store' });
    if (!res.ok) return null;
    const d = await res.json();
    return d && d.bakim ? { mesaj: d.mesaj || '' } : null;
  } catch { return null; }
}

function hasStoredClipPref() {
  try { return localStorage.getItem('tuzak-klip') != null; } catch { return false; }
}

export default function App() {
  const [playlist, setPlaylist] = useState(null);
  const [site, setSite] = useState(null);
  const [error, setError] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [opening, setOpening] = useState(false);
  const [klip, setKlip] = useState(readClipPref);
  const [klipAuto] = useState(() => !hasStoredClipPref() && autoClipOff());
  const [, setTick] = useState(0);
  const [bakim, setBakim] = useState(null);
  const [yeniSurum, setYeniSurum] = useState(false);
  const [ses, setSes] = useState(() => {
    try { const v = parseFloat(localStorage.getItem('tuzak-ses')); return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1; } catch { return 1; }
  });
  const engine = useRef(null);
  const versionRef = useRef(null);

  // İlk yükleme
  useEffect(() => {
    (async () => {
      try {
        // Crew vs. panelden düzenlenir (medya sunucusunda); yoksa sitenin içindeki ilk sürüm
        const [pl, st] = await Promise.all([
          loadJson(PLAYLIST_URL),
          loadSite(),
        ]);
        await syncClock(API_BASE);
        versionRef.current = pl.updated || pl.version;
        setPlaylist(preparePlaylist(pl));
        setSite(st);
      } catch (e) {
        setError(e.message);
      }
    })();
  }, []);

  // Liste güncellendiyse 5 dakikada bir yenile, saati de tazele
  useEffect(() => {
    if (!playlist) return;
    let clockTicks = 0;
    const id = setInterval(async () => {
      try {
        const pl = await loadJson(PLAYLIST_URL);
        const v = pl.updated || pl.version;
        if (v !== versionRef.current) {
          versionRef.current = v;
          const prepared = preparePlaylist(pl);
          setPlaylist(prepared);
          engine.current && engine.current.setPlaylist(prepared);
        }
        clockTicks += 1;
        if (clockTicks % 6 === 0) await syncClock(API_BASE); // saati 30 dakikada bir tazele
      } catch { /* bir sonraki denemede */ }
    }, 5 * 60000);
    return () => clearInterval(id);
  }, [playlist]);

  // Yeni sürüm: 5 dakikada bir ve sayfaya geri dönüldüğünde bak
  useEffect(() => {
    const bak = () => yeniSurumVarMi().then((v) => { if (v) setYeniSurum(true); });
    const id = setInterval(bak, 5 * 60000);
    const gorunur = () => { if (document.visibilityState === 'visible') bak(); };
    document.addEventListener('visibilitychange', gorunur);
    const ilk = setTimeout(bak, 15000);
    return () => { clearInterval(id); clearTimeout(ilk); document.removeEventListener('visibilitychange', gorunur); };
  }, []);

  // Bakım durumu: açılışta ve dakikada bir
  useEffect(() => {
    let alive = true;
    const check = async () => { const d = await loadDurum(); if (alive) setBakim(d); };
    check();
    const id = setInterval(check, 60000);
    return () => { alive = false; clearInterval(id); };
  }, []);
  const bakimda = !!bakim && !BAKIM_GEC;
  useEffect(() => {
    if (bakimda && engine.current && engine.current.running) {
      engine.current.stop();
      setPlaying(false);
      setOpening(false);
    }
  }, [bakimda]);

  // Ekranı yenile (ilerleme çubuğu, geri sayım)
  useEffect(() => {
    const id = setInterval(() => setTick((x) => x + 1), 500);
    return () => clearInterval(id);
  }, []);

  if (bakimda) {
    return (
      <div className="page">
        <div className="bgs" aria-hidden="true" />
        <div className="bakim">
          <div className="logo" lang="en">TUZAK<span>.</span>RADIO</div>
          <div className="bakim-baslik">Bakımdayız</div>
          <p>{bakim.mesaj || 'Tuzak kısa bir bakımda. Az sonra buradayız.'}</p>
          <small>Sayfa kendini yeniler, açık bırakabilirsin.</small>
        </div>
      </div>
    );
  }
  if (error) {
    return <div className="center-msg">Yayına bağlanamadık: {error}. Sayfayı yenile.</div>;
  }
  if (!playlist || !site) {
    return <div className="center-msg">Tuzak kuruluyor…</div>;
  }

  const t = now();
  const npSchedule = nowPlaying(playlist, t);
  // Dosyası gelmeyen şarkının yerine yedek çalıyorsa ekranda yedek görünür
  const np = playing && engine.current ? engine.current.displayItem(npSchedule) : npSchedule;
  const prem = premiereStatus(playlist, t);
  const jingleOn = !!currentJingle(playlist, t);

  async function togglePlay() {
    if (playing || opening) {
      engine.current && engine.current.stop();
      setPlaying(false);
      setOpening(false);
      return;
    }
    if (!engine.current) {
      engine.current = new RadioEngine({
        playlist,
        mediaBase: MEDIA_BASE,
        apiBase: API_BASE,
        volume: ses,
        onChange: () => {
          setTick((x) => x + 1);
          // Düğme motorun gerçek durumunu göstersin: kilit ekranından/AirPods'tan ▶ ⏸, kulaklık çıkması
          const r = !!(engine.current && engine.current.running);
          setPlaying(r);
          if (!r) setOpening(false);
        },
      });
    }
    if (testMode) setSyncSource(() => engine.current.syncStats());
    if (import.meta.env.DEV) window.__tuzak = engine.current; // yerel testte konsoldan bakmak için
    // iPhone: start() bu tıklamanın içinde, araya hiçbir await girmeden çağrılmalı
    const started = engine.current.start();
    setOpening(true);
    await started;
    if (!engine.current.running) return; // bu arada durdurulduysa
    await engine.current.playOpener(pickOpener(playlist, now()));
    setOpening(false);
    setPlaying(engine.current.running);
  }

  function sesDegis(v) {
    setSes(v);
    engine.current && engine.current.setVolume(v);
    try { localStorage.setItem('tuzak-ses', String(v)); } catch { /* yok say */ }
  }

  function toggleKlip() {
    const v = !klip;
    setKlip(v);
    try { localStorage.setItem('tuzak-klip', v ? '1' : '0'); } catch { /* yok say */ }
  }

  const progress = np
    ? {
        pos: Math.max(0, mediaTimeAt(np, t) - (np.track.cueIn || 0)),
        len: np.track.duration - (np.track.cueIn || 0),
      }
    : null;

  return (
    <div className="page">
      <div className="bgs" aria-hidden="true" />
      <div className="wrap">
        <header className="top">
          <a href="#yayin" className="logo" lang="en">TUZAK<span>.</span>RADIO</a>
          <nav className="nav">
            <a href="#yayin">Yayın</a>
            {prem && <a href="#premiyer" className="accent">Prömiyer</a>}
            <a href="#crew">Crew</a>
          </nav>
          {/* İzmir plakası: TR | 35 CANLI · 7/24 */}
          <div className="live-pill">
            <span className="plate-tr" aria-hidden="true">TR</span>
            <span className="p35">35</span>CANLI · 7/24<span className="dot" aria-hidden="true" />
          </div>
        </header>

        {yeniSurum && (
          <div className="surum-serit" role="status">
            <span><strong>Tuzak güncellendi.</strong> Yeni özellikler için sayfayı yenile.</span>
            <button type="button" onClick={() => location.reload()}>YENİLE</button>
            <button type="button" className="surum-kapat" onClick={() => setYeniSurum(false)} aria-label="Kapat">✕</button>
          </div>
        )}

        <InstallPrompt />
        {testMode && <TestPanel />}

        <NowPlaying
          np={np}
          t={t}
          progress={progress}
          playing={playing}
          opening={opening}
          jingleOn={jingleOn}
          klip={klip}
          klipNote={klipAuto && !klip ? 'Mobil veride kapalı · açmak için dokun' : null}
          net={playing && engine.current ? engine.current.net : 'ok'}
          audioPos={(it) => (engine.current ? engine.current.audioPosition(it) : null)}
          onTogglePlay={togglePlay}
          onToggleKlip={toggleKlip}
          ses={ses}
          onSes={sesDegis}
          premiere={prem}
        />

        {prem && <Premiere prem={prem} />}

        <Bildirim />

        <Crew crew={site.crew || []} tagline={site.crewTagline} />

        <footer className="foot">
          <span className="foot-line">{site.footerLine || 'Müzik sesini sakın kısmaya çalışma.'}</span>
          <div className="foot-row">
            <span>{site.domain || 'tuzakradio.com'}</span>
            {site.instagram && (
              <a className="foot-ig" href={site.instagram} target="_blank" rel="noreferrer">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
                </svg>
                Instagram
              </a>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}

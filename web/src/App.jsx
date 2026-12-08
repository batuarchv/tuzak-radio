import { useEffect, useRef, useState } from 'react';
import {
  preparePlaylist, nowPlaying, premiereStatus, pickOpener, mediaTimeAt, currentJingle,
} from './lib/schedule.js';
import { now, syncClock } from './lib/clock.js';
import { RadioEngine } from './lib/engine.js';
import NowPlaying from './components/NowPlaying.jsx';
import Premiere from './components/Premiere.jsx';
import Tuzak from './components/Tuzak.jsx';
import Akis from './components/Akis.jsx';
import Ust from './components/Ust.jsx';
import InstallPrompt from './components/InstallPrompt.jsx';
import TestPanel from './components/TestPanel.jsx';
import Logo from './components/Logo.jsx';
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

// Panelden çıkarılan / gizlenen şarkılar (bkz. schedule.js → hiddenAt). Değişiklik kaydedildikten
// 2 dk sonra başlar; site dosyayı dakikada bir okur ki o ana kadar herkese ulaşsın. Okunamazsa son
// bilinen hâl kullanılır: herkes aynı havuzu hesaplasın diye.
async function loadListeAyar() {
  try {
    const res = await fetch(`${MEDIA_BASE}data/liste-ayar.json`, { cache: 'no-store' });
    if (res.ok || res.status === 404) {
      const d = res.ok ? await res.json() : { surumler: [] };
      if (d && Array.isArray(d.surumler)) {
        try { localStorage.setItem('tuzak-liste-ayar', JSON.stringify(d)); } catch { /* depolama yok */ }
        return d;
      }
    }
  } catch { /* son bilinen */ }
  try { return JSON.parse(localStorage.getItem('tuzak-liste-ayar')) || null; } catch { return null; }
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
  const hamRef = useRef(null); // { pl, ayar }: hazırlanmamış liste ve son şarkı ayarı

  // İlk yükleme
  useEffect(() => {
    (async () => {
      try {
        // Crew vs. panelden düzenlenir (medya sunucusunda); yoksa sitenin içindeki ilk sürüm
        const [pl, st, ayar] = await Promise.all([
          loadJson(PLAYLIST_URL),
          loadSite(),
          loadListeAyar(),
        ]);
        await syncClock(API_BASE);
        versionRef.current = `${pl.updated || pl.version}|${JSON.stringify(ayar)}`;
        hamRef.current = { pl, ayar };
        setPlaylist(preparePlaylist({ ...pl, listeAyar: ayar }));
        setSite(st);
      } catch (e) {
        setError(e.message);
      }
    })();
  }, []);

  // Liste ya da panelden şarkı ayarı değiştiyse 5 dakikada bir yenile, saati de tazele
  useEffect(() => {
    if (!playlist) return;
    let clockTicks = 0;
    const id = setInterval(async () => {
      try {
        const [pl, ayar] = await Promise.all([loadJson(PLAYLIST_URL), loadListeAyar()]);
        const v = `${pl.updated || pl.version}|${JSON.stringify(ayar)}`;
        if (v !== versionRef.current) {
          versionRef.current = v;
          hamRef.current = { pl, ayar };
          const prepared = preparePlaylist({ ...pl, listeAyar: ayar });
          setPlaylist(prepared);
          engine.current && engine.current.setPlaylist(prepared);
        }
        clockTicks += 1;
        if (clockTicks % 6 === 0) await syncClock(API_BASE); // saati 30 dakikada bir tazele
      } catch { /* bir sonraki denemede */ }
    }, 5 * 60000);
    return () => clearInterval(id);
  }, [playlist]);

  // Panelden şarkı ayarı: dakikada bir ve sayfaya geri dönüldüğünde bak (değişiklik 2 dk sonra başlıyor)
  useEffect(() => {
    if (!playlist) return undefined;
    let alive = true;
    const bak = async () => {
      const ayar = await loadListeAyar();
      const ham = hamRef.current;
      if (!alive || !ham || JSON.stringify(ayar) === JSON.stringify(ham.ayar)) return;
      hamRef.current = { pl: ham.pl, ayar };
      versionRef.current = `${ham.pl.updated || ham.pl.version}|${JSON.stringify(ayar)}`;
      const prepared = preparePlaylist({ ...ham.pl, listeAyar: ayar });
      setPlaylist(prepared);
      engine.current && engine.current.setPlaylist(prepared);
    };
    const id = setInterval(bak, 60000);
    const gorunur = () => { if (document.visibilityState === 'visible') bak(); };
    document.addEventListener('visibilitychange', gorunur);
    return () => { alive = false; clearInterval(id); document.removeEventListener('visibilitychange', gorunur); };
  }, [!!playlist]); // eslint-disable-line react-hooks/exhaustive-deps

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
        <div className="bakim">
          <div className="logo"><Logo /></div>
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

  const linkler = [
    { href: '#yayin', ad: 'Yayın' },
    { href: '#akis', ad: 'Akış' },
    ...(prem ? [{ href: '#premiyer', ad: 'Prömiyer' }] : []),
    { href: '#tuzak', ad: 'Tuzak' },
  ];

  return (
    <div className="page">
      <div className="wrap">
        <Ust linkler={linkler} />

        {yeniSurum && (
          <div className="surum-serit" role="status">
            <span>Tuzak güncellendi.</span>
            <button type="button" onClick={() => location.reload()}>Yenile</button>
            <button type="button" className="surum-kapat" onClick={() => setYeniSurum(false)} aria-label="Kapat">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
        )}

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

        <Akis playlist={playlist} np={np} t={t} />

        <InstallPrompt />

        {prem && <Premiere prem={prem} />}

        <Tuzak kisiler={site.crew || []} sanatci={np && !jingleOn ? np.track.artist : ''} />
      </div>

      <footer className="foot">
        {site.footerLine && <p className="foot-laf">{site.footerLine}</p>}
        <div className="foot-alt">
          <span>© Tuzak Radio</span>
          {site.instagram && <a href={site.instagram} target="_blank" rel="noreferrer">Instagram</a>}
          <p className="tesekkur">
            thx{' '}
            <a href="https://www.instagram.com/yigitemrecay/" target="_blank" rel="noopener noreferrer">@yigitemrecay</a>,{' '}
            <a href="https://www.instagram.com/m4rtctn/" target="_blank" rel="noopener noreferrer">@m4rtctn</a>
          </p>
        </div>
      </footer>
    </div>
  );
}

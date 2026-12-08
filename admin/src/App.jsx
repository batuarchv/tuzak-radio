import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, yayinVerisi, OturumHatasi, KilitHatasi, parmakIziyleGir, cihazKaydet, passkeyVar, sifreIleGir, buCihazaBildirim } from './api.js';
import { preparePlaylist, nowPlaying, upcomingTracks } from '../../web/src/lib/schedule.js';

const saat = (ms) => new Date(ms).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' });

export default function App() {
  const [sekme, setSekme] = useState('durum');
  const [ben, setBen] = useState(null);
  const [oturum, setOturum] = useState(null); // null: bakılıyor, 'kilit': yardımcı ve panel kapalı
  const [acilis, setAcilis] = useState(false);

  const kontrol = useCallback(() => {
    api.ben().then((b) => { setBen(b); setOturum(true); setAcilis(true); })
      .catch((e) => setOturum(e instanceof OturumHatasi ? false : e instanceof KilitHatasi ? 'kilit' : true));
  }, []);
  useEffect(kontrol, [kontrol]);
  useEffect(() => {
    if (!acilis) return undefined;
    const id = setTimeout(() => setAcilis(false), 1500);
    return () => clearTimeout(id);
  }, [acilis]);

  if (oturum === null) return <div className="tek" />;
  if (oturum === 'kilit') {
    return (
      <div className="tek">
        <div className="logo">TUZAK<span>.</span>PANEL</div>
        <p>Panel şu an kapalı.</p>
        <button className="btn" onClick={kontrol}>Tekrar dene</button>
      </div>
    );
  }
  if (!oturum) return <Giris onGiris={kontrol} />;
  const sahip = ben && ben.rol === 'sahip';
  const hata = (e) => { if (e instanceof OturumHatasi) setOturum(false); else if (e instanceof KilitHatasi) setOturum('kilit'); };

  return (
    <div className="app">
      {acilis && <Acilis />}
      <header className="ust">
        <div className="logo">TUZAK<span>.</span>PANEL</div>
        {ben && <span className="ben">{ben.ad}{sahip ? '' : ' · yardımcı'}</span>}
      </header>
      <nav className="sekmeler">
        <button className={sekme === 'durum' ? 'on' : ''} onClick={() => setSekme('durum')}>Durum</button>
        <button className={sekme === 'sarkilar' ? 'on' : ''} onClick={() => setSekme('sarkilar')}>Şarkılar</button>
        <button className={sekme === 'crew' ? 'on' : ''} onClick={() => setSekme('crew')}>Crew</button>
        <button className={sekme === 'bildirim' ? 'on' : ''} onClick={() => setSekme('bildirim')}>Bildirim</button>
        {sahip && <button className={sekme === 'yonetim' ? 'on' : ''} onClick={() => setSekme('yonetim')}>Yönetim</button>}
      </nav>
      {sahip && ben.kilit && ben.kilit.kilitli && <div className="uyari kilit-serit">🔒 Panel kilitli: yardımcılar şu an bir şey yapamıyor.</div>}
      <main>
        {sekme === 'durum' && <Durum onHata={hata} />}
        {sekme === 'sarkilar' && <Sarkilar onHata={hata} />}
        {sekme === 'crew' && <Crew onHata={hata} />}
        {sekme === 'bildirim' && <BildirimSekme onHata={hata} sahip={sahip} />}
        {sekme === 'yonetim' && sahip && <Yonetim onHata={hata} onDegisti={kontrol} kilitli={!!(ben.kilit && ben.kilit.kilitli)} />}
      </main>
      {!sahip && <button className="link cikis" onClick={() => api.cikis().finally(() => setOturum(false))}>Çıkış yap</button>}
      <footer className="alt">
        <a href="https://tuzakradio.com" target="_blank" rel="noreferrer">tuzakradio.com ↗</a>
      </footer>
    </div>
  );
}

function Durum({ onHata }) {
  const [d, setD] = useState(null);
  const [hata, setHata] = useState('');
  const [mesaj, setMesaj] = useState('');
  const [mesgul, setMesgul] = useState(false);
  const [yayin, setYayin] = useState(null);
  const [, setTik] = useState(0);

  const yukle = useCallback(async () => {
    try {
      const x = await api.durum();
      setD(x);
      setHata('');
    } catch (e) {
      if (e instanceof OturumHatasi || e instanceof KilitHatasi) onHata(e); else setHata(e.message);
    }
  }, [onHata]);

  useEffect(() => {
    yukle();
    const id = setInterval(yukle, 20000);
    return () => clearInterval(id);
  }, [yukle]);

  useEffect(() => {
    const al = () => Promise.all([yayinVerisi(), api.sarkilar().catch(() => null)])
      .then(([{ pl, offset }, s]) => setYayin({ pl: preparePlaylist({ ...pl, listeAyar: s ? s.ayar : null }), offset })).catch(() => {});
    al();
    const id = setInterval(al, 5 * 60000);
    const tik = setInterval(() => setTik((x) => x + 1), 5000);
    return () => { clearInterval(id); clearInterval(tik); };
  }, []);

  const akis = useMemo(() => {
    if (!yayin) return null;
    const t = Date.now() + yayin.offset;
    return { np: nowPlaying(yayin.pl, t), sonra: upcomingTracks(yayin.pl, t, 6), t };
  }, [yayin, Math.floor(Date.now() / 5000)]); // eslint-disable-line react-hooks/exhaustive-deps

  async function bakimDegis(ac) {
    const metin = ac
      ? `Site bakıma alınsın mı? Çalan radyo herkeste durur.${mesaj ? `\n\nMesaj: ${mesaj}` : ''}`
      : 'Bakım kapatılsın, yayın geri gelsin mi?';
    if (!confirm(metin)) return;
    setMesgul(true);
    try {
      await api.bakim(ac, mesaj);
      await yukle();
      if (!ac) setMesaj('');
    } catch (e) {
      if (e instanceof OturumHatasi || e instanceof KilitHatasi) onHata(e); else alert(e.message);
    }
    setMesgul(false);
  }

  const bakimda = d && d.bakim && d.bakim.bakim;
  const dn = d && d.dinleyici;

  return (
    <div className="kartlar">
      {hata && <div className="uyari">{hata}</div>}

      <section className="kart dinleyici">
        <div className="etiket">Şu an dinleyen</div>
        <div className="buyuk">{dn ? dn.n : '–'}</div>
        {dn && <div className="kucuk">Bugün en çok: {dn.bugunEnCok}{dn.enCokSaat ? ` (${saat(dn.enCokSaat)})` : ''}</div>}
        <div className="not">Son 6 dakikada radyoyu açık tutan cihazlar · 20 sn'de bir yenilenir</div>
      </section>

      <section className={`kart bakim ${bakimda ? 'acik' : ''}`}>
        <div className="etiket">Bakım modu</div>
        <div className="durum-satir">
          <span className={`nokta ${bakimda ? 'kirmizi' : 'yesil'}`} />
          {d ? (bakimda ? 'BAKIMDA' : 'YAYINDA') : '…'}
        </div>
        {bakimda && d.bakim.mesaj && <div className="kucuk">“{d.bakim.mesaj}”</div>}
        {bakimda ? (
          <button className="btn" disabled={mesgul} onClick={() => bakimDegis(false)}>Bakımı kapat, yayına dön</button>
        ) : (
          <>
            <input
              className="giris"
              placeholder="Mesaj (boş bırakırsan: Tuzak kısa bir bakımda. Az sonra buradayız.)"
              value={mesaj}
              maxLength={200}
              onChange={(e) => setMesaj(e.target.value)}
            />
            <button className="btn kirmizi" disabled={mesgul || !d} onClick={() => bakimDegis(true)}>Bakıma al</button>
          </>
        )}
        <div className="not">Herkese en geç ~1,5 dakikada yansır. Bakımdayken siteyi görmek için: tuzakradio.com/?bakim=gec</div>
      </section>

      <section className="kart">
        <div className="etiket">Yayın akışı</div>
        {!akis ? <div className="kucuk">Yükleniyor…</div> : (
          <ul className="akis">
            {akis.np && (
              <li className="simdi">
                <span className="zaman">ŞİMDİ</span>
                <span><b>{akis.np.track.title}</b> · {akis.np.track.artist}{akis.np.track.clip ? ' · 🎬' : ''}{akis.np.track.live ? ' · canlı' : ''}</span>
              </li>
            )}
            {akis.sonra.map((it) => (
              <li key={`${it.track.id}-${it.start}`}>
                <span className="zaman">{saat(it.start)}</span>
                <span><b>{it.track.title}</b> · {it.track.artist}{it.track.clip ? ' · 🎬' : ''}{it.track.live ? ' · canlı' : ''}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Crew({ onHata }) {
  const [site, setSite] = useState(null);
  const [kaynak, setKaynak] = useState('');
  const [degisti, setDegisti] = useState(false);
  const [mesgul, setMesgul] = useState(false);
  const [bilgi, setBilgi] = useState('');

  useEffect(() => {
    api.site().then((x) => { setSite(x.site); setKaynak(x.kaynak); })
      .catch((e) => { if (e instanceof OturumHatasi || e instanceof KilitHatasi) onHata(e); else setBilgi(e.message); });
  }, [onHata]);

  if (!site) return <div className="kart">{bilgi || 'Yükleniyor…'}</div>;
  const crew = site.crew || [];

  function guncelle(i, alan, deger) {
    const yeni = crew.map((c, j) => (j === i ? { ...c, [alan]: deger } : c));
    setSite({ ...site, crew: yeni });
    setDegisti(true);
    setBilgi('');
  }
  function tasi(i, yon) {
    const j = i + yon;
    if (j < 0 || j >= crew.length) return;
    const yeni = [...crew];
    [yeni[i], yeni[j]] = [yeni[j], yeni[i]];
    setSite({ ...site, crew: yeni });
    setDegisti(true);
  }
  function sil(i) {
    if (!confirm(`${crew[i].name || 'Bu kişi'} crew listesinden çıkarılsın mı?`)) return;
    setSite({ ...site, crew: crew.filter((_, j) => j !== i) });
    setDegisti(true);
  }
  function ekle() {
    setSite({ ...site, crew: [...crew, { name: '', spotify: '', instagram: '' }] });
    setDegisti(true);
  }
  async function kaydet() {
    setMesgul(true);
    try {
      const r = await api.siteKaydet(site);
      setSite(r.site);
      setKaynak('panel');
      setDegisti(false);
      setBilgi('Kaydedildi ✓ Sitede ~1 dakika içinde görünür.');
    } catch (e) {
      if (e instanceof OturumHatasi || e instanceof KilitHatasi) onHata(e); else setBilgi(e.message);
    }
    setMesgul(false);
  }

  return (
    <div className="kartlar">
      {kaynak === 'site' && (
        <div className="uyari bilgi">Crew henüz panelden hiç kaydedilmedi; sitedeki ilk liste gösteriliyor. İlk kaydetmeden sonra liste panelden yönetilir.</div>
      )}
      {crew.map((c, i) => (
        <section className="kart kisi" key={i}>
          <div className="kisi-ust">
            <input className="giris isim" placeholder="İsim" value={c.name || ''} maxLength={40} onChange={(e) => guncelle(i, 'name', e.target.value)} />
            <div className="ikonlar">
              <button onClick={() => tasi(i, -1)} disabled={i === 0} aria-label="Yukarı">↑</button>
              <button onClick={() => tasi(i, 1)} disabled={i === crew.length - 1} aria-label="Aşağı">↓</button>
              <button onClick={() => sil(i)} aria-label="Sil">✕</button>
            </div>
          </div>
          <input className="giris" placeholder="Spotify linki (open.spotify.com/artist/…)" value={c.spotify || ''} onChange={(e) => guncelle(i, 'spotify', e.target.value)} />
          <input className="giris" placeholder="Instagram linki (instagram.com/…)" value={c.instagram || ''} onChange={(e) => guncelle(i, 'instagram', e.target.value)} />
        </section>
      ))}
      <button className="btn hayalet" onClick={ekle}>+ Kişi ekle</button>
      <div className="kaydet-cubuk">
        {bilgi && <span className="kucuk">{bilgi}</span>}
        <button className="btn kirmizi" disabled={!degisti || mesgul} onClick={kaydet}>{mesgul ? 'Kaydediliyor…' : 'Kaydet'}</button>
      </div>
    </div>
  );
}

const MEDYA = 'https://medya.tuzakradio.com/';
const gunYaz = (gun) => new Date(`${gun}T12:00:00Z`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const gunSonra = (gun, n) => new Date(Date.parse(`${gun}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const kucult = (s) => (s || '').toLocaleLowerCase('tr');

// Şarkı ekle / çıkar / gizle. Liste bilgisayarda (5_liste.py) üretilir; burada sadece hangi şarkıların
// yayına gireceği seçilir. Değişiklik kaydedildikten 2 dk sonra herkeste başlar (bkz. worker/src/sarkilar.js).
function Sarkilar({ onHata }) {
  const [veri, setVeri] = useState(null);
  const [cikan, setCikan] = useState([]);
  const [gizli, setGizli] = useState({});
  const [ara, setAra] = useState('');
  const [acik, setAcik] = useState(null); // gizleme tarihi seçilen şarkı
  const [tarih, setTarih] = useState('');
  const [mesgul, setMesgul] = useState(false);
  const [bilgi, setBilgi] = useState('');

  const yukle = useCallback(() => api.sarkilar().then((x) => {
    setVeri(x); setCikan(x.istenen.cikan); setGizli(x.istenen.gizli); setAcik(null);
  }).catch((e) => { if (e instanceof OturumHatasi || e instanceof KilitHatasi) onHata(e); else setBilgi(e.message); }), [onHata]);
  useEffect(() => { yukle(); }, [yukle]);

  if (!veri) return <div className="kart">{bilgi || 'Yükleniyor…'}</div>;
  const { bugun } = veri;
  const byId = Object.fromEntries(veri.sarkilar.map((t) => [t.id, t]));
  const gizliSon = Object.fromEntries(Object.entries(gizli).filter(([id, b]) => b > bugun && byId[id]));
  const cikanVar = cikan.filter((id) => byId[id]);
  const durum = (id) => (cikanVar.includes(id) ? 'cikti' : gizliSon[id] ? 'gizli' : 'yayinda');
  const degisti = JSON.stringify([[...cikanVar].sort(), Object.entries(gizliSon).sort()])
    !== JSON.stringify([[...veri.istenen.cikan].filter((id) => byId[id]).sort(), Object.entries(veri.istenen.gizli).filter(([id, b]) => b > bugun && byId[id]).sort()]);
  const yayinda = veri.sarkilar.filter((t) => durum(t.id) === 'yayinda');
  const q = kucult(ara.trim());
  const uyan = (t) => !q || kucult(`${t.title} ${t.artist}`).includes(q);

  function ekle(id) {
    setCikan(cikanVar.filter((x) => x !== id));
    const g = { ...gizliSon }; delete g[id]; setGizli(g);
    setBilgi('');
  }
  function cikar(id) {
    if (yayinda.length - 1 < veri.enAz) { setBilgi(`Yayında en az ${veri.enAz} şarkı kalmalı.`); return; }
    const g = { ...gizliSon }; delete g[id]; setGizli(g);
    setCikan([...cikanVar, id]);
    setBilgi('');
  }
  function gizleAc(id) {
    setAcik(acik === id ? null : id);
    setTarih(gizliSon[id] || gunSonra(bugun, 7));
  }
  function gizle(id) {
    if (!tarih || tarih <= bugun) { setBilgi(`Dönüş tarihi ${gunYaz(gunSonra(bugun, 1))} ya da sonrası olmalı.`); return; }
    if (durum(id) === 'yayinda' && yayinda.length - 1 < veri.enAz) { setBilgi(`Yayında en az ${veri.enAz} şarkı kalmalı.`); return; }
    setCikan(cikanVar.filter((x) => x !== id));
    setGizli({ ...gizliSon, [id]: tarih });
    setAcik(null);
    setBilgi('');
  }
  async function kaydet() {
    if (!confirm(`Değişiklikler 2 dakika içinde herkeste başlasın mı? Çalan şarkı sonuna kadar çalar.\n\nYayında ${yayinda.length} şarkı olacak.`)) return;
    setMesgul(true);
    try {
      await api.sarkilarKaydet(cikanVar, gizliSon);
      await yukle();
      setBilgi('Kaydedildi ✓ 2 dakika içinde başlar.');
    } catch (e) {
      if (e instanceof OturumHatasi || e instanceof KilitHatasi) onHata(e); else setBilgi(e.message);
    }
    setMesgul(false);
  }

  const satir = (t) => {
    const d = durum(t.id);
    return (
      <li key={t.id} className={`sarki ${d}`}>
        <div className="sarki-ust">
          {t.cover ? <img src={MEDYA + t.cover} alt="" loading="lazy" /> : <span className="kapak-yok" />}
          <div className="sarki-ad">
            <b>{t.title}</b>
            <div className="kucuk">{t.artist}{t.live ? ' · canlı' : ''}</div>
            {d === 'gizli' && <div className="kucuk">Dönüş: {gunYaz(gizliSon[t.id])}</div>}
          </div>
          {t.kilitli ? <span className="rozet gri">prömiyer</span> : d === 'yayinda' ? (
            <div className="sarki-dugme">
              <button className="mini" onClick={() => gizleAc(t.id)}>Gizle</button>
              <button className="mini" onClick={() => cikar(t.id)}>Çıkar</button>
            </div>
          ) : (
            <div className="sarki-dugme">
              {d === 'gizli' && <button className="mini" onClick={() => gizleAc(t.id)}>Tarih</button>}
              <button className="mini ekle" onClick={() => ekle(t.id)}>Ekle</button>
            </div>
          )}
        </div>
        {acik === t.id && (
          <div className="gizle-tarih">
            <span className="kucuk">Şu tarihte geri gelsin:</span>
            <input type="date" className="giris" value={tarih} min={gunSonra(bugun, 1)} max={gunSonra(bugun, 365)} onChange={(e) => setTarih(e.target.value)} />
            <button className="mini" onClick={() => gizle(t.id)}>Tamam</button>
          </div>
        )}
      </li>
    );
  };

  const disarida = veri.sarkilar.filter((t) => durum(t.id) !== 'yayinda');
  return (
    <div className="kartlar">
      <section className="kart">
        <div className="durum-satir">{yayinda.length} şarkı yayında</div>
        <div className="kucuk">
          Gizlenen şarkı seçtiğin tarihte kendiliğinden geri gelir, çıkarılan sen ekleyene kadar çalmaz.
          Kaydettikten 2 dakika sonra herkeste başlar; çalan şarkı sonuna kadar çalar.
        </div>
        {veri.bekliyor && !degisti && <div className="kucuk">Son değişikliğin başlama saati: {saat(Date.parse(veri.bekliyor))}</div>}
        <input className="giris" placeholder="Şarkı ya da sanatçı ara" value={ara} onChange={(e) => setAra(e.target.value)} />
      </section>

      {disarida.length > 0 && (
        <section className="kart">
          <b className="bolum">Yayında olmayanlar</b>
          <ul className="sarkilar">{disarida.filter(uyan).map(satir)}</ul>
        </section>
      )}

      <section className="kart">
        <b className="bolum">Yayında</b>
        <ul className="sarkilar">{yayinda.filter(uyan).map(satir)}</ul>
        {q && !yayinda.some(uyan) && <div className="kucuk">Bulunamadı.</div>}
      </section>

      <div className="uyari bilgi">
        Listede olmayan yeni bir şarkı hâlâ bilgisayardan eklenir: dosyayı <code>malzeme/sarkilar</code>'a koy,
        <code>1_hazirla</code>, <code>2_analiz</code>, <code>5_liste</code>, <code>6_yukle</code> çalıştır ve siteyi dağıt. Sonra burada görünür.
      </div>

      <div className="kaydet-cubuk">
        {bilgi && <span className="kucuk">{bilgi}</span>}
        <button className="btn kirmizi" disabled={!degisti || mesgul} onClick={kaydet}>{mesgul ? 'Kaydediliyor…' : 'Kaydet'}</button>
      </div>
    </div>
  );
}

function Giris({ onGiris }) {
  const [mod, setMod] = useState(passkeyVar() ? 'parmak' : 'sifre'); // parmak | kayit | sifre
  const kayitModu = mod === 'kayit';
  const setKayitModu = (v) => setMod(v ? 'kayit' : 'parmak');
  const [kAd, setKAd] = useState('');
  const [sifre, setSifre] = useState('');
  const [kod, setKod] = useState('');
  const [ad, setAd] = useState('');
  const [hata, setHata] = useState('');
  const [mesgul, setMesgul] = useState(false);

  async function gir() {
    setHata(''); setMesgul(true);
    try { await parmakIziyleGir(); onGiris(); } catch (e) {
      if (e.data && e.data.kayitYok) setKayitModu(true);
      setHata(e.name === 'NotAllowedError' ? 'İptal edildi ya da süre doldu.' : e.message);
    }
    setMesgul(false);
  }
  async function kaydet() {
    setHata(''); setMesgul(true);
    try { await cihazKaydet(kod, ad); onGiris(); } catch (e) {
      setHata(e.name === 'NotAllowedError' ? 'İptal edildi ya da süre doldu.' : e.name === 'InvalidStateError' ? 'Bu cihaz zaten kayıtlı, parmak iziyle gir.' : e.message);
    }
    setMesgul(false);
  }

  async function sifreGir(e) {
    e.preventDefault();
    setHata(''); setMesgul(true);
    try { await sifreIleGir(kAd, sifre); onGiris(); } catch (err) { setHata(err.message); setSifre(''); }
    setMesgul(false);
  }

  return (
    <div className="tek">
      <div className="logo buyuk-logo">TUZAK<span>.</span>PANEL</div>
      {mod === 'sifre' ? (
        <form className="kayit" onSubmit={sifreGir}>
          <input className="giris" name="username" autoComplete="username" placeholder="Ad" value={kAd} onChange={(e) => setKAd(e.target.value)} autoCapitalize="none" />
          <input className="giris" name="password" type="password" autoComplete="current-password" placeholder="Şifre" value={sifre} onChange={(e) => setSifre(e.target.value)} />
          <button className="btn kirmizi genis" type="submit" disabled={mesgul || !kAd || !sifre}>Giriş yap</button>
          {hata && <div className="uyari">{hata}</div>}
          {passkeyVar() && <button type="button" className="link" onClick={() => { setMod('parmak'); setHata(''); }}>← Parmak izi / Face ID ile gir</button>}
        </form>
      ) : !kayitModu ? (
        <>
          <button className="btn kirmizi genis" disabled={mesgul} onClick={gir}>
            <span className="parmak" aria-hidden="true">◉</span> Parmak izi / Face ID ile gir
          </button>
          {hata && <div className="uyari">{hata}</div>}
          <button className="link" onClick={() => { setMod('sifre'); setHata(''); }}>Şifreyle gir</button>
          <button className="link" onClick={() => { setKayitModu(true); setHata(''); }}>Yeni cihaz kaydet</button>
        </>
      ) : (
        <div className="kayit">
          <p className="kucuk">Bilgisayarda <code>python tools\panel_kodu.py</code> çalıştır, çıkan kodu yaz.</p>
          <input className="giris kod" placeholder="Kayıt kodu" value={kod} maxLength={12} autoCapitalize="characters" autoComplete="one-time-code" onChange={(e) => setKod(e.target.value)} />
          <input className="giris" placeholder="Cihaz adı (ör. Telefonum)" value={ad} maxLength={40} onChange={(e) => setAd(e.target.value)} />
          <button className="btn kirmizi genis" disabled={mesgul || kod.replace(/\s/g, '').length < 8} onClick={kaydet}>Kaydet ve parmak izini okut</button>
          {hata && <div className="uyari">{hata}</div>}
          <button className="link" onClick={() => { setKayitModu(false); setHata(''); }}>← Girişe dön</button>
        </div>
      )}
    </div>
  );
}

function Acilis() {
  // Logo ortadan ikiye bölünür: üst yarı yukarı, alt yarı aşağı (perde açılır)
  return (
    <div className="acilis" aria-hidden="true">
      <div className="yari ust"><img src="/icons/logo.png" alt="" /></div>
      <div className="yari alt"><img src="/icons/logo.png" alt="" /></div>
      <div className="catlak" />
    </div>
  );
}

function Yonetim({ onHata, onDegisti, kilitli }) {
  const [liste, setListe] = useState(null);
  const [benId, setBenId] = useState('');
  const [gecmis, setGecmis] = useState(null);
  const [hata, setHata] = useState('');
  const [mesgul, setMesgul] = useState(false);
  const yukle = useCallback(() => {
    api.cihazlar().then((x) => { setListe(x.cihazlar); setBenId(x.ben); })
      .catch((e) => { if (e instanceof OturumHatasi) onHata(e); else setHata(e.message); });
    api.gecmis().then((x) => setGecmis(x.gecmis)).catch(() => {});
  }, [onHata]);
  useEffect(() => { yukle(); }, [yukle]);
  const tarih = (s) => (s ? new Date(s).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Istanbul' }) : '—');

  async function kilitDegis() {
    const yeni = !kilitli;
    if (!confirm(yeni ? 'Panel kilitlensin mi? Yardımcılar anında hiçbir şey yapamaz.' : 'Kilit kaldırılsın mı?')) return;
    setMesgul(true);
    try { await api.kilit(yeni); onDegisti(); } catch (e) { alert(e.message); }
    setMesgul(false);
  }
  async function geriAl(g) {
    if (!confirm(`Geri alınsın mı?\n\n${g.ozet} (${g.kim})\n\n${g.baslik} bu değişiklikten önceki hâline döner.`)) return;
    try { await api.geriAl(g.key); yukle(); alert('Geri alındı. Sitede ~1 dakika içinde görünür.'); } catch (e) { alert(e.message); }
  }
  async function sil(c) {
    if (!confirm(`"${c.ad}" silinsin mi? O cihazla bir daha giriş yapılamaz.`)) return;
    try { await api.cihazSil(c.id); yukle(); } catch (e) { alert(e.message); }
  }
  async function cikis() {
    await api.cikis().catch(() => {});
    onHata(new OturumHatasi());
  }
  return (
    <div className="kartlar">
      {hata && <div className="uyari">{hata}</div>}

      <section className={`kart ${kilitli ? 'bakim acik' : ''}`}>
        <div className="etiket">Acil durum</div>
        <div className="durum-satir"><span className={`nokta ${kilitli ? 'kirmizi' : 'yesil'}`} />{kilitli ? 'KİLİTLİ' : 'AÇIK'}</div>
        <div className="kucuk">Kilitliyken yardımcı cihazlar hiçbir şey yapamaz; sen her şeyi yapmaya devam edersin. Yanlış bir değişikliği aşağıdaki geçmişten geri alabilirsin.</div>
        <button className={`btn ${kilitli ? '' : 'kirmizi'}`} disabled={mesgul} onClick={kilitDegis}>{kilitli ? 'Kilidi kaldır' : 'Paneli kilitle'}</button>
      </section>

      <section className="kart">
        <div className="etiket">Son değişiklikler</div>
        {!gecmis ? <div className="kucuk">Yükleniyor…</div> : !gecmis.length ? <div className="kucuk">Henüz değişiklik yok.</div> : (
          <ul className="gecmis">
            {gecmis.map((g) => (
              <li key={g.key}>
                <div>
                  <b>{g.ozet}</b>
                  <div className="kucuk">{tarih(g.zaman)} · {g.kim}{g.rol === 'yardimci' ? ' (yardımcı)' : ''}</div>
                </div>
                <button className="mini" onClick={() => geriAl(g)}>Geri al</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="etiket" style={{ marginTop: 8 }}>Cihazlar</div>
      {(liste || []).map((c) => (
        <section className="kart" key={c.id}>
          <div className="kisi-ust">
            <div style={{ flex: 1 }}>
              <b>{c.ad}</b>
              <span className={`rozet ${c.rol === 'sahip' ? '' : 'gri'}`}>{c.rol === 'sahip' ? 'sahip' : 'yardımcı'}</span>
              <span className="rozet gri">{c.tur === 'sifre' ? 'şifre' : 'passkey'}</span>
              {c.id === benId && <span className="rozet gri">bu cihaz</span>}
              <div className="kucuk">Eklendi: {tarih(c.eklendi)}</div>
              <div className="kucuk">Son giriş: {tarih(c.sonGiris)}</div>
            </div>
            <div className="ikonlar"><button onClick={() => sil(c)} aria-label="Sil">✕</button></div>
          </div>
        </section>
      ))}
      <div className="uyari bilgi">
        Kendi yeni cihazın için: <code>python tools\panel_kodu.py</code><br />
        Ekipten birine: <code>python tools\panel_kodu.py yardimci</code><br />
        Şifreyle giriş: <code>python tools\panel_sifre.py ad</code> (yardımcıya: <code>… ad yardimci</code>)<br />
        O cihazda paneli açıp &quot;Yeni cihaz kaydet&quot;e basacak. Telefonunu kaybedersen önce yenisini ekle, sonra eskisini sil.
      </div>
      <button className="btn hayalet" onClick={cikis}>Çıkış yap</button>
    </div>
  );
}

function BildirimSekme({ onHata, sahip }) {
  const [d, setD] = useState(null);
  const [baslik, setBaslik] = useState('');
  const [mesaj, setMesaj] = useState('');
  const [bilgi, setBilgi] = useState('');
  const [mesgul, setMesgul] = useState(false);
  const yukle = useCallback(() => api.bildirim().then(setD).catch((e) => { if (e instanceof OturumHatasi || e instanceof KilitHatasi) onHata(e); else setBilgi(e.message); }), [onHata]);
  useEffect(() => { yukle(); const id = setInterval(yukle, 15000); return () => clearInterval(id); }, [yukle]);
  const saat = (ms) => new Date(ms).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Istanbul' });

  async function buCihaz() {
    setBilgi(''); setMesgul(true);
    try { await buCihazaBildirim(d.anahtar); await yukle(); setBilgi('Bu cihaz kaydedildi ✓ Şimdi test gönderebilirsin.'); } catch (e) { setBilgi(e.message); }
    setMesgul(false);
  }
  async function gonder(test) {
    if (!baslik.trim()) { setBilgi('Başlık yaz.'); return; }
    if (!test && !confirm(`${d.site} kişiye gönderilsin mi?\n\n${baslik}\n${mesaj}`)) return;
    setMesgul(true); setBilgi('');
    try {
      await api.bildirimGonder(baslik, mesaj, test);
      setBilgi(test ? 'Test gönderildi, birkaç saniye içinde bu cihaza gelir.' : 'Gönderim başladı ✓');
      if (!test) { setBaslik(''); setMesaj(''); }
      setTimeout(yukle, 3000);
    } catch (e) { setBilgi(e.message); }
    setMesgul(false);
  }

  if (!d) return <div className="kart">{bilgi || 'Yükleniyor…'}</div>;
  return (
    <div className="kartlar">
      {!d.hazir && <div className="uyari">Bildirim anahtarı henüz kurulmamış (Worker'da VAPID_JWK).</div>}
      <section className="kart dinleyici">
        <div className="etiket">Bildirim açan dinleyici</div>
        <div className="buyuk">{d.site}</div>
        <div className="not">Prömiyerden 10 dk önce ve başladığında otomatik bildirim gider.</div>
        {d.son && <div className="kucuk">Son gönderim: “{d.son.baslik}” → {d.son.gonderilen} kişi ({saat(d.son.bitti)}){d.son.tag === 'admin' ? ' · test' : ''}</div>}
      </section>

      <section className="kart">
        <div className="etiket">Mesaj</div>
        <input className="giris" placeholder="Başlık (ör. Bu akşam 21:00'de sürpriz var 👀)" maxLength={60} value={baslik} onChange={(e) => setBaslik(e.target.value)} />
        <input className="giris" placeholder="Açıklama (isteğe bağlı)" maxLength={180} value={mesaj} onChange={(e) => setMesaj(e.target.value)} />
        <div className="kisi-ust">
          <button className="btn hayalet" style={{ flex: 1 }} disabled={mesgul || !d.admin} onClick={() => gonder(true)}>Bu cihaza test</button>
          {sahip && <button className="btn kirmizi" style={{ flex: 1 }} disabled={mesgul || !d.site} onClick={() => gonder(false)}>Herkese gönder</button>}
        </div>
        {!d.admin && <button className="link" onClick={buCihaz} disabled={mesgul}>Test için önce bu cihazı kaydet</button>}
        {d.admin > 0 && <button className="link" onClick={buCihaz} disabled={mesgul}>Bu cihazı tekrar kaydet</button>}
        {bilgi && <div className="kucuk">{bilgi}</div>}
        {!sahip && <div className="not">Herkese bildirim göndermeyi sadece sahip yapabilir.</div>}
      </section>
    </div>
  );
}

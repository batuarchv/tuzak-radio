const DAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];

function when(iso) {
  const d = new Date(iso);
  const tr = new Date(d.getTime() + (180 + d.getTimezoneOffset()) * 60000); // Türkiye saati
  const hh = String(tr.getHours()).padStart(2, '0');
  const mm = String(tr.getMinutes()).padStart(2, '0');
  return `${DAYS[tr.getDay()]} ${hh}:${mm}`;
}

export default function Premiere({ prem }) {
  const s = Math.floor(prem.msLeft / 1000);
  const parts = [
    { v: Math.floor(s / 86400), l: 'GÜN' },
    { v: Math.floor((s % 86400) / 3600), l: 'SAAT' },
    { v: Math.floor((s % 3600) / 60), l: 'DAKİKA' },
    { v: s % 60, l: 'SANİYE' },
  ];
  const title = prem.track ? prem.track.title : 'Yeni şarkı';
  const artist = prem.track ? prem.track.artist : '';

  return (
    <section id="premiyer" className="premiere">
      <div className="premiere-text">
        <div className="eyebrow light">PRÖMİYER</div>
        {prem.phase === 'countdown' && <h2>Spotify'dan 10 dakika önce, ilk burada.</h2>}
        {prem.phase === 'live' && <h2>Şu an ilk kez Tuzak'ta. Başka hiçbir yerde yok.</h2>}
        {prem.phase === 'out' && <h2>Artık her yerde. Ama ilk Tuzak'ta çaldı.</h2>}
        <p>{title} · {artist} · {when(prem.at)}</p>
      </div>
      {prem.phase === 'countdown' && (
        <div className="countdown" role="timer" aria-label="Prömiyere kalan süre">
          {parts.map((p) => (
            <div className="cd-box" key={p.l}>
              <div className="cd-v">{String(p.v).padStart(2, '0')}</div>
              <div className="cd-l">{p.l}</div>
            </div>
          ))}
        </div>
      )}
      {prem.phase === 'out' && prem.spotifyUrl && (
        <a className="spotify-btn light" href={prem.spotifyUrl} target="_blank" rel="noreferrer">ŞİMDİ SPOTIFY'DA</a>
      )}
    </section>
  );
}

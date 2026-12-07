// Tüm Tuzak: ekipteki herkes ve linkleri.
// Liste site.json'daki "crew" dizisinden gelir (panelden düzenlenir). Her kişi:
// { name, rol?, spotify?, instagram? }
// Şu an çalan şarkıda adı geçen kişi öne çıkar.

const sade = (s) => (s || '').toLocaleLowerCase('tr').replace(/[.\s]+$/g, '').trim();

function calanlar(sanatci) {
  return new Set((sanatci || '').split(/,|&| x | ft\.? | feat\.? /i).map(sade).filter(Boolean));
}

function SpotifyIkon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
      <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm4.6 14.4a.6.6 0 0 1-.9.2c-2.4-1.5-5.4-1.8-9-1a.6.6 0 1 1-.3-1.2c3.9-.9 7.2-.5 9.9 1.1.3.2.4.6.3.9zm1.2-2.7a.8.8 0 0 1-1.1.3c-2.8-1.7-7-2.2-10.2-1.2a.8.8 0 1 1-.5-1.5c3.7-1.1 8.4-.6 11.5 1.3.4.2.5.7.3 1.1zm.1-2.8C14.6 9 9.2 8.8 6.1 9.7a1 1 0 1 1-.6-1.8c3.6-1.1 9.5-.9 13.3 1.3a1 1 0 0 1-.9 1.7z" />
    </svg>
  );
}

function InstagramIkon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

export default function Tuzak({ kisiler, sanatci }) {
  if (!kisiler.length) return null;
  const simdi = calanlar(sanatci);
  return (
    <section id="tuzak" className="tuzak">
      <h2 className="bolum">Tuzak</h2>
      <ul className="tuzak-liste">
        {kisiler.map((k) => {
          const caliyor = simdi.has(sade(k.name));
          return (
            <li className={`kisi ${caliyor ? 'caliyor' : ''}`} key={k.name}>
              <span className="kisi-ad">{k.name}</span>
              {caliyor && <span className="kisi-simdi">Şu an çalıyor</span>}
              {k.rol && <span className="kisi-rol">{k.rol}</span>}
              <span className="kisi-linkler">
                {k.spotify && (
                  <a href={k.spotify} target="_blank" rel="noreferrer" aria-label={`${k.name} Spotify`}><SpotifyIkon /></a>
                )}
                {k.instagram && (
                  <a href={k.instagram} target="_blank" rel="noreferrer" aria-label={`${k.name} Instagram`}><InstagramIkon /></a>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// Tüm Tuzak: ekipteki herkes, kim olduğu ve linkleri.
// Liste site.json'daki "crew" dizisinden gelir (panelden düzenlenir). Her kişi:
// { name, rol?, spotify?, instagram? }
export default function Tuzak({ kisiler }) {
  if (!kisiler.length) return null;
  return (
    <section id="tuzak" className="tuzak">
      <h2 className="bolum">Tuzak</h2>
      <ol className="tuzak-liste">
        {kisiler.map((k, i) => (
          <li className="kisi" key={k.name}>
            <span className="kisi-no">{String(i + 1).padStart(2, '0')}</span>
            <span className="kisi-ad">{k.name}</span>
            {k.rol && <span className="kisi-rol">{k.rol}</span>}
            <span className="kisi-linkler">
              {k.spotify && <a href={k.spotify} target="_blank" rel="noreferrer">Spotify</a>}
              {k.instagram && <a href={k.instagram} target="_blank" rel="noreferrer">Instagram</a>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

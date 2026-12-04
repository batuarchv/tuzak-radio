// Crew kartları: isim + Spotify ve Instagram linkleri (bilgiler web/public/data/site.json'da)
export default function Crew({ crew, tagline }) {
  return (
    <section id="crew" className="crew">
      <div className="crew-head">
        <h2>Crew</h2>
        <span>{tagline || 'Tam 35 · Bizi dinlicen'}</span>
      </div>
      <div className="crew-grid">
        {crew.map((m) => (
          <div className="crew-card" key={m.name}>
            <div className="crew-name">{m.name}</div>
            <div className="crew-links">
              {m.spotify && (
                <a className="crew-link" href={m.spotify} target="_blank" rel="noreferrer">Spotify</a>
              )}
              {m.instagram && (
                <a className="crew-link" href={m.instagram} target="_blank" rel="noreferrer">Instagram</a>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

import { useMemo } from 'react';
import { itemsInWindow, upcomingTracks } from '../lib/schedule.js';
import { resolveMedia } from '../lib/engine.js';
import { MEDIA_BASE } from '../lib/config.js';

// Akış: az önce çalanlar ve sıradakiler. Yayın planı her cihazda aynı hesaplandığı için
// buradaki saatler herkes için aynıdır.

function saat(ms) {
  return new Date(ms).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

function Satir({ it, etiket }) {
  const tr = it.track;
  const kapak = tr.cover ? resolveMedia(MEDIA_BASE, tr.cover) : null;
  return (
    <li className="akis-satir">
      {kapak ? <img src={kapak} alt="" className="akis-kapak" loading="lazy" /> : <span className="akis-kapak" />}
      <span className="akis-yazi">
        <strong>{tr.title}</strong>
        <span>{tr.artist}</span>
      </span>
      <time className="akis-saat">{etiket || saat(it.start)}</time>
    </li>
  );
}

export default function Akis({ playlist, np, t }) {
  const anahtar = np ? np.start : 0;
  // Liste sadece şarkı değişince yeniden hesaplanır
  const { once, sonra } = useMemo(() => {
    const simdi = np ? np.start : t;
    const gecmis = itemsInWindow(playlist, simdi - 3 * 3600000, simdi)
      .filter((it) => it.kind === 'track' && it.start < simdi && (!np || it.track.id !== np.track.id))
      .slice(-3)
      .reverse();
    return { once: gecmis, sonra: upcomingTracks(playlist, simdi + 1, 3) };
  }, [playlist, anahtar]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!sonra.length && !once.length) return null;
  return (
    <section id="akis" className="akis">
      {sonra.length > 0 && (
        <div className="akis-blok">
          <h2 className="bolum">Sıradaki</h2>
          <ol className="akis-liste">
            {sonra.map((it, i) => <Satir key={it.start} it={it} etiket={i === 0 ? 'Sonra' : null} />)}
          </ol>
        </div>
      )}
      {once.length > 0 && (
        <div className="akis-blok">
          <h2 className="bolum">Az önce</h2>
          <ol className="akis-liste">
            {once.map((it) => <Satir key={it.start} it={it} />)}
          </ol>
        </div>
      )}
    </section>
  );
}

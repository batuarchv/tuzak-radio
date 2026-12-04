import { useEffect, useState } from 'react';
import { kartCiz, BICIMLER } from '../lib/kart.js';

// "Paylaş" penceresi: çalan şarkının kartını çizer, telefonun paylaşım menüsüyle Instagram'a gönderir.
export default function ShareCard({ track, kapakUrl, canli, onClose }) {
  const [bicim, setBicim] = useState('hikaye');
  const [blob, setBlob] = useState(null);
  const [url, setUrl] = useState(null);
  const [hata, setHata] = useState('');

  useEffect(() => {
    let iptal = false;
    setBlob(null);
    kartCiz(track, { bicim, kapakUrl, canli })
      .then((b) => { if (!iptal) setBlob(b); })
      .catch(() => { if (!iptal) setHata('Kart çizilemedi.'); });
    return () => { iptal = true; };
  }, [track, bicim, kapakUrl, canli]);

  useEffect(() => {
    if (!blob) return undefined;
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);

  const dosyaAdi = `tuzak-${(track.id || 'sarki').replace(/[^\w-]/g, '')}-${bicim}.png`;
  const dosya = blob ? new File([blob], dosyaAdi, { type: 'image/png' }) : null;
  const paylasabilir = !!(dosya && navigator.canShare && navigator.canShare({ files: [dosya] }));

  async function paylas() {
    try {
      // Sadece görsel: Instagram yanında yazı gelince bazen hikâyeyi açmıyor
      await navigator.share({ files: [dosya] });
    } catch (e) {
      if (e && e.name !== 'AbortError') setHata('Paylaşılamadı, görseli indirip paylaş.');
    }
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet kart-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Şarkıyı paylaş">
        <div className="kart-ust">
          <h3>Paylaş</h3>
          <button type="button" className="kart-kapat" onClick={onClose} aria-label="Kapat">✕</button>
        </div>
        <div className="kart-secim">
          {Object.entries(BICIMLER).map(([k, v]) => (
            <button type="button" key={k} className={bicim === k ? 'on' : ''} onClick={() => setBicim(k)}>
              {v.ad} <small>{k === 'hikaye' ? '9:16' : '3:4'}</small>
            </button>
          ))}
        </div>
        <div className={`kart-onizleme ${bicim}`}>
          {url && blob ? <img src={url} alt="Paylaşım kartı" /> : <span>Kart hazırlanıyor…</span>}
        </div>
        {hata && <div className="kart-hata">{hata}</div>}
        <div className="kart-dugmeler">
          {paylasabilir && <button type="button" className="kart-btn ana" onClick={paylas}>Instagram'da paylaş</button>}
          {url && <a className={`kart-btn ${paylasabilir ? '' : 'ana'}`} href={url} download={dosyaAdi}>İndir</a>}
        </div>
        {paylasabilir && <div className="kart-not">Açılan menüden Instagram → Hikâye ya da Gönderi'yi seç.</div>}
      </div>
    </div>
  );
}

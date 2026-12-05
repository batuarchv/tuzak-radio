import { useEffect, useState } from 'react';
import { bildirimDurumu, bildirimAc, bildirimKapat } from '../lib/bildirim.js';

// "Prömiyerlerden haber al": prömiyerden 10 dk önce ve başladığında telefona bildirim
export default function Bildirim() {
  const [durum, setDurum] = useState(null);
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState('');
  const [iosSheet, setIosSheet] = useState(false);

  useEffect(() => { bildirimDurumu().then(setDurum).catch(() => setDurum('yok')); }, []);
  if (!durum || durum === 'yok') return null;

  async function tikla() {
    if (durum === 'ios-kur') { setIosSheet(true); return; }
    setHata(''); setMesgul(true);
    try { setDurum(durum === 'acik' ? await bildirimKapat() : await bildirimAc()); } catch (e) { setHata(e.message); }
    setMesgul(false);
  }

  const acik = durum === 'acik';
  return (
    <section className={`bildirim ${acik ? 'acik' : ''}`}>
      <div className="bildirim-metin">
        <strong>{acik ? '🔔 Prömiyer bildirimleri açık' : '🔔 Prömiyerlerden haber al'}</strong>
        <span>
          {durum === 'reddedildi' ? 'Bildirim izni kapalı. Tarayıcı ayarlarından tuzakradio.com için izin ver.'
            : acik ? 'Yeni şarkı Tuzak\'a düşmeden 10 dakika önce telefonuna gelir.'
              : 'Yeni şarkılar Spotify\'dan önce burada. 10 dakika kala haber verelim.'}
        </span>
        {hata && <span className="bildirim-hata">{hata}</span>}
      </div>
      {durum !== 'reddedildi' && (
        <button type="button" className={`bildirim-btn ${acik ? 'kapat' : ''}`} disabled={mesgul} onClick={tikla}>
          {mesgul ? '…' : acik ? 'Kapat' : 'Haber ver'}
        </button>
      )}
      {iosSheet && (
        <div className="sheet-backdrop" onClick={() => setIosSheet(false)} role="presentation">
          <div className="sheet" role="dialog" aria-label="iPhone'da bildirim" onClick={(e) => e.stopPropagation()}>
            <h3>iPhone'da bildirim</h3>
            <p>iPhone sadece ana ekrana eklenmiş uygulamalara bildirim gönderebiliyor:</p>
            <ol>
              <li>Safari'de alttaki <strong>Paylaş</strong> butonuna bas</li>
              <li><strong>Ana Ekrana Ekle</strong>'yi seç, sonra <strong>Ekle</strong></li>
              <li>Ana ekrandaki <strong>Tuzak</strong> ikonundan aç ve burada <strong>Haber ver</strong>'e bas</li>
            </ol>
            <button type="button" className="install-btn" onClick={() => setIosSheet(false)}>TAMAM</button>
          </div>
        </div>
      )}
    </section>
  );
}

import { useMemo } from 'react';
import Logo from './Logo.jsx';

// Konser kaydı girişi: beyaz zeminde logo. Sonra ekran ortadan yatay ikiye ayrılır,
// üst yarı yukarı, alt yarı aşağı kayar ve altından konser klibi çıkar.
// Zamanı yayın planından gelir; ortadan katılan biri de animasyonun aynı anını görür
// (CSS animasyonları ilk görüldüğü an geçmiş süre kadar ileri sarılır: --e değişkeni).

export const LIVE_INTRO_MS = 3000;

function GirisLogo() {
  return <div className="li-logo"><Logo title="" /></div>;
}

export default function LiveIntro({ item, t }) {
  const start = item ? item.start : 0;
  // --e sadece ilk görüldüğü an hesaplanır; her yenilemede değişirse animasyon zıplar
  const firstElapsed = useMemo(() => (item ? t - item.start : 0), [start]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!item || !item.liveIntro) return null;
  const elapsed = t - item.start;
  if (elapsed < 0 || elapsed > LIVE_INTRO_MS) return null;
  return (
    <div
      key={item.start}
      className="live-intro"
      style={{ '--e': `${(Math.max(0, firstElapsed) / 1000).toFixed(2)}s` }}
      role="status"
      aria-label="Tuzak Radio canlı kayıt"
    >
      {/* İki yarı aynı logoyu taşır; biri üst yarıyı, diğeri alt yarıyı gösterir */}
      <div className="li-half li-top"><GirisLogo /></div>
      <div className="li-half li-bottom"><GirisLogo /></div>
    </div>
  );
}

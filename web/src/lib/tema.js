// Açık / koyu tema. Varsayılan: telefonun (sistemin) teması, değiştikçe izlenir.
// Kullanıcı düğmeye basarsa seçimi saklanır ve sistem teması artık izlenmez.
// İlk boyama index.html'deki küçük betikle yapılır; burası sonrasını yönetir.
import { useEffect, useState } from 'react';

const ANAHTAR = 'tuzak-tema';
const RENK = { acik: '#ffffff', koyu: '#0c0c0c' };
const sistem = () => (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'koyu' : 'acik');

function secili() {
  try {
    const t = localStorage.getItem(ANAHTAR);
    return t === 'acik' || t === 'koyu' ? t : null;
  } catch { return null; }
}

function uygula(t) {
  document.documentElement.dataset.tema = t;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', RENK[t]);
}

export function useTema() {
  const [tema, setTema] = useState(() => document.documentElement.dataset.tema || secili() || sistem());

  useEffect(() => { uygula(tema); }, [tema]);

  // Kullanıcı seçim yapmadıysa sistem temasını izle.
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return undefined;
    const degisti = () => { if (!secili()) setTema(mq.matches ? 'koyu' : 'acik'); };
    mq.addEventListener?.('change', degisti);
    return () => mq.removeEventListener?.('change', degisti);
  }, []);

  const degistir = () => {
    const yeni = tema === 'koyu' ? 'acik' : 'koyu';
    // Sistemle aynıysa seçimi silmek, sonraki sistem değişikliklerini yeniden izlemeyi sağlar.
    try { if (yeni === sistem()) localStorage.removeItem(ANAHTAR); else localStorage.setItem(ANAHTAR, yeni); } catch { /* yok say */ }
    setTema(yeni);
  };

  return [tema, degistir];
}

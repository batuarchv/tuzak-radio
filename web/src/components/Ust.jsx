import { useEffect, useState } from 'react';
import Logo from './Logo.jsx';
import { useTema } from '../lib/tema.js';

// Üst çubuk: logo + bölümler. Telefonda menü düğmesi tam ekran bir liste açar.
export default function Ust({ linkler }) {
  const [acik, setAcik] = useState(false);
  const [tema, temaDegistir] = useTema();

  useEffect(() => {
    if (!acik) return undefined;
    const esc = (e) => { if (e.key === 'Escape') setAcik(false); };
    document.documentElement.classList.add('menu-acik');
    window.addEventListener('keydown', esc);
    return () => { document.documentElement.classList.remove('menu-acik'); window.removeEventListener('keydown', esc); };
  }, [acik]);

  return (
    <header className="ust">
      <a href="#yayin" className="logo" aria-label="Tuzak Radio" onClick={() => setAcik(false)}><Logo /></a>
      <span className="canli"><i aria-hidden="true" />Canlı</span>
      <nav className="ust-nav" aria-label="Bölümler">
        {linkler.map((l) => <a key={l.href} href={l.href}>{l.ad}</a>)}
      </nav>
      <button
        type="button" className="tema-btn" onClick={temaDegistir}
        aria-label={tema === 'koyu' ? 'Açık temaya geç' : 'Koyu temaya geç'} title={tema === 'koyu' ? 'Açık tema' : 'Koyu tema'}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" />
        </svg>
      </button>
      <button
        type="button" className={`menu-btn ${acik ? 'acik' : ''}`} onClick={() => setAcik(!acik)}
        aria-expanded={acik} aria-controls="menu" aria-label={acik ? 'Menüyü kapat' : 'Menü'}
      >
        <span /><span />
      </button>
      <div id="menu" className={`menu ${acik ? 'acik' : ''}`} aria-hidden={!acik}>
        <nav aria-label="Menü">
          {linkler.map((l, i) => (
            <a key={l.href} href={l.href} tabIndex={acik ? 0 : -1} onClick={() => setAcik(false)} style={{ '--i': i }}>{l.ad}</a>
          ))}
        </nav>
      </div>
    </header>
  );
}

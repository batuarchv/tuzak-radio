import { useEffect, useState } from 'react';
import { isIOS } from '../lib/engine.js';

// "Uygulamayı yükle": Android/Chrome'da tek dokunuşla yükler, iPhone'da nasıl ekleneceğini gösterir.
// Yüklenince telefonda uygulamalar arasında tuzak ikonu çıkar, tarayıcı çubuğu olmadan açılır.

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function dismissed() {
  try { return localStorage.getItem('tuzak-yukle-kapat') === '1'; } catch { return false; }
}

export default function InstallPrompt() {
  const [deferred, setDeferred] = useState(null);
  const [showIOS, setShowIOS] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [hidden, setHidden] = useState(isStandalone() || dismissed());

  useEffect(() => {
    const onPrompt = (e) => {
      e.preventDefault();
      setDeferred(e);
    };
    const onInstalled = () => setHidden(true);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    if (isIOS() && !isStandalone()) setShowIOS(true);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (hidden || (!deferred && !showIOS)) return null;

  async function install() {
    if (deferred) {
      deferred.prompt();
      const { outcome } = await deferred.userChoice;
      if (outcome === 'accepted') setHidden(true);
      setDeferred(null);
    } else {
      setSheet(true);
    }
  }

  function close() {
    setHidden(true);
    try { localStorage.setItem('tuzak-yukle-kapat', '1'); } catch { /* yok say */ }
  }

  return (
    <>
      <div className="install-bar">
        <img src="/icons/icon-192.png" alt="" className="install-icon" />
        <div className="install-text">
          <strong>Tuzak Radio'yu telefonuna yükle</strong>
          <span>Ana ekranda ikon, tek dokunuşla canlı yayın</span>
        </div>
        <button type="button" className="install-btn" onClick={install}>YÜKLE</button>
        <button type="button" className="install-close" onClick={close} aria-label="Kapat">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      {sheet && (
        <div className="sheet-backdrop" onClick={() => setSheet(false)} role="presentation">
          <div className="sheet" role="dialog" aria-label="Ana ekrana ekle" onClick={(e) => e.stopPropagation()}>
            <h3>Ana ekrana ekle</h3>
            <ol>
              <li>
                Alttaki <strong>Paylaş</strong> butonuna bas{' '}
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4M5 12v8h14v-8" /></svg>
              </li>
              <li>Aşağı kaydır, <strong>Ana Ekrana Ekle</strong>'yi seç</li>
              <li>Sağ üstten <strong>Ekle</strong>'ye bas</li>
            </ol>
            <p>Safari'de açtığından emin ol. Tuzak ikonu uygulamaların arasına gelir.</p>
            <button type="button" className="install-btn" onClick={() => setSheet(false)}>TAMAM</button>
          </div>
        </div>
      )}
    </>
  );
}

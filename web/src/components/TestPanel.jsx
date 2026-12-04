import { useEffect, useState } from 'react';
import * as diag from '../lib/diag.js';
import { clockInfo } from '../lib/clock.js';

const ms = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(Math.round(v))} ms`;
const saat = (t) => (t ? new Date(t).toLocaleTimeString('tr-TR', { hour12: false }) : '—');

function syncLines(sy) {
  const unc = clockInfo.rtt != null ? clockInfo.rtt / 2 : null;
  const total = sy && sy.driftAvg != null && unc != null ? Math.abs(sy.driftAvg) + unc : null;
  return { unc, total };
}

// ?test ile açılan beta test paneli. Sağ altta küçük bir düğme; açınca özet + son olaylar.
export default function TestPanel() {
  const [open, setOpen] = useState(false);
  const [, setN] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const un = diag.subscribe(() => setN((x) => x + 1));
    const id = setInterval(() => setN((x) => x + 1), 1000);
    return () => { un(); clearInterval(id); };
  }, []);

  const s = diag.snapshot();
  const sy = diag.syncNow();
  const { unc, total } = syncLines(sy);
  const durum = !sy ? 'Başlatılmadı' : sy.running ? (sy.drift != null ? 'Canlı' : 'Bağlanıyor') : 'Durdu';
  const seviye = total == null ? '' : total < 50 ? 'iyi' : total < 150 ? 'orta' : 'kotu';
  const extra = [
    `Senkron: yayına göre ${sy && sy.driftAvg != null ? ms(sy.driftAvg) : '—'} · saat belirsizliği ±${unc != null ? Math.round(unc) : '—'} ms · tahmini toplam ${total != null ? Math.round(total) : '—'} ms`,
    `Çıkış gecikmesi telafisi: ${sy ? Math.round(sy.lead) : 0} ms · Son saat eşitlemesi: ${saat(clockInfo.at)} (${clockInfo.method})`,
  ];
  const bad = s.silences + s.interruptions + s.fileErrors;

  async function copy() {
    const text = diag.report(extra);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  if (!open) {
    return (
      <button className={`testpanel-btn ${bad ? 'bad' : ''}`} onClick={() => setOpen(true)}>
        TEST · {diag.fmt(s.listenMs)}{bad ? ` · ${bad}!` : ''}
      </button>
    );
  }
  return (
    <div className="testpanel" role="dialog" aria-label="Test paneli">
      <div className="tp-head">
        <b>Test kaydı</b>
        <button onClick={() => setOpen(false)} aria-label="Kapat">×</button>
      </div>
      <div className={`tp-sync ${seviye}`}>
        <small>Yayın senkronizasyonu</small>
        <strong>{sy && sy.driftAvg != null ? ms(sy.driftAvg) : '—'}</strong>
        <small>Bu cihazın yayın akışından farkı (son 10 sn ortalaması)</small>
      </div>
      <dl>
        <dt>Saat belirsizliği</dt><dd>±{unc != null ? Math.round(unc) : '—'} ms</dd>
        <dt>Tahmini toplam</dt><dd>{total != null ? `${Math.round(total)} ms` : '—'}</dd>
        <dt>Kulaklık telafisi</dt><dd>{sy ? Math.round(sy.lead) : 0} ms</dd>
        <dt>Son eşitleme</dt><dd>{saat(clockInfo.at)} · {clockInfo.method}</dd>
        <dt>Yayın durumu</dt><dd>{durum}</dd>
      </dl>
      <dl>
        <dt>Dinleme</dt><dd>{diag.fmt(s.listenMs)}</dd>
        <dt>Sessiz kaldı</dt><dd>{s.silences} kez · en uzun {diag.fmt(s.longestSilenceMs)}{s.silentNowMs > 2000 ? ' · ŞU AN SESSİZ' : ''}</dd>
        <dt>JS uyudu</dt><dd>{s.sleeps} kez · en uzun {diag.fmt(s.longestSleepMs)}</dd>
        <dt>Kesinti</dt><dd>{s.interruptions} · toparlama {s.recovers}</dd>
        <dt>Dosya hatası</dt><dd>{s.fileErrors}</dd>
        <dt>Senkron atlaması</dt><dd>{s.jumps}</dd>
      </dl>
      <ol className="tp-log">
        {s.events.slice(-12).reverse().map((e, i) => (
          <li key={i}><time>{new Date(e.t).toLocaleTimeString('tr-TR', { hour12: false })}</time> {e.type} <span>{e.detail}</span></li>
        ))}
      </ol>
      <div className="tp-actions">
        <button onClick={copy}>{copied ? 'Kopyalandı' : 'Raporu kopyala'}</button>
        <button onClick={() => { if (confirm('Kayıt sıfırlansın mı?')) diag.reset(); }}>Sıfırla</button>
      </div>
    </div>
  );
}

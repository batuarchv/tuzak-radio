// Paylaşım kartı: çalan şarkının Instagram'a hazır görselini telefonda çizer (sunucu yok).
// Sitenin yeni dili: beyaz zemin, siyah, Owners XWide başlık + Nimbus Sans gövde, kapak üstünde sıvı cam oynatıcı.
// Biçimler: hikâye 1080×1920 (9:16), gönderi 1080×1440 (3:4, Instagram'ın dikey gönderisi).

const INK = '#000000';
const BG = '#ffffff';
const CIZGI = '#e6e6e4';
const SOLUK = 'rgba(0,0,0,0.48)';
const UST = '"owners-xwide", "Arial Black", sans-serif';
const GOVDE = '"nimbus-sans", "Helvetica Neue", Helvetica, Arial, sans-serif';

export const BICIMLER = {
  hikaye: { w: 1080, h: 1920, ad: 'Hikâye' },
  gonderi: { w: 1080, h: 1440, ad: 'Gönderi' },
};

function resimYukle(src, cors) {
  return new Promise((resolve) => {
    const img = new Image();
    if (cors) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function yuvarlak(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Kelimeleri satırlara böl; kelime asla atılmaz, sığmazsa yazı küçülür
function satirla(ctx, text, maxW) {
  const kelimeler = String(text || '').split(/\s+/).filter(Boolean);
  const satirlar = [];
  let cur = '';
  for (const k of kelimeler) {
    if (ctx.measureText(k).width > maxW) return null;
    const dene = cur ? `${cur} ${k}` : k;
    if (ctx.measureText(dene).width <= maxW) cur = dene;
    else { satirlar.push(cur); cur = k; }
  }
  if (cur) satirlar.push(cur);
  return satirlar;
}

function kirp(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
  return `${t}…`;
}

export async function kartCiz(track, { bicim = 'hikaye', kapakUrl, canli = false } = {}) {
  const { w, h } = BICIMLER[bicim];
  const story = bicim === 'hikaye';
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  await Promise.all([
    document.fonts.load(`800 120px ${UST}`, track.title || 'A'),
    document.fonts.load(`400 40px ${GOVDE}`),
    document.fonts.load(`700 40px ${GOVDE}`),
  ]).catch(() => {});

  const [kapak, logo] = await Promise.all([
    kapakUrl ? resimYukle(`${kapakUrl}${kapakUrl.includes('?') ? '&' : '?'}kart=1`, true) : null,
    resimYukle('/logo.svg', false),
  ]);

  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, w, h);
  ctx.textBaseline = 'alphabetic';

  const M = 72; // kenar boşluğu

  // Üst satır: logo + CANLI
  const logoH = story ? 58 : 50;
  const logoY = story ? 88 : 64;
  if (logo) ctx.drawImage(logo, M, logoY, logoH * (1079.27 / 185.71), logoH);
  ctx.font = `700 ${story ? 28 : 24}px ${GOVDE}`;
  const canliYazi = 'CANLI';
  const cw = ctx.measureText(canliYazi).width;
  const cy = logoY + logoH / 2 + (story ? 10 : 8);
  ctx.fillStyle = INK;
  ctx.fillText(canliYazi, w - M - cw, cy);
  ctx.beginPath();
  ctx.arc(w - M - cw - 20, cy - (story ? 10 : 8), story ? 7 : 6, 0, Math.PI * 2);
  ctx.fill();

  // Kapak (kare, köşesiz; sitedeki gibi)
  const kSize = story ? w - 2 * M : 760;
  const kx = (w - kSize) / 2;
  const ky = logoY + logoH + (story ? 72 : 48);
  ctx.fillStyle = '#f3f3f2';
  ctx.fillRect(kx, ky, kSize, kSize);
  if (kapak) {
    const s = Math.min(kapak.width, kapak.height);
    ctx.drawImage(kapak, (kapak.width - s) / 2, (kapak.height - s) / 2, s, s, kx, ky, kSize, kSize);
  }

  // Kapağın üstünde sıvı cam oynatıcı (sitenin imzası)
  {
    const ph = story ? 116 : 96;
    const px = kx + 22;
    const pw = kSize - 44;
    const py = ky + kSize - ph - 22;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.18)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 8;
    yuvarlak(ctx, px, py, pw, ph, ph / 2);
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.fill();
    ctx.restore();
    yuvarlak(ctx, px + 1, py + 1, pw - 2, ph - 2, ph / 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 2;
    ctx.stroke();
    // play
    const r = ph * 0.38;
    const pcx = px + ph / 2;
    const pcy = py + ph / 2;
    ctx.fillStyle = INK;
    ctx.beginPath(); ctx.arc(pcx, pcy, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(pcx - r * 0.3, pcy - r * 0.42);
    ctx.lineTo(pcx + r * 0.48, pcy);
    ctx.lineTo(pcx - r * 0.3, pcy + r * 0.42);
    ctx.closePath(); ctx.fill();
    // ilerleme çubuğu
    const bx = px + ph + 18;
    const bw = pw - ph - 18 - ph * 0.55;
    const by = pcy - 2;
    yuvarlak(ctx, bx, by, bw, 5, 2.5); ctx.fillStyle = 'rgba(0,0,0,0.16)'; ctx.fill();
    yuvarlak(ctx, bx, by, bw * 0.62, 5, 2.5); ctx.fillStyle = INK; ctx.fill();
    // canlı noktası
    ctx.fillStyle = INK;
    ctx.beginPath(); ctx.arc(px + pw - ph * 0.42, pcy, 7, 0, Math.PI * 2); ctx.fill();
  }

  // Alt şerit: ince çizgi + tuzakradio.com + Dinle
  const seritH = story ? 92 : 80;
  const seritY = h - M - seritH + (story ? 0 : 16);
  ctx.fillStyle = CIZGI;
  ctx.fillRect(M, seritY - (story ? 36 : 28), w - 2 * M, 2);
  ctx.fillStyle = INK;
  ctx.font = `800 ${story ? 40 : 34}px ${UST}`;
  ctx.fillText('tuzakradio.com', M, seritY + seritH / 2 + (story ? 14 : 12));
  {
    ctx.font = `700 ${story ? 30 : 26}px ${GOVDE}`;
    const t = 'Dinle  →';
    const tw = ctx.measureText(t).width;
    const bw = tw + 64;
    const bh = story ? 80 : 68;
    const bx = w - M - bw;
    const by = seritY + (seritH - bh) / 2;
    yuvarlak(ctx, bx, by, bw, bh, bh / 2);
    ctx.fillStyle = INK; ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(t, bx + 32, by + bh / 2 + (story ? 10 : 9));
  }

  // Şarkı bilgisi: kapak ile alt şerit arasındaki alana ortalı yerleşir
  const ustSinir = ky + kSize + (story ? 70 : 48);
  const altSinir = seritY - (story ? 36 : 28) - (story ? 56 : 40);
  const maxW = w - 2 * M;
  const ebBoy = story ? 30 : 26;
  const sanatciBoy = story ? 42 : 36;
  const bosluk1 = story ? 22 : 16;
  const bosluk2 = story ? 26 : 18;
  const alan = altSinir - ustSinir;

  let size = story ? 120 : 96;
  let satirlar = null;
  for (; size >= 36; size -= 4) {
    ctx.font = `800 ${size}px ${UST}`;
    satirlar = satirla(ctx, track.title, maxW);
    if (!satirlar) continue;
    const blok = ebBoy + bosluk1 + size * 1.0 * satirlar.length + bosluk2 + sanatciBoy;
    if (satirlar.length <= 4 && blok <= alan) break;
  }
  if (!satirlar) { ctx.font = `800 36px ${UST}`; satirlar = [kirp(ctx, track.title || '', maxW)]; size = 36; }

  const blok = ebBoy + bosluk1 + size * satirlar.length + bosluk2 + sanatciBoy;
  let y = ustSinir + Math.max(0, (alan - blok) / (story ? 2.4 : 2));

  ctx.fillStyle = SOLUK;
  ctx.font = `400 ${ebBoy}px ${GOVDE}`;
  y += ebBoy;
  ctx.fillText(canli ? "Şu an Tuzak Radio'da · canlı kayıt" : "Şu an Tuzak Radio'da", M, y);

  ctx.fillStyle = INK;
  ctx.font = `800 ${size}px ${UST}`;
  y += bosluk1;
  for (const s of satirlar) {
    y += size * 0.86;
    ctx.fillText(s, M, y);
    y += size * 0.14;
  }

  ctx.font = `400 ${sanatciBoy}px ${GOVDE}`;
  ctx.fillStyle = INK;
  y += bosluk2 + sanatciBoy * 0.8;
  ctx.fillText(kirp(ctx, track.artist || '', maxW), M, y);

  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

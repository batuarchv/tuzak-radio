// Paylaşım kartı: çalan şarkının Instagram'a hazır görselini telefonda çizer (sunucu yok).
// Biçimler: hikâye 1080×1920 (9:16), gönderi 1080×1440 (3:4, Instagram'ın dikey gönderisi).

const SHADOW = [['#e8891e', '#39b52a'], ['#ec1a6e', '#1fb3d6']]; // sitedeki leopar kareleriyle aynı
const INK = '#0b0b0b';
const PAPER = '#efede7';
const ACCENT = '#d92b1f';
const TAG = '"Sedgwick Ave Display", "Archivo Black", sans-serif';
const BODY = 'Inter, system-ui, sans-serif';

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

const tagText = (s) => (s || '').replace(/I/g, 'ı');

// Başlığı sığdır: kelimeleri satırlara böl, en fazla `maxSatir` satır olacak en büyük yazı boyutu
function baslikYerlesim(ctx, text, maxW, maxSatir, buyuk, kucuk) {
  const kelimeler = tagText(text).split(/\s+/).filter(Boolean);
  for (let size = buyuk; size >= kucuk; size -= 4) {
    ctx.font = `${size}px ${TAG}`;
    const satirlar = [];
    let cur = '';
    let tasti = false;
    for (const k of kelimeler) {
      if (ctx.measureText(k).width > maxW) { tasti = true; break; }
      const dene = cur ? `${cur} ${k}` : k;
      if (ctx.measureText(dene).width <= maxW) cur = dene;
      else { satirlar.push(cur); cur = k; }
    }
    if (cur) satirlar.push(cur);
    if (!tasti && satirlar.length <= maxSatir) return { size, satirlar };
  }
  ctx.font = `${kucuk}px ${TAG}`;
  return { size: kucuk, satirlar: [tagText(text)] };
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
    document.fonts.load(`120px ${TAG}`, tagText(track.title)),
    document.fonts.load(`800 40px ${BODY}`),
    document.fonts.load(`italic 900 60px Archivo`),
  ]).catch(() => {});

  // Arka plan: kâğıt + leopar desenli kareler (sitedeki gibi soluk)
  const TILE = story ? 640 : 540;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, w, h);
  const [bg, kapak, logo] = await Promise.all([
    resimYukle('/bg-dort.jpg', false),
    kapakUrl ? resimYukle(`${kapakUrl}${kapakUrl.includes('?') ? '&' : '?'}kart=1`, true) : null,
    resimYukle('/icons/logo.png', false),
  ]);
  if (bg) {
    ctx.globalAlpha = 0.22;
    for (let y = 0; y < h; y += TILE) for (let x = 0; x < w; x += TILE) ctx.drawImage(bg, x, y, TILE, TILE);
    ctx.globalAlpha = 1;
  }

  const M = 80; // kenar boşluğu
  // Üst: tuzak logosu + canlı plakası
  const logoH = story ? 74 : 62;
  if (logo) ctx.drawImage(logo, M, M, (logo.width / logo.height) * logoH, logoH);
  {
    const ph = story ? 58 : 50;
    ctx.font = `900 ${story ? 26 : 22}px ${BODY}`;
    const yazi = 'CANLI · 7/24';
    const tw = ctx.measureText(yazi).width;
    const pw = tw + ph + 34;
    const px = w - M - pw;
    const py = M + (logoH - ph) / 2;
    ctx.fillStyle = '#fff'; ctx.fillRect(px, py, pw, ph);
    ctx.lineWidth = 4; ctx.strokeStyle = INK; ctx.strokeRect(px, py, pw, ph);
    ctx.fillStyle = '#1e3f9a'; ctx.fillRect(px, py, ph * 0.5, ph);
    ctx.fillStyle = INK; ctx.textBaseline = 'middle';
    ctx.fillText(yazi, px + ph * 0.5 + 14, py + ph / 2 + 1);
    ctx.fillStyle = ACCENT; ctx.beginPath(); ctx.arc(px + pw - 16, py + ph / 2, 7, 0, Math.PI * 2); ctx.fill();
  }

  // Kapak
  const kSize = story ? w - 2 * M : 700;
  const kx = (w - kSize) / 2;
  const ky = M + logoH + (story ? 70 : 50);
  ctx.fillStyle = INK;
  ctx.fillRect(kx - 6, ky - 6, kSize + 12, kSize + 12);
  if (kapak) {
    ctx.drawImage(kapak, kx, ky, kSize, kSize);
  } else {
    ctx.fillStyle = '#1a1a19'; ctx.fillRect(kx, ky, kSize, kSize);
    ctx.fillStyle = '#fff'; ctx.font = `${kSize / 6}px ${TAG}`; ctx.textBaseline = 'alphabetic';
    ctx.fillText('tuzak', kx + kSize * 0.07, ky + kSize * 0.9);
  }

  // "Şu an çalıyor"
  let y = ky + kSize + (story ? 90 : 64);
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 ${story ? 34 : 28}px ${BODY}`;
  ctx.fillStyle = ACCENT; ctx.beginPath(); ctx.arc(M + 11, y - 11, 11, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = INK;
  ctx.fillText(canli ? "Şu an Tuzak Radio'da · canlı kayıt" : "Şu an Tuzak Radio'da çalıyor", M + 36, y);

  // Başlık: grafiti yazısı, hafif eğik, her harfin gölgesi altındaki leopar karesinin renginde.
  // Kelime asla atılmaz: başlık + sanatçı, alt şeride kadar olan alana sığana kadar yazı küçülür.
  const sh = story ? 110 : 92; // alt şerit yüksekliği
  const seritUst = h - M - sh + (story ? 0 : 20);
  const sanatciBoy = story ? 50 : 42;
  const altBosluk = story ? 40 : 30; // sanatçı ile şerit arası
  const maxW = w - 2 * M - 30;
  const ustY = y + (story ? 24 : 18); // eyebrow'un altı
  const alan = seritUst - altBosluk - sanatciBoy - (story ? 34 : 26) - ustY; // başlığa kalan yükseklik
  const KAT = { satir: 0.98, ust: 0.95, alt: 0.42 }; // satır aralığı, büyük harf yüksekliği, alt uzantı (y, ğ, p)
  const yukseklik = (size, n) => size * (KAT.ust + KAT.satir * (n - 1) + KAT.alt);
  let yer = null;
  for (let size = story ? 170 : 150; size >= 40; size -= 4) {
    const y1 = baslikYerlesim(ctx, track.title, maxW, 4, size, size);
    if (y1.size === size && yukseklik(size, y1.satirlar.length) <= alan) { yer = y1; break; }
  }
  if (!yer) yer = baslikYerlesim(ctx, track.title, maxW, 4, 40, 40);
  const { size, satirlar } = yer;
  const satirH = size * KAT.satir;
  y = ustY + size * KAT.ust;
  ctx.save();
  ctx.translate(M, y);
  ctx.rotate((-3 * Math.PI) / 180);
  ctx.font = `${size}px ${TAG}`;
  satirlar.forEach((satir, i) => {
    let x = 0;
    const sy = i * satirH;
    for (const ch of Array.from(satir)) {
      const cw = ctx.measureText(ch).width;
      // harfin sayfadaki yaklaşık konumu → altındaki kare → gölge rengi
      const gx = M + x + cw / 2;
      const gy = y + sy - size * 0.35;
      const renk = SHADOW[Math.floor(gy / TILE) % 2][Math.floor(gx / TILE) % 2];
      ctx.fillStyle = renk; ctx.fillText(ch, x + 5, sy + 4);
      ctx.fillStyle = INK; ctx.fillText(ch, x, sy);
      x += cw;
    }
  });
  ctx.restore();
  y += satirH * (satirlar.length - 1);

  // Sanatçı: başlığın alt uzantılarının (y, ğ, p) altında; alan artarsa şeride doğru değil, başlığa yakın durur
  ctx.font = `800 ${sanatciBoy}px ${BODY}`;
  ctx.fillStyle = INK;
  y += size * KAT.alt + (story ? 34 : 26) + sanatciBoy * 0.8;
  ctx.fillText(kirp(ctx, track.artist || '', w - 2 * M), M, Math.min(y, seritUst - altBosluk));

  // Alt şerit: tuzakradio.com
  const sy = seritUst;
  ctx.fillStyle = INK; ctx.fillRect(M, sy, w - 2 * M, sh);
  ctx.fillStyle = ACCENT; ctx.beginPath(); ctx.arc(M + 50, sy + sh / 2, 13, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = PAPER; ctx.font = `italic 900 ${story ? 56 : 46}px Archivo, ${BODY}`; ctx.textBaseline = 'middle';
  ctx.fillText('tuzakradio.com', M + 84, sy + sh / 2 + 2);
  ctx.font = `700 ${story ? 26 : 22}px ${BODY}`;
  const dk = 'DİNLE →';
  ctx.fillText(dk, w - M - 36 - ctx.measureText(dk).width, sy + sh / 2 + 2);

  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

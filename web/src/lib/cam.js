// Sıvı cam: kenarlarda arkasındaki görüntüyü büken (kırınım) yarı saydam yüzey.
// Chrome/Edge'de gerçek kırınım: SVG filtresi (feDisplacementMap) backdrop-filter'a bağlanır.
// Safari ve Firefox backdrop-filter'da SVG filtresini desteklemiyor; orada sadece buzlu cam kalır.
import { useLayoutEffect } from 'react';

const NS = 'http://www.w3.org/2000/svg';
let sayac = 0;

// Gerçek kırınım sadece Chromium'da (Safari "url(#…)" kabul edip boş çiziyor, o yüzden tarayıcıya bakılır)
export const kirinimVar = (() => {
  if (typeof navigator === 'undefined') return false;
  const brands = navigator.userAgentData && navigator.userAgentData.brands;
  return !!(brands && brands.some((b) => /Chromium/.test(b.brand)));
})();

function svgKoku() {
  let svg = document.getElementById('cam-filtreler');
  if (!svg) {
    svg = document.createElementNS(NS, 'svg');
    svg.id = 'cam-filtreler';
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
    document.body.appendChild(svg);
  }
  return svg;
}

// Yuvarlatılmış dikdörtgenin içinde, kenara yakın piksellerin içeri doğru kaydığı harita.
// R = x kayması, G = y kayması (128 = kaymaz). Kenara yaklaştıkça artar: cam kalınlaşıyor gibi.
function harita(w, h, r, kenar) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  const hx = w / 2, hy = h / 2;
  const rr = Math.min(r, hx, hy);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x + 0.5 - hx, py = y + 0.5 - hy;
      const qx = Math.abs(px) - (hx - rr), qy = Math.abs(py) - (hy - rr);
      // içeriden kenara uzaklık ve kenarın normali
      let d, nx, ny;
      if (qx > 0 && qy > 0) {
        const l = Math.hypot(qx, qy) || 1;
        d = rr - l; nx = qx / l; ny = qy / l;
      } else if (qx > qy) { d = rr - qx; nx = 1; ny = 0; } else { d = rr - qy; nx = 0; ny = 1; }
      nx *= Math.sign(px) || 1; ny *= Math.sign(py) || 1;
      let k = 0;
      if (d >= 0 && d < kenar) { const u = 1 - d / kenar; k = u * u * (3 - 2 * u); } // yumuşak
      const i = (y * w + x) * 4;
      img.data[i] = 128 - nx * k * 127;
      img.data[i + 1] = 128 - ny * k * 127;
      img.data[i + 2] = 128;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL();
}

function filtreKur(id, w, h, r, { kenar, guc, bulanik }) {
  const koku = svgKoku();
  let f = document.getElementById(id);
  if (!f) {
    f = document.createElementNS(NS, 'filter');
    f.id = id;
    koku.appendChild(f);
  }
  f.setAttribute('x', '0'); f.setAttribute('y', '0');
  f.setAttribute('width', String(w)); f.setAttribute('height', String(h));
  f.setAttribute('filterUnits', 'userSpaceOnUse');
  f.setAttribute('color-interpolation-filters', 'sRGB');
  f.innerHTML = `
    <feGaussianBlur in="SourceGraphic" stdDeviation="${bulanik}" result="b"/>
    <feImage href="${harita(w, h, r, kenar)}" x="0" y="0" width="${w}" height="${h}" result="m"/>
    <feDisplacementMap in="b" in2="m" scale="${guc}" xChannelSelector="R" yChannelSelector="G"/>`;
}

// ref'teki öğeyi sıvı cama çevirir. Boyut değişince harita yeniden çizilir.
export function useCam(ref, { kenar = 22, guc = 46, bulanik = 2.5 } = {}) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !kirinimVar) return undefined;
    const id = `cam-${++sayac}`;
    let son = '';
    const ciz = () => {
      const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
      if (!w || !h) return;
      const r = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
      const anahtar = `${w}x${h}x${r}`;
      if (anahtar === son) return;
      son = anahtar;
      filtreKur(id, w, h, r, { kenar, guc, bulanik });
      el.style.backdropFilter = `url(#${id}) saturate(1.6) brightness(1.04)`;
      el.classList.add('kirinim');
    };
    ciz();
    const ro = new ResizeObserver(ciz);
    ro.observe(el);
    return () => {
      ro.disconnect();
      const f = document.getElementById(id);
      if (f) f.remove();
      el.style.backdropFilter = '';
      el.classList.remove('kirinim');
    };
  }, [ref, kenar, guc, bulanik]);
}

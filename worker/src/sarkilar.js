// Panelden şarkı ekle / çıkar / gizle.
//
// Şarkı listesi (playlist.json) bilgisayarda tools/5_liste.py ile üretilir, panel ona dokunmaz.
// Panel medya kovasına data/liste-ayar.json yazar; her cihaz bu dosyaya bakıp o anki havuzdan
// çıkarılan ve gizlenen şarkıları atar (bkz. web/src/lib/schedule.js → hiddenAt).
//
//   { surumler: [{ bas: '2026-12-08T11:40:00.000Z', cikan: ['id', ...], gizli: { id: '2026-12-15' } }] }
//
// Değişiklik kaydedildikten GECIKME_MS sonra başlar (bas). Site dosyayı dakikada bir okur, medya
// sunucusu da en fazla 15 sn önbellekte tutar: bu sürede her açık cihaz yeni dosyayı alır ve herkes
// aynı anda aynı havuza geçer. Çalan şarkı sonuna kadar çalar, sonraki seçimler değişir.
// Eski sürümler 8 gün saklanır: bugünün sırası önceki 6 günden devralındığı için (generateDay'deki
// gece yarısı sürekliliği) o günler de kendi havuzlarıyla hesaplanmalı, yoksa çalan şarkı değişir.
// Eski dosyalardaki { gun: 'YYYY-MM-DD' } sürümleri o günün gece yarısı (Türkiye) başlamış sayılır.
export const LISTE_AYAR = 'data/liste-ayar.json';
export const EN_AZ_SARKI = 30; // yayında en az bu kadar şarkı kalmalı (son 25 şarkı tekrar çalmıyor)
export const GECIKME_MS = 2 * 60000;

const GUN_MS = 86400000;
const TR_MS = 180 * 60000;
const SAKLA_GUN = 8;

export const gunTR = (ms = Date.now()) => new Date(ms + TR_MS).toISOString().slice(0, 10);
export const gunEkle = (gun, n) => new Date(Date.parse(`${gun}T00:00:00Z`) + n * GUN_MS).toISOString().slice(0, 10);
const gunMu = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && gunEkle(v, 0) === v;

// Sürümün başladığı an (ms)
export function surumBas(v) {
  if (v && typeof v.bas === 'string') return Date.parse(v.bas);
  if (v && gunMu(v.gun)) return Date.parse(`${v.gun}T00:00:00Z`) - TR_MS;
  return NaN;
}

// O ana kadar başlamış en son sürüm
export function surumBul(ayar, ms) {
  let s = null;
  let enGec = -Infinity;
  for (const v of (ayar && ayar.surumler) || []) {
    const b = surumBas(v);
    if (Number.isFinite(b) && b <= ms && b >= enGec) { s = v; enGec = b; }
  }
  return s;
}

// Bir sürümün belli bir gündeki hâli: süresi geçmiş gizlemeler düşer
function hal(v, gun) {
  const cikan = [...new Set((v && v.cikan) || [])].sort();
  const gizli = {};
  for (const id of Object.keys((v && v.gizli) || {}).sort()) if (v.gizli[id] > gun) gizli[id] = v.gizli[id];
  return { cikan, gizli };
}
const ayni = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Gelecekte prömiyeri olan şarkılar: onlara panelden dokunulmaz (prömiyer saatinde zaten çalar)
export function kilitliSarkilar(pl, simdi = Date.now()) {
  const out = new Set();
  for (const p of [...(pl.premieres || []), ...((pl.previous && pl.previous.premieres) || [])]) {
    const at = Date.parse(p.at);
    if (Number.isFinite(at) && at > simdi - 3 * 3600000) out.add(p.trackId);
  }
  return out;
}

// Panelden gelen isteği doğrular, yeni ayar dosyasını hazırlar.
// istek: { cikan: [id], gizli: { id: 'YYYY-MM-DD' } }  (istenen hâl; GECIKME_MS sonra başlar)
export function ayarHazirla(eski, istek, { tracks, kilitli = new Set(), simdi = Date.now() }) {
  if (!istek || typeof istek !== 'object') return { hata: 'geçersiz istek' };
  const bugun = gunTR(simdi);
  const bas = new Date(simdi + GECIKME_MS).toISOString();
  const ids = new Set(tracks.map((t) => t.id));
  const ad = (id) => { const t = tracks.find((x) => x.id === id); return t ? t.title : id; };

  const cikanGelen = Array.isArray(istek.cikan) ? istek.cikan : [];
  const gizliGelen = istek.gizli && typeof istek.gizli === 'object' && !Array.isArray(istek.gizli) ? istek.gizli : {};
  if (cikanGelen.length + Object.keys(gizliGelen).length > 500) return { hata: 'çok fazla şarkı' };
  const istenen = { cikan: [], gizli: {} };
  for (const id of cikanGelen) {
    if (typeof id !== 'string') return { hata: 'geçersiz istek' };
    if (!ids.has(id)) continue; // listeden (5_liste.py ile) kalkmış şarkı: artık önemi yok
    if (!istenen.cikan.includes(id)) istenen.cikan.push(id);
  }
  for (const [id, bitis] of Object.entries(gizliGelen)) {
    if (!ids.has(id)) continue;
    if (!gunMu(bitis)) return { hata: `${ad(id)}: tarih okunamadı` };
    if (bitis > gunEkle(bugun, 366)) return { hata: `${ad(id)}: en fazla 1 yıl gizlenebilir` };
    if (istenen.cikan.includes(id)) continue; // çıkarılan zaten süresiz çıkar
    if (bitis > bugun) istenen.gizli[id] = bitis; // bugün ya da önce bitmiş gizleme bir şey değiştirmez
  }
  for (const id of [...istenen.cikan, ...Object.keys(istenen.gizli)]) {
    if (kilitli.has(id)) return { hata: `${ad(id)}: prömiyeri var, prömiyerden sonra çıkarabilirsin` };
  }
  const kalan = tracks.filter((t) => !istenen.cikan.includes(t.id) && !istenen.gizli[t.id]).length;
  if (kalan < EN_AZ_SARKI) return { hata: `Yayında en az ${EN_AZ_SARKI} şarkı kalmalı (şu an ${kalan} kalıyor).` };

  const yeni = hal(istenen, bugun);
  // Henüz başlamamış (bekleyen) sürüm yenisiyle değişir
  const surumler = ((eski && eski.surumler) || []).filter((v) => surumBas(v) <= simdi);
  const suanki = hal(surumBul({ surumler }, simdi), bugun);
  // Önceki istek (bekleyen varsa o, yoksa şu anki): özet için
  const onceki = hal(surumBul(eski, Infinity), bugun);
  if (!ayni(yeni, suanki)) surumler.push({ bas, ...yeni });

  // Eskileri buda: son 8 gün + ondan önce geçerli olan son sürüm
  const sinir = simdi - SAKLA_GUN * GUN_MS;
  const eskiler = surumler.filter((v) => surumBas(v) < sinir);
  const tut = surumler.filter((v) => surumBas(v) >= sinir);
  if (eskiler.length) tut.unshift(eskiler.reduce((x, y) => (surumBas(y) >= surumBas(x) ? y : x)));
  tut.sort((x, y) => surumBas(x) - surumBas(y));

  const parca = [];
  const cikti = yeni.cikan.filter((id) => !onceki.cikan.includes(id));
  const gizlendi = Object.keys(yeni.gizli).filter((id) => onceki.gizli[id] !== yeni.gizli[id]);
  const eklendi = [...onceki.cikan, ...Object.keys(onceki.gizli)]
    .filter((id) => !yeni.cikan.includes(id) && !yeni.gizli[id]);
  const liste = (a) => (a.length <= 2 ? a.map(ad).join(', ') : `${a.length} şarkı`);
  if (cikti.length) parca.push(`çıkarıldı: ${liste(cikti)}`);
  if (gizlendi.length) parca.push(`gizlendi: ${liste(gizlendi)}`);
  if (eklendi.length) parca.push(`eklendi: ${liste(eklendi)}`);
  const ozet = `Şarkılar ${parca.join(' · ') || 'değişmedi'}`;

  return { ayar: { surumler: tut }, ozet, bas, degisti: !ayni(yeni, onceki) };
}

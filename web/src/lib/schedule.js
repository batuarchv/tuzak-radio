// Tuzak Radyo — yayın mantığı
// Herkes aynı anı duyar: her cihaz aynı playlist.json'dan aynı hesabı yapar.
// Bu dosya saf JS'dir (DOM yok), hem sitede hem testlerde çalışır.

const DAY_MS = 86400000;

export const DEFAULT_CONFIG = {
  timezoneOffsetMin: 180, // Türkiye saati (UTC+3). Gün tohumu bu saate göre değişir.
  jingleEvery: [3, 5], // kaç şarkıda bir jenerik (aralıktan rastgele)
  mahalleRule: 'mahalleOnly', // 'mahalleOnly' | 'everywhere'
  recentWindow: 25, // son kaç şarkı tekrar çalmasın
  compatBonus: 32, // tempo/ton uyumlu şarkı kaç kat daha olası (yüksek: daha pürüzsüz geçiş, düşük: daha eşit dağılım)
  maxMixBeats: 8, // beat eşleşmeli geçişte en fazla kaç vuruş
  fxMixSec: 4, // BPM uzaksa efektli geçiş süresi
  cleanFadeSec: 1.5, // giriş tag'i olan şarkıya geçişte gidenin kısılma süresi
  nudgeMaxPct: 4, // BPM farkı bu yüzdenin altındaysa hafif hızlandır/yavaşlat
  matchMaxPct: 6, // BPM farkı bu yüzdenin altındaysa beat eşleşmeli geçiş
  premiereFadeSec: 1.5, // prömiyer anında normal yayının kısılması
  midnightFadeSec: 3, // gece yarısı gün değişirken geçiş
  liveBlockMax: 1, // aynı konserden arka arkaya en fazla kaç canlı kayıt (1 = tek tek, arada bir)
  liveMinGap: 8, // iki canlı kayıt arasında en az kaç şarkı
  liveFadeSec: 1.5, // canlı kayda girerken gidenin kısılması (kayıt direkt, tam sesle girer)
};

// ---------- Rastgele sayı (tohumlu) ----------

export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

// Adil seçim: o gün az çalmış şarkı daha olası (hiç çalmamış 1, 1 kez 1/4, 2 kez 1/9 ...)
function pickFair(rng, arr, counts) {
  if (!counts) return pick(rng, arr);
  const w = arr.map((tr) => 1 / (1 + (counts.get(tr.id) || 0)) ** 2);
  let r = rng() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < arr.length; i++) { r -= w[i]; if (r <= 0) return arr[i]; }
  return arr[arr.length - 1];
}

// ---------- Yardımcılar ----------

export function getConfig(playlist) {
  return { ...DEFAULT_CONFIG, ...(playlist.config || {}) };
}

export function dayIndexOf(t, cfg) {
  return Math.floor((t + cfg.timezoneOffsetMin * 60000) / DAY_MS);
}

export function dayStartOf(dayIndex, cfg) {
  return dayIndex * DAY_MS - cfg.timezoneOffsetMin * 60000;
}

// ---------- Panelden çıkarılan / gizlenen şarkılar ----------
// Panel medya sunucusuna data/liste-ayar.json yazar (bkz. worker/src/sarkilar.js):
//   { surumler: [{ bas: '2026-12-08T11:40:00.000Z', cikan: ['id', ...], gizli: { id: '2026-12-15' } }] }
// Her an, o ana kadar başlamış en son sürüme göre hesaplanır. 'bas' kaydedildikten ~2 dk sonrasıdır:
// her cihaz dosyayı o zamana kadar alır, herkes aynı anda aynı havuza geçer. Çalan şarkı sonuna kadar
// çalar, sadece ondan sonraki seçimler değişir. 'cikan' süresiz yayından çıkar, 'gizli' yazan günün
// gece yarısına (Türkiye) kadar. Eski dosyalardaki { gun: 'YYYY-MM-DD' } o günün gece yarısı sayılır.
const gunNo = (gun) => Math.floor(Date.parse(`${gun}T00:00:00Z`) / DAY_MS);

function surumBas(v, cfg) {
  if (v && v.bas) return Date.parse(v.bas);
  const g = gunNo(v && v.gun);
  return Number.isFinite(g) ? dayStartOf(g, cfg) : NaN;
}

export function hiddenAt(listeAyar, t, cfg = DEFAULT_CONFIG) {
  let surum = null;
  let enGec = -Infinity;
  for (const v of (listeAyar && listeAyar.surumler) || []) {
    const b = surumBas(v, cfg);
    if (Number.isFinite(b) && b <= t && b >= enGec) { surum = v; enGec = b; }
  }
  const out = new Set();
  if (!surum) return out;
  for (const id of surum.cikan || []) out.add(id);
  for (const [id, bitis] of Object.entries(surum.gizli || {})) {
    const g = gunNo(bitis);
    if (!Number.isFinite(g) || t < dayStartOf(g, cfg)) out.add(id);
  }
  return out;
}

// Günün başındaki hâl (testler ve eski kullanım için)
export const hiddenOnDay = (listeAyar, dayIndex, cfg = DEFAULT_CONFIG) => hiddenAt(listeAyar, dayStartOf(dayIndex, cfg), cfg);

// O an yayına girebilecek şarkılar. Panelden hiçbir şey çıkarılmadıysa listenin kendisi (aynı dizi:
// sıra hesabı panel yokken nasılsa öyle kalır). Bozuk bir ayar yüzünden havuz boşalmasın diye
// 2 şarkıdan az kalırsa ayar yok sayılır.
function poolAt(playlist, t) {
  const gizli = hiddenAt(playlist.listeAyar, t, getConfig(playlist));
  if (!gizli.size) return playlist.tracks;
  const havuz = playlist.tracks.filter((tr) => !gizli.has(tr.id));
  return havuz.length >= 2 ? havuz : playlist.tracks;
}

// İki BPM arasındaki oran: yarı/çift tempo da aynı vuruşa oturur (140 ~ 70).
export function bpmRelation(bpmA, bpmB) {
  if (!bpmA || !bpmB) return null;
  let best = null;
  for (const mult of [0.5, 1, 2]) {
    const target = bpmB * mult;
    const pct = (Math.abs(bpmA - target) / target) * 100;
    if (!best || pct < best.pct) best = { mult, pct, rate: bpmA / target };
  }
  return best;
}

function isPremiereLocked(track, t, premieres) {
  const p = premieres.find((x) => x.trackId === track.id);
  return p ? t < p.atMs : false;
}

function jingleCandidates(playlist, cfg, nextTrack) {
  const out = [];
  for (const j of playlist.jingles || []) {
    if (j.source && j.source === nextTrack.id) continue; // kural: jenerik kendi şarkısından hemen önce çalmaz
    const uses = Array.isArray(j.use) ? j.use : [j.use];
    if (uses.includes('sulga')) {
      if (nextTrack.sulga) out.push({ j, weight: 3 });
      continue;
    }
    if (uses.includes('mahalle')) {
      const isMahalle = (nextTrack.crew || '').toLowerCase().includes('mahalle');
      if (cfg.mahalleRule === 'everywhere') out.push({ j, weight: isMahalle ? 3 : 1 });
      else if (isMahalle) out.push({ j, weight: 3 });
      continue;
    }
    if (uses.includes('general')) out.push({ j, weight: 1 });
  }
  return out;
}

function weightedPick(rng, items) {
  const total = items.reduce((s, x) => s + x.weight, 0);
  let r = rng() * total;
  for (const x of items) {
    r -= x.weight;
    if (r <= 0) return x.j;
  }
  return items[items.length - 1].j;
}

// ---------- Gün üretimi ----------

// Aynı şarkının sürümleri (orijinal, remix, canlı kayıt) aynı "aile": arka arkaya çalmaz.
// (Canlı kaydın başlığı stüdyo haliyle aynı olabilir: "Nasıl İnanırım" iki kez üst üste gelmez.)
function songFamily(tr) {
  // toLocaleLowerCase('tr') "REMIX"i "remıx" yapıyordu: düz küçült, ı/İ'yi i'ye çevir
  return (tr.title || tr.id).toLowerCase().replace(/[ıi̇]/g, 'i')
    .replace(/[\s(\[-]*(?<![\p{L}\p{N}])(remix|rmx|canli|live|edit|version|versiyon)(?![\p{L}\p{N}]).*$/u, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function chooseNextTrack(playlist, cfg, rng, prevTrack, recent, t, premieres, liveRun, sinceLive, counts, tracks = playlist.tracks) {
  const byId = playlist._byId;
  const prevFam = prevTrack ? songFamily(prevTrack) : null;
  const baseOk = (tr) => tr && !recent.includes(tr.id) && !isPremiereLocked(tr, t, premieres) &&
    !(prevFam && songFamily(tr) === prevFam);
  // Canlı kayıtlar arada bir: son canlıdan beri en az liveMinGap şarkı geçmeli
  const eligible = (tr) => baseOk(tr) && (!tr.live || sinceLive >= cfg.liveMinGap);

  // Konser bloğu: canlı kayıttan sonra aynı konserden bir kayıt daha (en fazla liveBlockMax)
  if (prevTrack && prevTrack.live && liveRun < cfg.liveBlockMax) {
    const same = tracks.filter((tr) => tr.live && tr.id !== prevTrack.id &&
      (tr.concert || '') === (prevTrack.concert || '') && baseOk(tr));
    if (same.length) return pick(rng, same);
  }

  if (prevTrack) {
    const pinned = playlist.pairs && playlist.pairs[prevTrack.id];
    if (pinned && byId[pinned] && tracks.includes(byId[pinned]) && !isPremiereLocked(byId[pinned], t, premieres) &&
        !recent.slice(-5).includes(pinned)) {
      return byId[pinned];
    }
  }
  // Tek havuz, iki ölçü birlikte: tempo/ton uyumlu şarkı cfg.compatBonus kat daha olası, ama o gün az
  // çalmış şarkı uyumsuz olsa da öne geçer. (Eskiden %80 sadece uyumlulardan seçiliyordu: temposu
  // diğerlerinden farklı şarkılar (Rutin 163, Koş 153 BPM) kimsenin uyum listesine girmediği için
  // neredeyse hiç çalmıyordu.) Uyumsuz geçişte de bas kesme devrede, kulağı tırmalamaz.
  let pool = tracks.filter(eligible);
  if (prevTrack && prevTrack.live) {
    const studio = pool.filter((tr) => !tr.live);
    if (studio.length) pool = studio; // blok bittiyse canlıdan stüdyoya dön
  }
  if (pool.length) {
    const compat = new Set(prevTrack ? (playlist.compat && playlist.compat[prevTrack.id]) || [] : []);
    const w = pool.map((tr) => (compat.has(tr.id) ? cfg.compatBonus : 1) / (1 + ((counts && counts.get(tr.id)) || 0)) ** 3);
    let r = rng() * w.reduce((x, y) => x + y, 0);
    for (let i = 0; i < pool.length; i++) { r -= w[i]; if (r <= 0) return pool[i]; }
    return pool[pool.length - 1];
  }
  if (!pool.length) {
    pool = tracks.filter((tr) => !tr.live && !isPremiereLocked(tr, t, premieres) && (!prevTrack || tr.id !== prevTrack.id));
  }
  if (!pool.length) pool = tracks.filter((tr) => !isPremiereLocked(tr, t, premieres));
  if (!pool.length) pool = tracks;
  return pick(rng, pool);
}

// Bir öğeden (şarkı/jenerik) sonrakine geçişi hesaplar.
// prev'in fade alanlarını doldurur, next'in başlangıç zamanını döner.
function planTransition(cfg, prev, nextKind, nextTrack) {
  if (!prev) return { start: null };
  const prevTr = prev.kind === 'track' ? prev.track : null;

  // Jenerikten sonra: jenerik bitmeden 0.2 sn önce şarkı girer (tag varsa jenerik bitince).
  if (prev.kind === 'jingle') {
    prev.fadeOutStart = prev.end;
    prev.fadeOut = 0;
    if (nextKind === 'track' && nextTrack.tagEnd) return { start: prev.end, fadeIn: 0 };
    if (nextKind === 'track' && nextTrack.live) return { start: prev.end, fadeIn: 0, mix: 'live' };
    return { start: prev.end - 200, fadeIn: 0.2 };
  }

  const outroAbs = prev.start + (prevTr.outroStart - prev.offset) * 1000;
  const tail = Math.max(0.5, prevTr.duration - prevTr.outroStart);

  if (nextKind === 'jingle') {
    const fade = Math.min(1.5, tail);
    prev.fadeOutStart = outroAbs;
    prev.fadeOut = fade;
    prev.end = outroAbs + fade * 1000;
    return { start: outroAbs + 500, fadeIn: 0 };
  }

  // Şarkıdan şarkıya
  if (nextTrack.tagEnd) {
    // Giriş tag'i giden şarkının altında kalmasın: önce giden kısılır.
    const fade = Math.min(cfg.cleanFadeSec, tail);
    prev.fadeOutStart = outroAbs;
    prev.fadeOut = fade;
    prev.end = outroAbs + fade * 1000;
    return { start: prev.end - 200, fadeIn: 0, mix: 'clean' };
  }

  // Canlı kayıt: beat geçişi yok. Giden kısa sürede kısılır, kayıt direkt tam sesle girer;
  // canlıdan çıkarken de kayıt kısılır, sonraki şarkı direkt girer.
  if (prevTr.live || nextTrack.live) {
    const fade = Math.min(cfg.liveFadeSec, tail);
    prev.fadeOutStart = outroAbs;
    prev.fadeOut = fade;
    prev.end = outroAbs + fade * 1000;
    return { start: prev.end - 100, fadeIn: 0.1, mix: 'live' };
  }

  const rel = bpmRelation(prevTr.bpm, nextTrack.bpm);
  if (rel && rel.pct <= cfg.matchMaxPct) {
    const beatSec = 60 / prevTr.bpm;
    const mixSec = Math.min(cfg.maxMixBeats * beatSec, tail);
    prev.fadeOutStart = outroAbs;
    prev.fadeOut = mixSec;
    prev.end = outroAbs + mixSec * 1000;
    prev.bassCut = true;
    const rate = rel.pct <= cfg.nudgeMaxPct ? rel.rate : 1;
    return { start: outroAbs, fadeIn: mixSec, mix: 'beat', rate };
  }

  // BPM uzak: efektli geçiş (filtre süpürmesi)
  const mixSec = Math.min(cfg.fxMixSec, tail);
  prev.fadeOutStart = outroAbs;
  prev.fadeOut = mixSec;
  prev.end = outroAbs + mixSec * 1000;
  prev.fx = 'filter';
  return { start: outroAbs + mixSec * 500, fadeIn: Math.min(1.5, mixSec / 2), mix: 'fx' };
}

function makeTrackItem(track, start, tr) {
  const offset = track.cueIn || 0;
  const end = start + (track.duration - offset) * 1000;
  return {
    kind: 'track',
    id: track.id,
    track,
    start,
    offset,
    end,
    fadeIn: tr.fadeIn || 0,
    fadeOutStart: end,
    fadeOut: 0,
    mix: tr.mix || null,
    rate: tr.rate && Math.abs(tr.rate - 1) > 0.001 ? tr.rate : 1,
  };
}

function makeJingleItem(jingle, start) {
  const pad = jingle.pad || 0; // dosyanın başındaki sessizlik (önceden başlatma payı)
  const end = start + (jingle.duration - pad) * 1000;
  return {
    kind: 'jingle',
    id: jingle.id,
    jingle,
    start,
    offset: pad,
    end,
    fadeIn: 0,
    fadeOutStart: end,
    fadeOut: 0,
    rate: 1,
  };
}

export function preparePlaylist(playlist, extraTracks = []) {
  if (playlist._prepared) return playlist;
  playlist._byId = Object.fromEntries([...extraTracks, ...playlist.tracks].map((t) => [t.id, t]));
  playlist._jById = Object.fromEntries((playlist.jingles || []).map((j) => [j.id, j]));
  playlist._premieres = (playlist.premieres || [])
    .map((p) => ({ ...p, atMs: Date.parse(p.at) }))
    .filter((p) => playlist._byId[p.trackId] && Number.isFinite(p.atMs))
    .sort((a, b) => a.atMs - b.atMs);
  playlist._days = new Map();
  playlist._prepared = true;
  // Gün içi güncelleme: yeni liste effectiveFrom'da (gece yarısı) devreye girer. O güne kadar herkes
  // eski listeyi (previous) hesaplar; sayfayı güncellemeden önce ya da sonra açan herkes aynı şeyi duyar.
  // Prömiyerler her iki listede de güncel olandan gelir.
  playlist._effMs = Date.parse(playlist.effectiveFrom || '');
  if (playlist.previous && Number.isFinite(playlist._effMs)) {
    playlist._prev = preparePlaylist({ ...playlist.previous, premieres: playlist.premieres, listeAyar: playlist.listeAyar }, playlist.tracks);
    playlist._prev._root = playlist;
  }
  return playlist;
}

export function generateDay(playlist, dayIndex) {
  preparePlaylist(playlist);
  if (playlist._prev && dayStartOf(dayIndex, getConfig(playlist._prev)) < playlist._effMs) {
    return generateDay(playlist._prev, dayIndex);
  }
  if (playlist._days.has(dayIndex)) return playlist._days.get(dayIndex);

  const cfg = getConfig(playlist);
  const rng = mulberry32(hashString(`tuzak-${playlist.version || 1}-${dayIndex}`));
  const dayStart = dayStartOf(dayIndex, cfg);
  const dayEnd = dayStart + DAY_MS;
  const premieres = playlist._premieres;
  const items = [];
  const recent = [];
  const counts = new Map(); // bugün kaç kez çaldı (adil dağılım)
  let prev = null;
  let prevTrack = null;
  let sinceJingle = 0;
  let liveRun = 0;
  let sinceLive = 1e9;

  // Gece yarısı sürekliliği: son çalanlar, son şarkı ve canlı kayıt aralığı önceki günden devralınır
  // (yoksa aynı şarkı 23:59'da ve 00:01'de çalabiliyordu). Zincir sonsuza gitmesin diye haftada bir
  // (dayIndex % 7 === 0) sıfırdan başlar.
  const prevDay = dayIndex % 7 !== 0 ? generateDay(playlist._root || playlist, dayIndex - 1) : null;
  if (prevDay) {
    const tracks = prevDay.filter((x) => x.kind === 'track');
    for (const x of tracks.slice(-cfg.recentWindow)) recent.push(x.track.id);
    const lastT = tracks[tracks.length - 1];
    if (lastT) {
      prevTrack = lastT.track;
      liveRun = lastT.track.live ? 1 : 0;
      const li = tracks.map((x) => x.track.live).lastIndexOf(true);
      sinceLive = li < 0 ? 1e9 : tracks.length - 1 - li;
    }
  }
  const rangeLen = cfg.jingleEvery[1] - cfg.jingleEvery[0] + 1;
  let jingleGap = cfg.jingleEvery[0] + Math.floor(rng() * rangeLen);
  let cursor = dayStart;

  // Dünün gece yarısına sarkan prömiyeri (23:58'de başlayan 4 dk'lık şarkı) kesilmez:
  // bugünün ilk şarkısı o bitince başlar.
  let firstStart = dayStart;
  if (prevDay) {
    for (const x of prevDay) if ((x.premiere || x.premiereAnnounce) && x.end > firstStart) firstStart = x.end;
  } else for (const p of premieres) {
    if (p.atMs >= dayStart || p.atMs < dayStart - DAY_MS) continue;
    const ptr = playlist._byId[p.trackId];
    if (!ptr) continue;
    const ann = (p.announce && playlist._jById[p.announce]) || null;
    const annMs = ann ? (ann.duration - (ann.pad || 0)) * 1000 : 0;
    const pEnd = p.atMs + annMs + (ptr.duration - (ptr.cueIn || 0)) * 1000;
    if (pEnd > firstStart) firstStart = pEnd;
  }
  cursor = firstStart;

  const donePremieres = new Set();
  const pushItem = (it) => {
    items.push(it);
    prev = it;
  };

  while (cursor < dayEnd) {
    let nextTrack = chooseNextTrack(playlist, cfg, rng, prevTrack, recent, cursor, premieres, liveRun, sinceLive, counts, poolAt(playlist, cursor));
    const inBlock = !!(prevTrack && prevTrack.live && nextTrack.live);

    // Jenerik zamanı mı? (canlı kayıttan hemen önce çalmaz: girişte zaten Tuzak Radio yazıyor)
    let jingle = null;
    if (prev && !nextTrack.live && sinceJingle >= jingleGap) {
      const cands = jingleCandidates(playlist, cfg, nextTrack);
      if (cands.length) jingle = weightedPick(rng, cands);
    }

    // Prömiyer bu geçişten önce mi geliyor?
    const naturalNext = prev
      ? prev.kind === 'track'
        ? prev.start + (prev.track.outroStart - prev.offset) * 1000
        : prev.end
      : dayStart;
    // Alt sınır yok: prömiyer saati iki öğenin arasındaki boşluğa düştüyse (jenerik, fx geçişi)
    // bir sonraki turda yakalanır ve o saatten sonra başlamış öğeler geri alınır. Hiçbir prömiyer kaçmaz.
    const prem = premieres.find((p) => !donePremieres.has(p) && p.atMs <= naturalNext &&
      p.atMs < dayEnd && p.atMs >= dayStart);

    if (prem) {
      donePremieres.add(prem);
      // Prömiyer saatinden sonra başlamak üzere planlanmış öğeleri geri al
      const isPrem = (x) => x.premiere || x.premiereAnnounce;
      for (let i = items.length - 1; i >= 0 && items[i].start >= prem.atMs; i--) {
        if (!isPrem(items[i])) items.splice(i, 1);
      }
      prev = items.length ? items[items.length - 1] : null;
      // Önceki prömiyer hâlâ çalıyorsa bu prömiyer onun bitişinde başlar (iki prömiyer üst üste binmez)
      let premAt = prem.atMs;
      for (const x of items) if (x.premiere) premAt = Math.max(premAt, x.start + (x.track.duration - x.offset) * 1000);
      // Normal yayın durur → kısa anons → prömiyer şarkısı
      // O an duyulan her şey (geçişin ortasındaysa çıkan şarkının kuyruğu da) prömiyer saatinde susar
      const fade = cfg.premiereFadeSec;
      for (const o of items) {
        if (o.end <= premAt) continue;
        if (o.premiere) { o.end = premAt; o.fadeOutStart = Math.min(o.fadeOutStart, premAt); o.fadeOut = Math.max(0.05, (premAt - o.fadeOutStart) / 1000); continue; }
        if (o.premiereAnnounce) continue;
        o.fadeOutStart = Math.max(o.start, Math.min(o.fadeOutStart, premAt - fade * 1000));
        o.fadeOut = Math.max(0.05, (premAt - o.fadeOutStart) / 1000);
        o.end = premAt;
      }
      let at = premAt;
      const ann = (prem.announce && playlist._jById[prem.announce]) || null;
      if (ann) {
        pushItem({ ...makeJingleItem(ann, at), premiereAnnounce: true });
        at = prev.end;
      }
      const ptrack = playlist._byId[prem.trackId];
      const it = makeTrackItem(ptrack, at, { fadeIn: 0 });
      it.premiere = { at: prem.at, spotifyUrl: prem.spotifyUrl || null };
      pushItem(it);
      prevTrack = ptrack;
      liveRun = 0;
      recent.push(ptrack.id);
      if (recent.length > cfg.recentWindow) recent.shift();
      sinceJingle = 0;
      cursor = it.start;
      continue;
    }

    if (jingle) {
      const tr = planTransition(cfg, prev, 'jingle', null);
      pushItem(makeJingleItem(jingle, tr.start ?? firstStart));
      sinceJingle = 0;
      jingleGap = cfg.jingleEvery[0] + Math.floor(rng() * rangeLen);
    }

    const tr = planTransition(cfg, prev, 'track', nextTrack);
    const it = makeTrackItem(nextTrack, tr.start ?? firstStart, tr);
    if (nextTrack.live) {
      it.liveIntro = !inBlock; // animasyonlu giriş (blok varsa ilk kayıtta)
      liveRun = inBlock ? liveRun + 1 : 1;
      sinceLive = 0;
    } else {
      liveRun = 0;
      sinceLive++;
    }
    pushItem(it);
    prevTrack = nextTrack;
    recent.push(nextTrack.id);
    if (recent.length > cfg.recentWindow) recent.shift();
    counts.set(nextTrack.id, (counts.get(nextTrack.id) || 0) + 1);
    sinceJingle++;
    cursor = it.start;
  }

  // Gece yarısından sonra başlayacak öğeler hiç duyulmaz (yeni gün kendi sırasıyla başlar): at.
  // Boşuna ses yuvası ve indirme harcamasınlar.
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].start >= dayEnd && !items[i].premiere && !items[i].premiereAnnounce) items.splice(i, 1);
  }
  // Gece yarısını geçen prömiyer: ondan sonra planlanan her şey kalkar, şarkı doğal sonuna kadar çalar
  // (ertesi gün o bitince başlar; arada sessizlik ya da üst üste binme olmaz)
  for (const pr of items.filter((x) => x.premiere)) {
    const natEnd = pr.start + (pr.track.duration - pr.offset) * 1000;
    if (natEnd <= dayEnd) continue;
    for (let i = items.length - 1; i >= 0; i--) {
      const x = items[i];
      if (x !== pr && x.start > pr.start && !x.premiere && !x.premiereAnnounce) items.splice(i, 1);
    }
    pr.end = natEnd;
    pr.fadeOutStart = natEnd;
    pr.fadeOut = 0;
  }

  // Günün son öğesi gece yarısı yumuşakça kısılır. Prömiyer ve anonsu hariç: o bitene kadar çalar.
  const fade = cfg.midnightFadeSec;
  if (items.length && !items[0].premiere && !items[0].premiereAnnounce) items[0].fadeIn = Math.max(items[0].fadeIn, fade);
  // Ertesi günün ilk dakikalarında prömiyer varsa bugünün son şarkısı ondan önce susar
  const nextPrem = premieres.filter((p) => p.atMs >= dayEnd).reduce((m, p) => Math.min(m, p.atMs), Infinity);
  const cutAt = Math.min(dayEnd + fade * 1000, nextPrem);
  for (const it of items) {
    if (it.premiere || it.premiereAnnounce) continue;
    if (it.end > dayEnd) {
      it.fadeOutStart = Math.min(it.fadeOutStart, dayEnd, cutAt - 50);
      it.end = Math.min(it.fadeOutStart + Math.max(0.05, (dayEnd + fade * 1000 - it.fadeOutStart) / 1000) * 1000, cutAt);
      it.fadeOut = Math.max(0.05, (it.end - it.fadeOutStart) / 1000);
    }
  }

  // Bellek: son 3 günü tut
  playlist._days.set(dayIndex, items);
  if (playlist._days.size > 9) { // zincir için bir haftalık önbellek
    const oldest = Math.min(...playlist._days.keys());
    playlist._days.delete(oldest);
  }
  return items;
}

// [from, to] aralığında duyulan bütün öğeler
export function itemsInWindow(playlist, from, to) {
  const cfg = getConfig(preparePlaylist(playlist));
  const d0 = dayIndexOf(from, cfg) - 1;
  const d1 = dayIndexOf(to, cfg);
  const out = [];
  for (let d = d0; d <= d1; d++) {
    for (const it of generateDay(playlist, d)) {
      if (it.end > from && it.start < to) out.push(it);
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

// Ekranda gösterilecek şarkı: o an çalan, en son başlamış şarkı (fade-out'takini değil)
export function nowPlaying(playlist, t) {
  const items = itemsInWindow(playlist, t - 600000, t + 1000);
  let best = null;
  for (const it of items) {
    if (it.kind !== 'track' || it.start > t || it.end <= t) continue;
    if (!best || it.start > best.start) best = it;
  }
  if (!best) {
    // arada jenerik çalıyor olabilir: sıradaki şarkıyı göster
    best = items.find((it) => it.kind === 'track' && it.start > t) || null;
  }
  return best;
}

export function currentJingle(playlist, t) {
  return itemsInWindow(playlist, t - 60000, t + 1000)
    .find((it) => it.kind === 'jingle' && it.start <= t && it.end > t) || null;
}

export function upcomingTracks(playlist, t, n = 3) {
  const cur = nowPlaying(playlist, t);
  const items = itemsInWindow(playlist, t, t + 3 * 3600000);
  return items.filter((it) => it.kind === 'track' && it.start > t && it !== cur).slice(0, n);
}

// Sitede gösterilecek prömiyer: önümüzdeki 7 gün içinde ya da son 24 saatte olan
export function premiereStatus(playlist, t) {
  preparePlaylist(playlist);
  const p = playlist._premieres.find((x) => x.atMs + 86400000 > t && x.atMs - 7 * 86400000 < t);
  if (!p) return null;
  const track = playlist._byId[p.trackId];
  let phase = 'countdown';
  if (t >= p.atMs + 10 * 60000) phase = 'out'; // Spotify'a da çıktı
  else if (t >= p.atMs) phase = 'live'; // sadece Tuzak'ta
  return { ...p, track, phase, msLeft: Math.max(0, p.atMs - t) };
}

// ---------- Ses zarfı (her cihaz aynı formülle hesaplar) ----------

export function gainAt(item, t) {
  if (t < item.start || t >= item.end) return 0;
  let g = 1;
  if (item.fadeIn > 0) {
    const x = (t - item.start) / (item.fadeIn * 1000);
    if (x < 1) g *= Math.sin((Math.max(0, x) * Math.PI) / 2); // eşit güç
  }
  if (item.fadeOut > 0 && t >= item.fadeOutStart) {
    const x = (t - item.fadeOutStart) / (item.fadeOut * 1000);
    g *= x >= 1 ? 0 : Math.cos((x * Math.PI) / 2);
  }
  return g;
}

// Dosyada hangi saniyede olmalı (hızlandırma geçişte uygulanır, sonra 1'e döner)
export function mediaTimeAt(item, t) {
  const elapsed = (t - item.start) / 1000;
  if (item.rate !== 1 && item.fadeIn > 0) {
    const nudge = Math.min(elapsed, item.fadeIn);
    return item.offset + nudge * item.rate + Math.max(0, elapsed - item.fadeIn);
  }
  return item.offset + elapsed;
}

export function rateAt(item, t) {
  if (item.rate === 1) return 1;
  return (t - item.start) / 1000 < item.fadeIn ? item.rate : 1;
}

// Geçişte gidenin bası kesilir: highpass frekansı (Hz)
export function highpassAt(item, t) {
  if (!item.bassCut || item.fadeOut <= 0 || t < item.fadeOutStart) return 10;
  const x = Math.min(1, (t - item.fadeOutStart) / (item.fadeOut * 500)); // ilk yarıda
  return 10 * Math.pow(30, x); // 10 Hz → 300 Hz
}

// BPM uzaksa efektli geçiş: lowpass süpürmesi (Hz)
export function lowpassAt(item, t) {
  if (item.fx !== 'filter' || item.fadeOut <= 0 || t < item.fadeOutStart) return 20000;
  const x = Math.min(1, (t - item.fadeOutStart) / (item.fadeOut * 1000));
  return 20000 * Math.pow(400 / 20000, x);
}

// ---------- Açılış sesi ----------

export function pickOpener(playlist, t, rng = Math.random) {
  preparePlaylist(playlist);
  const openers = (playlist.jingles || []).filter((j) => (Array.isArray(j.use) ? j.use : [j.use]).includes('open'));
  if (!openers.length) return null;
  const cur = nowPlaying(playlist, t);
  const next = upcomingTracks(playlist, t, 1)[0];
  const near = new Set([cur && cur.id, next && next.id].filter(Boolean));
  if (openers.some((j) => near.has(j.source))) {
    const pref = openers.find((j) => j.openWhenSourceNear);
    if (pref) return pref;
  }
  return openers[Math.floor(rng() * openers.length)];
}

// ---------- Yedek şarkı ----------
// Bir şarkının dosyası bozuk ya da indirilemiyorsa, o şarkının süresi boyunca yerine çalınacak şarkı.
// Seçim şarkının başlangıç anıyla tohumlanır: aynı sorunu yaşayan herkes aynı yedeği aynı saniyede
// duyar, yani yayın yine senkron kalır. Kalan süreye yetecek uzunlukta, canlı kayıt olmayan,
// prömiyeri gelmemiş olmayan bir şarkı seçilir.
export function pickSubstitute(playlist, item, t, exclude = []) {
  if (!item || item.kind !== 'track') return null;
  preparePlaylist(playlist);
  const remaining = (item.end - Math.max(t, item.start)) / 1000;
  const lockedIds = new Set(playlist._premieres.filter((p) => p.atMs > t).map((p) => p.trackId));
  const ok = poolAt(playlist, t).filter((tr) => tr.audio && !tr.live && tr.id !== item.track.id &&
    !exclude.includes(tr.id) && !lockedIds.has(tr.id));
  if (!ok.length) return null;
  const elapsed = Math.max(0, (t - item.start) / 1000);
  const long = ok.filter((tr) => tr.duration - (tr.cueIn || 0) >= elapsed + remaining);
  const pool = long.length ? long : [...ok].sort((a, b) => b.duration - a.duration).slice(0, 1);
  const rng = mulberry32(hashString(`yedek-${item.start}-${item.track.id}-${exclude.join(',')}`));
  const sub = pool[Math.floor(rng() * pool.length)];
  return {
    ...item,
    id: sub.id,
    track: sub,
    offset: sub.cueIn || 0,
    rate: 1,
    mix: null,
    premiere: null,
    liveIntro: false, // canlı kaydın yerine stüdyo şarkısı çalıyorsa konser girişi gösterilmez
    substituteFor: item.track,
  };
}

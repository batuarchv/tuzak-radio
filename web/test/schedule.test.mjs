// node --test test/  ile çalışır
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateDay, itemsInWindow, nowPlaying, upcomingTracks, gainAt, pickOpener,
  dayIndexOf, getConfig, bpmRelation, pickSubstitute, hiddenOnDay, hiddenAt,
} from '../src/lib/schedule.js';

function makePlaylist(extra = {}) {
  const tracks = [];
  for (let i = 0; i < 40; i++) {
    const bpm = [70, 140, 145, 95, 128][i % 5];
    tracks.push({
      id: `t${i}`, title: `Şarkı ${i}`, artist: i % 3 ? 'VONN' : 'sulga', crew: i % 7 === 0 ? 'Mahalle Müzik' : 'Tuzak Radyo',
      sulga: i % 3 === 0, duration: 150 + (i % 6) * 20, bpm, camelot: `${(i % 12) + 1}A`, energy: 0.5,
      cueIn: 0.3, outroStart: 140 + (i % 6) * 20, tagEnd: i % 10 === 0 ? 4 : null, audio: `/a/${i}.mp3`,
    });
  }
  const compat = {};
  for (const t of tracks) compat[t.id] = tracks.filter((x) => x.id !== t.id && x.bpm === t.bpm).slice(0, 4).map((x) => x.id);
  return {
    version: 1,
    tracks,
    compat,
    pairs: { t1: 't6' },
    jingles: [
      { id: 'j-muzik', duration: 2.5, owner: 'tuzak', use: ['open', 'general'], source: 't1' },
      { id: 'j-tuzak', duration: 1.5, owner: 'tuzak', use: ['open', 'general'], source: 't1', openWhenSourceNear: true },
      { id: 'j-sulga', duration: 3, owner: 'sulga', use: ['sulga'], source: 't2' },
      { id: 'j-mahalle', duration: 2, owner: 'mahalle', use: ['mahalle'], source: 't3' },
    ],
    premieres: [],
    ...extra,
  };
}

test('aynı gün herkes için aynı sıra', () => {
  const a = generateDay(makePlaylist(), 20000).map((x) => x.id + x.start);
  const b = generateDay(makePlaylist(), 20000).map((x) => x.id + x.start);
  assert.deepEqual(a, b);
  const c = generateDay(makePlaylist(), 20001).map((x) => x.id);
  assert.notDeepEqual(a.slice(0, 20), c.slice(0, 20));
});

test('gün boşluksuz: her an bir şey çalıyor', () => {
  const pl = makePlaylist();
  const d = 20000;
  const start = d * 86400000 - 180 * 60000;
  for (let t = start; t < start + 86400000; t += 997) {
    const items = itemsInWindow(pl, t, t + 1);
    const total = items.reduce((s, it) => s + gainAt(it, t), 0);
    assert.ok(items.length > 0, `boşluk @ ${new Date(t).toISOString()}`);
    // fade anlarında toplam ses 0'a düşebilir ama uzun süre sessiz kalmamalı
    if (total < 0.01) {
      const later = itemsInWindow(pl, t + 2000, t + 2001).reduce((s, it) => s + gainAt(it, t + 2000), 0);
      assert.ok(later > 0.01, `sessizlik @ ${new Date(t).toISOString()}`);
    }
  }
});

test('jenerik kuralları', () => {
  const pl = makePlaylist();
  const items = generateDay(pl, 20002);
  let jingles = 0;
  for (let i = 0; i < items.length - 1; i++) {
    const it = items[i];
    if (it.kind !== 'jingle') continue;
    jingles++;
    const next = items[i + 1];
    assert.equal(next.kind, 'track');
    assert.notEqual(it.jingle.source, next.id, 'jenerik kendi şarkısından önce çaldı');
    if (it.jingle.use.includes('sulga')) assert.ok(next.track.sulga, 'sulga jeneriği sulga olmayan şarkıdan önce');
    if (it.jingle.use.includes('mahalle')) assert.ok(next.track.crew.includes('Mahalle'));
  }
  assert.ok(jingles > 50, `jenerik sayısı az: ${jingles}`);
});

test('son 25 şarkı tekrar etmiyor', () => {
  const pl = makePlaylist();
  const tracks = generateDay(pl, 20003).filter((x) => x.kind === 'track').map((x) => x.id);
  for (let i = 0; i < tracks.length; i++) {
    const window = tracks.slice(Math.max(0, i - 25), i);
    // sabit çift (t1→t6) istisna olabilir
    if (window.includes(tracks[i])) assert.equal(tracks[i], 't6');
  }
});

test('tag olan şarkıya geçişte giden şarkı önceden kısılıyor', () => {
  const pl = makePlaylist();
  const items = generateDay(pl, 20004);
  for (let i = 1; i < items.length; i++) {
    const it = items[i];
    if (it.kind === 'track' && it.track.tagEnd && items[i - 1].kind === 'track') {
      const prev = items[i - 1];
      const tagEndAbs = it.start + (it.track.tagEnd - it.offset) * 1000;
      assert.ok(prev.end <= it.start + 250 && prev.end < tagEndAbs);
    }
  }
});

test('prömiyer: saatinden önce çalmaz, saatinde girer', () => {
  const day = 20005;
  const cfg = getConfig({});
  const dayStart = day * 86400000 - cfg.timezoneOffsetMin * 60000;
  const at = new Date(dayStart + 23 * 3600000 + 50 * 60000).toISOString(); // 23:50
  const pl = makePlaylist({ premieres: [{ trackId: 't5', at, announce: 'j-tuzak', spotifyUrl: 'https://open.spotify.com/x' }] });
  const items = generateDay(pl, day);
  const atMs = Date.parse(at);
  const before = items.filter((x) => x.kind === 'track' && x.id === 't5' && x.start < atMs);
  assert.equal(before.length, 0, 'prömiyer şarkısı erken çaldı');
  const ann = items.find((x) => x.premiereAnnounce);
  assert.ok(ann && Math.abs(ann.start - atMs) < 1);
  const p = items.find((x) => x.premiere);
  assert.ok(p && p.id === 't5' && p.start === ann.end);
  // anons sırasında başka şarkı duyulmuyor
  const mid = ann.start + 500;
  const others = itemsInWindow(pl, mid, mid + 1).filter((x) => x !== ann && gainAt(x, mid) > 0);
  assert.equal(others.length, 0);
  // ertesi gün normal rotasyonda olabilir
  assert.equal(nowPlaying(pl, p.start + 1000).id, 't5');
});

test('gece yarısı geçişi', () => {
  const pl = makePlaylist();
  const cfg = getConfig(pl);
  const day = 20006;
  const midnight = (day + 1) * 86400000 - cfg.timezoneOffsetMin * 60000;
  assert.equal(dayIndexOf(midnight, cfg), day + 1);
  const items = itemsInWindow(pl, midnight + 4000, midnight + 4001);
  assert.ok(items.length >= 1);
  for (const it of itemsInWindow(pl, midnight - 1, midnight)) assert.ok(it.end <= midnight + 3100);
});

test('açılış sesi: kaynak şarkı yakındaysa "Tuzak Radyo"', () => {
  const pl = makePlaylist();
  const items = generateDay(pl, 20007);
  const t1 = items.find((x) => x.id === 't1');
  const op = pickOpener(pl, t1.start + 5000);
  assert.equal(op.id, 'j-tuzak');
  assert.ok(upcomingTracks(pl, t1.start + 5000, 3).length === 3);
});

test('yarı/çift tempo', () => {
  assert.equal(bpmRelation(140, 70).mult, 2);
  assert.ok(bpmRelation(140, 145).pct < 4);
});

test('canlı kayıt: arada bir, tek tek, direkt giriş, öncesinde jenerik yok', () => {
  const pl = makePlaylist();
  for (let i = 0; i < 6; i++) {
    pl.tracks.push({
      id: `live${i}`, title: `Canlı ${i}`, artist: 'VONN', crew: 'Tuzak Radyo', sulga: false,
      duration: 200, bpm: 100 + i * 7, camelot: '5A', energy: 0.8, cueIn: 2, outroStart: 197, tagEnd: null,
      audio: `/a/live${i}.mp3`, live: true, concert: 'AYIP Party',
    });
  }
  for (const t of pl.tracks) if (!t.live) pl.compat[t.id] = [...(pl.compat[t.id] || []), 'live0', 'live3'];
  const items = generateDay(pl, 20010);
  const tracks = items.filter((x) => x.kind === 'track');
  let lives = 0;
  let lastLive = -1e9;
  for (let i = 0; i < tracks.length; i++) {
    const it = tracks[i];
    if (!it.track.live) continue;
    lives++;
    assert.ok(i - lastLive > 8, `canlılar arası ${i - lastLive - 1} şarkı`);
    lastLive = i;
    assert.equal(it.liveIntro, true);
    assert.ok(it.fadeIn <= 0.1, 'canlı direkt girmeli');
    const before = items[items.indexOf(it) - 1];
    assert.ok(!before || before.kind === 'track', 'canlıdan hemen önce jenerik çaldı');
    if (before) assert.equal(it.mix, 'live');
  }
  assert.ok(lives > 10, `canlı sayısı: ${lives}`);
});

test('yedek şarkı: herkeste aynı, uygun ve süreye yetiyor', () => {
  const pl = makePlaylist();
  pl.tracks[5].live = true;
  const t0 = Date.parse('2026-12-10T12:00:00+03:00');
  const it = nowPlaying(pl, t0);
  const t = it.start + 30000;
  const a = pickSubstitute(pl, it, t);
  const b = pickSubstitute(JSON.parse(JSON.stringify(makePlaylist({}))) && pl, it, t);
  assert.ok(a);
  assert.equal(a.track.id, b.track.id, 'iki cihaz aynı yedeği seçmeli');
  assert.notEqual(a.track.id, it.track.id);
  assert.ok(!a.track.live, 'canlı kayıt yedek olmaz');
  assert.equal(a.start, it.start);
  assert.equal(a.end, it.end);
  assert.equal(a.substituteFor.id, it.track.id);
  const need = (it.end - it.start) / 1000;
  assert.ok(a.track.duration - a.track.cueIn >= need, 'yedek kalan süreye yetmeli');
  const c = pickSubstitute(pl, it, t, [a.track.id]);
  assert.notEqual(c.track.id, a.track.id, 'ikinci yedek farklı olmalı');
});

test('prömiyer hiç kaçmaz, önceki şarkı tam saatinde biter, gece yarısında kesilmez', () => {
  const base = makePlaylist();
  const day = 20500;
  const ds = Date.parse('2026-02-15T00:00:00+03:00');
  for (let s = 3600; s < 3600 + 1800; s += 7) {
    const pl = JSON.parse(JSON.stringify(base));
    const at = ds + s * 1000;
    pl.premieres = [{ trackId: 't3', at: new Date(at).toISOString() }];
    const items = itemsInWindow(pl, at - 600000, at + 600000);
    const p = items.find((it) => it.premiere);
    assert.ok(p, `prömiyer kayboldu: ${new Date(at).toISOString()}`);
    assert.equal(p.start, at);
    for (const it of items) {
      if (it === p || it.start >= at) continue;
      assert.ok(it.end <= at + 1, `${it.id} prömiyerin üstüne biniyor`);
    }
    assert.ok(!items.some((it) => it !== p && it.start > at - 1 && it.start < p.start + (p.track.outroStart - p.offset) * 1000 - 1 && it.kind === 'track'),
      'prömiyer çalarken başka şarkı başlamamalı');
  }
  // 23:58 prömiyeri
  const pl = JSON.parse(JSON.stringify(base));
  const midnight = Date.parse('2026-02-16T00:00:00+03:00');
  const at = midnight - 120000;
  pl.premieres = [{ trackId: 't3', at: new Date(at).toISOString() }];
  const items = itemsInWindow(pl, at - 1000, midnight + 600000);
  const p = items.find((it) => it.premiere);
  assert.equal(p.end - p.start, (p.track.duration - p.track.cueIn) * 1000, 'prömiyer kesilmemeli');
  const next = items.filter((it) => it.start >= midnight);
  assert.ok(next.length && next[0].start >= p.end - 1, 'yeni gün prömiyer bitince başlamalı');
  assert.equal(nowPlaying(pl, midnight + 5000).premiere != null, true);
});

test('iki prömiyer aynı anda: ikisi de tam çalar, ikincisi ilkinin ardından', () => {
  const pl = makePlaylist();
  const at = Date.parse('2026-02-15T20:00:00+03:00');
  pl.premieres = [{ trackId: 't3', at: new Date(at).toISOString() }, { trackId: 't5', at: new Date(at).toISOString() }];
  const items = itemsInWindow(pl, at - 60000, at + 900000);
  const ps = items.filter((it) => it.premiere).sort((a, b) => a.start - b.start);
  assert.equal(ps.length, 2);
  assert.equal(ps[0].end - ps[0].start, (ps[0].track.duration - ps[0].offset) * 1000, 'ilk prömiyer sonuna kadar çalmalı');
  assert.ok(ps[1].start >= ps[0].end - 1, 'ikinci prömiyer ilkinin ardından');
  assert.ok(ps[1].end >= ps[1].start + (ps[1].track.outroStart - ps[1].offset) * 1000 - 1, 'ikinci prömiyer outro\'ya kadar kesilmemeli');
});

test('gece yarısı: aynı şarkı günün sonunda ve ertesi günün başında üst üste çalmaz', () => {
  const pl = makePlaylist();
  const ds = Date.parse('2026-02-16T00:00:00+03:00');
  for (let d = 1; d < 6; d++) { // haftalık sıfırlama günü hariç
    const mid = ds + d * 86400000;
    const tr = itemsInWindow(pl, mid - 3600000, mid + 3600000).filter((i) => i.kind === 'track').sort((a, b) => a.start - b.start);
    for (let i = 1; i < tr.length; i++) assert.notEqual(tr[i].id, tr[i - 1].id, 'gece yarısında aynı şarkı üst üste');
  }
});

// ---- Panelden çıkarılan / gizlenen şarkılar (data/liste-ayar.json) ----
const gunIdx = (gun) => Date.parse(`${gun}T00:00:00Z`) / 86400000;
const gunSarkilari = (pl, gun) => new Set(generateDay(pl, gunIdx(gun)).filter((x) => x.kind === 'track').map((x) => x.id));

test('liste ayarı yokken ya da boşken sıra hiç değişmez', () => {
  const d = gunIdx('2026-12-09');
  const a = generateDay(makePlaylist(), d).map((x) => x.id + x.start);
  const b = generateDay(makePlaylist({ listeAyar: { surumler: [] } }), d).map((x) => x.id + x.start);
  const c = generateDay(makePlaylist({ listeAyar: { surumler: [{ gun: '2026-12-01', cikan: [], gizli: {} }] } }), d).map((x) => x.id + x.start);
  assert.deepEqual(a, b);
  assert.deepEqual(a, c);
});

test('çıkarılan şarkı başladığı günden itibaren çalmaz, öncesi değişmez', () => {
  const ayar = { surumler: [{ gun: '2026-12-09', cikan: ['t4', 't9'], gizli: {} }] };
  const pl = makePlaylist({ listeAyar: ayar });
  const once = generateDay(makePlaylist(), gunIdx('2026-12-08')).map((x) => x.id + x.start);
  assert.deepEqual(generateDay(pl, gunIdx('2026-12-08')).map((x) => x.id + x.start), once, 'değişiklikten önceki gün aynı kalmalı');
  for (const g of ['2026-12-09', '2026-12-10', '2026-12-20']) {
    const s = gunSarkilari(pl, g);
    assert.ok(!s.has('t4') && !s.has('t9'), `${g}: çıkarılan şarkı çaldı`);
  }
  assert.ok(gunSarkilari(pl, '2026-12-08').has('t4') || gunSarkilari(pl, '2026-12-08').has('t9'));
});

test('gizlenen şarkı bitiş gününe kadar çalmaz, sonra geri gelir; sabit sonraki de atlanır', () => {
  const ayar = { surumler: [{ gun: '2026-12-09', cikan: [], gizli: { t6: '2026-12-11' } }] };
  const pl = makePlaylist({ listeAyar: ayar });
  assert.ok(!gunSarkilari(pl, '2026-12-09').has('t6'));
  assert.ok(!gunSarkilari(pl, '2026-12-10').has('t6'));
  const sonra = new Set();
  for (let g = gunIdx('2026-12-11'); g < gunIdx('2026-12-14'); g++) {
    for (const x of generateDay(pl, g)) if (x.kind === 'track') sonra.add(x.id);
  }
  assert.ok(sonra.has('t6'), 'gizleme bitince geri gelmeli');
  assert.deepEqual([...hiddenOnDay(ayar, gunIdx('2026-12-10'))], ['t6']);
  assert.equal(hiddenOnDay(ayar, gunIdx('2026-12-11')).size, 0);
  assert.equal(hiddenOnDay(ayar, gunIdx('2026-12-08')).size, 0);
});

test('yeni sürüm eskisinin yerine geçer: geri eklenen şarkı tekrar çalar', () => {
  const ayar = { surumler: [
    { gun: '2026-12-09', cikan: ['t4'], gizli: {} },
    { gun: '2026-12-11', cikan: [], gizli: {} },
  ] };
  assert.ok(hiddenOnDay(ayar, gunIdx('2026-12-10')).has('t4'));
  assert.equal(hiddenOnDay(ayar, gunIdx('2026-12-11')).size, 0);
});

test('yedek şarkı da çıkarılanlardan seçilmez', () => {
  const pl = makePlaylist({ listeAyar: { surumler: [{ gun: '2026-12-01', cikan: Array.from({ length: 30 }, (_, i) => `t${i}`), gizli: {} }] } });
  const t = Date.parse('2026-12-09T15:00:00+03:00');
  const np = nowPlaying(pl, t);
  for (let i = 0; i < 5; i++) {
    const sub = pickSubstitute(pl, np, t, [String(i)]);
    assert.ok(sub && Number(sub.id.slice(1)) >= 30, `yedek çıkarılan şarkı: ${sub && sub.id}`);
  }
});

test('gün ortası değişiklik: başlama anından önceki her şey aynı, sonra çıkarılan şarkı çalmaz', () => {
  const T = Date.parse('2026-12-09T14:02:00+03:00');
  const once = generateDay(makePlaylist(), gunIdx('2026-12-09'));
  // T'den sonra çalacak ilk şarkılardan birini çıkar ki değişiklik gerçekten bir şey değiştirsin
  const hedef = once.find((x) => x.kind === 'track' && x.start > T + 600000).id;
  const pl = makePlaylist({ listeAyar: { surumler: [{ bas: new Date(T).toISOString(), cikan: [hedef], gizli: {} }] } });
  const sonra = generateDay(pl, gunIdx('2026-12-09'));
  const imza = (a) => a.filter((x) => x.start < T - 30000).map((x) => x.id + x.start);
  assert.deepEqual(imza(sonra), imza(once), 'değişiklikten önce sıra aynı kalmalı');
  assert.ok(!sonra.some((x) => x.kind === 'track' && x.start >= T + 600000 && x.id === hedef), 'çıkarılan şarkı sonra çalmamalı');
  assert.notDeepEqual(sonra.map((x) => x.id + x.start), once.map((x) => x.id + x.start));
  assert.ok(hiddenAt(pl.listeAyar, T).has(hedef));
  assert.ok(!hiddenAt(pl.listeAyar, T - 1).has(hedef));
});

test('gizleme dönüş gününün gece yarısında (Türkiye) biter', () => {
  const ayar = { surumler: [{ bas: '2026-12-08T09:00:00.000Z', cikan: [], gizli: { t6: '2026-12-11' } }] };
  assert.ok(hiddenAt(ayar, Date.parse('2026-12-10T23:59:00+03:00')).has('t6'));
  assert.ok(!hiddenAt(ayar, Date.parse('2026-12-11T00:00:00+03:00')).has('t6'));
});

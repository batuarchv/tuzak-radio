// Panelden şarkı ekle / çıkar / gizle: node worker/test/sarkilar.test.mjs
import assert from 'node:assert';
import { ayarHazirla, gunTR, gunEkle, surumBul, kilitliSarkilar, EN_AZ_SARKI } from '../src/sarkilar.js';
import { hiddenOnDay } from '../../web/src/lib/schedule.js';

const tracks = Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, title: `Şarkı ${i}` }));
// 8 Aralık 2026, 15:00 Türkiye
const simdi = Date.parse('2026-12-08T15:00:00+03:00');
const ops = { tracks, simdi };
const gunNo = (g) => Date.parse(`${g}T00:00:00Z`) / 864e5;

assert.equal(gunTR(simdi), '2026-12-08');
assert.equal(gunTR(Date.parse('2026-12-08T23:30:00+03:00')), '2026-12-08');
assert.equal(gunTR(Date.parse('2026-12-09T00:10:00+03:00')), '2026-12-09', 'Türkiye gece yarısı geçince yeni gün');

// çıkar + gizle → yarından başlar, bugün etkilenmez
let r = ayarHazirla(null, { cikan: ['s1'], gizli: { s2: '2026-12-15' } }, ops);
assert.ok(!r.hata, r.hata);
assert.deepEqual(r.ayar.surumler, [{ gun: '2026-12-09', cikan: ['s1'], gizli: { s2: '2026-12-15' } }]);
assert.match(r.ozet, /çıkarıldı: Şarkı 1/);
assert.match(r.ozet, /gizlendi: Şarkı 2/);
assert.equal(hiddenOnDay(r.ayar, gunNo('2026-12-08')).size, 0, 'bugün değişmez');
assert.deepEqual([...hiddenOnDay(r.ayar, gunNo('2026-12-09'))].sort(), ['s1', 's2']);
assert.deepEqual([...hiddenOnDay(r.ayar, gunNo('2026-12-15'))], ['s1'], 'gizleme bitince geri gelir');

// aynı gün ikinci değişiklik: bekleyen sürümün yerine geçer, yeni sürüm eklenmez
let r2 = ayarHazirla(r.ayar, { cikan: ['s1', 's3'], gizli: { s2: '2026-12-15' } }, ops);
assert.equal(r2.ayar.surumler.length, 1);
assert.deepEqual(r2.ayar.surumler[0].cikan, ['s1', 's3']);
assert.match(r2.ozet, /çıkarıldı: Şarkı 3/);

// gece yarısından sonra geri ekle: başlamış sürüm durur, yenisi ertesi gün başlar
const ertesi = Date.parse('2026-12-09T10:00:00+03:00');
let r3 = ayarHazirla(r2.ayar, { cikan: ['s3'], gizli: { s2: '2026-12-15' } }, { tracks, simdi: ertesi });
assert.deepEqual(r3.ayar.surumler.map((v) => v.gun), ['2026-12-09', '2026-12-10']);
assert.match(r3.ozet, /eklendi: Şarkı 1/);
assert.ok(hiddenOnDay(r3.ayar, gunNo('2026-12-09')).has('s1'), 'başlamış gün değişmez');
assert.ok(!hiddenOnDay(r3.ayar, gunNo('2026-12-10')).has('s1'));

// bugünkü hâle dönmek bekleyen değişikliği siler
let r4 = ayarHazirla(r3.ayar, { cikan: ['s1', 's3'], gizli: { s2: '2026-12-15' } }, { tracks, simdi: ertesi });
assert.deepEqual(r4.ayar.surumler.map((v) => v.gun), ['2026-12-09']);

// hatalar
assert.match(ayarHazirla(null, { cikan: [], gizli: { s2: '15.12.2026' } }, ops).hata, /tarih/);
assert.match(ayarHazirla(null, { cikan: [], gizli: { s2: '2028-01-01' } }, ops).hata, /1 yıl/);
assert.match(ayarHazirla(null, { cikan: tracks.slice(0, 11).map((t) => t.id) }, ops).hata, new RegExp(`en az ${EN_AZ_SARKI}`));
assert.ok(!ayarHazirla(null, { cikan: tracks.slice(0, 10).map((t) => t.id) }, ops).hata, '30 kalırsa olur');
assert.match(ayarHazirla(null, { cikan: ['s5'] }, { ...ops, kilitli: new Set(['s5']) }).hata, /prömiyer/);
// listeden kalkmış şarkı sessizce düşer; yarın bitecek gizleme bir şey değiştirmez
r = ayarHazirla(null, { cikan: ['yok-artik'], gizli: { s4: '2026-12-09' } }, ops);
assert.equal(r.ayar.surumler.length, 0);
assert.equal(r.degisti, false);

// eski sürümler budanır: 8 günden eskilerden sadece sonuncusu kalır
const eski = { surumler: ['2026-11-01', '2026-11-20', '2026-11-28', '2026-12-03'].map((gun, i) => ({ gun, cikan: [`s${i}`], gizli: {} })) };
r = ayarHazirla(eski, { cikan: ['s9'] }, ops);
assert.deepEqual(r.ayar.surumler.map((v) => v.gun), ['2026-11-28', '2026-12-03', '2026-12-09']);
assert.deepEqual(surumBul(r.ayar, '2026-12-05').cikan, ['s3']);
assert.equal(gunEkle('2026-12-31', 1), '2027-01-01');

// prömiyer kilidi
const k = kilitliSarkilar({ premieres: [{ trackId: 's7', at: '2026-12-12T23:50:00+03:00' }, { trackId: 's8', at: '2026-11-01T00:00:00+03:00' }] }, simdi);
assert.deepEqual([...k], ['s7']);

console.log('şarkı ekle/çıkar/gizle testleri geçti');

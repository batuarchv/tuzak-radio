// Prömiyer kopyalama testi: node test/prömiyer.test.mjs
import assert from 'node:assert';
import { _test } from '../src/index.js';
const { releaseDuePremieres, windowStart } = _test;
function bucket(name, init = {}) {
  const m = new Map(Object.entries(init));
  return { m, name,
    async get(k) { env.ops++; if (!m.has(k)) return null; const v = m.get(k); return { body: v, httpMetadata: {}, json: async () => JSON.parse(v) }; },
    async head(k) { env.ops++; return m.has(k) ? {} : null; },
    async put(k, v) { env.ops++; m.set(k, typeof v === 'string' ? v : v); } };
}
const env = { ops: 0 };
const at = Date.now() + 10 * 60 * 1000;
const keys = ['audio/yeni.mp3', 'clips/yeni/master.m3u8'];
for (let i = 0; i < 2; i++) keys.push(`clips/yeni/${i}/index.m3u8`, `clips/yeni/${i}/video.ts`);
// büyük eski formatlı prömiyer de dene: 120 parça
const big = ['audio/eski.mp3', 'clips/eski/master.m3u8'];
for (let i = 0; i < 120; i++) big.push(`clips/eski/0/p${String(i).padStart(3,'0')}.ts`);
const gizli = {};
[...keys, ...big].forEach((k) => (gizli[k] = 'x'));
gizli['premieres.json'] = JSON.stringify({ premieres: [
  { trackId: 'yeni', at: new Date(at).toISOString(), keys },
  { trackId: 'eski', at: new Date(at).toISOString(), keys: big },
  { trackId: 'bozuk', at: 'yarin', keys: ['audio/bozuk.mp3'] },
]});
env.GIZLI = bucket('gizli', gizli); env.MEDYA = bucket('medya');
const realNow = Date.now; let fake = realNow();
Date.now = () => fake;
const log = [];
for (let min = -12; min <= 1; min++) {
  fake = at + min * 60000 + 5000; // her dakikanın 5. saniyesi
  env.ops = 0;
  await releaseDuePremieres(env);
  const pub = [...env.MEDYA.m.keys()];
  log.push(`T${min>=0?'+':''}${min}dk: ops=${env.ops} açık=${pub.length} yeni-ses=${pub.includes('audio/yeni.mp3')} eski-ses=${pub.includes('audio/eski.mp3')}`);
  assert.ok(env.ops <= 50, `50 sınırı aşıldı: ${env.ops}`);
  if (fake < at - 90000) assert.ok(![...env.MEDYA.m.keys()].some((k) => k.startsWith('audio/')), 'ses erken açıldı');
}
console.log(log.join('\n'));
const man = JSON.parse(env.GIZLI.m.get('premieres.json'));
console.log(man.premieres.map((p) => `${p.trackId}: ${p.released ? 'açıldı' : 'kapalı'}`).join(', '));
console.log('bozuk dosya açık mı:', env.MEDYA.m.has('audio/bozuk.mp3'));

assert.ok(man.premieres.find((p) => p.trackId === 'yeni').released);
assert.ok(man.premieres.find((p) => p.trackId === 'eski').released);
assert.ok(!env.MEDYA.m.has('audio/bozuk.mp3'));
Date.now = realNow;
console.log('TAMAM');

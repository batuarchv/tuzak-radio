// Tuzak Radio Worker
// 1) /api/time  → herkesin aynı saati kullanması için sunucu saati
// 2) Her dakika çalışan zamanlayıcı → prömiyer dosyalarını saati gelince gizli kovadan
//    herkese açık kovaya kopyalar. O saate kadar dosyanın herkese açık bir kopyası yoktur.
//
// Bağlantılar (wrangler.toml):
//   MEDYA  → herkese açık R2 kovası (medya.tuzakradio.com)
//   GIZLI  → gizli R2 kovası (prömiyerler + premieres.json). Bu kovanın public erişimi,
//            r2.dev adresi ve custom domain'i KAPALI olmalı. Worker dışarıya bu kovadan
//            hiçbir şey sunmaz; sadece zamanı gelince kopyalar.
//
// Ücretsiz planda bir Worker çalışması en fazla 50 R2 işlemi yapabilir. Bu yüzden kopyalama
// parça parça yapılır, ilerleme premieres.json'a yazılır ve bir sonraki dakika kaldığı yerden
// devam eder. Büyük prömiyerler buna göre biraz daha erken açılmaya başlar.

import { Dinleyiciler, sayac } from './dinleyici.js';
import { adminIstek } from './admin.js';

export { Dinleyiciler };

const RELEASE_EARLY_MS = 90 * 1000; // ses dosyası prömiyerden en geç 90 sn önce açılır (önbelleğe yetişsin)
const OP_BUDGET = 44;               // 50 sınırının altında kal (manifest okuma/yazma dahil)
const KEYS_PER_RUN = 18;            // 18 dosya × (oku + yaz) = 36 işlem (tools/ortak.py ile aynı)
const MANIFEST_TTL_MS = 5 * 60 * 1000;
const LAZY_RETRY_MS = 30 * 1000;

// Önce klip görüntüsü, sonra listeler, en son ses: bir dosya yarım açılırsa kimse
// kırık bir prömiyer görmez, ses de olabilecek en geç anda açılır.
function rank(key) {
  if (key.endsWith('.ts')) return 0;
  if (key.endsWith('index.m3u8')) return 1;
  if (key.endsWith('.m3u8') || key.startsWith('covers/')) return 2;
  return 3; // audio/*.mp3
}
const sortKeys = (keys) => [...keys].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));

// Prömiyerin kopyalanmaya başlayacağı an
function windowStart(p) {
  const at = Date.parse(p.at);
  if (!Number.isFinite(at)) return Infinity; // bozuk tarih: asla açma
  const runs = Math.ceil((p.keys || []).length / KEYS_PER_RUN);
  return at - RELEASE_EARLY_MS - runs * 60 * 1000; // 1 dk pay;
}

function validKey(key) {
  return typeof key === 'string' && /^(audio\/[\w.-]+\.mp3|clips\/[\w.-]+\/[\w./-]+|covers\/[\w.-]+\.(jpg|jpeg|png|webp))$/.test(key) && !key.includes('..');
}

let cached = null;      // { manifest, readAt }
let lastLazyRun = 0;

async function releaseDuePremieres(env) {
  let ops = 1;
  const manifestObj = await env.GIZLI.get('premieres.json');
  if (!manifestObj) return { released: 0 };
  const manifest = await manifestObj.json();
  const nowMs = Date.now();
  let released = 0;
  let changed = false;

  for (const p of manifest.premieres || []) {
    if (p.released) continue;
    if (nowMs < windowStart(p)) continue;
    const done = new Set(p.done || []);
    const todo = sortKeys(p.keys || []).filter((k) => !done.has(k) && validKey(k));
    // Ses dosyası en son ve sadece son 90 saniyede açılır
    const at = Date.parse(p.at);
    let copiedThisRun = 0;
    for (const key of todo) {
      if (rank(key) === 3 && nowMs < at - RELEASE_EARLY_MS) break;
      if (copiedThisRun >= KEYS_PER_RUN || ops + 2 > OP_BUDGET) break;
      const obj = await env.GIZLI.get(key);
      ops++;
      if (obj) {
        await env.MEDYA.put(key, obj.body, { httpMetadata: obj.httpMetadata });
        ops++;
        released++;
        copiedThisRun++;
      } else if (!(await env.MEDYA.head(key))) {
        ops++;
        console.log(`Eksik dosya: ${key} (gizli kovada da açık kovada da yok)`);
        continue; // done'a ekleme; 6_yukle.py tekrar çalışınca gelir
      } else {
        ops++;
      }
      done.add(key);
      changed = true;
    }
    p.done = [...done];
    if ((p.keys || []).filter(validKey).every((k) => done.has(k))) {
      p.released = new Date().toISOString();
      delete p.done;
      changed = true;
    }
    if (ops + 2 > OP_BUDGET) break;
  }

  if (changed) {
    await env.GIZLI.put('premieres.json', JSON.stringify(manifest, null, 2), {
      httpMetadata: { contentType: 'application/json' },
    });
  }
  cached = { manifest, readAt: Date.now() };
  if (released) console.log(`Prömiyer: ${released} dosya açıldı`);
  return { released };
}

// Yedek tetik: zamanlayıcı gecikirse, dinleyicilerin /api/time istekleri prömiyeri açar.
// Manifest her izolatta 5 dk önbellekte tutulur; R2'ye her istekte gidilmez.
async function lazyCheck(env) {
  const nowMs = Date.now();
  if (!cached || nowMs - cached.readAt > MANIFEST_TTL_MS) {
    const obj = await env.GIZLI.get('premieres.json');
    cached = { manifest: obj ? await obj.json() : { premieres: [] }, readAt: nowMs };
  }
  const due = (cached.manifest.premieres || []).some((p) => !p.released && nowMs >= windowStart(p));
  if (due && nowMs - lastLazyRun > LAZY_RETRY_MS) {
    lastLazyRun = nowMs;
    await releaseDuePremieres(env);
  }
}

function cors(req, env) {
  const origin = req.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (origin && allowed.includes(origin)) {
    return { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
  }
  return {};
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const headers = cors(req, env);

    if (req.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...headers, 'Access-Control-Allow-Methods': 'GET, POST',
          'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400',
        },
      });
    }

    if (url.pathname.startsWith('/api/admin/')) return adminIstek(req, env, url);

    // Dinleyici "buradayım" sinyali (ana site, şarkı geçişlerinde)
    if (url.pathname === '/api/ping' && req.method === 'POST') {
      if (!headers['Access-Control-Allow-Origin'] && req.headers.get('Origin')) return new Response(null, { status: 403 });
      const body = await req.text();
      if (body.length > 200) return new Response(null, { status: 413, headers });
      const r = await sayac(env).fetch('https://do/ping', { method: 'POST', body });
      return new Response(await r.text(), { headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    }
    if (url.pathname === '/api/dinleyici' && req.method === 'GET') {
      const r = await sayac(env).fetch('https://do/sayi');
      const { n } = await r.json();
      return new Response(JSON.stringify({ n }), {
        headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=15' },
      });
    }

    if (req.method !== 'GET') return new Response('Yok', { status: 405, headers });

    if (url.pathname === '/api/time') {
      ctx.waitUntil(lazyCheck(env).catch((e) => console.log('lazyCheck', e)));
      return new Response(JSON.stringify({ now: Date.now() }), {
        headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      });
    }

    // Sadece kendi işlerimize cevap veriyoruz; gizli kovadan hiçbir şey sunulmaz.
    return new Response('Yok', { status: 404, headers });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(releaseDuePremieres(env));
  },
};

// Testler için
export const _test = { windowStart, sortKeys, validKey, releaseDuePremieres, rank };

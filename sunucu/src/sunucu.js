// Tuzak Radio API — DigitalOcean sunucusunda Worker kodunu (worker/src) DEĞİŞTİRMEDEN çalıştırır.
//
// Cloudflare'deki parçaların karşılığı:
//   R2 kovaları (MEDYA, GIZLI)   → aynı R2 kovaları, S3 API ile (medya Cloudflare'de kalıyor)
//   Durable Objects              → SQLite dosyası (kalici.js)
//   Dakikalık cron               → her dakikanın başında scheduled()
//   [vars] (wrangler.toml)       → aynı dosyadan okunur; tek kaynak
//
// Caddy önde durur (HTTPS, statik site); /api/* isteklerini buraya (127.0.0.1:8787) iletir.
// Çalıştır:  node src/sunucu.js     (ayarlar: /etc/tuzak/api.env ya da sunucu/.env)
import http from 'node:http';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker, { Dinleyiciler, Bildirimler } from '../../worker/src/index.js';
import { s3Kova, yerelKova } from './r2.js';
import { veritabani, adAlani } from './kalici.js';

const BURASI = path.dirname(fileURLToPath(import.meta.url));
const MAX_GOVDE = 64 * 1024; // API'ye gelen en büyük istek (site.json kaydı vs.)

function envDosyasi(dosya) {
  if (!existsSync(dosya)) return;
  for (const satir of readFileSync(dosya, 'utf8').replace(/^﻿/, '').split(/\r?\n/)) {
    const s = satir.trim();
    if (!s || s.startsWith('#') || !s.includes('=')) continue;
    const i = s.indexOf('=');
    const k = s.slice(0, i).trim();
    if (!(k in process.env)) process.env[k] = s.slice(i + 1).trim().replace(/^["']|["']$/g, '');
  }
}

// wrangler.toml'daki [vars] tablosu (sadece düz "anahtar = metin" satırları)
function wranglerDegiskenleri() {
  const metin = readFileSync(path.join(BURASI, '../../worker/wrangler.toml'), 'utf8');
  const out = {};
  let icinde = false;
  for (const satir of metin.split(/\r?\n/)) {
    const s = satir.trim();
    if (s.startsWith('[')) { icinde = s === '[vars]'; continue; }
    const m = icinde && s.match(/^([A-Z_][A-Z0-9_]*)\s*=\s*"([^"]*)"/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export async function ortamKur() {
  envDosyasi(process.env.TUZAK_ENV || '/etc/tuzak/api.env');
  envDosyasi(path.join(BURASI, '../.env'));
  const e = process.env;
  const env = { ...wranglerDegiskenleri() };
  for (const k of Object.keys(env)) if (e[k]) env[k] = e[k]; // sunucuda üzerine yazılabilir
  if (e.VAPID_JWK) env.VAPID_JWK = e.VAPID_JWK;

  if (e.R2_YEREL) {
    env.MEDYA = yerelKova(path.join(e.R2_YEREL, 'medya'));
    env.GIZLI = yerelKova(path.join(e.R2_YEREL, 'gizli'));
  } else {
    const eksik = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'].filter((k) => !e[k]);
    if (eksik.length) throw new Error(`Ayar eksik: ${eksik.join(', ')} (bkz. sunucu/.env.example)`);
    const ayar = { hesap: e.R2_ACCOUNT_ID, anahtar: e.R2_ACCESS_KEY_ID, sir: e.R2_SECRET_ACCESS_KEY };
    env.MEDYA = await s3Kova(e.R2_BUCKET || 'tuzak-medya', ayar);
    env.GIZLI = await s3Kova(e.R2_PRIVATE_BUCKET || 'tuzak-gizli', ayar);
  }

  const veriKlasoru = e.TUZAK_VERI || path.join(BURASI, '../veri');
  mkdirSync(veriKlasoru, { recursive: true });
  const db = veritabani(path.join(veriKlasoru, 'kalici.sqlite'));
  env.DINLEYICI = adAlani(db, 'Dinleyiciler', Dinleyiciler, env);
  env.BILDIRIM = adAlani(db, 'Bildirimler', Bildirimler, env);
  env.BILDIRIM.bekleyenleriUyandir();
  return { env, db };
}

// ctx.waitUntil: cevap gittikten sonra da işi bitir, hatayı kaydet
function baglam() {
  return { waitUntil: (p) => Promise.resolve(p).catch((e) => console.error('arka plan işi hatası', e)), passThroughOnException() {} };
}

async function govdeOku(req) {
  const parcalar = [];
  let boy = 0;
  for await (const p of req) {
    boy += p.length;
    if (boy > MAX_GOVDE) throw Object.assign(new Error('çok büyük'), { durum: 413 });
    parcalar.push(p);
  }
  return Buffer.concat(parcalar);
}

export function sunucuKur(env) {
  return http.createServer(async (req, res) => {
    try {
      // Caddy Host başlığını olduğu gibi iletir. X-Forwarded-Host'a bakılmaz: istemci taklit edebilir
      // (panelin "admin adresi mi?" kontrolü buna dayanıyor).
      const host = String(req.headers.host || 'tuzakradio.com').trim();
      const url = `https://${host}${req.url}`;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (v === undefined || k.startsWith(':')) continue;
        for (const tek of Array.isArray(v) ? v : [v]) headers.append(k, tek);
      }
      const govdeVar = req.method !== 'GET' && req.method !== 'HEAD';
      const istek = new Request(url, { method: req.method, headers, body: govdeVar ? await govdeOku(req) : undefined });
      const cevap = await worker.fetch(istek, env, baglam());

      const basliklar = {};
      cevap.headers.forEach((v, k) => { if (k !== 'set-cookie') basliklar[k] = v; });
      const cerezler = cevap.headers.getSetCookie();
      if (cerezler.length) basliklar['set-cookie'] = cerezler;
      res.writeHead(cevap.status, basliklar);
      res.end(cevap.body && req.method !== 'HEAD' ? Buffer.from(await cevap.arrayBuffer()) : undefined);
    } catch (e) {
      if (e.durum !== 413) console.error('istek hatası', req.method, req.url, e);
      if (!res.headersSent) res.writeHead(e.durum || 500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(e.durum === 413 ? 'Çok büyük' : 'Sunucu hatası');
    }
  });
}

// Her dakikanın başında (Cloudflare'deki "* * * * *" gibi)
export function zamanlayiciKur(env) {
  let durdu = false;
  let t;
  const calistir = async () => {
    if (durdu) return;
    const simdi = Date.now();
    try {
      await worker.scheduled({ cron: '* * * * *', scheduledTime: simdi }, env, baglam());
    } catch (e) { console.error('zamanlayıcı hatası', e); }
    t = setTimeout(calistir, 60000 - (Date.now() % 60000) + 50);
  };
  t = setTimeout(calistir, 60000 - (Date.now() % 60000) + 50);
  return () => { durdu = true; clearTimeout(t); };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { env } = await ortamKur();
  const port = Number(process.env.PORT || 8787);
  const adres = process.env.HOST || '127.0.0.1';
  sunucuKur(env).listen(port, adres, () => console.log(`Tuzak API: http://${adres}:${port}  (R2: ${process.env.R2_YEREL ? 'yerel klasör' : 'Cloudflare'})`));
  zamanlayiciKur(env);
}

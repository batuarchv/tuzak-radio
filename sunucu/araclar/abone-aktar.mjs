// Bildirim abonelerini Cloudflare'den sunucuya taşır.
//
// 1. Panele sahip olarak gir, tarayıcıda aç:  https://admin.tuzakradio.com/api/admin/bildirim/disa-aktar
//    → tuzak-aboneler.json iner.
// 2. Dosyayı sunucuya kopyala ve:  node araclar/abone-aktar.mjs tuzak-aboneler.json
//
// Aynı aboneyi iki kez eklemez (anahtar endpoint'in özeti, Worker'daki gibi). Prömiyer bildirimlerinin
// "gönderildi" kaydı da taşınır: taşıma sırasında kimseye aynı bildirim iki kez gitmez.
import { readFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { veritabani } from '../src/kalici.js';

const dosya = process.argv[2];
if (!dosya) {
  console.error('Kullanım: node araclar/abone-aktar.mjs tuzak-aboneler.json');
  process.exit(1);
}
const veri = JSON.parse(readFileSync(dosya, 'utf8'));
const aboneler = Array.isArray(veri.aboneler) ? veri.aboneler : [];

const veriKlasoru = process.env.TUZAK_VERI || path.join(path.dirname(fileURLToPath(import.meta.url)), '../veri');
mkdirSync(veriKlasoru, { recursive: true });
const db = veritabani(path.join(veriKlasoru, 'kalici.sqlite'));
const yaz = db.prepare('INSERT INTO kv (ad, k, v) VALUES (?, ?, ?) ON CONFLICT (ad, k) DO UPDATE SET v = excluded.v');
const AD = 'Bildirimler:tek';

let n = 0;
db.exec('BEGIN');
for (const a of aboneler) {
  if (!a || typeof a.endpoint !== 'string' || !a.keys) continue;
  const k = `abone:${createHash('sha256').update(a.endpoint).digest('base64url')}`;
  yaz.run(AD, k, JSON.stringify(a));
  n++;
}
if (veri.gonderildi && typeof veri.gonderildi === 'object') yaz.run(AD, 'premiyer-gonderildi', JSON.stringify(veri.gonderildi));
db.exec('COMMIT');
db.close();
console.log(`${n} abone aktarıldı (${aboneler.length - n} geçersiz atlandı).`);

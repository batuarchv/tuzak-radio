// Worker'daki R2 bağlantısının (env.MEDYA, env.GIZLI) Node karşılığı.
// Worker kodu değişmesin diye aynı yöntemler: get, head, put, delete, list.
//
// İki mod:
//   - S3: gerçek Cloudflare R2 (sunucuda). Anahtarlar .env'den.
//   - yerel klasör: test ve geliştirme için (R2_YEREL=/bir/klasör). Gerçek kovaya hiç dokunmaz.
import { promises as fs } from 'node:fs';
import path from 'node:path';

const metin = new TextDecoder();

// Worker'ın R2Object'ine benzeyen nesne (gövde bellekte; dosyalar birkaç MB)
function nesne(key, veri, httpMetadata = {}, customMetadata = {}) {
  const govde = veri ? Buffer.from(veri) : null;
  return {
    key,
    size: govde ? govde.length : 0,
    httpMetadata,
    customMetadata,
    body: govde,
    text: async () => metin.decode(govde),
    json: async () => JSON.parse(metin.decode(govde)),
    arrayBuffer: async () => govde.buffer.slice(govde.byteOffset, govde.byteOffset + govde.length),
  };
}

async function bayta(deger) {
  if (deger == null) return Buffer.alloc(0);
  if (typeof deger === 'string') return Buffer.from(deger);
  if (Buffer.isBuffer(deger) || deger instanceof Uint8Array) return Buffer.from(deger);
  if (deger instanceof ArrayBuffer) return Buffer.from(deger);
  if (typeof deger.getReader === 'function') return Buffer.from(await new Response(deger).arrayBuffer());
  if (typeof deger.arrayBuffer === 'function') return Buffer.from(await deger.arrayBuffer());
  return Buffer.from(String(deger));
}

// ---------- Gerçek R2 (S3 API) ----------
export async function s3Kova(bucket, ayar) {
  const s3mod = await import('@aws-sdk/client-s3');
  const { S3Client, GetObjectCommand, HeadObjectCommand, PutObjectCommand, DeleteObjectCommand,
    DeleteObjectsCommand, ListObjectsV2Command } = s3mod;
  const s3 = new S3Client({
    region: 'auto',
    endpoint: `https://${ayar.hesap}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: ayar.anahtar, secretAccessKey: ayar.sir },
    maxAttempts: 4,
  });
  const yok = (e) => e?.$metadata?.httpStatusCode === 404 || e?.name === 'NoSuchKey' || e?.name === 'NotFound';
  const meta = (r) => ({ contentType: r.ContentType, cacheControl: r.CacheControl });

  return {
    async get(key) {
      try {
        const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        return nesne(key, await r.Body.transformToByteArray(), meta(r), r.Metadata || {});
      } catch (e) { if (yok(e)) return null; throw e; }
    },
    async head(key) {
      try {
        const r = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return { ...nesne(key, null, meta(r), r.Metadata || {}), size: r.ContentLength };
      } catch (e) { if (yok(e)) return null; throw e; }
    },
    async put(key, deger, secenek = {}) {
      const h = secenek.httpMetadata || {};
      await s3.send(new PutObjectCommand({
        Bucket: bucket, Key: key, Body: await bayta(deger),
        ContentType: h.contentType, CacheControl: h.cacheControl, Metadata: secenek.customMetadata,
      }));
    },
    async delete(keys) {
      const liste = Array.isArray(keys) ? keys : [keys];
      if (liste.length === 1) await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: liste[0] }));
      else if (liste.length) {
        await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: liste.map((Key) => ({ Key })) } }));
      }
    },
    async list({ prefix, cursor, limit = 1000, include = [] } = {}) {
      const r = await s3.send(new ListObjectsV2Command({
        Bucket: bucket, Prefix: prefix, ContinuationToken: cursor, MaxKeys: Math.min(limit, 1000),
      }));
      let objects = (r.Contents || []).map((o) => ({ key: o.Key, size: o.Size, customMetadata: {} }));
      // S3 listesi özel bilgileri (customMetadata) vermez: istenirse tek tek okunur (panel geçmişi, birkaç düzine)
      if (include.includes('customMetadata')) {
        objects = await Promise.all(objects.map(async (o) => ({ ...o, customMetadata: (await this.head(o.key))?.customMetadata || {} })));
      }
      return { objects, truncated: !!r.IsTruncated, cursor: r.NextContinuationToken };
    },
  };
}

// ---------- Yerel klasör (test) ----------
export function yerelKova(kok) {
  const yol = (key) => {
    const p = path.resolve(kok, key);
    if (!p.startsWith(path.resolve(kok) + path.sep)) throw new Error('geçersiz anahtar');
    return p;
  };
  const metaYol = (key) => `${yol(key)}.__meta.json`;
  const metaOku = async (key) => JSON.parse(await fs.readFile(metaYol(key), 'utf8').catch(() => '{}'));

  async function hepsi(dizin, onek = '') {
    const out = [];
    for (const g of await fs.readdir(dizin, { withFileTypes: true }).catch(() => [])) {
      const k = onek ? `${onek}/${g.name}` : g.name;
      if (g.isDirectory()) out.push(...(await hepsi(path.join(dizin, g.name), k)));
      else if (!g.name.endsWith('.__meta.json')) out.push(k);
    }
    return out;
  }

  return {
    async get(key) {
      const veri = await fs.readFile(yol(key)).catch(() => null);
      if (!veri) return null;
      const m = await metaOku(key);
      return nesne(key, veri, m.httpMetadata, m.customMetadata);
    },
    async head(key) {
      const s = await fs.stat(yol(key)).catch(() => null);
      if (!s) return null;
      const m = await metaOku(key);
      return { ...nesne(key, null, m.httpMetadata, m.customMetadata), size: s.size };
    },
    async put(key, deger, secenek = {}) {
      await fs.mkdir(path.dirname(yol(key)), { recursive: true });
      await fs.writeFile(yol(key), await bayta(deger));
      await fs.writeFile(metaYol(key), JSON.stringify({ httpMetadata: secenek.httpMetadata || {}, customMetadata: secenek.customMetadata || {} }));
    },
    async delete(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) {
        await fs.rm(yol(k), { force: true });
        await fs.rm(metaYol(k), { force: true });
      }
    },
    async list({ prefix = '', include = [] } = {}) {
      const keys = (await hepsi(kok)).filter((k) => k.startsWith(prefix)).sort();
      const objects = await Promise.all(keys.map(async (key) => ({
        key, customMetadata: include.includes('customMetadata') ? (await metaOku(key)).customMetadata || {} : {},
      })));
      return { objects, truncated: false, cursor: undefined };
    },
  };
}

// Worker'daki Durable Object'lerin (Dinleyiciler, Bildirimler) Node karşılığı.
// Worker kodu değişmesin diye aynı arayüz: env.X.idFromName(ad) → env.X.get(id).fetch(...)
// ve sınıfın içinde this.state.storage (get/put/delete/list/setAlarm).
//
// Veri tek bir SQLite dosyasında durur (sunucu yeniden başlasa da aboneler, zirve vs. kalır).
// Cloudflare'de olduğu gibi her nesneye gelen istekler SIRAYLA işlenir (aynı anda iki istek
// aynı veriyi bozmasın). Kurulmuş alarmlar sunucu yeniden başlayınca yeniden kurulur.
import { DatabaseSync } from 'node:sqlite';

export function veritabani(dosya) {
  const db = new DatabaseSync(dosya);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS kv (ad TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (ad, k));
    CREATE TABLE IF NOT EXISTS alarm (ad TEXT PRIMARY KEY, zaman INTEGER NOT NULL);
  `);
  return db;
}

function depolama(db, ad, alarmKur) {
  const q = {
    get: db.prepare('SELECT v FROM kv WHERE ad = ? AND k = ?'),
    put: db.prepare('INSERT INTO kv (ad, k, v) VALUES (?, ?, ?) ON CONFLICT (ad, k) DO UPDATE SET v = excluded.v'),
    del: db.prepare('DELETE FROM kv WHERE ad = ? AND k = ?'),
    hepsi: db.prepare('SELECT k, v FROM kv WHERE ad = ? ORDER BY k'),
    alarmAl: db.prepare('SELECT zaman FROM alarm WHERE ad = ?'),
    alarmYaz: db.prepare('INSERT INTO alarm (ad, zaman) VALUES (?, ?) ON CONFLICT (ad) DO UPDATE SET zaman = excluded.zaman'),
    alarmSil: db.prepare('DELETE FROM alarm WHERE ad = ?'),
  };
  const oku = (k) => { const r = q.get.get(ad, k); return r ? JSON.parse(r.v) : undefined; };

  return {
    async get(k) {
      if (Array.isArray(k)) return new Map(k.map((x) => [x, oku(x)]).filter(([, v]) => v !== undefined));
      return oku(k);
    },
    async put(k, v) {
      const yaz = (kk, vv) => q.put.run(ad, kk, JSON.stringify(vv));
      if (typeof k === 'object' && k !== null) for (const [kk, vv] of Object.entries(k)) yaz(kk, vv);
      else yaz(k, v);
    },
    async delete(k) {
      if (Array.isArray(k)) { let n = 0; for (const x of k) n += Number(q.del.run(ad, x).changes); return n; }
      return Number(q.del.run(ad, k).changes) > 0;
    },
    async list({ prefix = '', start, startAfter, end, limit, reverse } = {}) {
      let satirlar = q.hepsi.all(ad).filter((r) => r.k.startsWith(prefix)
        && (start === undefined || r.k >= start) && (startAfter === undefined || r.k > startAfter)
        && (end === undefined || r.k < end));
      if (reverse) satirlar.reverse();
      if (limit !== undefined) satirlar = satirlar.slice(0, limit);
      return new Map(satirlar.map((r) => [r.k, JSON.parse(r.v)]));
    },
    async getAlarm() { const r = q.alarmAl.get(ad); return r ? Number(r.zaman) : null; },
    async setAlarm(zaman) {
      const t = zaman instanceof Date ? zaman.getTime() : Number(zaman);
      q.alarmYaz.run(ad, t);
      alarmKur(t);
    },
    async deleteAlarm() { q.alarmSil.run(ad); alarmKur(null); },
    _alarmTemizle() { q.alarmSil.run(ad); },
  };
}

// env.DINLEYICI / env.BILDIRIM yerine geçen ad alanı
export function adAlani(db, tur, Sinif, env) {
  const nesneler = new Map();

  function nesne(id) {
    if (nesneler.has(id)) return nesneler.get(id);
    const ad = `${tur}:${id}`;
    let sira = Promise.resolve();
    let zamanlayici = null;
    // İstekleri ve alarmı sırayla çalıştır
    const sirala = (is) => {
      const sonuc = sira.then(is, is);
      sira = sonuc.catch(() => {});
      return sonuc;
    };
    const alarmKur = (t) => {
      clearTimeout(zamanlayici);
      zamanlayici = null;
      if (t == null) return;
      zamanlayici = setTimeout(() => sirala(async () => {
        storage._alarmTemizle();
        try { await ornek.alarm?.(); } catch (e) { console.error(`[${ad}] alarm hatası`, e); }
      }), Math.max(0, t - Date.now()));
    };
    const storage = depolama(db, ad, alarmKur);
    const ornek = new Sinif({ storage, id: { toString: () => id, name: id } }, env);
    // Sunucu kapanıp açıldıysa bekleyen alarmı yeniden kur
    storage.getAlarm().then((t) => { if (t != null) alarmKur(t); });

    const kayit = {
      fetch: (girdi, init) => sirala(() => ornek.fetch(girdi instanceof Request ? girdi : new Request(girdi, init))),
    };
    nesneler.set(id, kayit);
    return kayit;
  }

  return {
    idFromName: (ad) => String(ad),
    get: (id) => nesne(String(id)),
    // Açılışta: alarmı bekleyen nesneleri (yarım kalmış bildirim gönderimi) ayağa kaldır
    bekleyenleriUyandir() {
      const onek = `${tur}:`;
      for (const r of db.prepare('SELECT ad FROM alarm WHERE ad LIKE ?').all(`${onek}%`)) nesne(r.ad.slice(onek.length));
    },
  };
}

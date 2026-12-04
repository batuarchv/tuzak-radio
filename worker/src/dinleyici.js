// Anlık dinleyici sayısı (Durable Object: tüm dünyada tek bir sayaç).
//
// Her telefon şarkı geçişlerinde (ve en geç 4 dakikada bir) /api/ping ile "buradayım" der.
// Son PENCERE_MS içinde ping atan cihaz sayısı = dinleyici. Telefon kilitliyken de doğru,
// çünkü sıradaki şarkıyı başlatmak için sayfa zaten çalışmak zorunda.
// Kimlik rastgele bir sayı; isim, IP vs. tutulmaz.

const PENCERE_MS = 6 * 60 * 1000;
const MAX_CIHAZ = 20000; // kötü niyetli doldurmaya karşı üst sınır

export class Dinleyiciler {
  constructor(state) {
    this.state = state;
    this.seen = new Map(); // id → son görülme (ms)
    this.peak = null;      // { gun: 'YYYY-MM-DD', n }
  }

  prune(now) {
    for (const [id, at] of this.seen) if (now - at > PENCERE_MS) this.seen.delete(id);
  }

  async loadPeak() {
    if (this.peak) return this.peak;
    this.peak = (await this.state.storage.get('peak')) || { gun: '', n: 0 };
    return this.peak;
  }

  async notePeak(now, n) {
    const gun = new Date(now + 3 * 3600 * 1000).toISOString().slice(0, 10); // Türkiye günü
    const p = await this.loadPeak();
    if (p.gun !== gun) { p.gun = gun; p.n = 0; }
    if (n > p.n) {
      p.n = n;
      p.at = now;
      await this.state.storage.put('peak', p);
    }
  }

  async fetch(req) {
    const url = new URL(req.url);
    const now = Date.now();
    if (url.pathname === '/ping' && req.method === 'POST') {
      const { id } = await req.json().catch(() => ({}));
      if (typeof id === 'string' && /^[a-z0-9]{8,32}$/.test(id) && (this.seen.has(id) || this.seen.size < MAX_CIHAZ)) {
        this.seen.set(id, now);
      }
      this.prune(now);
      await this.notePeak(now, this.seen.size);
      return Response.json({ n: this.seen.size });
    }
    if (url.pathname === '/sayi') {
      this.prune(now);
      const p = await this.loadPeak();
      const gun = new Date(now + 3 * 3600 * 1000).toISOString().slice(0, 10);
      return Response.json({ n: this.seen.size, bugunEnCok: p.gun === gun ? p.n : this.seen.size, enCokSaat: p.gun === gun ? p.at : null });
    }
    return new Response('Yok', { status: 404 });
  }
}

export function sayac(env) {
  return env.DINLEYICI.get(env.DINLEYICI.idFromName('tek'));
}

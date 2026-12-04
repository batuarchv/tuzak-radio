// Ortak saat: telefonların saati birkaç saniye kayık olabilir.
// Sunucunun saatini öğrenip farkı (offset) hesaplıyoruz; herkes aynı saate göre çalıyor.

let offset = 0;
let synced = false;
// Test paneli için: son eşitlemenin yöntemi, belirsizliği ve zamanı
export const clockInfo = { method: 'cihaz saati', rtt: null, at: null };

export function now() {
  return Date.now() + offset;
}

async function sampleApi(url) {
  // Gidiş-dönüş süresi performance.now ile (hassas), ama karşılaştırma Date.now ile: offset Date.now'a
  // ekleniyor ve performance.now cihaz uyurken ilerlemiyor (1 saat kilitli kalan telefon 1 saat kayardı).
  const t0 = performance.now();
  const res = await fetch(url, { cache: 'no-store' });
  const t1 = performance.now();
  const d1 = Date.now();
  if (!res.ok) throw new Error('time api');
  const { now: server } = await res.json();
  const rtt = t1 - t0;
  return { offset: server + rtt / 2 - d1, rtt };
}

// Yedek yöntem (Worker yoksa): sitenin Date başlığı saniye hassasiyetinde.
// Saniyenin değiştiği anı yakalayarak ~0.1 sn hassasiyete iniyoruz.
async function sampleDateHeader() {
  const head = async () => {
    const t0 = performance.now();
    const res = await fetch(`${location.origin}/?_t=${Math.random()}`, { method: 'HEAD', cache: 'no-store' });
    const t1 = performance.now();
    const d1 = Date.now();
    const d = res.headers.get('date');
    if (!d) throw new Error('no date header');
    return { mid: d1 - (t1 - t0) / 2, sec: Date.parse(d), rtt: t1 - t0 };
  };
  let prev = await head();
  for (let i = 0; i < 14; i++) {
    await new Promise((r) => setTimeout(r, 90));
    const cur = await head();
    if (cur.sec > prev.sec) {
      // Saniye prev.mid ile cur.mid arasında değişti
      const boundary = (prev.mid + cur.mid) / 2;
      return { offset: cur.sec - boundary, rtt: cur.mid - prev.mid };
    }
    prev = cur;
  }
  return { offset: prev.sec + 500 - prev.mid, rtt: 1000 };
}

export async function syncClock(apiBase = '') {
  // İlk açılışta 2 ölçüm, sonraki tazelemelerde 1 ölçüm: Worker'ın ücretsiz günlük istek sınırı
  // açılış günü kalabalığında bile dolmasın. Dolarsa site kendiliğinden yedek yönteme geçer.
  const samples = [];
  const count = synced ? 1 : 2;
  for (let i = 0; i < count; i++) {
    try {
      samples.push(await sampleApi(`${apiBase}/api/time`));
    } catch {
      break;
    }
  }
  const fromApi = samples.length > 0;
  if (!samples.length) {
    try {
      samples.push(await sampleDateHeader());
    } catch {
      /* cihaz saatine güveniriz */
    }
  }
  if (samples.length) {
    samples.sort((a, b) => a.rtt - b.rtt); // en hızlı cevap en doğrusu
    offset = samples[0].offset;
    synced = true;
    clockInfo.rtt = samples[0].rtt;
    clockInfo.at = Date.now();
    clockInfo.method = fromApi ? 'Worker (/api/time)' : 'site saati (yedek)';
  }
  return offset;
}

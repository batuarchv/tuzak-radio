// Admin paneli API'si (admin.tuzakradio.com/api/admin/*).
// Giriş passkey ile (bkz. passkey.js). Giriş yapılmadan sadece /giris/* yolları açık.
import { sayac } from './dinleyici.js';
import { bildirimDO } from './push.js';
import { oturum, girisIstek, cihazlar, cihazSil } from './passkey.js';
import { LISTE_AYAR, EN_AZ_SARKI, ayarHazirla, kilitliSarkilar, surumBul, surumBas, gunTR } from './sarkilar.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});

// ---- Kilit ve geçmiş ----
// Kilit (admin/kilit.json): açıkken yardımcı cihazlar hiçbir şey yapamaz; sahip etkilenmez.
// Geçmiş (admin/gecmis/*): bakım ve crew her değiştiğinde önceki hâli saklanır; sahip geri alabilir.
async function kilitOku(env) {
  const o = await env.GIZLI.get('admin/kilit.json');
  if (!o) return { kilitli: false };
  try { return await o.json(); } catch { return { kilitli: false }; }
}

const DOSYALAR = { 'durum.json': 'Bakım', 'data/site.json': 'Crew', [LISTE_AYAR]: 'Şarkılar' };

async function medyaYaz(env, dosya, icerik, ben, ozet) {
  const onceki = await env.MEDYA.get(dosya);
  const oncekiMetin = onceki ? await onceki.text() : null;
  const zaman = Date.now();
  await env.GIZLI.put(`admin/gecmis/${zaman}-${dosya.replace(/\//g, '_')}`, JSON.stringify({ dosya, onceki: oncekiMetin, sonraki: icerik }), {
    httpMetadata: { contentType: 'application/json' },
    // S3 başlıkları ASCII olmalı (bilgisayardaki panel.py de okuyor): Türkçe karakterler kodlanır
    customMetadata: { dosya, kim: encodeURIComponent(ben.ad), rol: ben.rol, zaman: String(zaman), ozet: encodeURIComponent(String(ozet || '').slice(0, 120)) },
  });
  // Şarkı ayarı 2 dk sonra başlıyor: site dakikada bir okuyor, önbellek 15 sn'yi geçmemeli
  const cache = dosya === 'durum.json' ? 'public, max-age=30' : dosya === LISTE_AYAR ? 'public, max-age=15' : 'public, max-age=60';
  if (icerik == null) await env.MEDYA.delete(dosya);
  else await env.MEDYA.put(dosya, icerik, { httpMetadata: { contentType: 'application/json; charset=utf-8', cacheControl: cache } });
}

async function gecmisListe(env, limit = 40) {
  const out = [];
  let cursor;
  do {
    const r = await env.GIZLI.list({ prefix: 'admin/gecmis/', include: ['customMetadata'], cursor, limit: 1000 });
    for (const o of r.objects) out.push({ key: o.key, ...(o.customMetadata || {}) });
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
  return out.sort((a, b) => Number(b.zaman) - Number(a.zaman)).slice(0, limit)
    .map((x) => ({ ...x, kim: coz(x.kim), ozet: coz(x.ozet), zaman: Number(x.zaman), baslik: DOSYALAR[x.dosya] || x.dosya }));
}
function coz(v) {
  try { return decodeURIComponent(v || ''); } catch { return v || ''; }
}

// Sitenin yayın listesi (bilgisayarda 5_liste.py üretir, sitenin içinde gider)
async function yayinListesi(env) {
  const r = await fetch(`https://${env.SITE_HOST || 'tuzakradio.com'}/data/playlist.json?_t=${Date.now()}`);
  if (!r.ok) throw new Error(`Şarkı listesi okunamadı (${r.status})`);
  return r.json();
}

// Panel bir isteği kaydeder: yarından itibaren geçerli yeni hâl
async function sarkilariKaydet(env, ben, istek) {
  const pl = await yayinListesi(env);
  const eski = await r2Json(env, LISTE_AYAR);
  const sonuc = ayarHazirla(eski, istek, { tracks: pl.tracks || [], kilitli: kilitliSarkilar(pl) });
  if (sonuc.hata) return sonuc;
  if (sonuc.degisti) await medyaYaz(env, LISTE_AYAR, JSON.stringify(sonuc.ayar), ben, sonuc.ozet);
  return sonuc;
}

async function r2Json(env, key) {
  const o = await env.MEDYA.get(key);
  if (!o) return null;
  try { return await o.json(); } catch { return null; }
}

const temiz = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
function link(v, onekler) {
  const s = temiz(v, 300);
  if (!s) return '';
  return onekler.some((o) => s.startsWith(o)) ? s.split('?')[0] : null;
}

export function siteDogrula(body) {
  if (!body || !Array.isArray(body.crew)) return { hata: 'crew listesi yok' };
  if (body.crew.length > 40) return { hata: 'en fazla 40 kişi' };
  const crew = [];
  for (const c of body.crew) {
    const name = temiz(c && c.name, 40);
    if (!name) return { hata: 'boş isim var' };
    const spotify = link(c.spotify, ['https://open.spotify.com/']);
    const instagram = link(c.instagram, ['https://www.instagram.com/', 'https://instagram.com/']);
    if (spotify === null) return { hata: `${name}: Spotify linki open.spotify.com ile başlamalı` };
    if (instagram === null) return { hata: `${name}: Instagram linki instagram.com ile başlamalı` };
    const kisi = { name };
    if (spotify) kisi.spotify = spotify.replace('/intl-tr/', '/');
    if (instagram) kisi.instagram = instagram;
    crew.push(kisi);
  }
  const out = { crew };
  for (const k of ['domain', 'footerLine', 'crewTagline']) if (typeof body[k] === 'string') out[k] = temiz(body[k], 120);
  if (typeof body.instagram === 'string') {
    const ig = link(body.instagram, ['https://www.instagram.com/', 'https://instagram.com/']);
    if (ig === null) return { hata: 'site Instagram linki geçersiz' };
    out.instagram = ig;
  }
  return { site: out };
}

export async function adminIstek(req, env, url) {
  if (env.ADMIN_HOST && url.hostname !== env.ADMIN_HOST) return json({ hata: 'yok' }, 404);
  // Başka sitelerden istek gelmesin: her POST/PUT/DELETE özel başlık taşımalı (çerez zaten SameSite=Strict)
  if (req.method !== 'GET' && req.headers.get('X-Tuzak') !== '1') return json({ hata: 'izin yok' }, 403);
  const yol = url.pathname.replace(/^\/api\/admin/, '');

  if (yol.startsWith('/giris/') && req.method === 'POST') {
    const r = await girisIstek(req, env, url, yol);
    if (r) return r;
  }

  const ben = await oturum(req, env).catch(() => null);
  if (!ben) return json({ hata: 'giriş gerekli' }, 401);
  const sahip = ben.rol === 'sahip';
  const kilit = await kilitOku(env);
  if (!sahip && kilit.kilitli) return json({ hata: 'Panel şu an kapalı.', kilitli: true }, 423);
  const sadeceSahip = () => json({ hata: 'Bunu sadece sahip yapabilir.' }, 403);

  if (yol === '/ben') return json({ ad: ben.ad, rol: ben.rol, kilit: sahip ? kilit : undefined });

  if (yol === '/durum' && req.method === 'GET') {
    const [durum, dinleyici] = await Promise.all([
      r2Json(env, 'durum.json'),
      sayac(env).fetch('https://do/sayi').then((r) => r.json()).catch(() => null),
    ]);
    return json({ bakim: durum || { bakim: false, mesaj: '' }, dinleyici });
  }

  if (yol === '/bakim' && req.method === 'POST') {
    const b = await req.json().catch(() => ({}));
    const d = {
      bakim: !!b.bakim,
      mesaj: b.bakim ? temiz(b.mesaj, 200) : '',
      zaman: new Date().toISOString(),
      kim: ben.ad,
    };
    await medyaYaz(env, 'durum.json', JSON.stringify(d), ben, d.bakim ? `Bakıma alındı: ${d.mesaj || '(varsayılan mesaj)'}` : 'Bakım kapatıldı');
    return json(d);
  }

  if (yol === '/site' && req.method === 'GET') {
    let site = await r2Json(env, 'data/site.json');
    let kaynak = 'panel';
    if (!site) {
      // Panelden hiç kaydedilmemiş: sitenin içindeki ilk sürümü getir
      const r = await fetch(`https://${env.SITE_HOST || 'tuzakradio.com'}/data/site.json`);
      site = r.ok ? await r.json() : { crew: [] };
      kaynak = 'site';
    }
    return json({ site, kaynak });
  }

  if (yol === '/site' && req.method === 'PUT') {
    const { site, hata } = siteDogrula(await req.json().catch(() => null));
    if (hata) return json({ hata }, 400);
    await medyaYaz(env, 'data/site.json', JSON.stringify(site, null, 2), ben, `Crew kaydedildi (${site.crew.length} kişi)`);
    return json({ ok: true, site });
  }

  // ---- şarkılar: ekle / çıkar / gizle (bkz. sarkilar.js) ----
  if (yol === '/sarkilar' && req.method === 'GET') {
    let pl;
    try { pl = await yayinListesi(env); } catch (e) { return json({ hata: e.message }, 502); }
    const ayar = (await r2Json(env, LISTE_AYAR)) || { surumler: [] };
    const simdi = Date.now();
    const kilitli = kilitliSarkilar(pl);
    const suanki = surumBul(ayar, simdi);
    const son = surumBul(ayar, Infinity);
    return json({
      sarkilar: (pl.tracks || []).map((t) => ({ id: t.id, title: t.title, artist: t.artist, cover: t.cover || null,
        live: !!t.live, clip: !!t.clip, kilitli: kilitli.has(t.id) || undefined })),
      bugun: gunTR(simdi), enAz: EN_AZ_SARKI,
      simdi: { cikan: (suanki && suanki.cikan) || [], gizli: (suanki && suanki.gizli) || {} },
      istenen: { cikan: (son && son.cikan) || [], gizli: (son && son.gizli) || {} },
      // Kaydedilmiş ama henüz başlamamış değişiklik (birkaç dakika içinde başlayacak)
      bekliyor: son && surumBas(son) > simdi ? new Date(surumBas(son)).toISOString() : null,
      ayar,
    });
  }
  if (yol === '/sarkilar' && req.method === 'PUT') {
    let sonuc;
    try { sonuc = await sarkilariKaydet(env, ben, await req.json().catch(() => null)); } catch (e) { return json({ hata: e.message }, 502); }
    if (sonuc.hata) return json({ hata: sonuc.hata }, 400);
    return json({ ok: true, ozet: sonuc.ozet, bas: sonuc.bas });
  }

  // ---- bildirimler ----
  if (yol === '/bildirim' && req.method === 'GET') {
    const r = await bildirimDO(env).fetch('https://do/sayi');
    return json({ ...(await r.json()), anahtar: env.VAPID_PUBLIC || '', hazir: !!env.VAPID_JWK });
  }
  if (yol === '/bildirim/abone' && req.method === 'POST') {
    // Panel uygulaması kendi cihazını "admin" etiketiyle kaydeder (test bildirimleri buraya gider)
    const b = await req.json().catch(() => ({}));
    const r = await bildirimDO(env).fetch('https://do/abone', { method: 'POST', body: JSON.stringify({ abone: b.abone, tag: 'admin' }) });
    return json(await r.json(), r.status);
  }
  if (yol === '/bildirim/disa-aktar' && req.method === 'GET') {
    // Sunucu taşıması için: abonelerin listesi (sadece sahip). Sunucuda sunucu/araclar/abone-aktar.mjs ile yüklenir.
    if (!sahip) return sadeceSahip();
    const r = await bildirimDO(env).fetch('https://do/disa-aktar');
    return new Response(await r.text(), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
      'Content-Disposition': 'attachment; filename="tuzak-aboneler.json"' } });
  }
  if (yol === '/bildirim/gonder' && req.method === 'POST') {
    if (!sahip) return sadeceSahip(); // herkese mesaj: sadece sahip
    if (!env.VAPID_JWK) return json({ hata: 'Bildirim anahtarı kurulmamış (VAPID_JWK).' }, 400);
    const b = await req.json().catch(() => ({}));
    const baslik = temiz(b.baslik, 60);
    const mesaj = temiz(b.mesaj, 180);
    if (!baslik) return json({ hata: 'Başlık boş olamaz.' }, 400);
    const test = !!b.test;
    await bildirimDO(env).fetch('https://do/gonder', { method: 'POST', body: JSON.stringify({
      veri: { baslik, mesaj, url: '/', tag: test ? 'test' : `duyuru-${Date.now()}`, ttl: test ? 300 : 6 * 3600 },
      tag: test ? 'admin' : 'site', kim: ben.ad,
    }) });
    return json({ ok: true });
  }

  // ---- sadece sahip ----
  if (yol === '/kilit' && req.method === 'POST') {
    if (!sahip) return sadeceSahip();
    const b = await req.json().catch(() => ({}));
    const k = { kilitli: !!b.kilitli, zaman: new Date().toISOString(), kim: ben.ad };
    await env.GIZLI.put('admin/kilit.json', JSON.stringify(k), { httpMetadata: { contentType: 'application/json' } });
    return json(k);
  }
  if (yol === '/gecmis' && req.method === 'GET') {
    if (!sahip) return sadeceSahip();
    return json({ gecmis: await gecmisListe(env) });
  }
  if (yol === '/geri-al' && req.method === 'POST') {
    if (!sahip) return sadeceSahip();
    const { key } = await req.json().catch(() => ({}));
    if (typeof key !== 'string' || !key.startsWith('admin/gecmis/')) return json({ hata: 'geçersiz' }, 400);
    const o = await env.GIZLI.get(key);
    if (!o) return json({ hata: 'kayıt bulunamadı' }, 404);
    const g = await o.json();
    if (!DOSYALAR[g.dosya]) return json({ hata: 'geçersiz' }, 400);
    if (g.dosya === LISTE_AYAR) {
      // Şarkı ayarı dosyası olduğu gibi geri yazılmaz: başlamış bir sürüm silinirse geçmişin sırası
      // değişir ve çalan şarkı herkeste atlar. Önceki hâl yeni bir değişiklik olarak kaydedilir.
      let onceki = null;
      try { onceki = g.onceki ? JSON.parse(g.onceki) : null; } catch { /* boş say */ }
      const v = surumBul(onceki, Infinity);
      let sonuc;
      try { sonuc = await sarkilariKaydet(env, ben, { cikan: (v && v.cikan) || [], gizli: (v && v.gizli) || {} }); } catch (e) { return json({ hata: e.message }, 502); }
      if (sonuc.hata) return json({ hata: sonuc.hata }, 400);
      return json({ ok: true, ozet: sonuc.ozet });
    }
    await medyaYaz(env, g.dosya, g.onceki, ben, `${DOSYALAR[g.dosya]} geri alındı`);
    return json({ ok: true });
  }

  if (yol === '/cihazlar' && req.method === 'GET') {
    if (!sahip) return sadeceSahip();
    return json({ cihazlar: await cihazlar(env), ben: ben.cid });
  }
  if (yol === '/cihazlar' && req.method === 'DELETE') {
    if (!sahip) return sadeceSahip();
    const { id } = await req.json().catch(() => ({}));
    const kalan = (await cihazlar(env)).filter((c) => c.id !== id && c.rol === 'sahip').length;
    if (kalan === 0) return json({ hata: 'Son sahip cihazını silemezsin; önce başka bir sahip cihazı ekle.' }, 400);
    await cihazSil(env, id);
    return json({ ok: true });
  }

  return json({ hata: 'yok' }, 404);
}

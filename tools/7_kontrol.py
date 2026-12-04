"""7. adım: Canlıya açmadan önce kontrol + küçük yük testi.

    python tools/7_kontrol.py                 # güvenlik ve önbellek kontrolleri
    python tools/7_kontrol.py --yuk 50 --dakika 5   # + 50 sanal dinleyiciyle 5 dk yük testi
    python tools/7_kontrol.py --kademeli            # 100 → 500 → 1000 dinleyici, her biri 3 dk

Ne kontrol eder:
  1. Medya CDN önbelleğinden geliyor mu (cf-cache-status: HIT)? Gelmiyorsa her dinleyici
     doğrudan R2'ye gider: hem yavaşlar hem R2 işlem kotası hızla dolar.
  2. Parça parça indirme (Range / 206) çalışıyor mu? Ses ve klip buna dayanıyor.
  3. Olmayan dosyanın 404'ü önbelleğe takılıyor mu? Takılırsa prömiyer açılınca da 404 döner.
  4. Saati gelmemiş prömiyerin sesi/klibi açık adresten indirilebiliyor mu? (İNDİRİLMEMELİ)
  5. premieres.json dışarıdan görünüyor mu? (GÖRÜNMEMELİ)
  6. /api/time önbelleksiz mi, Worker başka bir şeye cevap veriyor mu?

Yük testi: her sanal dinleyici o an çalan şarkıyı gerçek bir dinleyici gibi parça parça çeker.
Tek bir ev hattından binlerce dinleyici taklit edilemez (Cloudflare saldırı sanar); bu test
önbelleğin tuttuğunu ve hata oranını gösterir. Asıl kapasiteyi Cloudflare'in kendisi taşır.
Sadece Python yeterli, ek kurulum yok.
"""
import argparse
import json
import random
import ssl
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

for _s in (sys.stdout, sys.stderr):  # Windows cp1254 konsolda ✓ ✗ yazılabilsin
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

SITE = "https://tuzakradio.com"
MEDYA = "https://medya.tuzakradio.com"
UA = "TuzakKontrol/1.0"
CTX = ssl.create_default_context()

ok_count = 0
fail_count = 0


def istek(url, method="GET", rng=None, timeout=20):
    """(status, headers, body_len, sure_ms) döner; ağ hatasında status=0."""
    h = {"User-Agent": UA}
    if rng:
        h["Range"] = rng
    req = urllib.request.Request(url, method=method, headers=h)
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
            body = r.read() if method == "GET" else b""
            return r.status, {k.lower(): v for k, v in r.headers.items()}, len(body), (time.perf_counter() - t0) * 1000
    except urllib.error.HTTPError as e:
        return e.code, {k.lower(): v for k, v in e.headers.items()}, 0, (time.perf_counter() - t0) * 1000
    except Exception as e:  # noqa: BLE001
        return 0, {"hata": str(e)}, 0, (time.perf_counter() - t0) * 1000


def sonuc(gecti, mesaj, ipucu=""):
    global ok_count, fail_count
    if gecti:
        ok_count += 1
        print(f"  ✓ {mesaj}")
    else:
        fail_count += 1
        print(f"  ✗ {mesaj}")
        if ipucu:
            print(f"      → {ipucu}")


def uyari(mesaj):
    print(f"  ! {mesaj}")


def playlist_al(site):
    st, _, _, _ = istek(f"{site}/data/playlist.json", "HEAD")
    if st != 200:
        print(f"playlist.json alınamadı ({st}). Site yayında mı? Adres: {site}")
        sys.exit(1)
    with urllib.request.urlopen(urllib.request.Request(f"{site}/data/playlist.json", headers={"User-Agent": UA}),
                                context=CTX, timeout=20) as r:
        return json.loads(r.read())


def dosya_yoklama(medya, pl):
    """Playlist'teki her dosya açık adreste var mı, boyutu makul mü? (Kilitli prömiyerler hariç)"""
    from concurrent.futures import ThreadPoolExecutor
    print("\n0) Bütün dosyalar yerinde mi")
    now = datetime.now(timezone.utc)
    locked = {p["trackId"] for p in pl.get("premieres", []) if datetime.fromisoformat(p["at"]) > now}
    hedef = []  # (key, en az bayt)
    for t in pl.get("tracks", []):
        if t["id"] in locked:
            continue
        if t.get("audio"):
            hedef.append((t["audio"], 100_000))
        if t.get("clip"):
            hedef.append((t["clip"], 50))
        if t.get("cover"):
            hedef.append((t["cover"], 1000))
    for j in pl.get("jingles", []):
        if j.get("url"):
            hedef.append((j["url"], 5_000))

    def yokla(item):
        key, enaz = item
        st, h, _, _ = istek(f"{medya}/{key.lstrip('/')}", "HEAD")
        boy = int(h.get("content-length") or 0)
        return key, st, boy, enaz

    with ThreadPoolExecutor(8) as ex:
        sonuclar = list(ex.map(yokla, hedef))
    kotu = [(k, st, boy) for k, st, boy, enaz in sonuclar if st != 200 or boy < enaz]
    for k, st, boy in kotu[:20]:
        print(f"      {k}: {st}, {boy} bayt")
    sonuc(not kotu, f"{len(hedef)} dosyanın hepsi yerinde" if not kotu else f"{len(kotu)} dosya eksik ya da şüpheli küçük",
          "6_yukle.py'yi tekrar çalıştır. Hâlâ eksikse hazir/ klasöründe o dosyaya bak (1-4. adımlar). "
          "Yayında bu şarkıların yerine otomatik yedek şarkı çalar ama düzeltmek gerek.")


def kontroller(site, medya, pl):
    dosya_yoklama(medya, pl)
    print("\n1) Önbellek ve parça parça indirme")
    tracks = [t for t in pl.get("tracks", []) if t.get("audio")]
    locked_ids = set()
    now = datetime.now(timezone.utc)
    for p in pl.get("premieres", []):
        if (datetime.fromisoformat(p["at"]) - now).total_seconds() > 180:
            locked_ids.add(p["trackId"])
    acik = [t for t in tracks if t["id"] not in locked_ids]
    if not acik:
        uyari("Açık şarkı yok, önbellek kontrolü atlandı")
    else:
        t = random.choice(acik)
        url = f"{medya}/{t['audio']}"
        istek(url, rng="bytes=0-65535")
        st, h, n, ms = istek(url, rng="bytes=0-65535")
        sonuc(st == 206, f"Ses parça parça iniyor (206) — {t['audio']}",
              f"Gelen: {st}. Range desteklenmiyorsa iPhone'da ses hiç başlamayabilir.")
        cs = h.get("cf-cache-status", "yok")
        sonuc(cs == "HIT", f"Ses önbellekten geliyor (cf-cache-status: {cs})",
              "Cloudflare → Caching → Cache Rules: medya.tuzakradio.com için 'Eligible for cache' kuralı ekle.")
        cc = h.get("cache-control", "")
        sonuc("max-age" in cc, f"Cache-Control var ({cc or 'yok'})", "6_yukle.py dosyaları max-age ile yükler; tekrar çalıştır.")
        klipli = [x for x in acik if x.get("clip")]
        if klipli:
            k = random.choice(klipli)
            murl = f"{medya}/{k['clip']}"
            st, _, _, _ = istek(murl)
            sonuc(st == 200, f"Klip listesi açılıyor — {k['clip']}")
            base = murl.rsplit("/", 1)[0]
            vurl = f"{base}/0/video.ts"
            istek(vurl, rng="bytes=0-131071")
            st, h, _, _ = istek(vurl, rng="bytes=0-131071")
            if st == 404:
                uyari("0/video.ts yok: klip eski parçalı formatta. 4_klip.py ve 6_yukle.py'yi tekrar çalıştır.")
            else:
                sonuc(st == 206 and h.get("cf-cache-status") == "HIT",
                      f"Klip videosu parça parça ve önbellekten (206, {h.get('cf-cache-status', 'yok')})")

    print("\n2) 404 önbelleğe takılmıyor mu")
    yok = f"{medya}/audio/__kontrol_{int(time.time())}.mp3"
    istek(yok)
    st, h, _, _ = istek(yok)
    sonuc(st == 404 and h.get("cf-cache-status") != "HIT",
          f"Olmayan dosya 404 ve önbellekte değil ({st}, {h.get('cf-cache-status', 'yok')})",
          "Cache Rule → Status code TTL: 404 için 'no-store'. Yoksa prömiyer açılınca da 404 görünür.")

    print("\n3) Prömiyer güvenliği")
    st, _, _, _ = istek(f"{medya}/premieres.json")
    sonuc(st == 404, f"premieres.json açık adreste yok ({st})", "premieres.json SADECE tuzak-gizli kovasında olmalı.")
    if not locked_ids:
        uyari("Saati gelmemiş prömiyer yok (en az 3 dk sonrası). Prömiyer ekleyip 6_yukle.py'den sonra tekrar çalıştır.")
    for sid in sorted(locked_ids):
        tr = next((x for x in tracks if x["id"] == sid), None)
        keys = [f"audio/{sid}.mp3"]
        if tr and tr.get("clip"):
            keys += [tr["clip"], tr["clip"].rsplit("/", 1)[0] + "/0/video.ts"]
        for key in keys:
            st, h, _, _ = istek(f"{medya}/{key}", rng="bytes=0-1023")
            sonuc(st in (403, 404), f"Kilitli prömiyer indirilemiyor: {key} ({st})",
                  "SIZINTI! Dosya açık kovada. 6_yukle.py'yi tekrar çalıştır (açık kovadan siler) ve "
                  "Cloudflare → Caching → Purge Cache ile bu adresi temizle.")
        st, _, _, _ = istek(f"{site}/media/audio/{sid}.mp3", rng="bytes=0-1023")
        if st == 200 or st == 206:
            sonuc(False, f"Site adresinden de indirilemiyor: /media/audio/{sid}.mp3", "Sitede /media/ yönlendirmesi var mı? Kaldır.")

    print("\n4) Worker")
    st, h, _, _ = istek(f"{site}/api/time")
    sonuc(st == 200 and "no-store" in h.get("cache-control", ""), f"/api/time çalışıyor ve önbelleksiz ({st})",
          "Worker yayında mı? wrangler deploy (README → Worker).")
    st, _, _, _ = istek(f"{site}/api/premieres.json")
    sonuc(st == 404, f"Worker başka adrese cevap vermiyor ({st})")
    return acik


def yuk_testi(medya, tracks, kisi, dakika, sessiz=False):
    print(f"\n5) Yük testi: {kisi} sanal dinleyici, {dakika} dk")
    bitis = time.time() + dakika * 60
    lock = threading.Lock()
    stats = {"istek": 0, "hata": 0, "hit": 0, "sureler": [], "bayt": 0, "kodlar": {}}
    chunk = 256 * 1024  # 192 kbps'de ~11 sn ses; 8 sn'de bir çekince gerçek hızın ~1,4 katı

    def dinleyici():
        t = random.choice(tracks)
        pos = 0
        time.sleep(random.uniform(0, 5))
        while time.time() < bitis:
            st, h, n, ms = istek(f"{medya}/{t['audio']}", rng=f"bytes={pos}-{pos + chunk - 1}")
            with lock:
                stats["istek"] += 1
                stats["sureler"].append(ms)
                stats["bayt"] += n
                if st not in (200, 206):
                    stats["hata"] += 1
                    stats["kodlar"][st] = stats["kodlar"].get(st, 0) + 1
                if h.get("cf-cache-status") == "HIT":
                    stats["hit"] += 1
            if st == 416 or (st in (200, 206) and n < chunk):
                t, pos = random.choice(tracks), 0  # şarkı bitti, sıradakine geç
            else:
                pos += chunk
            time.sleep(8)

    th = [threading.Thread(target=dinleyici, daemon=True) for _ in range(kisi)]
    for x in th:
        x.start()
    while any(x.is_alive() for x in th):
        time.sleep(10)
        with lock:
            n = stats["istek"]
            if n:
                s = sorted(stats["sureler"])
                print(f"   {n} istek · hata %{100 * stats['hata'] / n:.1f} · önbellek %{100 * stats['hit'] / n:.0f} · "
                      f"p50 {s[len(s) // 2]:.0f} ms · p95 {s[int(len(s) * 0.95)]:.0f} ms")
    n = stats["istek"] or 1
    s = sorted(stats["sureler"]) or [0]
    p95 = s[int(len(s) * 0.95)]
    sonuc(stats["hata"] / n < 0.01, f"Hata oranı %1'in altında (%{100 * stats['hata'] / n:.2f})")
    sonuc(stats["hit"] / n > 0.95, f"İsteklerin %95'ten fazlası önbellekten (%{100 * stats['hit'] / n:.0f})",
          "Önbellek tutmuyor: her dinleyici R2'ye gidiyor. Cache Rule'u kontrol et.")
    sonuc(p95 < 1500, f"256 KB parça p95 süresi 1,5 sn'nin altında ({p95:.0f} ms)")
    if stats["kodlar"]:
        uyari(f"Hata kodları: {stats['kodlar']} (403/429 → Cloudflare güvenlik ayarı bu testi engelliyor; "
              "gerçek dinleyiciler de operatör NAT'ı arkasında aynı IP'yi paylaşır, medya alan adında "
              "Bot Fight Mode / rate limit KAPALI olmalı)")
    return {"kisi": kisi, "istek": stats["istek"], "hata": stats["hata"] / n, "hit": stats["hit"] / n,
            "p50": s[len(s) // 2], "p95": p95, "mbps": stats["bayt"] * 8 / 1e6 / (dakika * 60)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--site", default=SITE)
    ap.add_argument("--medya", default=MEDYA)
    ap.add_argument("--yuk", type=int, default=0, help="sanal dinleyici sayısı (en fazla 1000)")
    ap.add_argument("--kademeli", action="store_true", help="100, 500, 1000 dinleyiciyle sırayla")
    ap.add_argument("--dakika", type=float, default=5)
    a = ap.parse_args()
    site, medya = a.site.rstrip("/"), a.medya.rstrip("/")
    print(f"Site: {site}\nMedya: {medya}")
    pl = playlist_al(site)
    acik = kontroller(site, medya, pl)
    if a.kademeli and acik:
        dk = a.dakika if a.dakika != 5 else 3
        tablo = [yuk_testi(medya, acik, k, dk) for k in (100, 500, 1000)]
        print("\nKademeli sonuç (tek hattan; 1000 kişi ≈ 270 Mbit/sn, gigabit hat yeter)")
        print(f"{'dinleyici':>10} {'istek':>8} {'hata':>7} {'önbellek':>9} {'p50':>7} {'p95':>7} {'Mbit/sn':>8}")
        for r in tablo:
            print(f"{r['kisi']:>10} {r['istek']:>8} {100 * r['hata']:>6.2f}% {100 * r['hit']:>8.0f}% "
                  f"{r['p50']:>5.0f}ms {r['p95']:>5.0f}ms {r['mbps']:>8.0f}")
        print("p95 1000'de 100'dekinin 2 katını geçiyorsa sınır senin hattın olabilir; ikinci bir hattan "
              "(arkadaşının evi, mobil hotspot) aynı anda çalıştırıp karşılaştır.")
    elif a.yuk and acik:
        yuk_testi(medya, acik, min(a.yuk, 1000), a.dakika)
    print(f"\n{ok_count} geçti, {fail_count} sorun.")
    sys.exit(1 if fail_count else 0)


if __name__ == "__main__":
    main()

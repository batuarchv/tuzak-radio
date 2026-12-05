"""Kapakları bulutta günceller: iTunes'tan çeker, küçültür, R2'ye yükler, playlist.json'ı düzeltir.

Mert'in bilgisayarı ve şarkı dosyaları gerekmez; sadece repo + R2 erişimi
(.env'de R2 anahtarları ya da --wrangler ile Cloudflare girişi):

    python tools/kapak_bulut.py --dene                  # sadece eşleşmeleri göster, hiçbir şey yazma/yükleme
    python tools/kapak_bulut.py                         # kapağı olmayanları (veri/kapaklar'da) çek
    python tools/kapak_bulut.py --yenile                # hepsini baştan çek
    python tools/kapak_bulut.py --sadece kerem-astigmat,vonn-crop
    python tools/kapak_bulut.py --wrangler              # R2 anahtarı yerine "npx wrangler login" girişiyle yükle

Ne yapar:
  1. Yayındaki şarkılar (playlist.json) için iTunes'ta kapak arar (eşleştirme kapak_itunes.py ile aynı).
  2. Emin olunanları 800x800'e küçültüp veri/kapaklar/<id>.jpg olarak kaydeder (repoda durur).
  3. Aynı dosyayı R2'ye covers/<id>.jpg olarak yükler.
  4. playlist.json'da o şarkıların kapak adresini (?v=) yeni dosyaya göre değiştirir.
     Yükleme playlist'ten ÖNCE yapılır: yeni adres hiçbir zaman olmayan bir dosyayı göstermez.

Neden veri/kapaklar repoda: 1_hazirla.py kapağı önce oradan alır. Böylece Mert kendi bilgisayarında
1_hazirla → 5_liste → 6_yukle çalıştırınca eski kapak yeni kapağın üstüne yazılmaz.
Bir kapağı istemiyorsan veri/kapaklar/<id>.jpg'yi sil; Mert hazir/covers/<id>.jpg'yi de silip
1_hazirla → 5_liste → 6_yukle çalıştırınca eski kapak (malzeme/kapaklar ya da şarkının kendi) geri gelir.

Prömiyer güvenliği: prömiyeri gelmemiş şarkılara hiç dokunulmaz (kapakları gizli kovada bekler).
premiyerler.csv'de okunamayan bir tarih varsa hiçbir şey yapılmaz.
Canlı kayıtlar atlanır. "Şüpheli" eşleşmeler --supheliyi-de-al verilmezse indirilmez.
"""
import argparse
import io
import os
import sys
from datetime import datetime, timezone

import kapak_itunes as ki
from ortak import (KOK, SONG_COLUMNS, SONGS_CSV, VERI, WEB_DATA, PLAYLIST_ADI, csv_oku, csv_yaz, evet,
                   json_oku, json_yaz, premiyer_satirlari, surum)

BULUT_KAPAKLAR = VERI / "kapaklar"
BOYUT = 800  # 1_hazirla ile aynı


def kucult(veri, hedef):
    """iTunes kapağını kare 800x800 jpg yapar (1_hazirla'daki gibi ortadan kırparak)."""
    from PIL import Image
    im = Image.open(io.BytesIO(veri)).convert("RGB")
    w, h = im.size
    k = min(w, h)
    im = im.crop(((w - k) // 2, (h - k) // 2, (w - k) // 2 + k, (h - k) // 2 + k))
    im = im.resize((BOYUT, BOYUT), Image.LANCZOS)
    hedef.parent.mkdir(parents=True, exist_ok=True)
    gecici = hedef.with_suffix(".tmp")
    im.save(gecici, "JPEG", quality=84, optimize=True, progressive=True)
    gecici.replace(hedef)


def indir_bayt(url):
    import ssl
    import urllib.request
    req = urllib.request.Request(url, headers={"User-Agent": "tuzak-radio-kapak/1.0"})
    with urllib.request.urlopen(req, timeout=30, context=ssl.create_default_context()) as r:
        veri = r.read()
    if len(veri) < 2000:
        raise ValueError("kapak dosyası boş geldi")
    return veri


def kilitli_sarkilar():
    """Prömiyeri gelmemiş şarkılar. Şüphede dur (fail closed)."""
    simdi = datetime.now(timezone.utc)
    kilitli = set()
    for r, dt in premiyer_satirlari():
        if not r["sarki_id"] or not dt:
            sys.exit(f"✗ DURDU: premiyerler.csv'de okunamayan satır var ({r['sarki_id'] or '?'} / "
                     f"'{r['tarih_saat']}'). Prömiyer sızmasın diye hiçbir şey yapılmadı.")
        if simdi < dt:
            kilitli.add(r["sarki_id"])
    return kilitli


def r2_istemci():
    import boto3
    from botocore.config import Config
    env = KOK / ".env"
    if env.exists():
        for line in env.read_text(encoding="utf-8-sig").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"'))
    eksik = [k for k in ("R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY") if not os.environ.get(k)]
    if eksik:
        sys.exit(f"✗ R2 anahtarı eksik: {', '.join(eksik)} (GitHub secret ya da .env)")
    s3 = boto3.client(
        "s3",
        endpoint_url=f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        region_name="auto",
        config=Config(retries={"max_attempts": 5}),
    )
    return s3, os.environ.get("R2_BUCKET", "tuzak-medya")


class WranglerYukleyici:
    """R2 anahtarı olmadan, 'npx wrangler login' girişiyle yükler (Cloudflare hesabına üye olan herkes).
    Hesap birden fazlaysa CLOUDFLARE_ACCOUNT_ID ile seçilir."""

    def upload_file(self, dosya, kova, anahtar, ExtraArgs):
        import subprocess
        r = subprocess.run(
            ["npx", "--yes", "wrangler@4", "r2", "object", "put", f"{kova}/{anahtar}", "--file", str(dosya),
             "--content-type", ExtraArgs["ContentType"], "--cache-control", ExtraArgs["CacheControl"], "--remote"],
            capture_output=True, text=True, stdin=subprocess.DEVNULL, cwd=KOK / "worker")
        if r.returncode != 0:
            raise RuntimeError((r.stderr or r.stdout).strip().splitlines()[-1] if (r.stderr or r.stdout) else "wrangler hatası")


def main():
    ap = argparse.ArgumentParser(description="Kapakları bulutta günceller")
    ap.add_argument("--dene", action="store_true", help="sadece eşleşmeleri göster; dosya yazma, yükleme yok")
    ap.add_argument("--sadece", default="", help="virgülle şarkı id'leri")
    ap.add_argument("--yenile", action="store_true", help="veri/kapaklar'da kapağı olanları da yeniden çek")
    ap.add_argument("--supheliyi-de-al", action="store_true", help="'şüpheli' eşleşmeleri de al")
    ap.add_argument("--wrangler", action="store_true", help="R2 anahtarı yerine wrangler girişiyle yükle")
    args = ap.parse_args()

    pl_yolu = WEB_DATA / PLAYLIST_ADI
    playlist = json_oku(pl_yolu, None)
    if not playlist or not playlist.get("tracks"):
        sys.exit(f"✗ {pl_yolu} yok ya da boş")
    yayinda = {t["id"] for t in playlist["tracks"]}
    kilitli = kilitli_sarkilar()

    rows = [r for r in csv_oku(SONGS_CSV, SONG_COLUMNS)
            if r["id"] in yayinda and r["id"] not in kilitli and not evet(r.get("canli"))]
    secili = {x.strip() for x in args.sadece.split(",") if x.strip()}
    if secili:
        rows = [r for r in rows if r["id"] in secili]
    if not args.yenile:
        rows = [r for r in rows if not (BULUT_KAPAKLAR / f"{r['id']}.jpg").exists()]
    if kilitli:
        print(f"Prömiyeri gelmemiş, dokunulmayan: {', '.join(sorted(kilitli))}")
    print(f"{len(rows)} şarkı aranıyor ({'deneme' if args.dene else 'bulunanlar yüklenecek'})\n")
    if not rows:
        return

    if args.dene:
        s3, kova = None, None
    elif args.wrangler:
        s3, kova = WranglerYukleyici(), os.environ.get("R2_BUCKET", "tuzak-medya")
    else:
        s3, kova = r2_istemci()
    rapor, degisen = [], {}
    sayac = {"yüklendi": 0, "tamam": 0, "şüpheli": 0, "bulunamadı": 0, "hata": 0}
    for i, row in enumerate(rows, 1):
        sid, etiket = row["id"], f"{row['sanatci']} - {row['baslik']}"
        try:
            adlar = ki.sanatcilar(row["sanatci"])
            havuz = [s for ad in adlar for s in ki.katalog(ad)]
            sonuc, durum = ki.esles(row, havuz)
            if not sonuc:
                sonuc, durum = ki.esles(row, ki.ara(f"{(adlar or [''])[0]} {row['baslik']}", "tr"))
        except Exception as e:
            print(f"[{i}/{len(rows)}] ! {etiket}: arama hatası ({e})")
            sayac["hata"] += 1
            rapor.append({"id": sid, "durum": "hata", "sarki": etiket})
            continue
        if not sonuc:
            print(f"[{i}/{len(rows)}] – {etiket}: bulunamadı")
            sayac["bulunamadı"] += 1
            rapor.append({"id": sid, "durum": "bulunamadı", "sarki": etiket})
            continue

        url = ki.kapak_url(sonuc)
        satir = {
            "id": sid, "durum": durum, "sarki": etiket,
            "itunes_sarki": sonuc.get("trackName", ""), "itunes_sanatci": sonuc.get("artistName", ""),
            "itunes_album": sonuc.get("collectionName", ""), "kapak": url,
            "itunes_link": sonuc.get("trackViewUrl", ""),
        }
        print(f"[{i}/{len(rows)}] {'✓' if durum == 'tamam' else '?'} {etiket}  →  "
              f"{satir['itunes_sanatci']} · {satir['itunes_album']}")
        sayac[durum] += 1

        if not args.dene and (durum == "tamam" or args.supheliyi_de_al):
            hedef = BULUT_KAPAKLAR / f"{sid}.jpg"
            try:
                kucult(indir_bayt(url), hedef)
                s3.upload_file(str(hedef), kova, f"covers/{sid}.jpg", ExtraArgs={
                    "ContentType": "image/jpeg", "CacheControl": "public, max-age=86400"})
                degisen[sid] = f"covers/{sid}.jpg?v={surum(hedef)}"
                satir["durum"] = f"{durum}, yüklendi"
                sayac["yüklendi"] += 1
            except Exception as e:
                print(f"    ! yüklenemedi: {e}")
                hedef.unlink(missing_ok=True)
                satir["durum"] = f"{durum}, yüklenemedi"
                sayac["hata"] += 1
        rapor.append(satir)

    # Yüklenenler bitti: şimdi adresleri değiştir (sadece kapak; sıralama ve geri kalan her şey aynı kalır)
    if degisen:
        for t in playlist["tracks"]:
            if t["id"] in degisen:
                t["cover"] = degisen[t["id"]]
        json_yaz(pl_yolu, playlist)

    csv_yaz(ki.RAPOR, rapor, ki.RAPOR_SUTUNLARI)
    print(f"\nTamam: {sayac['tamam']} · şüpheli: {sayac['şüpheli']} · bulunamadı: {sayac['bulunamadı']}"
          f" · hata: {sayac['hata']} · yüklenen: {sayac['yüklendi']}")
    print(f"Ayrıntı: {ki.RAPOR}")


if __name__ == "__main__":
    main()

"""Kapakları iTunes'tan (Apple Music) çeker: malzeme/kapaklar/<şarkı-id>.jpg

    python tools/kapak_itunes.py --dene          # sadece eşleşmeleri gösterir, hiçbir şey indirmez
    python tools/kapak_itunes.py                 # bulunan kapakları indirir
    python tools/kapak_itunes.py --sadece kerem-astigmat,vonn-crop   # belli şarkılar

Sonra her zamanki gibi: 1_hazirla.py → 5_liste.py → 6_yukle.py
(1_hazirla, kapaklar/ klasöründeki dosya hazır kapaktan yeniyse onu kullanır; ?v= adresi kendiliğinden değişir.)

Nasıl eşleştirir:
  - Önce sanatçının iTunes kataloğuna bakılır (adı birebir tutan sanatçı hesaplarının şarkıları),
    orada yoksa "sanatçı + şarkı adı" aranır (Türkiye mağazası).
  - Şarkı adı birebir aynı olmalı (büyük/küçük harf, Türkçe harf, "(feat. …)" gibi ekler sayılmaz).
  - Şarkının kendi single'ı albüm sürümüne tercih edilir. Birden fazla ayrı single varsa "şüpheli".
  - sarkilar.csv'deki sanatçılardan en az biri iTunes'taki sanatçı adında geçmeli.
  - Emin olunamayan şarkıya dokunulmaz; listede "bulunamadı" ya da "şüpheli" yazar.
Canlı kayıtlar atlanır (konser kaydının mağazada kapağı yok).
Yayınlanmamış şarkı iTunes'ta olmadığı için bulunmaz; prömiyer kapağı buradan sızmaz.

Kapaklar klasöründe aynı şarkının elle konmuş bir kapağı varsa silinmez: kapaklar/_eski/ klasörüne taşınır.
Sonuçlar veri/kapak_itunes.csv'ye yazılır (hangi şarkı neyle eşleşti, bakıp kontrol et).
Sadece Python yeterli, ek kurulum yok. iTunes dakikada ~20 isteğe izin verir; 80 şarkı ~5-10 dakika sürer.
"""
import argparse
import json
import re
import shutil
import ssl
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

from ortak import KAPAKLAR, RESIM_UZANTILARI, SONG_COLUMNS, SONGS_CSV, VERI, csv_oku, csv_yaz, evet

ARAMA = "https://itunes.apple.com/search"
LOOKUP = "https://itunes.apple.com/lookup"
BEKLE = 3.2           # saniye: iTunes dakikada ~20 aramayı kaldırır, fazlası 403 döner
BOYUT = 1400          # indirilecek kapak (px); 1_hazirla zaten 800'e küçültür
RAPOR = VERI / "kapak_itunes.csv"
RAPOR_SUTUNLARI = ["id", "durum", "sarki", "itunes_sarki", "itunes_sanatci", "itunes_album", "kapak", "itunes_link"]

_TR = str.maketrans("çğıöşüÇĞİÖŞÜ", "cgiosuCGIOSU")


def sade(s):
    """Karşılaştırma için: küçük harf, Türkçe/aksanlı harf yok, (feat …) [..] ve noktalama yok."""
    s = (s or "").translate(_TR)
    s = "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c)).lower()
    s = re.sub(r"[\(\[][^\)\]]*[\)\]]", " ", s)                   # (feat. x), [prod. y], (Remix) vb.
    s = re.sub(r"\s+-\s+(single|ep)\b.*$", " ", s)
    s = re.sub(r"\b(feat|ft|featuring|prod)\b\.?.*$", " ", s)
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return s.strip()


def sanatcilar(s):
    """'kerem., Lotusx' / 'Vonn x 7even' / 'A & B feat. C' → ['kerem', 'lotusx'] ..."""
    parcalar = re.split(r",|&|\+|\bx\b|\bve\b|\band\b|\bfeat\.?|\bft\.?", s or "", flags=re.I)
    return [p for p in (sade(x) for x in parcalar) if p]


def istek(url, params):
    """iTunes'a tek istek; her istekten sonra bekler (dakikada ~20 sınırı)."""
    req = urllib.request.Request(f"{url}?{urllib.parse.urlencode(params)}", headers={"User-Agent": "tuzak-radio-kapak/1.0"})
    try:
        for deneme in range(3):
            try:
                with urllib.request.urlopen(req, timeout=20, context=ssl.create_default_context()) as r:
                    return json.loads(r.read().decode("utf-8")).get("results", [])
            except urllib.error.HTTPError as e:
                if e.code in (403, 429) and deneme < 2:
                    print("    iTunes yavaşla dedi, 60 sn bekleniyor…")
                    time.sleep(60)
                    continue
                raise
        return []
    finally:
        time.sleep(BEKLE)


def ara(terim, ulke):
    return istek(ARAMA, {"term": terim, "entity": "song", "country": ulke, "limit": 25})


# iTunes araması kısa sanatçı adlarında ("vonn crop") başka sanatçıları getirebiliyor.
# Bu yüzden önce sanatçının kendi kataloğu çekilir: adı birebir tutan sanatçı hesaplarının tüm şarkıları.
_KATALOG = {}
SANATCI_HESABI = 8    # aynı adı taşıyan en fazla bu kadar hesaba bakılır (aramada üstte çıkanlar)


def katalog(ad):
    if ad in _KATALOG:
        return _KATALOG[ad]
    sarkilar = []
    hesaplar = [a for a in istek(ARAMA, {"term": ad, "entity": "musicArtist", "country": "tr", "limit": 25})
                if sade(a.get("artistName")) == ad][:SANATCI_HESABI]
    for a in hesaplar:
        sarkilar += [s for s in istek(LOOKUP, {"id": a["artistId"], "entity": "song", "country": "tr", "limit": 200})
                     if s.get("wrapperType") == "track"]
    _KATALOG[ad] = sarkilar
    return sarkilar


def esles(row, sonuclar):
    """En iyi sonucu döndürür: (sonuç, 'tamam' | 'şüpheli') ya da (None, None)."""
    baslik = sade(row["baslik"])
    bizimkiler = sanatcilar(row["sanatci"])
    adaylar, gorulen = [], set()
    for s in sonuclar:
        if s.get("trackId") in gorulen or sade(s.get("trackName")) != baslik:
            continue
        onlarin = sade(s.get("artistName"))
        if not any(re.search(rf"\b{re.escape(a)}\b", onlarin) for a in bizimkiler):
            continue
        gorulen.add(s.get("trackId"))
        # Şarkının kendi single'ı albüm/derleme sürümünden önce gelir (kapak single'ınki), sonra en eski çıkış
        tek = (s.get("collectionName") or "").lower().endswith(("- single", "- ep"))
        adaylar.append((0 if tek else 1, s.get("releaseDate") or "", s))
    if not adaylar:
        return None, None
    adaylar.sort(key=lambda a: (a[0], a[1]))
    # En iyi grupta (single'lar ya da hiç single yoksa albümler) birden fazla ayrı yayın varsa şüpheli
    # (aynı yayının temiz/explicit sürümü sayılmaz)
    en_iyi = {sade(a[2].get("collectionName")) for a in adaylar if a[0] == adaylar[0][0]}
    return adaylar[0][2], ("tamam" if len(en_iyi) == 1 else "şüpheli")


def kapak_url(s):
    url = s.get("artworkUrl100") or ""
    return re.sub(r"/\d+x\d+bb\.(jpg|png|webp)$", f"/{BOYUT}x{BOYUT}bb.jpg", url)


def indir(url, hedef):
    req = urllib.request.Request(url, headers={"User-Agent": "tuzak-radio-kapak/1.0"})
    with urllib.request.urlopen(req, timeout=30, context=ssl.create_default_context()) as r:
        veri = r.read()
    if len(veri) < 2000:
        raise ValueError("kapak dosyası boş geldi")
    gecici = hedef.with_suffix(".indiriliyor")
    gecici.write_bytes(veri)
    gecici.replace(hedef)


def eskiyi_kaldir(sid):
    """Aynı şarkının elle konmuş kapağını _eski/ klasörüne taşır (silmez)."""
    if not KAPAKLAR.exists():
        return
    for p in list(KAPAKLAR.iterdir()):
        if p.is_file() and p.stem == sid and p.suffix.lower() in RESIM_UZANTILARI:
            eski = KAPAKLAR / "_eski"
            eski.mkdir(exist_ok=True)
            shutil.move(str(p), str(eski / f"{p.stem}-{int(time.time())}{p.suffix}"))
            print(f"    eski kapak _eski/ klasörüne taşındı: {p.name}")


def main():
    ap = argparse.ArgumentParser(description="Kapakları iTunes'tan çeker")
    ap.add_argument("--dene", action="store_true", help="sadece eşleşmeleri göster, indirme")
    ap.add_argument("--sadece", default="", help="virgülle şarkı id'leri")
    ap.add_argument("--supheliyi-de-al", action="store_true", help="'şüpheli' eşleşmeleri de indir")
    args = ap.parse_args()

    rows = csv_oku(SONGS_CSV, SONG_COLUMNS)
    if not rows:
        print(f"! {SONGS_CSV} boş ya da yok")
        return
    secili = {x.strip() for x in args.sadece.split(",") if x.strip()}
    if secili:
        rows = [r for r in rows if r["id"] in secili]
    rows = [r for r in rows if not evet(r.get("canli"))]
    if not args.dene:
        KAPAKLAR.mkdir(parents=True, exist_ok=True)

    rapor, sayac = [], {"indirildi": 0, "tamam": 0, "şüpheli": 0, "bulunamadı": 0, "hata": 0}
    print(f"{len(rows)} şarkı aranıyor ({'deneme, indirme yok' if args.dene else 'bulunanlar indirilecek'})\n")
    for i, row in enumerate(rows, 1):
        sid = row["id"]
        etiket = f"{row['sanatci']} - {row['baslik']}"
        sonuc, durum = None, None
        try:
            adlar = sanatcilar(row["sanatci"])
            havuz = [s for ad in adlar for s in katalog(ad)]          # önce sanatçıların kendi katalogları
            sonuc, durum = esles(row, havuz)
            if not sonuc:                                               # bulunamazsa düz arama
                sonuc, durum = esles(row, ara(f"{(adlar or [''])[0]} {row['baslik']}", "tr"))
        except Exception as e:  # ağ hatası: bu şarkıyı atla, devam et
            print(f"[{i}/{len(rows)}] ! {etiket}: arama hatası ({e})")
            sayac["hata"] += 1
            rapor.append({"id": sid, "durum": "hata", "sarki": etiket})
            continue

        if not sonuc:
            print(f"[{i}/{len(rows)}] – {etiket}: bulunamadı")
            sayac["bulunamadı"] += 1
            rapor.append({"id": sid, "durum": "bulunamadı", "sarki": etiket})
            continue

        url = kapak_url(sonuc)
        satir = {
            "id": sid, "durum": durum, "sarki": etiket,
            "itunes_sarki": sonuc.get("trackName", ""), "itunes_sanatci": sonuc.get("artistName", ""),
            "itunes_album": sonuc.get("collectionName", ""), "kapak": url,
            "itunes_link": sonuc.get("trackViewUrl", ""),
        }
        isaret = "✓" if durum == "tamam" else "?"
        print(f"[{i}/{len(rows)}] {isaret} {etiket}  →  {satir['itunes_sanatci']} · {satir['itunes_album']}")
        sayac[durum] += 1

        if not args.dene and (durum == "tamam" or args.supheliyi_de_al):
            try:
                eskiyi_kaldir(sid)
                indir(url, KAPAKLAR / f"{sid}.jpg")
                satir["durum"] = f"{durum}, indirildi"
                sayac["indirildi"] += 1
            except Exception as e:
                print(f"    ! indirilemedi: {e}")
                satir["durum"] = f"{durum}, indirilemedi"
                sayac["hata"] += 1
        rapor.append(satir)

    csv_yaz(RAPOR, rapor, RAPOR_SUTUNLARI)
    print(f"\nTamam: {sayac['tamam']} · şüpheli: {sayac['şüpheli']} · bulunamadı: {sayac['bulunamadı']}"
          f" · hata: {sayac['hata']} · indirilen: {sayac['indirildi']}")
    print(f"Ayrıntı: {RAPOR}")
    if sayac["şüpheli"] and not args.supheliyi_de_al:
        print("Şüpheliler (aynı şarkının farklı kapaklı sürümleri) indirilmedi. Rapora bakıp doğruysa:"
              " --supheliyi-de-al ile tekrar çalıştır ya da kapağı elle kapaklar/ klasörüne koy.")
    if not args.dene and sayac["indirildi"]:
        print("\nSıradaki: python tools/1_hazirla.py && python tools/5_liste.py && python tools/6_yukle.py")


if __name__ == "__main__":
    main()

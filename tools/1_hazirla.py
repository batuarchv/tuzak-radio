"""1. adım: Şarkıları radyoya hazırlar.

- malzeme/sarkilar: ses dosyası (mp3, wav...) YA DA klipli video (mp4, mov...) at.
  Video atarsan ses de, klip de, kapak da videodan çıkar; ayrıca bir şey yüklemezsin.
- malzeme/canli: konser videoları. Aynı şekilde işlenir ve "canlı kayıt" olarak işaretlenir
  (yayında animasyonlu CANLI girişi + konser bloğu).
- Her şarkının ses seviyesini eşitler (-14 LUFS, hiçbir şarkı diğerinden bağırmaz),
  başına 2 sn sessizlik ekler ve 192k mp3 yapar → hazir/audio/<id>.mp3
- Kapak: veri/kapaklar/<id>.jpg varsa o (bulutta iTunes'tan çekilen, tools/kapak_bulut.py; olduğu gibi kopyalanır);
  yoksa malzeme/kapaklar/<id>.jpg; o da yoksa mp3'ün içindeki kapak ya da videodan bir kare
- Crew fotoğraflarını küçültür → hazir/crew/<isim>.jpg
- veri/sarkilar.csv tablosuna yeni şarkıları ekler (var olanlara dokunmaz)

Çalıştır:  python tools/1_hazirla.py
"""
import json
import shutil
import subprocess

from ortak import (
    FILE_PAD, SARKILAR, CANLI, KAPAKLAR, CREW_FOTO, HAZIR, VERI, SONGS_CSV, SONG_COLUMNS, SES_UZANTILARI,
    VIDEO_UZANTILARI, RESIM_UZANTILARI, slug, csv_oku, csv_yaz, calistir, ffmpeg_var_mi, dosya_bul,
    video_mu, sure, ayarlar, evet, kaynak_yolu,
)

LUFS = -14


def etiketler(path):
    try:
        r = calistir(["ffprobe", "-v", "error", "-show_entries", "format_tags=title,artist",
                      "-of", "json", str(path)])
        tags = json.loads(r.stdout).get("format", {}).get("tags", {})
        return {k.lower(): v for k, v in tags.items()}
    except Exception:
        return {}


def ses_hazirla(src, dst):
    # 1. tur: ses seviyesini ölç
    r = calistir(["ffmpeg", "-hide_banner", "-nostats", "-i", str(src), "-af",
                  f"loudnorm=I={LUFS}:TP=-1:LRA=11:print_format=json", "-f", "null", "-"])
    text = r.stderr
    m = json.loads(text[text.rfind("{"): text.rfind("}") + 1])
    # 2. tur: ölçüme göre eşitle
    af = (f"loudnorm=I={LUFS}:TP=-1:LRA=11:measured_I={m['input_i']}:measured_TP={m['input_tp']}:"
          f"measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true"
          f",adelay=delays={int(FILE_PAD * 1000)}:all=1")  # baştaki sessizlik: önceden başlatma payı
    dst.parent.mkdir(parents=True, exist_ok=True)
    calistir(["ffmpeg", "-hide_banner", "-y", "-i", str(src), "-map", "0:a:0", "-af", af,
              "-ar", "44100", "-ac", "2", "-c:a", "libmp3lame", "-b:a", "192k",
              "-map_metadata", "-1", str(dst)])


def resim_hazirla(src, dst, size):
    dst.parent.mkdir(parents=True, exist_ok=True)
    calistir(["ffmpeg", "-hide_banner", "-y", "-i", str(src), "-frames:v", "1", "-vf",
              f"scale={size}:{size}:force_original_aspect_ratio=increase,crop={size}:{size}",
              "-q:v", "3", str(dst)])


def gomulu_kapak(audio, dst):
    dst.parent.mkdir(parents=True, exist_ok=True)
    r = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(audio), "-an",
                        "-frames:v", "1", "-vf", "scale=800:800:force_original_aspect_ratio=increase,crop=800:800",
                        "-q:v", "3", str(dst)], capture_output=True, stdin=subprocess.DEVNULL)
    return r.returncode == 0 and dst.exists()


def video_kare(src, dst):
    """Videonun %35'inden bir kare: ilk kare genelde siyah olur."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    try:
        at = sure(src) * 0.35
    except Exception:
        at = 5
    r = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{at:.2f}", "-i", str(src),
                        "-frames:v", "1", "-vf", "scale=800:800:force_original_aspect_ratio=increase,crop=800:800",
                        "-q:v", "3", str(dst)], capture_output=True, stdin=subprocess.DEVNULL)
    return r.returncode == 0 and dst.exists()


def main():
    ffmpeg_var_mi()
    if not SARKILAR.exists():
        SARKILAR.mkdir(parents=True)
        CANLI.mkdir(parents=True, exist_ok=True)
        print(f"Şarkıları (ya da klipli videoları) şuraya koy: {SARKILAR}")
        print(f"Konser videolarını şuraya koy: {CANLI}")
        return

    rows = csv_oku(SONGS_CSV, SONG_COLUMNS)
    by_file = {r["dosya"]: r for r in rows if r["dosya"]}
    ids = {r["id"] for r in rows}
    eklenen = 0

    cfg = ayarlar()
    CANLI.mkdir(parents=True, exist_ok=True)
    kabul = SES_UZANTILARI | VIDEO_UZANTILARI
    files = [(p, p.name, False) for p in sorted(SARKILAR.iterdir()) if p.suffix.lower() in kabul]
    files += [(p, f"canli/{p.name}", True) for p in sorted(CANLI.iterdir()) if p.suffix.lower() in kabul]
    print(f"{len(files)} dosya bulundu ({sum(1 for f in files if f[2])} canlı kayıt).")
    def anahtar(baslik, canli_mi):
        return (slug(baslik).replace("-", ""), bool(canli_mi))

    for src, kayit, canli in files:
        if not src.exists():  # bozuk kısayol
            print(f"! {kayit}: dosya açılamıyor (bozuk kısayol?), atlandı")
            continue
        row = by_file.get(kayit)
        relinked = False
        if not row:
            tags = etiketler(src)
            artist, title = "", src.stem
            if " - " in src.stem:
                artist, title = [x.strip() for x in src.stem.split(" - ", 1)]
            title = tags.get("title") or title
            artist = tags.get("artist") or artist
            # Aynı şarkı tabloda başka dosya adıyla var ve o dosya artık yoksa (başka bilgisayara geçildi,
            # dosya yeniden adlandırıldı): yeni satır açma, mevcut satırı bu dosyaya bağla.
            for r in rows:
                if anahtar(r["baslik"], evet(r.get("canli"))) == anahtar(title, canli) and \
                        not kaynak_yolu(r).exists():
                    print(f"  bağlandı: {kayit} → mevcut '{r['id']}' (eski dosya adı: {r['dosya']})")
                    r["dosya"] = kayit
                    by_file[kayit] = row = r
                    relinked = True
                    break
        if not row:
            sid = slug(f"{artist}-{title}" if artist else title)
            if canli:
                sid = f"{sid}-canli"
            base, n = sid, 2
            while sid in ids:
                sid = f"{base}-{n}"
                n += 1
            ids.add(sid)
            row = {c: "" for c in SONG_COLUMNS}
            row.update({"id": sid, "dosya": kayit, "baslik": title, "sanatci": artist, "aktif": "evet",
                        "sulga_emegi": "hayir", "crew": "Tuzak Radyo",
                        "canli": "evet" if canli else "hayir",
                        "konser": cfg.get("varsayilanKonser", "") if canli else ""})
            rows.append(row)
            by_file[kayit] = row
            eklenen += 1

        sid = row["id"]
        dst = HAZIR / "audio" / f"{sid}.mp3"
        if dst.exists() and (relinked or dst.stat().st_mtime >= src.stat().st_mtime):
            pass  # yeniden bağlanan dosya: ses zaten hazır, boşuna yeniden işleme (adres değişmesin)
        else:
            print(f"  ses: {src.name} → audio/{sid}.mp3")
            ses_hazirla(src, dst)

        cover_dst = HAZIR / "covers" / f"{sid}.jpg"
        bulut_kapak = VERI / "kapaklar" / f"{sid}.jpg"
        cover_src = dosya_bul(KAPAKLAR, sid)
        if bulut_kapak.exists():
            # Bulutta hazırlanıp R2'ye yüklenmiş kapak (800x800). Birebir kopyala: dosya aynı kalsın,
            # yoksa adresi (?v=) değişir ve 6_yukle aynı kapağı boşuna yeniden yükler.
            if not cover_dst.exists() or cover_dst.read_bytes() != bulut_kapak.read_bytes():
                print(f"  kapak: veri/kapaklar/{sid}.jpg")
                cover_dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(bulut_kapak, cover_dst)
        elif cover_src and cover_src.suffix.lower() in RESIM_UZANTILARI:
            if not cover_dst.exists() or cover_dst.stat().st_mtime < cover_src.stat().st_mtime:
                print(f"  kapak: {cover_src.name}")
                resim_hazirla(cover_src, cover_dst, 800)
        elif not cover_dst.exists():
            if video_mu(src) and video_kare(src, cover_dst):
                print(f"  kapak: videodan bir kare alındı")
            elif not video_mu(src) and gomulu_kapak(src, cover_dst):
                print(f"  kapak: {src.name} içinden alındı")
            else:
                print(f"  ! kapak yok: {sid} (malzeme/kapaklar/{sid}.jpg koyabilirsin)")

    if CREW_FOTO.exists():
        for p in sorted(CREW_FOTO.iterdir()):
            if p.suffix.lower() in RESIM_UZANTILARI:
                dst = HAZIR / "crew" / f"{slug(p.stem)}.jpg"
                if not dst.exists() or dst.stat().st_mtime < p.stat().st_mtime:
                    print(f"  crew fotoğrafı: {p.name} → crew/{dst.name}")
                    resim_hazirla(p, dst, 600)

    csv_yaz(SONGS_CSV, rows, SONG_COLUMNS)
    print(f"Bitti. {eklenen} yeni şarkı tabloya eklendi → {SONGS_CSV}")
    if eklenen:
        print("Şimdi veri/sarkilar.csv'de crew, sulga_emegi ve produktor sütunlarını doldur.")
        print("Canlı kayıtlarda 'konser' sütununu kontrol et (ör. AYIP Party · İzmir · Kasım 2026).")


if __name__ == "__main__":
    main()

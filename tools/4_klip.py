"""4. adım: Klipleri radyoya hazırlar → hazir/clips/<sarki_id>/ (sessiz 480p + 720p, HLS tek dosya)

Klip kaynakları:
- malzeme/sarkilar ya da malzeme/canli'ye attığın videolar (ses de zaten videodan alındı,
  yani klip ve ses birebir aynı; offset gerekmez)
- (isteğe bağlı) malzeme/klipler/<sarki_id>.mp4: şarkının sesi ayrı bir dosyadan geliyorsa

Yayında ses her zaman ana yayından gelir, klip sessiz görüntüdür.
Ayrı klipte zaman kayıksa veri/sarkilar.csv'de klip_offset yaz (klip 5 sn önce başlıyorsa -5).
"""
import hashlib
import shutil

from ortak import KLIPLER, HAZIR, SONGS_CSV, SONG_COLUMNS, VIDEO_UZANTILARI, slug, calistir, ffmpeg_var_mi, csv_oku, kaynak_yolu, video_mu


KLIP_AYAR = "v2-single-480-720"  # dönüştürme ayarları değişirse bunu değiştir: hepsi yeniden yapılır


def donustur(src, out_dir):
    tmp = out_dir.with_name(out_dir.name + ".tmp")
    if tmp.exists():
        shutil.rmtree(tmp)
    tmp.mkdir(parents=True)
    calistir([
        "ffmpeg", "-hide_banner", "-y", "-i", str(src), "-an",
        "-filter_complex", "[0:v]fps=30,split=2[a][b];[a]scale=-2:480[v0];[b]scale=-2:720[v1]",
        "-map", "[v0]", "-map", "[v1]",
        "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "main", "-pix_fmt", "yuv420p",
        "-b:v:0", "900k", "-maxrate:v:0", "1000k", "-bufsize:v:0", "2000k",
        "-b:v:1", "2000k", "-maxrate:v:1", "2200k", "-bufsize:v:1", "4400k",
        "-g", "120", "-keyint_min", "120", "-sc_threshold", "0",
        # single_file: her kalite tek .ts dosyası (byte-range). Klip başına ~120 yerine 5 dosya:
        # Worker prömiyeri tek seferde açabilir, dinleyici de daha az istek atar.
        "-f", "hls", "-hls_time", "4", "-hls_playlist_type", "vod", "-hls_flags", "single_file",
        "-hls_segment_filename", str(tmp / "%v" / "video.ts"),
        "-master_pl_name", "master.m3u8", "-var_stream_map", "v:0 v:1",
        str(tmp / "%v" / "index.m3u8"),
    ])
    if out_dir.exists():
        shutil.rmtree(out_dir)
    tmp.rename(out_dir)


def parmak_izi(src):
    st = src.stat()
    h = hashlib.md5(f"{st.st_size}|{KLIP_AYAR}".encode())
    with open(src, "rb") as f:
        h.update(f.read(1 << 20))
        if st.st_size > 2 << 20:
            f.seek(-(1 << 20), 2)
            h.update(f.read())
    return h.hexdigest()


def main():
    ffmpeg_var_mi()
    known = {p.stem for p in (HAZIR / "audio").glob("*.mp3")}
    kaynaklar = {}
    # 1) Şarkı olarak atılan videolar
    for r in csv_oku(SONGS_CSV, SONG_COLUMNS):
        src = kaynak_yolu(r)
        if r["id"] and src.exists() and video_mu(src):  # bozuk kısayol/eksik kaynak: atla
            kaynaklar[r["id"]] = src
    # 2) Ayrı klipler (varsa bunlar öncelikli)
    if KLIPLER.exists():
        for src in sorted(p for p in KLIPLER.iterdir() if p.suffix.lower() in VIDEO_UZANTILARI):
            sid = slug(src.stem)
            if sid not in known:
                print(f"! {src.name}: '{sid}' adlı şarkı yok. Dosya adını sarkilar.csv'deki id yap.")
                continue
            kaynaklar[sid] = src

    if not kaynaklar:
        print("Klip yok. Klipli şarkıları video olarak malzeme/sarkilar'a ya da malzeme/canli'ye at.")
        return
    hatali = 0
    for sid, src in sorted(kaynaklar.items()):
        if sid not in known:
            continue
        # Kaynağın içerik parmak izi (boyut + baş/son 1 MB): dosya başka bilgisayara kopyalansa ya da adı
        # değişse de aynı kalır, klip boşuna yeniden yapılmaz. Değişirse yeni sürüm klasörü açılır:
        # Cloudflare'de önbellekte kalan eski video.ts yeni listeyle karışmaz.
        fp = parmak_izi(src)
        root = HAZIR / "clips" / sid
        mevcut = [d for d in (root.iterdir() if root.exists() else [])
                  if d.is_dir() and not d.name.endswith(".tmp") and (d / "master.m3u8").exists()
                  and (d / "0" / "video.ts").exists()]
        if mevcut:
            iz = mevcut[0] / "kaynak.txt"
            if not iz.exists():
                iz.write_text(fp)  # parmak izinden önceki klip: mevcut kaynağa ait kabul et
                continue
            if iz.read_text().strip() == fp:
                continue
        ver = hashlib.md5(fp.encode()).hexdigest()[:8]
        out = root / ver
        print(f"  klip: {src.name} → clips/{sid}/{ver}/ ...")
        root.mkdir(parents=True, exist_ok=True)
        try:
            donustur(src, out)  # önce .tmp'ye yapar, başarılı olursa yerine taşır
        except Exception as e:  # noqa: BLE001
            print(f"   ✗ {sid}: {e}\n     Eski klip (varsa) yerinde kaldı, sonraki kliplere devam.")
            shutil.rmtree(out.with_name(out.name + ".tmp"), ignore_errors=True)
            hatali += 1
            continue
        (out / "kaynak.txt").write_text(fp)
        for d in root.iterdir():  # eski sürümleri ancak yenisi hazır olunca sil
            if d != out and d.is_dir():
                shutil.rmtree(d, ignore_errors=True)
        print("   ✓")
    if hatali:
        print(f"! {hatali} klip yapılamadı (yukarıda).")
    print(f"Bitti. {len(kaynaklar)} klip.")


if __name__ == "__main__":
    main()

"""3. adım: Jenerikleri crew'un şarkılarından keser.

veri/jenerikler.csv'deki her satır için:
- kaynak şarkıyı bulur (hazir/audio/<kaynak_sarki>.mp3)
- sadece_vokal = evet ise Demucs ile vokali beat'ten ayırır (ilk seferde biraz sürer)
- baslangic–bitis arasını keser, yumuşak giriş/çıkış ekler, sesini eşitler
- hazir/jingles/<id>.mp3 olarak kaydeder

Zamanları dakika:saniye olarak yazabilirsin (ör. 0:12.4).

Hazır jenerik dosyan varsa (ör. birinin attığı ses kaydı): malzeme/jenerikler/<id>.mp3 olarak koy.
O zaman şarkıdan kesilmez, dosyanın tamamı kullanılır (baslangic/bitis yazarsan o kısmı alır).
Demucs kurulumu: pip install demucs  (bkz. README)
"""
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

from ortak import (
    FILE_PAD, HAZIR, KOK, JENERIK_DOSYA, SES_UZANTILARI, dosya_bul, sure, JINGLES_CSV, JINGLE_COLUMNS, csv_oku, evet, sayi, calistir, ffmpeg_var_mi,
)

DEMUCS_CACHE = KOK / "veri" / ".demucs"


def vokal_ayir(src):
    """Demucs ile vokal izini çıkarır, sonucu önbelleğe alır."""
    out = DEMUCS_CACHE / src.stem / "vocals.wav"
    if out.exists() and out.stat().st_mtime >= src.stat().st_mtime:
        return out
    print(f"  Demucs: {src.name} vokali ayrılıyor (birkaç dakika sürebilir)...")
    with tempfile.TemporaryDirectory() as tmp:
        cmd = [sys.executable, "-m", "demucs", "--two-stems=vocals", "-n", "htdemucs", "-o", tmp, str(src)]
        r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", stdin=subprocess.DEVNULL)
        if r.returncode != 0:
            print(r.stderr[-2000:])
            raise RuntimeError("Demucs çalışmadı. 'pip install demucs' yaptın mı?")
        found = list(Path(tmp).rglob("vocals.wav"))
        if not found:
            raise RuntimeError("Demucs çıktısı bulunamadı")
        out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(found[0], out)
    return out


def kes(src, start, end, fade_ms, dst):
    import soundfile as sf

    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / "kes.wav"
        calistir(["ffmpeg", "-hide_banner", "-y", "-i", str(src), "-ss", f"{start:.3f}", "-to", f"{end:.3f}",
                  "-ar", "44100", "-ac", "2", str(wav)])
        y, sr = sf.read(str(wav), always_2d=True)
        n = len(y)
        if n == 0:
            raise RuntimeError("kesilen parça boş: zamanları kontrol et")
        fin = min(n, int(sr * 0.015))
        fout = min(n, int(sr * fade_ms / 1000))
        if fin:
            y[:fin] *= np.linspace(0, 1, fin)[:, None]
        if fout:
            y[-fout:] *= np.linspace(1, 0, fout)[:, None]
        peak = np.max(np.abs(y)) or 1.0
        y = y * (10 ** (-1 / 20) / peak)  # tepe -1 dB
        y = np.concatenate([np.zeros((int(sr * FILE_PAD), y.shape[1])), y])  # önceden başlatma payı
        sf.write(str(wav), y, sr)
        dst.parent.mkdir(parents=True, exist_ok=True)
        calistir(["ffmpeg", "-hide_banner", "-y", "-i", str(wav), "-c:a", "libmp3lame", "-b:a", "192k", str(dst)])
    return n / sr


def main():
    ffmpeg_var_mi()
    rows = csv_oku(JINGLES_CSV, JINGLE_COLUMNS)
    if not rows:
        print(f"Jenerik tablosu boş: {JINGLES_CSV}")
        return
    yapilan = 0
    for r in rows:
        jid = r["id"]
        start, end = sayi(r["baslangic"]), sayi(r["bitis"])
        hazir = dosya_bul(JENERIK_DOSYA, jid)
        if hazir and hazir.suffix.lower() in SES_UZANTILARI:
            dst = HAZIR / "jingles" / f"{jid}.mp3"
            try:
                uzunluk = sure(hazir)
                a, b = 0.0, uzunluk
                if start is not None and end is not None and end <= uzunluk:
                    a, b = start, end  # sadece dosyaya sığıyorsa zamanları kullan
                d = kes(hazir, a, b, sayi(r["fade_ms"], 150), dst)
                print(f"✓ {jid}: hazır dosyadan {d:.1f} sn → jingles/{jid}.mp3")
                yapilan += 1
            except RuntimeError as ex:
                print(f"! {jid}: {ex}")
            continue
        if start is None or end is None:
            print(f"- {jid}: başlangıç/bitiş boş, atlandı")
            continue
        if end <= start:
            print(f"! {jid}: bitiş başlangıçtan önce, atlandı")
            continue
        src = HAZIR / "audio" / f"{r['kaynak_sarki']}.mp3"
        if not src.exists():
            print(f"! {jid}: kaynak şarkı yok ({src.name}). sarkilar.csv'deki id ile aynı olmalı")
            continue
        dst = HAZIR / "jingles" / f"{jid}.mp3"
        try:
            kaynak = vokal_ayir(src) if evet(r["sadece_vokal"]) else src
            # Zamanlar orijinal şarkıya göre yazılır; hazır dosyanın başında FILE_PAD kadar sessizlik var
            d = kes(kaynak, start + FILE_PAD, end + FILE_PAD, sayi(r["fade_ms"], 150), dst)
            print(f"✓ {jid}: {d:.1f} sn → jingles/{jid}.mp3")
            yapilan += 1
        except RuntimeError as ex:
            print(f"! {jid}: {ex}")
    print(f"Bitti. {yapilan} jenerik hazır. Dinleyip kontrol et: {HAZIR / 'jingles'}")


if __name__ == "__main__":
    main()

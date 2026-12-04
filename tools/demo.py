"""Deneme: Gerçek şarkılar gelmeden radyonun nasıl çalıştığını görmek için.

Bilgisayar 12 tane sahte beat üretir (farklı BPM ve tonlarda), bütün adımları
demo/ klasöründe çalıştırır. Gerçek dosyalarına hiç dokunmaz.

Çalıştır:
  python tools/demo.py
  cd web && npm run demo     → tarayıcıda http://localhost:5173
"""
import os
import subprocess
import sys
from pathlib import Path

import numpy as np

PROJE = Path(__file__).resolve().parent.parent
DEMO = PROJE / "demo"
os.environ["TUZAK_KOK"] = str(DEMO)
os.environ["TUZAK_PLAYLIST_ADI"] = "playlist.demo.json"

from ortak import csv_yaz, json_yaz, SONG_COLUMNS, JINGLE_COLUMNS, PREMIERE_COLUMNS  # noqa: E402

SR = 44100
NOTE = {"C": 0, "C#": 1, "D": 2, "D#": 3, "E": 4, "F": 5, "F#": 6, "G": 7, "G#": 8, "A": 9, "A#": 10, "B": 11}


def beat(bpm, root, minor, seconds, seed):
    rng = np.random.default_rng(seed)
    n = int(SR * seconds)
    t = np.arange(n) / SR
    out = np.zeros(n)
    spb = 60 / bpm
    f0 = 55 * 2 ** (NOTE[root] / 12)
    third = 3 if minor else 4
    # akor (yumuşak pad)
    for semis in (12, 12 + third, 19):
        f = f0 * 2 ** (semis / 12)
        out += 0.06 * np.sin(2 * np.pi * f * t) * (0.6 + 0.4 * np.sin(2 * np.pi * t / (spb * 8)))
    # kick + 808 bas
    beats = np.arange(0, seconds, spb)
    for i, b in enumerate(beats):
        s = int(b * SR)
        L = min(int(0.45 * SR), n - s)
        if L <= 0:
            continue
        tt = np.arange(L) / SR
        kick = np.sin(2 * np.pi * (50 + 120 * np.exp(-tt * 30)) * tt) * np.exp(-tt * 7)
        out[s:s + L] += 0.7 * kick
        if i % 2 == 0:
            bass = np.sin(2 * np.pi * f0 * tt) * np.exp(-tt * 3)
            out[s:s + L] += 0.35 * bass
    # hi-hat
    for b in np.arange(spb / 2, seconds, spb / 2):
        s = int(b * SR)
        L = min(int(0.05 * SR), n - s)
        if L > 0:
            out[s:s + L] += 0.08 * rng.standard_normal(L) * np.exp(-np.arange(L) / SR * 80)
    # giriş ve bitiş
    fade = int(SR * 2)
    out[:fade] *= np.linspace(0, 1, fade)
    out[-fade:] *= np.linspace(1, 0, fade)
    return np.stack([out, out], axis=1) / (np.max(np.abs(out)) + 1e-9) * 0.8


def main():
    import soundfile as sf

    sar = DEMO / "malzeme" / "sarkilar"
    sar.mkdir(parents=True, exist_ok=True)
    specs = [
        ("VONN", "CROP", 140, "F", True), ("VONN", "diESEL", 142, "C", True), ("VONN", "KOLLARIMA GEL", 70, "G", True),
        ("VONN", "MAALEMUSIK", 145, "D", True), ("sulga", "Enkaz", 95, "A", True), ("sulga", "80B", 96, "E", True),
        ("VONN", "Gece", 128, "A#", False), ("Lauda", "Kar", 72, "C#", True), ("VONN", "Sokak", 138, "F", True),
        ("sulga", "Trink", 140, "G#", True), ("VONN", "Mahalle", 92, "D", True), ("VONN", "Son", 130, "C", False),
    ]
    rows = []
    for i, (artist, title, bpm, root, minor) in enumerate(specs):
        path = sar / f"{artist} - {title}.wav"
        if not path.exists():
            sf.write(str(path), beat(bpm, root, minor, 75 + (i % 3) * 10, i), SR)
        sid = f"{artist}-{title}".lower().replace(" ", "-")
        rows.append({"id": sid, "dosya": path.name, "baslik": title, "sanatci": artist, "aktif": "evet",
                     "crew": "Mahalle Müzik" if title == "Mahalle" else "Tuzak Radyo",
                     "sulga_emegi": "evet" if artist == "sulga" or title == "CROP" else "hayir",
                     "produktor": "sulga" if artist == "sulga" else "",
                     "tag_bitis": "2.5" if title == "KOLLARIMA GEL" else ""})
    veri = DEMO / "veri"
    csv_yaz(veri / "sarkilar.csv", rows, SONG_COLUMNS)
    csv_yaz(veri / "jenerikler.csv", [
        {"id": "muzik-sesini", "metin": "Müzik sesini sakın kısmaya çalışma", "kaynak_sarki": "vonn-crop",
         "baslangic": "0:10", "bitis": "0:12.5", "sahibi": "tuzak", "kullanim": "open+general", "sadece_vokal": "hayir"},
        {"id": "tuzak-radyo", "metin": "Tuzak Radyo", "kaynak_sarki": "vonn-crop", "baslangic": "0:20",
         "bitis": "0:21.5", "sahibi": "tuzak", "kullanim": "open+general", "sadece_vokal": "hayir", "kaynak_yakinsa": "evet"},
        {"id": "mahalle-muzik", "metin": "Mahalle müzik he", "kaynak_sarki": "vonn-maalemusik", "baslangic": "0:40",
         "bitis": "0:42", "sahibi": "mahalle", "kullanim": "mahalle", "sadece_vokal": "hayir"},
    ], JINGLE_COLUMNS)
    from datetime import datetime, timedelta, timezone
    soon = datetime.now(timezone(timedelta(hours=3))) + timedelta(minutes=3)
    csv_yaz(veri / "premiyerler.csv", [
        {"sarki_id": "vonn-son", "tarih_saat": soon.strftime("%Y-%m-%d %H:%M"),
         "spotify_link": "https://open.spotify.com/", "anons_jenerik": "tuzak-radyo"},
    ], PREMIERE_COLUMNS)
    json_yaz(veri / "ayarlar.json", {"version": 1, "timezoneOffsetMin": 180, "jingleEvery": [2, 3],
                                      "mahalleRule": "mahalleOnly", "recentWindow": 6, "maxMixBeats": 8,
                                      "liveBlockMax": 1, "liveMinGap": 3, "varsayilanKonser": "AYIP Party"})

    # Bir şarkıya deneme klibi (renkli test görüntüsü)
    klip = DEMO / "malzeme" / "klipler" / "vonn-crop.mp4"
    klip.parent.mkdir(parents=True, exist_ok=True)
    if not klip.exists():
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
                        "testsrc2=size=1280x720:rate=30:duration=75", "-c:v", "libx264", "-preset", "veryfast",
                        str(klip)], check=True, stdin=subprocess.DEVNULL)

    # Klipli şarkı (sadece video: ses + klip + kapak videodan) ve iki canlı kayıt (AYIP Party)
    def video_yap(path, bpm, root, seconds, seed, crowd, color):
        if path.exists():
            return
        wav = path.with_suffix(".wav.tmp.wav")
        y = beat(bpm, root, True, seconds, seed)
        sf.write(str(wav), y, SR)
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
                        f"testsrc2=size=1280x720:rate=30:duration={seconds}", "-i", str(wav),
                        "-vf", f"colorchannelmixer=rr={color}", "-c:v", "libx264", "-preset", "veryfast",
                        "-c:a", "aac", "-shortest", str(path)], check=True, stdin=subprocess.DEVNULL)
        wav.unlink()

    canli = DEMO / "malzeme" / "canli"
    canli.mkdir(parents=True, exist_ok=True)
    video_yap(sar / "VONN - Klipli.mp4", 141, "F", 70, 50, False, 1.0)
    video_yap(canli / "VONN - CROP.mp4", 100, "F", 80, 60, True, 0.4)
    video_yap(canli / "VONN - MAALEMUSIK.mp4", 108, "D", 75, 61, True, 0.6)

    here = Path(__file__).parent
    for step in ["1_hazirla.py", "2_analiz.py", "3_jenerik.py", "4_klip.py", "5_liste.py"]:
        print(f"\n=== {step} ===")
        extra = ["--hemen"] if step.startswith("5_") else []  # demo: yeni liste hemen geçerli
        r = subprocess.run([sys.executable, str(here / step), *extra], env=os.environ)
        if r.returncode != 0:
            sys.exit(f"{step} hata verdi")
    print("\nDemo hazır. Şimdi:  cd web && npm run demo")
    print("Prömiyer 3 dakika sonra (vonn-son). Geri sayımı ve prömiyer anını görebilirsin.")


if __name__ == "__main__":
    main()

"""2. adım: Her şarkıyı analiz eder (BPM, vuruşlar, ton, enerji, giriş ve çıkış noktası).

Sonuç veri/analiz.json'a yazılır. Daha önce analiz edilen şarkılar atlanır
(dosya değişmediyse). Hepsini baştan yapmak için:  python tools/2_analiz.py --hepsi

Elle düzeltmek istersen veri/sarkilar.csv'deki bpm, cue_in, outro_baslangic
sütunlarını doldur; 5. adım onları analizin üstüne yazar.
"""
import sys

import numpy as np

from ortak import HAZIR, ANALYSIS_JSON, json_oku, json_yaz

# Krumhansl-Schmuckler ton profilleri
MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
CAMELOT_MAJOR = {"C": "8B", "G": "9B", "D": "10B", "A": "11B", "E": "12B", "B": "1B", "F#": "2B",
                 "C#": "3B", "G#": "4B", "D#": "5B", "A#": "6B", "F": "7B"}
CAMELOT_MINOR = {"A": "8A", "E": "9A", "B": "10A", "F#": "11A", "C#": "12A", "G#": "1A", "D#": "2A",
                 "A#": "3A", "F": "4A", "C": "5A", "G": "6A", "D": "7A"}


def ton_bul(y, sr, librosa):
    chroma = librosa.feature.chroma_cqt(y=y, sr=sr).mean(axis=1)
    best = None
    for i in range(12):
        for mode, prof in (("major", MAJOR), ("minor", MINOR)):
            c = np.corrcoef(chroma, np.roll(prof, i))[0, 1]
            if best is None or c > best[0]:
                best = (c, NOTES[i], mode)
    _, note, mode = best
    camelot = (CAMELOT_MAJOR if mode == "major" else CAMELOT_MINOR)[note]
    name = f"{note}{'' if mode == 'major' else 'm'}"
    return name, camelot, float(best[0])


def en_yakin_vurus(beats, t, min_t=None):
    if len(beats) == 0:
        return t
    cand = beats if min_t is None else beats[beats >= min_t]
    if len(cand) == 0:
        return t
    return float(cand[np.argmin(np.abs(cand - t))])


def analiz_et(path, librosa):
    y, sr = librosa.load(str(path), sr=22050, mono=True)
    dur = len(y) / sr
    _, (s, e) = librosa.effects.trim(y, top_db=45)
    start_t, end_t = s / sr, e / sr

    # Tempo: trap'te en güvenilir ipucu kick/808 (150 Hz altı). Önce oradan kaba tempo,
    # sonra vuruşları takip edip doğrusal uydurmayla hassas BPM.
    H = 256
    S = np.abs(librosa.stft(y, hop_length=H))
    freqs = librosa.fft_frequencies(sr=sr)
    low = librosa.onset.onset_strength(S=librosa.amplitude_to_db(S[freqs < 150]), sr=sr, hop_length=H)
    full = librosa.onset.onset_strength(S=librosa.amplitude_to_db(S), sr=sr, hop_length=H)
    t0 = float(librosa.feature.tempo(onset_envelope=low, sr=sr, hop_length=H)[0])
    env = low / (low.max() + 1e-9) + 0.5 * full / (full.max() + 1e-9)
    tempo, beats = librosa.beat.beat_track(onset_envelope=env, sr=sr, hop_length=H, start_bpm=t0, units="time")
    beats = np.asarray(beats, dtype=float)
    if len(beats) > 8:
        bpm = 60.0 / np.polyfit(np.arange(len(beats)), beats, 1)[0]
    else:
        bpm = float(np.atleast_1d(tempo)[0]) or t0
    while bpm and bpm < 60:
        bpm *= 2
    while bpm > 190:
        bpm /= 2
    beat_len = 60.0 / bpm if bpm else 0.5

    # Giriş: baştaki sessizliği atla
    cue_in = max(0.0, start_t - 0.05)

    # Çıkış: sesin bittiği yerden 8 vuruş önce, bir vuruşa oturt
    target = end_t - 8 * beat_len
    outro = en_yakin_vurus(beats, target, min_t=dur * 0.5)
    if outro <= cue_in + 30 or outro >= dur - 1:
        outro = max(cue_in + 30, dur - 8 * beat_len)

    # Enerji: ritim yoğunluğu + parlaklık (5. adımda kütüphane içinde sıralanır)
    onset = full
    centroid = librosa.feature.spectral_centroid(y=y, sr=sr)
    rms = librosa.feature.rms(y=y)
    energy_raw = float(np.mean(onset) * 0.6 + np.mean(centroid) / 4000 * 0.2 + np.mean(rms) * 10 * 0.2)

    key, camelot, key_conf = ton_bul(y, sr, librosa)
    return {
        "duration": round(dur, 3),
        "bpm": round(bpm, 2),
        "firstBeat": round(float(beats[0]), 3) if len(beats) else 0.0,
        "beatCount": int(len(beats)),
        "key": key,
        "camelot": camelot,
        "keyConfidence": round(key_conf, 3),
        "energyRaw": round(energy_raw, 4),
        "cueIn": round(cue_in, 3),
        "outroStart": round(outro, 3),
        "soundEnd": round(end_t, 3),
    }


def main():
    import librosa  # yavaş yüklenir, burada içe aktarıyoruz

    hepsi = "--hepsi" in sys.argv
    files = sorted((HAZIR / "audio").glob("*.mp3"))
    if not files:
        print("hazir/audio boş. Önce: python tools/1_hazirla.py")
        return
    data = json_oku(ANALYSIS_JSON, {})
    yapilan = 0
    for i, p in enumerate(files, 1):
        sid = p.stem
        imza = f"{p.stat().st_size}-{int(p.stat().st_mtime)}"
        if not hepsi and data.get(sid, {}).get("_imza") == imza:
            continue
        print(f"[{i}/{len(files)}] {sid} ...", end=" ", flush=True)
        try:
            a = analiz_et(p, librosa)
        except Exception as ex:  # tek şarkı bozuksa diğerleri devam etsin
            print(f"HATA: {ex}")
            continue
        a["_imza"] = imza
        data[sid] = a
        yapilan += 1
        print(f"{a['bpm']} BPM, {a['key']} ({a['camelot']}), çıkış {a['outroStart']:.1f} sn")
        json_yaz(ANALYSIS_JSON, data)  # her şarkıdan sonra kaydet, yarıda kalırsa kaybolmasın
    # silinen şarkıları temizle
    mevcut = {p.stem for p in files}
    for sid in list(data):
        if sid not in mevcut:
            del data[sid]
    json_yaz(ANALYSIS_JSON, data)
    print(f"Bitti. {yapilan} şarkı analiz edildi → {ANALYSIS_JSON}")


if __name__ == "__main__":
    main()

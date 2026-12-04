"""5. adım: Yayın listesini (playlist.json) oluşturur.

Tablolar (veri/*.csv) + analiz + hazır dosyalar → web/public/data/playlist.json
Ayrıca her şarkı için 2-4 uyumlu devam bulur (uyum haritası): BPM yakınlığı
(yarı/çift tempo dahil), Camelot ton uyumu ve enerji.

Her şarkı ekleyip çıkardığında, jenerik ya da prömiyer değiştirdiğinde tekrar çalıştır.
"""
from datetime import datetime, timedelta, timezone

from ortak import (
    FILE_PAD, HAZIR, WEB_DATA, SONGS_CSV, SONG_COLUMNS, JINGLES_CSV, JINGLE_COLUMNS, PREMIERES_CSV, PREMIERE_COLUMNS,
    ANALYSIS_JSON, PLAYLIST_ADI, csv_oku, json_oku, json_yaz, evet, sayi, sure, ayarlar,
    TR_TZ, tarih_parse, premiyer_satirlari, surum, klip_master,
)
import json
import sys


def camelot_parse(c):
    try:
        return int(c[:-1]), c[-1].upper()
    except (ValueError, IndexError, TypeError):
        return None


def ton_uyumu(a, b):
    pa, pb = camelot_parse(a), camelot_parse(b)
    if not pa or not pb:
        return 0.5
    (na, la), (nb, lb) = pa, pb
    d = min((na - nb) % 12, (nb - na) % 12)
    if la == lb and d == 0:
        return 1.0
    if la == lb and d == 1:
        return 0.9
    if la != lb and d == 0:
        return 0.8
    if la == lb and d == 2:
        return 0.4
    return 0.1


def bpm_farki(a, b):
    best = 999
    for mult in (0.5, 1, 2):
        t = b * mult
        best = min(best, abs(a - t) / t * 100)
    return best


def uyum_puani(A, B):
    s_bpm = max(0.0, 1 - bpm_farki(A["bpm"], B["bpm"]) / 8)
    s_key = ton_uyumu(A.get("camelot"), B.get("camelot"))
    s_en = 1 - abs(A["energy"] - B["energy"])
    return 0.5 * s_bpm + 0.35 * s_key + 0.15 * s_en


CEKIRDEK = ("version", "config", "tracks", "compat", "pairs", "jingles")


def gece_yarisi_gecisi(playlist, eski):
    """Şarkı listesi değiştiyse yeni sırayı gece yarısına ertele: eski liste dosyada 'previous' olarak
    taşınır, herkes effectiveFrom'a kadar onu hesaplar. Prömiyerler hemen geçerli. --hemen: ertelemez."""
    if not eski or "--hemen" in sys.argv:
        return None
    now = datetime.now(TR_TZ)
    # Şu an yayında olan liste: eski dosyanın kendi geçişi henüz gelmediyse onun previous'u
    eff = eski.get("effectiveFrom")
    if eff and eski.get("previous") and now < datetime.fromisoformat(eff):
        aktif = eski["previous"]
    else:
        aktif = {k: eski.get(k) for k in CEKIRDEK}
    yeni = {k: playlist.get(k) for k in CEKIRDEK}
    if json.dumps(aktif, sort_keys=True) == json.dumps(yeni, sort_keys=True):
        return None
    gece = (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    playlist["previous"] = aktif
    playlist["effectiveFrom"] = gece.isoformat()
    return gece.strftime("%d.%m.%Y")


def main():
    cfg = ayarlar()
    analysis = json_oku(ANALYSIS_JSON, {})
    songs = csv_oku(SONGS_CSV, SONG_COLUMNS)
    uyarilar = []

    tracks = []
    for r in songs:
        sid = r["id"]
        if not sid or not evet(r["aktif"] or "evet"):
            continue
        audio = HAZIR / "audio" / f"{sid}.mp3"
        a = analysis.get(sid)
        if not audio.exists() or not a:
            uyarilar.append(f"{sid}: ses ya da analiz yok (1. ve 2. adımı çalıştır)")
            continue
        dur = a["duration"]
        # Elle yazılan zamanlar orijinal şarkıya göre; hazır dosyada başta FILE_PAD sessizlik var
        def elle(col, default):
            v = sayi(r[col])
            return default if v is None else v + FILE_PAD

        cue = elle("cue_in", a["cueIn"])
        outro = elle("outro_baslangic", a["outroStart"])
        canli = evet(r.get("canli"))
        if canli and sayi(r["outro_baslangic"]) is None:
            # Canlı kayıtta beat yok: kayıt sesi bitmeden 1,5 sn önce kısılmaya başlar
            outro = max(cue + 15, a.get("soundEnd", dur) - 1.5)
        if not (cue + 10 < outro < dur):
            if sayi(r["outro_baslangic"]) is not None:  # sadece elle yazılan değer için uyar
                uyarilar.append(f"{sid}: outro_baslangic ({outro:.1f}) mantıksız, düzeltildi")
            outro = a["outroStart"]
            if not (cue < outro < dur):  # çok kısa parçada analiz de taşabilir: sondan 1,5 sn öncesi
                outro = max(cue + 1, a.get("soundEnd", dur) - 1.5)
        tag = elle("tag_bitis", None)
        t = {
            "id": sid,
            "title": r["baslik"] or sid,
            "artist": r["sanatci"],
            "producer": r["produktor"] or None,
            "crew": r["crew"] or "Tuzak Radyo",
            "sulga": evet(r["sulga_emegi"]),
            "duration": dur,
            "bpm": sayi(r["bpm"], a["bpm"]),
            "key": a.get("key"),
            "camelot": a.get("camelot"),
            "energyRaw": a.get("energyRaw", 0),
            "cueIn": round(cue, 3),
            "outroStart": round(outro, 3),
            "tagEnd": round(tag, 3) if tag else None,
            # ?v= dosyanın parmak izi: dosya yeniden işlenince adres değişir, eski önbellek kullanılmaz
            "audio": f"audio/{sid}.mp3?v={surum(audio)}",
            "cover": (f"covers/{sid}.jpg?v={surum(HAZIR / 'covers' / f'{sid}.jpg')}"
                      if (HAZIR / "covers" / f"{sid}.jpg").exists() else None),
            "clip": (klip_master(sid).relative_to(HAZIR).as_posix() if klip_master(sid) else None),
            "clipOffset": sayi(r["klip_offset"], 0) + FILE_PAD,
            "live": canli,
            "concert": (r.get("konser") or cfg.get("varsayilanKonser") or None) if canli else None,
        }
        if not t["cover"]:
            uyarilar.append(f"{sid}: kapak yok")
        tracks.append(t)

    if len(tracks) < 2:
        print("En az 2 hazır şarkı lazım.")
        for u in uyarilar:
            print(" -", u)
        return

    # Enerjiyi kütüphane içinde 0-1 arası sırala
    order = sorted(tracks, key=lambda x: x["energyRaw"])
    for i, t in enumerate(order):
        t["energy"] = round(i / max(1, len(order) - 1), 3)
    for t in tracks:
        del t["energyRaw"]

    # Uyum haritası
    compat = {}
    for A in tracks:
        scored = sorted(((uyum_puani(A, B), B["id"]) for B in tracks if B["id"] != A["id"]), reverse=True)
        cap = max(4, -(-len(tracks) // 6))  # kütüphane büyüdükçe genişler (53 şarkıda 9)
        good = [sid for s, sid in scored if s >= 0.55][:cap]
        if len(good) < 2:
            good = [sid for _, sid in scored[:2]]
        compat[A["id"]] = good

    ids = {t["id"] for t in tracks}
    pairs = {}
    for r in songs:
        nxt = r["sabit_sonraki"]
        if nxt and r["id"] in ids:
            if nxt in ids:
                pairs[r["id"]] = nxt
            else:
                uyarilar.append(f"{r['id']}: sabit_sonraki '{nxt}' bulunamadı")

    # Jenerikler
    jingles = []
    for r in csv_oku(JINGLES_CSV, JINGLE_COLUMNS):
        p = HAZIR / "jingles" / f"{r['id']}.mp3"
        if not p.exists():
            if r["baslangic"]:
                uyarilar.append(f"jenerik {r['id']}: dosya yok (3. adımı çalıştır)")
            continue
        uses = [u.strip() for u in (r["kullanim"] or "general").replace(",", "+").split("+") if u.strip()]
        jingles.append({
            "id": r["id"],
            "text": r["metin"],
            "url": f"jingles/{r['id']}.mp3?v={surum(p)}",
            "duration": round(sure(p), 3),
            "pad": FILE_PAD,
            "owner": r["sahibi"] or "tuzak",
            "use": uses,
            "source": r["kaynak_sarki"] or None,
            "openWhenSourceNear": evet(r["kaynak_yakinsa"]),
        })
    if not any("open" in j["use"] for j in jingles):
        uyarilar.append("açılış sesi yok: jenerikler.csv'de kullanim'a 'open' yaz")
    if any("sulga" in j["use"] for j in jingles) and not any(t["sulga"] for t in tracks):
        uyarilar.append("sulga jeneriği var ama sulga_emegi=evet olan şarkı yok")

    # Prömiyerler
    # Prömiyerde hata = DUR. Uyarıyla geçersek şarkı normal yayına girer ve 6_yukle onu herkese açık
    # kovaya koyar: prömiyer önceden patlar. Bu yüzden playlist.json hiç yazılmaz.
    premieres = []
    hatalar = []
    jids = {j["id"] for j in jingles}
    all_ids = {r["id"] for r in songs if r["id"]}
    for r, dt in premiyer_satirlari():
        if not r["sarki_id"]:
            hatalar.append(f"tarihi '{r['tarih_saat']}' olan satırda sarki_id boş")
            continue
        if not dt:
            hatalar.append(f"{r['sarki_id']}: tarih okunamadı: '{r['tarih_saat']}' (örnek: 2026-12-12 23:50)")
            continue
        if r["sarki_id"] not in ids:
            neden = ("sarkilar.csv'de aktif=hayir ya da analiz edilmemiş (2_analiz hatası?)" if r["sarki_id"] in all_ids
                     else "sarkilar.csv'de böyle bir id yok (yazım hatası?)")
            hatalar.append(f"{r['sarki_id']}: {neden}")
            continue
        ann = r["anons_jenerik"] or None
        if ann and ann not in jids:
            uyarilar.append(f"prömiyer {r['sarki_id']}: anons jeneriği '{ann}' yok")
            ann = None
        premieres.append({
            "trackId": r["sarki_id"],
            "at": dt.isoformat(),
            "spotifyUrl": r["spotify_link"] or None,
            "announce": ann,
        })

    if hatalar:
        print("✗ PRÖMİYER HATASI — playlist.json yazılmadı (prömiyer sızmasın diye):")
        for h in hatalar:
            print("   -", h)
        print("  veri/premiyerler.csv'yi düzelt ve 5_liste.py'yi tekrar çalıştır.")
        sys.exit(1)

    playlist = {
        "version": cfg.get("version", 1),
        "updated": datetime.now(TR_TZ).isoformat(timespec="seconds"),
        "config": {k: v for k, v in cfg.items() if k not in ("version", "varsayilanKonser")},
        "tracks": tracks,
        "compat": compat,
        "pairs": pairs,
        "jingles": jingles,
        "premieres": premieres,
    }
    out = WEB_DATA / PLAYLIST_ADI
    gecis = gece_yarisi_gecisi(playlist, json_oku(out, None))
    json_yaz(out, playlist)

    total = sum(t["duration"] for t in tracks)
    print(f"✓ {len(tracks)} şarkı ({total / 3600:.1f} saat), {len(jingles)} jenerik, {len(premieres)} prömiyer")
    print(f"  klipli şarkı: {sum(1 for t in tracks if t['clip'])}, canlı kayıt: {sum(1 for t in tracks if t['live'])}, "
          f"sulga'nın emeği: {sum(1 for t in tracks if t['sulga'])}")
    print(f"  → {out}")
    if gecis:
        print(f"  ⏱ Şarkı listesi değişti: yeni sıra {gecis} gece yarısı başlar (o zamana kadar herkes eski")
        print("    sırayı duyar, kimse kesinti yaşamaz). Hemen geçmek için: python tools/5_liste.py --hemen")
    for u in uyarilar:
        print("  !", u)


if __name__ == "__main__":
    main()

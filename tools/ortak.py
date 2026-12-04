"""Tuzak Radyo scriptlerinin ortak ayarları ve yardımcıları."""
import csv
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

# Windows: konsol cp1254 olabilir ve ✓ ↑ → gibi işaretleri yazamaz. Çıktı bir dosyaya ya da Git Bash'e
# gidiyorsa script yarıda ölür (6_yukle'de prömiyer listesi yazılmadan!). Hep UTF-8, yazılamayan karakter ?.
for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

PROJE = Path(__file__).resolve().parent.parent
# Demo modunda (tools/demo.py) her şey demo/ klasöründe olur, gerçek dosyalara dokunulmaz.
KOK = Path(os.environ["TUZAK_KOK"]).resolve() if os.environ.get("TUZAK_KOK") else PROJE

MALZEME = KOK / "malzeme"          # ham dosyaları buraya koyuyorsun
SARKILAR = MALZEME / "sarkilar"     # şarkılar: ses dosyası YA DA klipli video (ses+klip+kapak videodan çıkar)
CANLI = MALZEME / "canli"           # konser videoları (canlı kayıt olarak işaretlenir)
KLIPLER = MALZEME / "klipler"       # (isteğe bağlı) ayrı klip — adı şarkının id'si olsun
KAPAKLAR = MALZEME / "kapaklar"     # kapaklar (jpg, png) — adı şarkının id'si olsun
CREW_FOTO = MALZEME / "crew"        # crew fotoğrafları
JENERIK_DOSYA = MALZEME / "jenerikler"  # hazır jenerik dosyaları (adı jenerikler.csv'deki id olsun)

HAZIR = KOK / "hazir"              # işlenmiş dosyalar (R2'ye bu klasör yüklenir)
VERI = KOK / "veri"                # tablolar ve analiz sonuçları
WEB_DATA = PROJE / "web" / "public" / "data"
PLAYLIST_ADI = os.environ.get("TUZAK_PLAYLIST_ADI", "playlist.json")

SONGS_CSV = VERI / "sarkilar.csv"
JINGLES_CSV = VERI / "jenerikler.csv"
PREMIERES_CSV = VERI / "premiyerler.csv"
ANALYSIS_JSON = VERI / "analiz.json"
CONFIG_JSON = VERI / "ayarlar.json"

SES_UZANTILARI = {".mp3", ".wav", ".flac", ".m4a", ".aac", ".ogg", ".aiff", ".aif"}
VIDEO_UZANTILARI = {".mp4", ".mov", ".mkv", ".webm", ".m4v"}
RESIM_UZANTILARI = {".jpg", ".jpeg", ".png", ".webp"}

SONG_COLUMNS = [
    "id", "dosya", "baslik", "sanatci", "produktor", "crew", "sulga_emegi",
    "klip_offset", "tag_bitis", "cue_in", "outro_baslangic", "bpm",
    "sabit_sonraki", "aktif", "canli", "konser", "not",
]
JINGLE_COLUMNS = [
    "id", "metin", "kaynak_sarki", "baslangic", "bitis", "sahibi", "kullanim",
    "sadece_vokal", "kaynak_yakinsa", "fade_ms",
]
PREMIERE_COLUMNS = ["sarki_id", "tarih_saat", "spotify_link", "anons_jenerik"]

# Her ses dosyasının başına eklenen sessizlik (sn). Ses motoru şarkıyı bu sürede sessizce
# önceden başlatır; böylece telefon kilitliyken bile geçiş tam zamanında olur (iPhone için şart).
FILE_PAD = 2.0

TR_MAP = str.maketrans("çğıöşüÇĞİÖŞÜâîûəƏ", "cgiosuCGIOSUaiueE")


def slug(text):
    import unicodedata
    s = text.translate(TR_MAP)
    # Â, é gibi diğer aksanlı harfler: aksanı at, harf kalsın ("Âşık" → "asik", "Beyoncé" → "beyonce")
    s = "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c)).lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s or "sarki"


def evet(v):
    return str(v or "").strip().lower() in {"evet", "e", "yes", "y", "1", "true", "x"}


def sayi(v, default=None):
    """'1:23.5', '83.5', '83,5' → saniye. Boşsa default."""
    v = str(v or "").strip().replace(",", ".")
    if not v:
        return default
    try:
        if ":" in v:
            parts = [float(p) for p in v.split(":")]
            sec = 0.0
            for p in parts:
                sec = sec * 60 + p
            return sec
        return float(v)
    except ValueError:
        print(f"  ! sayı okunamadı: {v!r}")
        return default


def csv_oku(path, columns=None):
    if not path.exists():
        return []
    enc = csv_kodlama(path)
    with open(path, newline="", encoding=enc) as f:
        sample = f.read(4096)
        f.seek(0)
        delim = ";" if sample.count(";") > sample.count(",") else ","  # Türkçe Excel ; kullanır
        rows = list(csv.DictReader(f, delimiter=delim))
    _AYIRICI[str(path)] = delim
    out = []
    for r in rows:
        r = {(k or "").strip(): (v or "").strip() for k, v in r.items()}
        if columns:
            for c in columns:
                r.setdefault(c, "")
        if any(r.values()):
            out.append(r)
    return out


SAYI_SUTUNLARI = ("cue_in", "outro_baslangic", "tag_bitis", "klip_offset", "bpm", "fade_ms")


def csv_kodlama(path):
    """Excel'in "CSV (virgülle ayrılmış)" kaydı Türkçe Windows'ta cp1254 yazar; UTF-8 değilse onu dene."""
    raw = path.read_bytes()
    try:
        raw.decode("utf-8")
        return "utf-8-sig"
    except UnicodeDecodeError:
        return "cp1254"


_AYIRICI = {}


def csv_yaz(path, rows, columns):
    path.parent.mkdir(parents=True, exist_ok=True)
    # Dosya hangi ayırıcıyla okunduysa onunla yaz (yoksa ; : Türkçe Excel tek sütunda açmasın).
    # Hep UTF-8 + BOM: Excel Türkçe harfleri doğru gösterir.
    delim = _AYIRICI.get(str(path))
    if delim is None and path.exists():
        sample = path.read_bytes()[:4096].decode(csv_kodlama(path), errors="replace")
        delim = ";" if sample.count(";") > sample.count(",") else ","
    delim = delim or ";"
    with open(path, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=columns, extrasaction="ignore", delimiter=delim)
        w.writeheader()
        for r in rows:
            row = {c: r.get(c, "") for c in columns}
            if delim == ";":
                # Türkçe Excel'de nokta binlik ayırıcı/tarih: 19.7 → "19 Tem", -18.605 → -18605 olur.
                # Noktalı virgüllü dosyada ondalıklar virgülle yazılır (sayi() ikisini de okur).
                for c in SAYI_SUTUNLARI:
                    v = str(row.get(c) or "")
                    if re.fullmatch(r"-?\d+\.\d+", v):
                        row[c] = v.replace(".", ",")
            w.writerow(row)


def json_oku(path, default):
    if not path.exists():
        return default
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def json_yaz(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    tmp.replace(path)


def ffmpeg_var_mi():
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        sys.exit("ffmpeg bulunamadı. Kurulum: README → 'Bilgisayara ilk kurulum'.")


def calistir(cmd, sessiz=True):
    # stdin kapalı: ffmpeg çalışırken klavyeye basılan tuşları komut sanmasın
    # ffmpeg dosya adlarını ve etiketleri UTF-8 yazar; Windows'un varsayılanı (cp1254) Ş/Ğ'de çöker.
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace",
                       stdin=subprocess.DEVNULL)
    if r.returncode != 0:
        print("  ! komut hata verdi:", " ".join(str(c) for c in cmd[:6]), "...")
        print(r.stderr[-1500:])
        raise RuntimeError("komut başarısız")
    return r


def sure(path):
    r = calistir(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                  "-of", "default=nw=1:nk=1", str(path)])
    return float(r.stdout.strip())


def ayarlar():
    varsayilan = {
        "version": 1,
        "timezoneOffsetMin": 180,
        "jingleEvery": [3, 5],
        "mahalleRule": "mahalleOnly",
        "recentWindow": 25,
        "compatBonus": 32,
        "maxMixBeats": 8,
        "liveBlockMax": 1,
        "liveMinGap": 8,
        "varsayilanKonser": "AYIP Party",
    }
    a = json_oku(CONFIG_JSON, None)
    if a is None:
        json_yaz(CONFIG_JSON, varsayilan)
        return varsayilan
    return {**varsayilan, **a}


def kaynak_yolu(row):
    """sarkilar.csv'deki 'dosya' sütunundan ham dosyanın yolu (canli/ ile başlıyorsa konser klasörü)."""
    d = row.get("dosya") or ""
    if d.startswith("canli/"):
        return CANLI / d[len("canli/"):]
    return SARKILAR / d


def video_mu(path):
    return path.suffix.lower() in VIDEO_UZANTILARI


def dosya_bul(klasor, stem):
    if not klasor.exists():
        return None
    for p in sorted(klasor.iterdir()):
        if p.stem == stem or slug(p.stem) == stem:
            return p
    return None


# ---------- Prömiyerler (5_liste ve 6_yukle aynı yerden okur) ----------
from datetime import datetime as _dt, timedelta as _td, timezone as _tz

TR_TZ = _tz(_td(hours=3))
RELEASE_EARLY_S = 90   # Worker sesi en geç bu kadar önce açar (worker/src/index.js ile aynı)
KEYS_PER_RUN = 18      # Worker'ın dakikada kopyaladığı dosya sayısı (aynı)

_TARIH_FORMATLARI = (
    "%Y-%m-%d %H:%M", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H.%M",
    "%d.%m.%Y %H:%M", "%d.%m.%Y %H:%M:%S", "%d.%m.%Y %H.%M",
    "%d/%m/%Y %H:%M", "%d/%m/%Y %H:%M:%S",
)


def tarih_parse(s):
    """Türkiye saatiyle tarih. Okunamazsa None."""
    s = (s or "").strip().replace("T", " ")
    s = " ".join(s.split())
    for fmt in _TARIH_FORMATLARI:
        try:
            return _dt.strptime(s, fmt).replace(tzinfo=TR_TZ)
        except ValueError:
            pass
    return None


def premiyer_satirlari():
    """premiyerler.csv'deki dolu satırlar: [(satir, tarih_ya_da_None)]"""
    out = []
    for r in csv_oku(PREMIERES_CSV, PREMIERE_COLUMNS):
        if not r["sarki_id"] and not r["tarih_saat"]:
            continue
        out.append((r, tarih_parse(r["tarih_saat"])))
    return out


def worker_pencere_baslangici(at, dosya_sayisi):
    """Worker'ın bu prömiyeri kopyalamaya başlayacağı an (index.js windowStart ile aynı formül)."""
    runs = -(-max(dosya_sayisi, 1) // KEYS_PER_RUN)
    return at - _td(seconds=RELEASE_EARLY_S + runs * 60)


def surum(path):
    """Dosyanın kısa parmak izi. Adrese ?v=… olarak eklenir: dosya değişince adres de değişir,
    Cloudflare ve telefonların önbelleğindeki eski kopya kullanılmaz."""
    import hashlib
    h = hashlib.md5()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()[:8]


def klip_master(sid):
    """Şarkının güncel klip listesi (hazir/clips/<id>/<sürüm>/master.m3u8), yoksa None."""
    d = HAZIR / "clips" / sid
    if not d.exists():
        return None
    adaylar = sorted(d.glob("*/master.m3u8"), key=lambda p: p.stat().st_mtime, reverse=True)
    if adaylar:
        return adaylar[0]
    eski = d / "master.m3u8"  # sürüm klasörü öncesi format
    return eski if eski.exists() else None


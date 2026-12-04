"""6. adım: hazir/ klasörünü Cloudflare R2'ye yükler.

- Değişmeyen dosyaları atlar (sadece yeni/değişenler gider).
- Prömiyeri gelmemiş şarkının sesi ve klibi HERKESE AÇIK kovaya gitmez; gizli kovaya
  gider. Worker prömiyer saatinde onu açık kovaya taşır. Sızıntı olmaz.
- --temizle: bilgisayarda olmayan dosyaları açık kovadan siler (önce listeyi gösterir).

Anahtarlar proje klasöründeki .env dosyasından okunur (bkz. .env.r2.example).
Çalıştır:  python tools/6_yukle.py
"""
import hashlib
import json
import mimetypes
import os
import sys
from datetime import datetime, timezone

from ortak import (KOK, HAZIR, WEB_DATA, PLAYLIST_ADI, json_oku, premiyer_satirlari,
                   worker_pencere_baslangici)
TYPES = {
    ".mp3": "audio/mpeg", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp",
    ".m3u8": "application/vnd.apple.mpegurl", ".ts": "video/mp2t", ".json": "application/json",
}


def env_oku():
    path = KOK / ".env"
    if path.exists():
        # Not Defteri BOM eklerse de okunsun.
        for line in path.read_text(encoding="utf-8-sig").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"'))
    need = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"]
    missing = [k for k in need if not os.environ.get(k)]
    if missing:
        sys.exit(f".env dosyasında eksik: {', '.join(missing)} (bkz. .env.r2.example)")


def md5(path):
    h = hashlib.md5()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def uzak_liste(s3, bucket):
    out = {}
    token = None
    while True:
        kw = {"Bucket": bucket, "MaxKeys": 1000}
        if token:
            kw["ContinuationToken"] = token
        r = s3.list_objects_v2(**kw)
        for o in r.get("Contents", []):
            out[o["Key"]] = o["ETag"].strip('"')
        if not r.get("IsTruncated"):
            return out
        token = r["NextContinuationToken"]


def sarki_anahtari(key, sid):
    """Bu dosya bu şarkıya mı ait? (ses, klip, kapak)"""
    return (key == f"audio/{sid}.mp3" or key.startswith(f"clips/{sid}/")
            or key.rsplit(".", 1)[0] == f"covers/{sid}")


def kilitli_anahtar(key, locked_ids):
    return any(sarki_anahtari(key, sid) for sid in locked_ids)


def kilitleri_belirle(files, playlist, now):
    """Hangi şarkılar gizli kovaya gidecek? Şüphede KİLİTLE (fail closed).

    Kaynak premiyerler.csv'nin kendisi; playlist.json ile karşılaştırılır. Okunamayan tarih,
    eski playlist ya da tutarsızlık varsa yükleme hiç başlamaz.
    """
    satirlar = premiyer_satirlari()
    hatalar = []
    for r, dt in satirlar:
        if not r["sarki_id"]:
            hatalar.append(f"tarihi '{r['tarih_saat']}' olan satırda sarki_id boş")
        elif not dt:
            hatalar.append(f"{r['sarki_id']}: tarih okunamadı: '{r['tarih_saat']}'")
    csv_set = {(r["sarki_id"], dt.isoformat()) for r, dt in satirlar if r["sarki_id"] and dt}
    pl_set = {(p["trackId"], datetime.fromisoformat(p["at"]).isoformat()) for p in playlist.get("premieres", [])}
    if not hatalar and csv_set != pl_set:
        hatalar.append("premiyerler.csv ile playlist.json uyuşmuyor: önce 5_liste.py'yi çalıştır")
    if hatalar:
        print("✗ YÜKLEME DURDURULDU (prömiyer sızmasın diye hiçbir dosya gönderilmedi):")
        for h in hatalar:
            print("   -", h)
        sys.exit(1)

    keys = [p.relative_to(HAZIR).as_posix() for p in files]
    locked = []
    for r, dt in satirlar:
        sid = r["sarki_id"]
        n = sum(1 for k in keys if sarki_anahtari(k, sid))
        # Worker'ın kopyalama penceresi başlamadıysa kilitli. Başladıysa dosyalar zaten açılıyor:
        # açık kovaya doğrudan gider (Worker'ın kopyaladıklarını silmeyiz).
        if now < worker_pencere_baslangici(dt, n):
            locked.append({"trackId": sid, "at": dt.isoformat()})
    return locked


def main():
    import boto3
    from boto3.s3.transfer import TransferConfig
    from botocore.config import Config

    env_oku()
    public_bucket = os.environ.get("R2_BUCKET", "tuzak-medya")
    private_bucket = os.environ.get("R2_PRIVATE_BUCKET", "tuzak-gizli")
    s3 = boto3.client(
        "s3",
        endpoint_url=f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        region_name="auto",
        config=Config(retries={"max_attempts": 5}),
    )

    playlist = json_oku(WEB_DATA / PLAYLIST_ADI, {"premieres": []})
    now = datetime.now(timezone.utc)
    # Yarım kalmış klip (.tmp klasörü) ve iç kayıt dosyaları (kaynak.txt) yüklenmez
    files = [p for p in HAZIR.rglob("*") if p.is_file() and not p.name.startswith(".")
             and p.name != "kaynak.txt" and not any(x.name.endswith(".tmp") for x in p.parents)]
    locked = kilitleri_belirle(files, playlist, now)
    locked_ids = {p["trackId"] for p in locked}
    if locked_ids:
        print(f"Kilitli prömiyerler (gizli kovaya): {', '.join(sorted(locked_ids))}")

    print(f"{len(files)} dosya kontrol ediliyor...")
    remote_pub = uzak_liste(s3, public_bucket)
    remote_priv = uzak_liste(s3, private_bucket)

    uploaded = skipped = 0
    keys_by_premiere = {sid: [] for sid in locked_ids}
    for p in sorted(files):
        key = p.relative_to(HAZIR).as_posix()
        is_locked = kilitli_anahtar(key, locked_ids)
        bucket = private_bucket if is_locked else public_bucket
        remote = remote_priv if is_locked else remote_pub
        if is_locked:
            sid = next(x for x in locked_ids if sarki_anahtari(key, x))
            keys_by_premiere.setdefault(sid, []).append(key)
            if key in remote_pub:
                print(f"  ! {key} açık kovada duruyordu, siliniyor (sızıntı olmasın)")
                s3.delete_object(Bucket=public_bucket, Key=key)
        if remote.get(key) == md5(p):
            skipped += 1
            continue
        ctype = TYPES.get(p.suffix.lower()) or mimetypes.guess_type(p.name)[0] or "application/octet-stream"
        s3.upload_file(str(p), bucket, key, ExtraArgs={
            "ContentType": ctype,
            "CacheControl": "public, max-age=86400",
        }, Config=TransferConfig(multipart_threshold=4 * 1024 ** 3))  # tek parça (5 GB'a kadar): ETag = md5 kalsın
        uploaded += 1
        print(f"  ↑ {'[gizli] ' if is_locked else ''}{key}")

    # Worker'ın okuyacağı prömiyer listesi
    # Worker'ın okuyacağı prömiyer listesi: HER ZAMAN yeniden yazılır (iptal edilen prömiyer
    # eski saatinde açılmasın). Worker'ın ilerlemesi (done/released) korunur.
    if locked or "premieres.json" in remote_priv:
        try:
            old = json.loads(s3.get_object(Bucket=private_bucket, Key="premieres.json")["Body"].read())
        except Exception:
            old = {"premieres": []}
        prev = {(x["trackId"], x["at"]): x for x in old.get("premieres", [])}
        manifest = {"premieres": []}
        for p in locked:
            o = prev.get((p["trackId"], p["at"]), {})
            entry = {"trackId": p["trackId"], "at": p["at"], "keys": keys_by_premiere.get(p["trackId"], [])}
            for k in ("released", "done"):
                if o.get(k):
                    entry[k] = o[k]
            manifest["premieres"].append(entry)
        s3.put_object(Bucket=private_bucket, Key="premieres.json", Body=json.dumps(manifest, indent=2).encode(),
                      ContentType="application/json")
        print("  ✓ prömiyer listesi Worker'a bırakıldı")

    if "--temizle" in sys.argv:
        local = {p.relative_to(HAZIR).as_posix() for p in files}
        # Gece yarısına kadar geçerli eski liste (previous) hâlâ eski dosyaları istiyor: onlara dokunma
        eski = playlist.get("previous") or {}
        korunan = set()
        for t in eski.get("tracks", []):
            for k in ("audio", "cover"):
                if t.get(k):
                    korunan.add(t[k].split("?")[0])
            if t.get("clip"):
                korunan.add(t["clip"].rsplit("/", 1)[0] + "/")
        for j in eski.get("jingles", []):
            if j.get("url"):
                korunan.add(j["url"].split("?")[0])
        def korunuyor(k):
            return k in korunan or any(k.startswith(x) for x in korunan if x.endswith("/"))
        korunan.add("durum.json")  # bakım modu dosyası (tools/bakim.py), bilgisayarda yok ama silinmemeli
        korunan.add("data/")  # panelden kaydedilen crew vs. (admin paneli)
        extra = [k for k in remote_pub if k not in local and not korunuyor(k)]
        if extra:
            print(f"Açık kovada fazladan {len(extra)} dosya var:")
            for k in extra[:30]:
                print("   ", k)
            if input("Silinsin mi? (evet/hayır) ").strip().lower() == "evet":
                for i in range(0, len(extra), 1000):
                    s3.delete_objects(Bucket=public_bucket,
                                      Delete={"Objects": [{"Key": k} for k in extra[i:i + 1000]]})
                print("  silindi")

    print(f"Bitti. {uploaded} yüklendi, {skipped} değişmemiş.")
    print("Sonra siteyi yayınla: playlist.json sitenin içinde gidiyor (README → 'Güncelleme').")


if __name__ == "__main__":
    main()

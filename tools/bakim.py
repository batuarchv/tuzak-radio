"""Bakım modu: siteyi tek komutla bakıma al / geri aç. Site deploy etmeye gerek yok.

  python tools/bakim.py ac                      → varsayılan mesajla bakıma al
  python tools/bakim.py ac "Yeni şarkılar geliyor, 20 dk'ya dönüyoruz"
  python tools/bakim.py kapat                   → yayına geri dön
  python tools/bakim.py durum                   → şu anki durumu göster

Nasıl çalışır: açık kovaya küçük bir durum.json yazar. Site bunu dakikada bir okur.
Açılıp kapanması en geç ~1,5 dakikada herkese yansır (CDN 30 sn tutar + site 60 sn'de bir bakar).
Bakımdayken sen siteyi görmek istersen: tuzakradio.com/?bakim=gec
"""
import json
import os
import sys
from datetime import datetime, timezone

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, os.path.dirname(__file__))
from ortak import KOK  # noqa: E402

VARSAYILAN = "Tuzak kısa bir bakımda. Az sonra buradayız."


def env_oku():
    path = KOK / ".env"
    if path.exists():
        for line in path.read_text(encoding="utf-8-sig").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"'))
    for k in ("R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"):
        if not os.environ.get(k):
            sys.exit(f".env dosyasında eksik: {k}")


def baglan():
    import boto3
    env_oku()
    return boto3.client(
        "s3",
        endpoint_url=f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        region_name="auto",
    )


def main():
    if len(sys.argv) < 2 or sys.argv[1] not in ("ac", "aç", "kapat", "durum"):
        print(__doc__)
        return
    s3 = baglan()
    bucket = os.environ.get("R2_BUCKET", "tuzak-medya")
    komut = sys.argv[1]
    if komut == "durum":
        try:
            d = json.loads(s3.get_object(Bucket=bucket, Key="durum.json")["Body"].read())
        except Exception:
            d = {"bakim": False}
        print("BAKIMDA" if d.get("bakim") else "YAYINDA", "·", d.get("mesaj", ""))
        return
    aktif = komut in ("ac", "aç")
    d = {
        "bakim": aktif,
        "mesaj": (" ".join(sys.argv[2:]).strip() or VARSAYILAN) if aktif else "",
        "zaman": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    s3.put_object(Bucket=bucket, Key="durum.json", Body=json.dumps(d, ensure_ascii=False).encode("utf-8"),
                  ContentType="application/json; charset=utf-8", CacheControl="public, max-age=30")
    if aktif:
        print(f"✓ Bakım AÇILDI: \"{d['mesaj']}\"")
        print("  ~1,5 dk içinde herkeste bakım ekranı çıkar. Sen görmek istersen: tuzakradio.com/?bakim=gec")
    else:
        print("✓ Bakım KAPANDI, yayın geri geldi (~1,5 dk içinde herkeste).")


if __name__ == "__main__":
    main()

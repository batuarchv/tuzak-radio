"""Admin paneline yeni cihaz (telefon/bilgisayar) kaydetmek için tek kullanımlık kod üretir.

  python tools/panel_kodu.py            → kendi cihazın için (sahip: her şeyi yapar)
  python tools/panel_kodu.py yardimci   → ekipten birine (bakım + crew; kilitlenebilir, cihaz/geçmiş göremez)

Çıkan 8 haneli kodu panelde "Yeni cihaz kaydet" kısmına yaz, sonra parmak izini okut.
Kod 15 dakika geçerli, tek kullanımlık; 5 yanlış denemede iptal olur.
Telefonunu kaybedersen: bu kodla yeni cihazı kaydet, sonra panelde Cihazlar'dan eskisini sil.
"""
import hashlib
import base64
import json
import os
import secrets
import sys
from datetime import datetime, timedelta, timezone

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, os.path.dirname(__file__))
from bakim import baglan  # .env okuma ve R2 bağlantısı aynı  # noqa: E402

HARFLER = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # karışan harfler (0/O, 1/I) yok


def main():
    s3 = baglan()
    bucket = os.environ.get("R2_PRIVATE_BUCKET", "tuzak-gizli")
    rol = "yardimci" if len(sys.argv) > 1 and sys.argv[1].startswith("yard") else "sahip"
    kod = "".join(secrets.choice(HARFLER) for _ in range(8))
    h = base64.urlsafe_b64encode(hashlib.sha256(kod.encode()).digest()).decode().rstrip("=")
    exp = (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat(timespec="seconds").replace("+00:00", "Z")
    s3.put_object(Bucket=bucket, Key="admin/kayit-kodu.json",
                  Body=json.dumps({"hash": h, "exp": exp, "rol": rol}).encode(), ContentType="application/json")
    print()
    print(f"   Kayıt kodu:  {kod[:4]} {kod[4:]}   ({'SAHİP' if rol == 'sahip' else 'yardımcı'})")
    print()
    print("   admin.tuzakradio.com → 'Yeni cihaz kaydet' → bu kodu yaz → parmak izini okut.")
    print("   15 dakika geçerli, tek kullanımlık. Kimseyle paylaşma.")


if __name__ == "__main__":
    main()

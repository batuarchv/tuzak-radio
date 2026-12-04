"""Admin paneline şifreyle giriş ekler / şifre değiştirir (parmak izi, Face ID çalışmayan yerler için).

  python tools/panel_sifre.py mert              → "mert" adıyla SAHİP şifresi koy/değiştir
  python tools/panel_sifre.py vonn yardimci     → ekipten birine yardımcı şifresi

Şifreyi sorar (yazarken görünmez). En az 10 karakter. Şifre değişince o adla açık oturumlar kapanır.
Silmek için: panel → Yönetim → Cihazlar listesinden.
Şifrenin kendisi hiçbir yere kaydedilmez; sadece tuzlu özeti (PBKDF2-SHA256) gizli kovaya gider.
"""
import base64
import getpass
import hashlib
import json
import os
import secrets
import sys
import time
from datetime import datetime, timezone

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, os.path.dirname(__file__))
from bakim import baglan  # noqa: E402

TUR = 100000  # Cloudflare Worker'ın izin verdiği en yüksek değer


def b64u(b):
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def main():
    if len(sys.argv) < 2 or not sys.argv[1].strip():
        print(__doc__)
        return
    ad = sys.argv[1].strip().lower()[:40]
    rol = "yardimci" if len(sys.argv) > 2 and sys.argv[2].startswith("yard") else "sahip"
    s1 = getpass.getpass(f"'{ad}' için şifre ({'sahip' if rol == 'sahip' else 'yardımcı'}): ")
    if len(s1) < 10:
        sys.exit("Şifre en az 10 karakter olmalı.")
    if getpass.getpass("Tekrar: ") != s1:
        sys.exit("Şifreler aynı değil.")
    s3 = baglan()
    bucket = os.environ.get("R2_PRIVATE_BUCKET", "tuzak-gizli")
    try:
        data = json.loads(s3.get_object(Bucket=bucket, Key="admin/sifreler.json")["Body"].read())
    except Exception:
        data = {"kisiler": []}
    tuz = secrets.token_bytes(16)
    h = hashlib.pbkdf2_hmac("sha256", s1.encode("utf-8"), tuz, TUR)
    eski = next((k for k in data["kisiler"] if k["ad"] == ad), None)
    kayit = {"ad": ad, "rol": rol, "tuz": b64u(tuz), "hash": b64u(h), "tur": TUR,
             "eklendi": (eski or {}).get("eklendi") or datetime.now(timezone.utc).isoformat(timespec="seconds"),
             "degisti": int(time.time() * 1000)}
    data["kisiler"] = [k for k in data["kisiler"] if k["ad"] != ad] + [kayit]
    s3.put_object(Bucket=bucket, Key="admin/sifreler.json", Body=json.dumps(data, indent=2).encode(),
                  ContentType="application/json")
    print(f"✓ '{ad}' {'şifresi değişti' if eski else 'eklendi'} ({'sahip' if rol == 'sahip' else 'yardımcı'}). "
          "Panelde 'Şifreyle gir' → ad + şifre.")


if __name__ == "__main__":
    main()

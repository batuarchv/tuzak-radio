"""Admin paneli acil durum araçları (bilgisayardan). Panel açılmasa bile çalışır.

  python tools/panel.py durum        → kilit durumu ve son değişiklikler
  python tools/panel.py kilitle      → yardımcı cihazlar anında hiçbir şey yapamaz (sahip etkilenmez)
  python tools/panel.py ac           → kilidi kaldır
  python tools/panel.py gecmis       → son 20 değişiklik (numaralı)
  python tools/panel.py geri-al 3    → 3 numaralı değişikliği geri al (o değişiklikten önceki hâline döner)
  python tools/panel.py acil         → kilitle + bakımı kapat + yardımcıların son değişikliklerini geri al
"""
import json
import os
import sys
import time
from urllib.parse import quote, unquote

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, os.path.dirname(__file__))
from bakim import baglan  # noqa: E402

DOSYALAR = {"durum.json": "Bakım", "data/site.json": "Crew"}


def kovalar():
    s3 = baglan()
    return s3, os.environ.get("R2_BUCKET", "tuzak-medya"), os.environ.get("R2_PRIVATE_BUCKET", "tuzak-gizli")


def gecmis(s3, gizli, limit=20):
    out, token = [], None
    while True:
        kw = {"Bucket": gizli, "Prefix": "admin/gecmis/"}
        if token:
            kw["ContinuationToken"] = token
        r = s3.list_objects_v2(**kw)
        out += [o["Key"] for o in r.get("Contents", [])]
        if not r.get("IsTruncated"):
            break
        token = r["NextContinuationToken"]
    out.sort(key=lambda k: int(k.split("/")[-1].split("-")[0]), reverse=True)
    sonuc = []
    for k in out[:limit]:
        h = s3.head_object(Bucket=gizli, Key=k)
        m = h.get("Metadata", {})
        sonuc.append({"key": k, **{a: unquote(v) for a, v in m.items()}})
    return sonuc


def yaz(s3, medya, gizli, dosya, icerik, ozet):
    try:
        onceki = s3.get_object(Bucket=medya, Key=dosya)["Body"].read().decode("utf-8")
    except Exception:
        onceki = None
    z = int(time.time() * 1000)
    s3.put_object(Bucket=gizli, Key=f"admin/gecmis/{z}-{dosya.replace('/', '_')}",
                  Body=json.dumps({"dosya": dosya, "onceki": onceki, "sonraki": icerik}).encode(),
                  ContentType="application/json",
                  Metadata={"dosya": dosya, "kim": "bilgisayar", "rol": "sahip", "zaman": str(z), "ozet": quote(ozet)})
    if icerik is None:
        s3.delete_object(Bucket=medya, Key=dosya)
    else:
        cc = "public, max-age=30" if dosya == "durum.json" else "public, max-age=60"
        s3.put_object(Bucket=medya, Key=dosya, Body=icerik.encode("utf-8"),
                      ContentType="application/json; charset=utf-8", CacheControl=cc)


def kilit(s3, gizli, kilitli):
    s3.put_object(Bucket=gizli, Key="admin/kilit.json", ContentType="application/json",
                  Body=json.dumps({"kilitli": kilitli, "kim": "bilgisayar",
                                   "zaman": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}).encode())


def goster(liste):
    for i, g in enumerate(liste, 1):
        t = time.strftime("%d.%m %H:%M", time.localtime(int(g.get("zaman", 0)) / 1000))
        print(f"  {i:>2}. {t}  {DOSYALAR.get(g.get('dosya'), g.get('dosya')):<6} {g.get('kim', '?'):<14} ({g.get('rol', '?')})  {g.get('ozet', '')}")


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return
    s3, medya, gizli = kovalar()
    komut = sys.argv[1]
    if komut == "kilitle":
        kilit(s3, gizli, True)
        print("✓ Panel KİLİTLENDİ: yardımcı cihazlar anında durdu. (Açmak için: python tools/panel.py ac)")
    elif komut in ("ac", "aç"):
        kilit(s3, gizli, False)
        print("✓ Kilit kaldırıldı.")
    elif komut == "durum":
        try:
            k = json.loads(s3.get_object(Bucket=gizli, Key="admin/kilit.json")["Body"].read())
        except Exception:
            k = {"kilitli": False}
        print("Panel:", "KİLİTLİ" if k.get("kilitli") else "açık")
        print("Son değişiklikler:")
        goster(gecmis(s3, gizli, 8))
    elif komut == "gecmis":
        goster(gecmis(s3, gizli, 20))
    elif komut == "geri-al":
        liste = gecmis(s3, gizli, 50)
        n = int(sys.argv[2]) if len(sys.argv) > 2 else 0
        if not 1 <= n <= len(liste):
            sys.exit("Numara ver: python tools/panel.py gecmis → sonra geri-al <numara>")
        g = json.loads(s3.get_object(Bucket=gizli, Key=liste[n - 1]["key"])["Body"].read())
        if g["dosya"] not in DOSYALAR:
            # Şarkı ayarı (data/liste-ayar.json) olduğu gibi geri yazılırsa başlamış bir sürüm silinir ve
            # geçmişin sırası değişir ve çalan şarkı herkeste atlar. Panel bunu yeni bir değişiklik olarak geri alır.
            sys.exit("Bunu panelden geri al: Yönetim → Son değişiklikler → Geri al")
        yaz(s3, medya, gizli, g["dosya"], g["onceki"], f"{DOSYALAR.get(g['dosya'])} geri alındı (bilgisayar)")
        print(f"✓ Geri alındı: {liste[n - 1].get('ozet')}  (sitede ~1 dk içinde)")
    elif komut == "acil":
        kilit(s3, gizli, True)
        print("✓ Panel kilitlendi")
        liste = gecmis(s3, gizli, 200)
        for dosya, ad in DOSYALAR.items():
            seri = []
            for g in liste:
                if g.get("dosya") != dosya:
                    continue
                if g.get("rol") == "yardimci":
                    seri.append(g)
                else:
                    break
            if seri:
                g = json.loads(s3.get_object(Bucket=gizli, Key=seri[-1]["key"])["Body"].read())
                yaz(s3, medya, gizli, dosya, g["onceki"], f"{ad}: acil geri alma ({len(seri)} değişiklik)")
                print(f"✓ {ad}: yardımcıların son {len(seri)} değişikliği geri alındı")
        try:
            d = json.loads(s3.get_object(Bucket=medya, Key="durum.json")["Body"].read())
        except Exception:
            d = {"bakim": False}
        if d.get("bakim"):
            yaz(s3, medya, gizli, "durum.json", json.dumps({"bakim": False, "mesaj": "", "kim": "bilgisayar"}), "Bakım kapatıldı (acil)")
            print("✓ Bakım kapatıldı")
        print("Yayın normale döndü (~1 dk içinde herkeste).")
    else:
        print(__doc__)


if __name__ == "__main__":
    main()

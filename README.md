# Tuzak Radyo

> **Not (Aralık 2026):** Site, panel ve API artık DigitalOcean sunucusunda çalışıyor; aşağıdaki Cloudflare Pages/Worker
> deploy adımları eski. Güncel kurulum ve deploy: [`sunucu/README.md`](sunucu/README.md). Medya hâlâ R2'de.

Vonn'un crew'u için 7/24 web radyosu. Herkes aynı anı duyar, geçişler beat'e oturur,
klipli şarkılarda klip oynar, prömiyerler Spotify'dan 10 dakika önce ilk burada çalar.

> Sürpriz! Vonn'a teslim edene kadar repo **private** kalsın.

---

## Pakette ne var

```
tuzak-radyo/
├─ web/                 Site (React + Vite, PWA)
│  ├─ src/lib/schedule.js   Yayın mantığı: sıra, geçişler, jenerik kuralları, prömiyer
│  ├─ src/lib/engine.js     Ses motoru: crossfade, bas kesme, hızlandırma, senkron
│  ├─ src/lib/clock.js      Ortak saat (herkes aynı saniyede)
│  ├─ src/lib/diag.js       Beta test kaydı (?test ile açılır)
│  ├─ src/components/       Şu an çalıyor + klip, prömiyer, crew
│  ├─ public/data/site.json Crew bilgileri, alt yazı (elle düzenle)
│  └─ test/                 Yayın mantığı testleri (npm test)
├─ tools/               Python scriptleri (sırayla 1 → 7)
├─ veri/                Tablolar: sarkilar.csv, jenerikler.csv, premiyerler.csv, ayarlar.json
├─ worker/              Cloudflare Worker: saat + prömiyer kilidi
├─ malzeme/             (sen oluşturacaksın) ham şarkılar, klipler, kapaklar, crew fotoğrafları
└─ hazir/               (scriptler oluşturur) R2'ye yüklenecek işlenmiş dosyalar
```

## Nasıl çalışıyor (kısaca)

- **Yayın sunucusu yok.** Her telefon `playlist.json`'u indirir ve "bugün saat 00:00'dan beri
  ne kadar geçti" diye hesaplar. Sıra o günün tarihiyle tohumlanmış rastgele seçilir, yani herkes
  aynı sırayı duyar ve sıra her gün değişir.
- Sıradaki şarkı, çalan şarkının **uyumlu devamları** arasından seçilir (BPM, Camelot ton, enerji).
  Son 25 şarkı tekrar çalmaz. İstersen "bundan sonra hep şu" diye sabitleyebilirsin.
- **Geçişler:**
  - BPM yakınsa beat'e oturan 8 vuruşluk geçiş yapılır, giden şarkının bası kesilir (iki 808 çarpışmaz). %4'ten az farkta perde bozulmadan hafif hızlandırılır.
  - Yarı/çift tempo (140 ↔ 70) da beat geçişi sayılır.
  - BPM uzaksa filtre süpürmeli efektli geçiş yapılır.
  - Giriş tag'i olan şarkıya geçerken giden şarkı önceden kısılır, tag altında kalmaz.
- **Jenerikler** 3-5 şarkıda bir çalar. Bir jenerik kesildiği şarkının hemen öncesinde çalmaz.
  Mahalle Müzik jeneriği (varsayılan olarak) sadece Mahalle Müzik şarkılarından önce çalar.
  Kullanılmayan jenerikler (DJ Sulga, Yeter Sulga ver) `malzeme/jenerikler_yedek/` ve
  `veri/jenerikler_yedek.csv`'de duruyor. Geri almak için mp3'ü `malzeme/jenerikler/`'e, satırı
  `veri/jenerikler.csv`'ye taşı; "sadece sulga'nın emeği olan şarkılardan önce" kuralı hâlâ çalışır.
- **Açılış sesi:** Play'e basınca "Tuzak Radyo" ya da "Müzik sesini sakın kısmaya çalışma" çalar,
  sonra canlı yayın o anki yerinden girer. CROP çalıyorsa ya da sıradaysa "Tuzak Radyo" seçilir.
- **Klipler** sessiz bir görüntü katmanıdır, ses her zaman yayından gelir. Klip takılsa bile müzik durmaz.
  Wi-Fi'da açık, mobil veride kapalı başlar, dinleyici kendisi değiştirebilir.
- **iPhone / kilit ekranı:** Play'e basıldığı anda 6 ses yuvasının kilidi açılır ve sürekli sessizlik çalan bir
  öğe sayfayı "müzik çalıyor" durumunda tutar, böylece iOS arka planda kapatmaz. Ses seviyesi ve filtre geçişleri
  ses saatine önceden yazılır. Her dosyanın başında 2 sn sessizlik var ve sıradaki şarkı bu sürede sessizce
  önceden başlatılır. Telefon kilitliyken JS uyusa bile geçişler zamanında olur. Telefon çalarsa ya da Siri
  araya girerse ses kendini toparlar.
- **Uygulama gibi (PWA):** Sitede "YÜKLE" çubuğu çıkar. Android'de tek dokunuşla yüklenir, iPhone'da
  Paylaş → Ana Ekrana Ekle adımlarını gösterir. Yüklenince uygulamalar arasında tuzak ikonu çıkar.
- **Konser kayıtları (AYIP Party vs.):** Konser videoları `malzeme/canli/` klasörüne atılır. Arada bir, tek tek çalarlar
  (iki konser kaydı arasında en az 8 şarkı olur, `liveMinGap` ile değişir). Kayıt başlarken beyaz zeminde "tuzak / radio"
  yazısı çıkar, sonra ekran ortadan yatay ikiye ayrılır: "tuzak" yukarı, "radio" aşağı kayar ve altından konser klibi
  çıkar. Kayıt boyunca sol üstte "AYIP PARTY" yazısı 3 boyutlu olarak sağa doğru dönerek 360° döner. Ses direkt girer: giden şarkı
  1,5 sn'de kısılır, kayıt tam sesle başlar. Kayıttan hemen önce jenerik çalmaz.
- **Küçük pencerede oynat (PiP):** Klipli şarkılarda ve konser kayıtlarında klibin sağ altında PiP butonu çıkar.
  Klip küçük bir pencerede başka uygulamaların üstünde oynamaya devam eder, ses yayından gelir. Arka arkaya klipli
  şarkılarda pencere açık kalır, klipsiz şarkıya geçince kapanır.
- **Prömiyer:** Saatinde normal yayın kısılır, anons çalar, şarkı girer, ekranda "İLK KEZ TUZAK'TA" yazar.
  10 dakika sonra "Şimdi Spotify'da" butonu çıkar. Dosya o saate kadar gizli kovada durur.

---

## 1. Bilgisayara ilk kurulum

1. **Node.js 20+**: https://nodejs.org (LTS)
2. **Python 3.11+**: https://python.org (Windows'ta kurarken "Add to PATH" kutusunu işaretle)
3. **ffmpeg**: Windows: `winget install ffmpeg` · Mac: `brew install ffmpeg`
4. Bu klasörde terminal aç:

```bash
pip install -r tools/requirements.txt
pip install demucs          # jenerik vokallerini ayırmak için (büyük, bir kere)
cd web && npm install && cd ..
```

Mac/Linux'ta `pip` yerine `pip3`, `python` yerine `python3` gerekebilir.

## 2. Önce demoyla dene (5 dakika)

Gerçek şarkılar olmadan her şeyin çalıştığını görürsün:

```bash
python tools/demo.py
cd web && npm run demo
```

Tarayıcıda `http://localhost:5173` adresini aç ve Play'e bas. Sahte beat'ler çalar, geçişleri,
jenerikleri, test klibini ve 3 dakika sonraki prömiyeri görürsün. İki sekmede aç, aynı anı duyduklarını kontrol et.
Demo her şeyi `demo/` klasöründe yapar, gerçek dosyalarına dokunmaz.

## 3. Kendi şarkılarınla

```
malzeme/sarkilar/   Şarkılar: "VONN - CROP.mp3" gibi (Sanatçı - Şarkı adı)
                    Klipli şarkıysa SADECE videoyu at: "VONN - CROP.mp4". Ses, klip ve kapak videodan çıkar.
malzeme/canli/      Konser videoları: "VONN - CROP.mp4". Canlı kayıt olarak işaretlenir (id'nin sonuna -canli eklenir).
malzeme/kapaklar/   (isteğe bağlı) <şarkı-id>.jpg. Yoksa mp3'ün içindeki kapak ya da videodan bir kare kullanılır.
malzeme/klipler/    (isteğe bağlı) <şarkı-id>.mp4. Sadece sesi ayrı dosyadan gelen şarkıya klip eklemek için.
```

Not: Videonun sesi kullanılıyorsa klipteki skit, giriş ya da sonraki sessizlik de yayına girer. İstemezsen
sarkilar.csv'de `cue_in` (nereden başlasın) ve `outro_baslangic` (nerede çıksın) yaz.

```bash
python tools/1_hazirla.py    # ses seviyesi eşitleme + mp3, kapaklar; sarkilar.csv'ye yeni şarkıları ekler
#   → veri/sarkilar.csv'yi aç: crew, sulga_emegi, produktor doldur
python tools/2_analiz.py     # BPM, ton, enerji, giriş/çıkış (90 şarkı ~15-25 dk, sadece ilk sefer)
python tools/3_jenerik.py    # jenerikleri keser (jenerikler.csv'deki zamanlara göre)
python tools/4_klip.py       # klipleri HLS yapar
python tools/5_liste.py      # playlist.json + uyum haritası
cd web && npm run dev        # http://localhost:5173 ile dinle
```

Tablolara yazdığın bütün zamanlar (tag, jenerik, klip) **şarkıyı normal dinlerken gördüğün** zamanlardır.
Baştaki 2 sn sessizliği scriptler kendisi hesaba katar.

Şarkı id'si dosya adından otomatik çıkar (`VONN - CROP.mp3` → `vonn-crop`). `1_hazirla.py`'den
sonra sarkilar.csv'de görürsün. Klip ve kapak dosyalarına bu id'yi ver.

### Kapakları iTunes'tan çekmek

Videodan alınan kare yerine şarkının gerçek kapağı (Apple Music'teki) kullanılsın:

```bash
python tools/kapak_itunes.py --dene   # önce bak: hangi şarkı neyle eşleşti (hiçbir şey indirmez)
python tools/kapak_itunes.py          # emin olunanları malzeme/kapaklar/<id>.jpg olarak indirir
python tools/1_hazirla.py && python tools/5_liste.py && python tools/6_yukle.py
```

Şarkı adı birebir ve sanatçı tutmazsa dokunmaz. Sonuç `veri/kapak_itunes.csv`'de. Aynı şarkının farklı
kapaklı sürümleri varsa "şüpheli" der ve indirmez (`--supheliyi-de-al` ya da kapağı elle koy). Elle konmuş
eski kapak silinmez, `malzeme/kapaklar/_eski/`'ye taşınır. Yayınlanmamış şarkı iTunes'ta olmadığı için bulunmaz.

### Tablolar (Excel ya da Google Sheets ile açılır)

**veri/sarkilar.csv**

| Sütun | Ne yazılır |
|---|---|
| id | Otomatik, değiştirme |
| baslik, sanatci, produktor | Ekranda görünen bilgiler |
| crew | `Tuzak Radyo`, `Mahalle Müzik` ... |
| sulga_emegi | `evet` ise DJ Sulga jeneriği bu şarkıdan önce çalabilir |
| tag_bitis | Girişte prodüktör tag'i varsa bittiği saniye (ör. `0:03.2`) |
| klip_offset | Klip şarkının kaçıncı saniyesinde başlıyor (klip 5 sn önce başlıyorsa `-5`) |
| cue_in, outro_baslangic, bpm | Boş bırak. Analiz yanlışsa elle düzelt |
| sabit_sonraki | Bu şarkıdan sonra hep çalacak şarkının id'si |
| aktif | `hayir` ise yayına girmez |
| canli | `evet` ise canlı kayıt (canli klasöründekiler otomatik `evet`) |
| konser | Girişte ve rozette yazan konser, ör. `AYIP Party · İzmir · Kasım 2026` |

**veri/jenerikler.csv**: Planlanan 7 jenerik hazır. Her biri için `kaynak_sarki` (şarkı id'si),
`baslangic` ve `bitis` (ör. `1:12.4`) doldur. `sadece_vokal=evet` olanların beat'i Demucs ile
temizlenir. `kullanim`: `open` = açılış sesi, `general` = genel, `sulga`, `mahalle` (birden fazlası için `+`).
Kesilen jenerikleri `hazir/jingles/` içinde dinle; kısa ya da uzunsa zamanı düzelt ve 3. adımı tekrar çalıştır.

**veri/premiyerler.csv**: `sarki_id, tarih_saat (2026-12-12 23:50, Türkiye saati), spotify_link, anons_jenerik`

**veri/ayarlar.json**: `jingleEvery` (kaç şarkıda bir jenerik), `mahalleRule` (`mahalleOnly` ya da `everywhere`),
`liveMinGap` (iki konser kaydı arasında en az kaç şarkı), `liveBlockMax` (aynı konserden arka arkaya kaç kayıt; 1 = tek tek),
`varsayilanKonser` (yeni konser kayıtlarına yazılan konser adı; dönen 3D yazıda "·" işaretinden önceki kısım görünür).

**web/public/data/site.json**: Crew kartları (isim + Spotify linki) ve alt yazı.

---

## 4. Cloudflare kurulumu (bir kere)

1. **Hesap:** cloudflare.com'da hesap aç ve **iki adımlı doğrulamayı aç**. GitHub ve domain hesabında da aç.
2. **R2:** R2 → iki kova oluştur:
   - `tuzak-medya` (herkese açık olacak)
   - `tuzak-gizli` (asla açma: Public access kapalı, r2.dev kapalı, Custom Domain YOK)
3. **R2 anahtarı:** R2 → Manage API Tokens → Object Read & Write, sadece bu iki kova seçili.
   `.env.r2.example` dosyasını `.env` olarak kopyala ve doldur.
4. **Yükle:** `python tools/6_yukle.py`
5. **Site:** `cd web && npx wrangler login && npm run deploy`. Cloudflare Pages'te `tuzak-radyo` projesi
   oluşur ve ücretsiz bir `tuzak-radyo.pages.dev` adresi verir.
6. **Medya adresi:**
   - *Domain gelmeden (test):* `tuzak-medya` → Settings → Public access → r2.dev'i aç. `web/.env` dosyasına
     `VITE_MEDIA_BASE=https://pub-xxxx.r2.dev/` yaz. r2.dev sadece test içindir: hızı sınırlı, önbelleği yok.
   - *Domain gelince:* tuzakradio.com'u Cloudflare'a ekle (nameserver'ları Hostinger panelinde değiştir).
     `tuzak-medya` → Custom Domains → `medya.tuzakradio.com`. r2.dev'i kapat.
     `web/.env`: `VITE_MEDIA_BASE=https://medya.tuzakradio.com/`
     Pages projesine de `tuzakradio.com` custom domain ekle.
7. **CORS** (`tuzak-medya` → Settings → CORS policy). Ses motoru bunu istiyor:
   ```json
   [{"AllowedOrigins":["https://tuzakradio.com","https://www.tuzakradio.com","https://tuzak-radyo.pages.dev","http://localhost:5173"],
     "AllowedMethods":["GET","HEAD"],"AllowedHeaders":["Range"],
     "ExposeHeaders":["Content-Length","Content-Range","Accept-Ranges"],"MaxAgeSeconds":86400}]
   ```
8. **Önbellek kuralı** (tuzakradio.com → Caching → Cache Rules): `medya.tuzakradio.com` için
   "Eligible for cache" seç. Status code TTL bölümünde **404 → no-store** ayarla (prömiyer dosyası açılmadan
   önce istenen bir 404 önbellekte takılı kalmasın).
   Ayrıca Caching → Tiered Cache → **Smart Tiered Cache** aç (ücretsiz): Türkiye'deki her Cloudflare
   noktası ayrı ayrı R2'ye gitmez, önce Cloudflare'in kendi üst katmanına sorar.
9. **Worker** (domain gelince): `cd worker && npm install && npx wrangler deploy`.
   `/api/time` ve her dakika prömiyer kontrolü burada çalışır. workers.dev kapalıdır, Vodafone engellediği için.

## 5. Güncelleme (yeni şarkı, jenerik, prömiyer)

```bash
python tools/1_hazirla.py && python tools/2_analiz.py && python tools/5_liste.py
python tools/6_yukle.py          # önce medya
cd web && npm run deploy         # sonra site (playlist.json sitenin içinde)
```

Şarkı ekleyip çıkarınca yeni sıra **gece yarısı** başlar: o zamana kadar sayfayı önce ya da sonra açan
herkes eski sırayı duyar, kimse kesinti ya da atlama yaşamaz (eski liste yeni dosyanın içinde taşınır).
Prömiyer ve jenerik saatleri hemen geçerlidir. Hemen geçmek şart olursa `python tools/5_liste.py --hemen`
(o an çalan şarkı herkeste değişir).

Bir şarkıyı yeniden işlersen (ses, kapak, klip) adresi kendiliğinden değişir (`?v=…`, klipte sürüm
klasörü); Cloudflare önbelleğini temizlemen gerekmez. Eski klip sürümlerini açık kovadan silmek için
ara sıra `python tools/6_yukle.py --temizle`.

**Tablolar Excel'de:** Kaydederken **"CSV UTF-8 (virgülle ayrılmış)"** seç. Düz "CSV" Azerice ə gibi
harfleri ? yapar. Ondalıklar virgülle yazılır (19,7): Türkçe Excel noktalıyı tarih ya da binlik sanar.

**Başka bilgisayara geçince:** Şarkı dosyalarını `malzeme/sarkilar`'a kendi adlarıyla koyabilirsin; 1_hazirla
aynı başlıklı şarkıyı tablodaki satırına bağlar, ikinci kez eklemez. Klipler içerik parmak iziyle
tanınır, adı ya da tarihi değişen dosya için klip yeniden yapılmaz.

## 6. Prömiyer akışı

1. Şarkıyı `malzeme/sarkilar`'a koy, 1-2. adımları çalıştır, varsa klibi ekle (4. adım).
2. `veri/premiyerler.csv`'ye satır ekle. Spotify'ın çıkış saati 00:00 ise buraya `23:50` yaz.
   Tarih `2026-12-12 23:50` ya da `12.12.2026 23:50` (saniyeli de olur). **Güvenlik kuralı:** satırda
   tarih okunamazsa, `sarki_id` yanlışsa ya da şarkı `aktif=hayir`/analiz edilmemişse 5_liste ve 6_yukle
   DURUR, hiçbir şey yüklemez (eskiden uyarıp geçiyordu ve şarkı herkese açık gidiyordu). Prömiyerin kapağı
   da gizli kalır. Gece yarısına sarkan prömiyer kesilmez; ertesi günün yayını o bitince başlar.
3. 5. ve 6. adımı çalıştır, siteyi yayınla. 6. adım sesi ve klibi **gizli** kovaya koyar.
4. Site birkaç gün önceden geri sayım gösterir. Worker her dakika kontrol eder: saatinden ~2,5 dk önce
   klip görüntüsünü (sessiz video), son 90 sn içinde de sesi açık kovaya kopyalar. Zamanlayıcı gecikirse
   dinleyicilerin istekleri Worker'ı ayrıca dürter. Saatinde normal yayın kısılır, anons çalar, şarkı girer.
   Prömiyerden önceki gün `python tools/7_kontrol.py` çalıştır: kilitli şarkının indirilemediğini doğrular.
5. 10 dakika sonra "Şimdi Spotify'da" butonu çıkar.

## 7. İlk gün kontrol listesi

- [ ] Demo iki sekmede aynı anı çalıyor mu?
- [ ] Gerçek şarkılarda BPM'ler doğru mu? (2_analiz çıktısına bak, yanlışsa sarkilar.csv'de `bpm` sütununa yaz)
- [ ] Geçişler kulağa iyi geliyor mu? Erken ya da geç başlayan şarkıda `outro_baslangic` düzelt.
- [ ] **iPhone'da** (Safari'de ve ana ekrana eklenmiş halde) ekran kilitliyken müzik devam ediyor mu, şarkı ve jenerik geçişleri oluyor mu? 10 dakika kilitli bırak.
- [ ] iPhone'da sessiz mod düğmesi açıkken de çalıyor mu?
- [ ] Çalarken telefona arama gelince, arama bitince yayın kendiliğinden devam ediyor mu?
- [ ] "YÜKLE" ile ana ekrana ekle: ikon tuzak logosu mu, tarayıcı çubuğu olmadan açılıyor mu?
- [ ] Android'de kilit ekranında şarkı adı görünüyor mu?
- [ ] Klip sesle aynı anda mı? Kayıksa `klip_offset` düzelt.
- [ ] Jenerikler temiz mi (arkada beat kalıntısı var mı)?
- [ ] Konser kayıtlarının sesi diğer şarkılarla aynı seviyede mi? "tuzak / radio" girişi ve dönen AYIP PARTY telefonda düzgün mü?
- [ ] PiP: Android'de ve iPhone'da klip küçük pencereye geçiyor mu, ses kesilmeden devam ediyor mu?

Bilinen sınırlar: Geçişin zamanında olması için JS'in sıradaki şarkıdan önceki 1,8 sn içinde en az bir kere
uyanması gerekir. Çalan ses öğesi bunu saniyede birkaç kez tetiklediği için normalde sorun olmaz. Bilgisayarda
iki tarayıcı arasındaki fark ~0,02 sn ölçüldü. Gece 00:00'da gün değişirken kısa bir geçiş olur.
İkonlar: `web/public/icons/` (tuzak logosu). Logo değişirse bu klasördeki dosyaları aynı adlarla değiştir.

## Açılış günü (anlık binlerce dinleyici)

Sitede çökecek bir sunucu yok: sayfa ve medya sabit dosyalar, Cloudflare'ın önbelleğinden dağıtılıyor.
Açılışta sorun çıkaracak şeyler kod değil, ayarlar. Açılıştan önce şunları kontrol et:

- [ ] Medya `medya.tuzakradio.com` adresinden geliyor, **r2.dev değil** (r2.dev hız sınırlı, kalabalıkta tıkanır)
- [ ] Önbellek kuralı açık (README 4. bölüm, 8. madde). Kapalıysa her dinleyici R2'ye gider ve ücretsiz kota hızla dolar.
- [ ] CORS ayarında tuzakradio.com var (yoksa ses hiç çalmaz)
- [ ] `web/.env` dosyasında canlı adresler yazıyor, sonra `npm run deploy`
- [ ] Cloudflare'da fatura bildirimleri açık
- [ ] Önce sessiz açılış: linki 1-2 gün sadece crew'a ver, hata varsa onlar bulsun. Sonra duyur.

Saat senkronu için Worker'a açılışta 2, sonra 30 dakikada bir 1 istek gidiyor. Ücretsiz günlük sınır dolarsa
site kendiliğinden yedek yönteme (sitenin saat bilgisi) geçer, yayın durmaz.

## Bir dosya gelmezse ne olur (hata politikası)

Yayın akışından hiçbir durumda kopulmaz: sorun ne olursa olsun sıradaki şarkı herkeste zamanında girer.

| Durum | Radyo ne yapar | Ekranda |
|---|---|---|
| İnternet kesildi | 3 sn'de bir dener, internet gelince şarkıya yayının o anından girer | Kırmızı nokta, "İnternet yok" |
| İnternet yavaş | Bekler, gelince kaymayı yakalar | "Bağlanıyor…" |
| Dosya yok / indirilemiyor (404, sunucu hatası) | 2 ve 4 sn sonra tekrar dener, olmazsa **yedek şarkı** çalar | "Yedek şarkı · X şu an yüklenemedi" |
| Dosya bozuk | Beklemeden yedek şarkı | Aynı |
| Prömiyer dosyası henüz gelmedi | ~1 dk dener (Worker gecikmiş olabilir, ayrıca dürter), sonra yedek | Aynı |
| Yedek de çalmadı | Bir yedek daha dener; o da olmazsa o bölüm sessiz geçer | "Bağlanıyor…" |
| Jenerik çalmadı | Sessiz geçilir, şarkılar etkilenmez | — |
| Klip gelmedi | Klip gizlenir, müzik etkilenmez | — |

Yedek şarkı rastgele değil, şarkının başlangıç anına göre seçilir: aynı sorunu yaşayan herkes aynı yedeği
aynı saniyede duyar, senkron bozulmaz. Canlı kayıt ve prömiyeri gelmemiş şarkı yedek olmaz, kalan süreye
yetecek uzunlukta olana bakılır. Bozuk dosya genelde herkes için bozuk olduğundan bunu dinleyiciden önce
yakalamak için `7_kontrol.py` playlist'teki bütün dosyaları yoklar. Test panelinde her hata ve yedek kaydedilir.

## Canlıya açmadan önce: `7_kontrol.py`

```bash
python tools/7_kontrol.py                       # önbellek, 404, prömiyer kilidi, Worker
python tools/7_kontrol.py --yuk 50 --dakika 5   # + 50 sanal dinleyiciyle yük testi
```

Hepsi ✓ olmadan duyurma. ✗ çıkan maddenin altında ne yapılacağı yazar. Yük testi tek bir hattan
yapıldığı için binlerce kişiyi taklit etmez; önbelleğin tuttuğunu ve hata olmadığını gösterir.
Kapasiteyi Cloudflare taşır; bizim işimiz her isteğin önbellekten gelmesini sağlamak.

### Trafik ve maliyet hesabı

Ses 192 kbps MP3: dinleyici başına saatte **86 MB**. Klip 480p'de saatte +405 MB, 720p'de +900 MB
(iPhone'da ve mobil veride klip 480p gelir).

| Eşzamanlı dinleyici | Ses (1 saat) | + %30'u klip izlerse (480p) | Cloudflare'e ödenen |
|---|---|---|---|
| 100 | 8,6 GB | +12 GB | 0 |
| 500 | 43 GB | +61 GB | 0 |
| 1.000 | 86 GB | +122 GB | 0 |
| 5.000 | 432 GB | +608 GB | 0 |

Neden 0: R2'den dışarı veri çıkışı ücretsiz, ücretsiz planda CDN trafiği de faturalanmaz. Ücret çıkabilecek
tek kalem R2 işlemleri; o da önbelleğe bağlı:

- **Range istekleri:** Telefon şarkıyı parça parça ister. Cloudflare dosyanın tamamını önbelleğe alır ve
  her parçayı oradan verir. Aynı anda yüzlerce kişi önbellekte olmayan bir dosyayı isterse (prömiyer anı),
  Cloudflare o noktadan R2'ye tek istek gönderir, gerisi bekler.
- **Herkes aynı dosyayı tekrar mı indiriyor?** Her dinleyici çalan şarkıyı bir kere indirir (gün içinde
  tekrar çalarsa çoğu zaman telefonun kendi önbelleğinden gelir). Ama bu indirme R2'den değil, Cloudflare'in
  Türkiye'deki noktasından gelir.
- **Önbellek oranı:** R2'ye giden istek sayısı dinleyiciyle değil dosya sayısıyla artar: dosya başına
  günde birkaç istek (Tiered Cache açıkken). 100 şarkı + 50 klip ≈ günde birkaç yüz R2 isteği; dinleyici
  istekleri saatte yüz binlerce. Oran %99,9'un üstünde olmalı; 7_kontrol bunu ölçer.
- **R2 işlem maliyeti:** Ayda 10 milyon okuma ücretsiz. Önbellek tutarsa ayda birkaç bin okuma = 0 TL.
  Önbellek tutmazsa 1000 klip izleyicisi bir günde ~20 milyon okuma yapar (~7 $/gün). Bu yüzden
  "önbellekten" maddesi kırmızıysa duyurma.
- **Depolama:** 100 şarkı ≈ 0,5 GB, 3,5 dakikalık bir klip ≈ 75 MB (iki kalite). 50 klip + şarkılar ≈ 5 GB,
  ücretsiz 10 GB'ın içinde.
- **Worker:** Dinleyici başına açılışta 2, sonra 30 dakikada bir 1 istek. Ücretsiz sınır günde 100.000;
  5.000 kişilik bir açılış gününde ~20-30 bin. Dolarsa yayın durmaz, saat yedek yönteme geçer.

Asıl "maliyet" dinleyicinin mobil verisi: saatte 86 MB ses. İstersen ses 128 kbps'e indirilebilir
(saatte 58 MB, telefonda fark zor duyulur): `1_hazirla.py` içinde `192k` → `128k`.

### Yük testi: büyük açılıştan önce şart

```bash
python tools/7_kontrol.py --kademeli     # 100 → 500 → 1000 sanal dinleyici, her biri 3 dk
```

1000 sanal dinleyici ≈ 270 Mbit/sn; gigabit hat kaldırır. Hepsinde hata %1'in altında, önbellek %95'in
üstünde, p95 1,5 sn'nin altında olmalı. 403/429 hatası çıkarsa Cloudflare güvenlik ayarı tek IP'den gelen
yükü engelliyor demektir: Turkcell/Vodafone gibi operatörlerde binlerce kişi aynı IP'yi paylaşır (NAT),
o yüzden medya alan adında Bot Fight Mode ve rate limit kapalı olmalı. Test tek bir hattan ve tek bir
Cloudflare noktasından yapılır; gerçek dinleyiciler birçok noktaya dağılır, yani gerçek kapasite testten
yüksektir.

## iPhone uzun süreli test (beta)

Kodla garanti edilemeyen tek şey iOS'un sayfayı arka planda ne kadar yaşattığı. Bunu testçiler ölçer:

1. Testçi siteyi `tuzakradio.com/?test` ile bir kez açar (o telefonda açık kalır; `?test=0` kapatır).
   Sağ altta küçük bir TEST düğmesi çıkar, kimseye bir şey gönderilmez.
2. En az 3 farklı iPhone/iOS sürümü. Her senaryo **ayrı** test edilir, beklenen sonuç yanında:

   | Senaryo | Beklenen |
   |---|---|
   | Ekran kilitli 2 saat, kulaklıkla | Hiç sessizlik yok, geçişler yerinde |
   | Başka uygulamaya geç (Instagram, WhatsApp), 15 dk orada kal | Müzik sürüyor |
   | Çalarken Instagram'da sesli bir video aç | iOS radyoyu durdurur; video bitince kilit ekranından ▶ ile döner |
   | Bluetooth kulaklığı çıkar / bağlantıyı kopar | Radyo **durur**, hoparlörden çalmaya devam ETMEZ, düğme "Dinle"ye döner |
   | Telefon araması al, kapat | iPhone: aramada susar, bitince kendiliğinden devam eder (yayının o anına) |
   | Siri'yi çağır | Siri konuşurken kısılır/susar, sonra devam eder |
   | Düşük güç modu açık, 30 dk kilitli | Müzik sürüyor |
   | Wi-Fi'dan mobil veriye geç (evden çık) | En fazla birkaç saniyelik takılma, sonra devam |
   | Safari'de dinlerken "Ana Ekrana Ekle", PWA'dan aç | PWA'da da aynı testler (iOS ikisini ayrı uygulama gibi yönetiyor) |
   | Kilit ekranında ⏸ / ▶ | Durur / yayının o anından devam eder, sitedeki düğme de değişir |
   | Klipli şarkıda PiP aç (Safari), başka uygulamaya geç | Küçük pencere açık, görüntü sesle aynı (dudak senkronu) |
   | Aynı testi ana ekrana eklenmiş PWA'da yap | iOS PWA'da PiP'i farklı yönetebilir: çalışıyor mu, not et |
   | PiP açıkken klipli şarkıdan klipli şarkıya geçiş | Pencere kapanmadan yeni klip gelir |
   | PiP açıkken klipsiz şarkıya / jeneriğe geçiş | Pencere kendiliğinden kapanır, ses sürer |
   | PiP açıkken ekranı kilitle | iOS pencereyi kapatır ya da durdurur: ses sürmeli |

   **Android** (en az: Samsung + Chrome, Samsung Internet, bir Xiaomi/Redmi, bir Pixel ya da Android One):

   | Senaryo | Beklenen |
   |---|---|
   | Ekran kilitli 1 saat | Ses sürüyor, kilit ekranında şarkı adı ve süre |
   | Pil tasarrufu / "uygulamayı uyut" açık (Xiaomi, Samsung) | Ses sürüyor; kesiliyorsa hangi ayar olduğunu not et |
   | Klipli şarkıda PiP, başka uygulamaya geç | Pencere açık, görüntü sesle aynı |
   | Mobil veride ilk açılış | "KLİP MODU: KAPALI · Mobil veride kapalı" yazıyor |
   | Bluetooth kulaklık çıkar | Radyo durur, hoparlörden çalmaz |
   | Telefon araması | Radyo durur, bitince ▶ ile yayının o anından döner (Android'de arama ile kulaklık çıkması ayırt edilemiyor; hoparlörden patlamasın diye ikisinde de durur) |

   Klip ve ses ayrı yerlerden geliyor ama klip sesin **gerçek** konumunu takip ediyor: ses internet yüzünden
   takılırsa klip de bekliyor, ses gelince ona yetişiyor. Test panelinde "klip-kayma" olayı görünürse
   (0,4 sn'den büyük kayma) hangi telefonda olduğunu not et.

3. Sonunda TEST → "Raporu kopyala" → sana WhatsApp'tan yapıştırır.
   Panelin üstünde **Yayın senkronizasyonu** var: bu cihazın yayın akışından farkı (ms). İki telefonu yan
   yana koyup ikisinde de ±50 ms içinde mi diye bak. Kulaklık telafisi, bluetooth gecikmesini tarayıcı
   bildiriyorsa onu önden çalarak kapatır (Safari bildirmiyor; iPhone + AirPods'ta ~0,2 sn fark normal).
4. Raporda bakılacaklar: **Sessiz kaldı** 0 olmalı. **JS uyudu** tek başına sorun değil (iOS kilitte
   uyutur); sorun, uyuma sırasında şarkı geçişi kaçıp sessizlik olmasıdır. **Kesinti** sonrası
   **toparlama** gelmiyorsa yayın kendiliğinden dönmüyordur. **Dosya hatası** internet kopukluğunu gösterir.

Sessizlik çıkan cihaz/senaryo olursa raporu bana getir; altı yuva + sessiz döngü yöntemi o senaryoya göre
ayarlanır. Garanti edilemeyen durum için yedek plan: iOS'ta tek bir canlı ses akışına (HLS) geçmek. Bu,
sunucuda sürekli çalışan bir yayın gerektirir; testler kötü çıkarsa konuşuruz.

## Güvenlik

- `.env` asla GitHub'a gitmez (`.gitignore`'da). Anahtarlar sadece bilgisayarında ve Cloudflare'da durur.
- Sitede admin paneli yok. Yönetim tablolar ve scriptlerle yapılıyor.
- Worker sadece kendi iki işini yapar, başka hiçbir isteği iletmez. Gizli kovadan dışarıya hiçbir şey
  sunmaz, sadece zamanı gelince kopyalar; bu yüzden yetkilendirmesi olan bir giriş noktası da yok.
- Prömiyer kilidi şunlara dayanır, hepsi doğru olmalı:
  - `tuzak-gizli` kovasında Public access, r2.dev ve Custom Domain kapalı.
  - R2 API anahtarı sadece bu iki kovaya, sadece Object Read & Write. Başka projede kullanma.
  - Cloudflare hesabında iki adımlı doğrulama açık (hesaba giren her şeyi görür).
  - Prömiyer şarkısının adı ve saati sitede geri sayımda görünür (bilerek); sesi görünmez.
  - Ses, prömiyerden en fazla ~2,5 dk önce açık adrese düşer (önbelleğe yetişsin diye). O aralıkta adresi
    bilen biri indirebilir; Spotify'dan 10 dk önce zaten çalacağı için kabul edilebilir.
- Önemli girişleri (Cloudflare, domain) kafe Wi-Fi'ından değil telefon hotspot'undan yap.
- Domain otomatik yenilemeyi aç.

## Sonra eklenecekler

Dinleyici sayısı, şarkı isteği ve sohbet (Supabase), skitler, M4 Hattı'nın aynı altyapıyla açılması.

## Bakım modu

Siteyi deploy etmeden bakıma alıp geri açmak için:

```
python tools/bakim.py ac "Yeni şarkılar geliyor, 20 dk'ya dönüyoruz"
python tools/bakim.py kapat
python tools/bakim.py durum
```

- Herkese en geç ~1,5 dakikada yansır; çalan radyo durur, bakım ekranı çıkar.
- Bakımdayken sen siteyi görmek için: `tuzakradio.com/?bakim=gec`
- `durum.json` açık kovada hep dursun (ilk kurulumda bir kez `kapat` çalıştır); `--temizle` ona dokunmaz.

## Admin paneli (admin.tuzakradio.com)

Ayrı bir PWA (`admin/` klasörü, Pages projesi `tuzak-admin`). Giriş **passkey** ile (parmak izi / yüz / ekran kilidi), şifre yok.

- İlk cihazı / yeni cihazı kaydetmek: `python tools/panel_kodu.py` → 8 haneli kod (15 dk, tek kullanımlık) →
  panelde "Yeni cihaz kaydet" → kodu yaz → parmak izini okut.
- Telefon kaybolursa: yeni cihazı kodla ekle, panelde Cihazlar'dan eskisini sil.
- Kayıtlı açık anahtarlar gizli kovada (`admin/kimlik.json`); gizli anahtar telefondan hiç çıkmaz. Oturum 30 gün.
- Durum: anlık dinleyici sayısı, bakım aç/kapat, yayın akışı
- Şarkılar: yayındaki şarkıyı gizle (seçilen tarihte kendiliğinden geri gelir), çıkar ya da geri ekle. Değişiklik
  kaydedildikten 2 dk sonra herkeste aynı anda başlar (site dosyayı dakikada bir okur); çalan şarkı sonuna kadar çalar. Panel `playlist.json`'a dokunmaz, `medya.tuzakradio.com/data/liste-ayar.json`
  yazar ve site onu okur. Yeni şarkı eklemek hâlâ bilgisayardan (5. bölüm); eklenince panelde görünür. Geri alma panelden yapılır.
- Crew: isim/link düzenleme, sıralama. Kaydedilince `medya.tuzakradio.com/data/site.json` olur ve site onu okur
  (yoksa `web/public/data/site.json`). Panelden ilk kayıttan sonra crew'u panelden yönet.

- Şifreyle giriş (parmak izi/Face ID olmayan yerler): `python tools/panel_sifre.py mert` (yardımcıya: `… vonn yardimci`).
  5 yanlışta 15 dk kilit; şifre değişince eski oturumlar kapanır.
- Roller: ilk cihaz **sahip**. Ekipten birine `python tools/panel_kodu.py yardimci` → yardımcı (bakım + crew yapar;
  cihazları ve geçmişi göremez, kilitlenebilir).
- Acil durum: panelde Yönetim → "Paneli kilitle" + geçmişten "Geri al". Bilgisayardan da olur:
  `python tools/panel.py acil` (kilitle + bakımı kapat + yardımcıların son değişikliklerini geri al),
  `python tools/panel.py kilitle | ac | gecmis | geri-al <no> | durum`

Deploy: `cd admin && npm install && npm run deploy` (ilk seferde Pages'te `admin.tuzakradio.com` custom domain ekle)

## Ekip olarak çalışmak

1. Git ve Node.js (20+) kur. Repoyu indir: `git clone https://github.com/<kullanici>/tuzak-radyo.git`
2. `cd tuzak-radyo/web && npm install && npm run dev` → telefondan/bilgisayardan açılan adrese gir.
3. Yeni iş için dal aç: `git checkout -b ozellik-adi` → değiştir → `git commit` → `git push -u origin ozellik-adi`
   → GitHub'da Pull Request aç. Cloudflare her PR için önizleme linki verir; orada test et.
4. Onaylanınca `main`'e birleşir ve site kendiliğinden yayına çıkar.

Kurallar: `CLAUDE.md`. Şarkı ekleme, R2 yükleme ve Worker deploy'u Mert'te.

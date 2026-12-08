# ADR-0007 — Fotoğrafta bölge düzenleme: yerel segmentasyon maskesi (`image_mask_edit`)

- Durum: Kabul edildi (2026-12-01, Serkan: "Yerel saç/nesne maskesi")
- Bağlam: IMAGE-1 (PLANS/ACTIVE_PLAN.md)

## Bağlam

Masaüstü uygulamasından "bu çocuğun saçlarını sarı yap" istendi. Köprüde görsel düzenleme aracı
yoktu; Gemini numpy ile "üst bölgede kahverengiye yakın pikselleri sarı yap" eşiği uyguladı: kaşlar,
gözler, dudaklar, arka plandaki yapraklar ve ağaç dalı da neon sarıya boyandı. Kendi "doğrulaması"
yalnız orta bölgenin değişmediğine bakıyordu; sonucu açmadan "kontrol edilmesi gerekir" dedi.

Kullandığımız modeller (Live, Flash) görseli okur ama piksel üretmez. Gemini uygulaması görsel
düzenlemeyi ayrı bir görsel modele (Nano Banana: `gemini-*-image`) yönlendirir; bedeli tüketici
aboneliğinden ödenir. Köprünün API anahtarında bu modellerin hepsi ücretsiz katmanda kota 0
(2026-12-01 probu: `gemini-3.1-flash-image`, `gemini-2.5-flash-image`, `gemini-3.1-flash-lite-image`,
`gemini-3-pro-image` → 429 `limit: 0`).

## Karar

1. **Araç:** `office` MCP sunucusuna `image_mask_edit(path, region, color, output?, strength?)`.
   Bölge `hair | skin | face | clothes | background`; MediaPipe `selfie_multiclass_256x256`
   güven maskesi, kenar yumuşatılır; renk LAB'da hedefe taşınır, bölgenin ışık/doku farkı korunur.
   Çıktı yeni dosya (`<ad>_duzenlendi<uzantı>`, yalın ad verilirse fotoğrafın yanına); orijinal
   değişmez. Çıktı satırları: SONUÇ, maske payı, bölge dışı ortalama değişim.
2. **Kurulum:** aynı docenv venv'i, ayrı gereksinim listesi (`VISION_REQUIREMENTS = mediapipe==1.2.3`)
   ve ayrı işaret (`.bridge-vision`). Model `docenv/models/` altına iner, sha256 ile sabit.
   `--setup-docs` belge araçlarından sonra kurar; başarısızlığı belge araçlarını kapatmaz. Araç yalnız
   `visionReady()` iken listelenir. Ölçüm: kurulum ~1 dk, ~300 MB; düzenleme ~2 sn (CPU).
3. **Talimat (her zaman):** bölge rengini piksel eşiğiyle değiştirme; yalnız bu araçla; yapılamayan
   isteği (nesne ekle/sil, şekil, yeni görsel) açıkça söyle; her görsel düzenlemeden sonra çıktıyı
   Read ile aç ve kendin bak, kontrolü kullanıcıya bırakma.

## Alternatifler

- **Ücretli Gemini görsel modeli** (API faturalandırma): en doğal sonuç, nesne ekleme/silme ve üretim
  de yapar; görsel başına ücret. Serkan şimdilik seçmedi. İleride aynı araç adının arkasına ikinci
  motor olarak eklenebilir.
- **Gemini uygulamasını Chrome'dan sürmek:** abonelikten ödenir ama yavaş, kırılgan, tüketici
  uygulamasını otomasyonla kullanmak şartlara takılabilir.
- **Yalnız talimat:** kaba sonucu engeller ama işi yapmaz.

## Sınırlar

Maske yalnız insan fotoğraflarında çalışır (saç/ten/yüz/kıyafet/arka plan). Sonuç boyama/filtre
niteliğindedir; çok koyu saçı çok açık renge taşırken doğallık sınırlı. Windows yerel (WSL'siz)
docenv'de mediapipe tekerleği doğrulanmadı; kurulamazsa belge araçları çalışmaya devam eder.

## Ölçüm (2026-12-01)

Köprüden canlı, uygulamanın ek biçimiyle "bu çocuğun saçlarını sarı yap": Gemini `image_mask_edit`
(region hair, color blonde) çağırdı, çıktıyı Read ile açıp kontrol etti; yalnız saç değişti
(maske %3,0, bölge dışı ortalama değişim 0,39/255). 4 adım, 28 sn.

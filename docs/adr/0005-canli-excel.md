# ADR-0005 — Açık Excel'de canlı çalışma (`excel` MCP sunucusu, COM)

- Durum: Kabul edildi (2026-11-30, Serkan: "Önce excel işini deneyelim")
- Bağlam: VISION-OS-1 (PLANS/ACTIVE_PLAN.md), ilk dikey dilim

## Bağlam

Serkan Excel'de çalışırken bir kısayolla köprüye "bu tabloda şunu yap" diyebilmek istiyor;
Excel'e eklenti kurmadan. ADR-0004'ün `office` sunucusu dosya üzerinde (openpyxl) çalışır:
açık ve kaydedilmemiş çalışma kitabını görmez, sonucu Excel'de canlı göstermez. ADR-0003'ün
computer use'u ekranı tıklar; hücre düzeyinde yavaş ve kırılgandır.

## Karar

1. Paketle gelen bağımlılıksız stdio MCP sunucusu `excel` (`dist/excel-mcp.js`). Her çağrı
   Windows PowerShell 5.1'de çalışan Excel'e COM ile (komut satırında küçük bir başlatıcı; betik ve
   yük stdin'den base64 gelir, çünkü komut satırı 32 767 karakterle sınırlı)
   bağlanır (`Marshal.GetActiveObject('Excel.Application')`; PowerShell 7'de bu API yok).
   Araçlar: `excel_context`, `excel_read`, `excel_write`, `excel_format` (sayı biçimi, yazı tipi,
   renk, hizalama, kenarlık, satır/sütun boyu), `excel_table` (Tablo Olarak Biçimlendir), `excel_view`
   (başlığı dondur, kılavuz çizgileri), `excel_chart` (veriye bağlı Excel grafiği), `excel_delete` / `excel_insert` (Excel'in kendi Sil/Ekle'si: satır, sütun
   ya da hücre bloğu; biçim, genişlik ve formüller birlikte kayar), `excel_add_sheet`,
   `excel_save_copy`. Aralıklar yalnız A1
   biçiminde kabul edilir; başka metin PowerShell'e gitmeden reddedilir. Excel'i hiçbir zaman kendisi başlatmaz; açık değilse hata döner.
2. **Yedek:** COM ile yazılan değişiklik Excel'in Geri Al yığınına girmez. Bu yüzden bir
   çalışma kitabı sunucu ömründe ilk kez değiştirilmeden önce (yazma, silme, ekleme) `SaveCopyAs` ile kopyası alınır:
   `Belgeler\Gemini Köprüsü\yedek\<ad>-<zaman>.<uzantı>`. Bu klasör köprünün tek yeni kalıcı
   durumudur; köprü onu okumaz, yalnız yazar. Sonuç yedek yolunu döndürür.
3. **Kayıt:** sunucu çalışma kitabını kendiliğinden kaydetmez; `excel_save_copy` yalnız
   kopya yazar (varsayılan klasör `Belgeler\Gemini Köprüsü`). Asıl dosyanın kaydı kullanıcıdadır.
4. `buildClaudeArgs` sunucuyu Chrome/computer ile aynı `--mcp-config`'te verir (yalnız
   Windows/WSL). Kapatma: `BRIDGE_EXCEL_MCP=off`.
5. Masaüstü uygulaması (DESKTOP-1) genel kısayolla ön plandaki Excel'in bağlamını (dosya,
   sayfa, seçim) alır ve yeni sohbete ekler; işi yukarıdaki araçlar yapar.

## Sonuçlar

- Excel açıkken köprü canlı tabloda okur/yazar; kullanıcı değişikliği anında görür.
- Excel hücre düzenleme modundayken COM çağrıları reddedilir; araç anlaşılır hata döner.
- Formüller İngilizce işlev adı ve virgül ayırıcıyla yazılır (`Range.Formula`).
- Word/PowerPoint/Outlook bağlamı aynı kalıpla sonraki dilimlerde eklenir; her biri bu
  ADR'ye ek ya da yeni ADR ister.

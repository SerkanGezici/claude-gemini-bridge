# ADR-0008: Masaüstü uygulamasında sohbet araç seçimi ve yalıtım

- Durum: Kabul (2026-12-08, Serkan: "evet yap")
- Bağlam: Uygulamanın sohbetleri kullanıcının kendi Claude Code kurulumunu (60 eklenti, hook'lar, CLAUDE.md,
  bellek) yüklüyordu: soğuk açılış +10 sn, mesaj başı +15 sn, kullanıcı kuralları ("iş bitince commit")
  uygulamada istenmeyen işlere yol açtı. Müşteri PC'sinde bu kurulum yok; davranış iki makinede farklıydı.

## Karar
- Uygulama köprüyü `--app` ile başlatır. Bu kipte Claude Code `--setting-sources project,local`,
  `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`, `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` ile açılır; denetçi yalnız Gemini.
- Sohbetin araçları uygulamanın Ayarlar → Araçlar seçimidir, `--app-tools=<liste>` ile geçer:
  `excel, office, chrome, computer, outlook, outlook-attach, outlook-draft, outlook-organize, outlook-delete,
  outlook-calendar, outlook-send, user-setup`. Outlook izinleri ayrı (Serkan: "okuma yazma silme taşıma ayrı
  belirtilsin"): `outlook` okuma; diğerleri ek kaydetme, taslak, işaretleme+taşıma, silme, takvime ekleme,
  gönderme. Kapalı izinlerin araçları `--disallowedTools` ile kapatılır. Varsayılan: excel, office, chrome,
  computer, outlook, outlook-attach, outlook-draft (taşıma, silme, takvim, gönderme kapalı).
  `user-setup` açıkken kullanıcının kurulumu eskisi gibi yüklenir.
- Kalıcı durum: seçim uygulamanın localStorage'ında (`gk.tools.v2`). Köprü durum tutmaz; her sohbet başlarken okunur.
- Outlook aracı `outlook-local` eklentisidir ve köprü paketiyle gelir: `assets/plugins/outlook-local`
  (`node tools/sync-outlook-plugin.mjs` ile outlook-local reposundan kopyalanır, elle düzenlenmez), `--plugin-dir`
  ile yüklenir. Paket kopyası yoksa kullanıcının Claude eklenti önbelleğindeki en yeni sürüm kullanılır.
  Kuruluma başka eklenti alınmaz (Serkan, 2026-12-08: yalnız outlook-local).

## Sonuçlar
- Masaüstü'nde soğuk "merhaba" 9 sn; Outlook sorusu uçtan uca 16 sn (canlı).
- outlook-local güncellenince köprüde sync betiği yeniden koşturulup commit'lenir.
- Terminalden köprü kullanımı değişmez (`--app` yok).

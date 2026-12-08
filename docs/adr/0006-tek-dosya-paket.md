# ADR-0006 — Köprü tek dosya paket olarak çalışır (`dist/bridge.mjs`)

- Durum: Kabul edildi (2026-11-30, Serkan: "Hepsini yap" — gecikme analizi önerisi 1)

## Bağlam

Köprü WSL'de `/mnt/c` üzerinden çalışıyor. Node yüzlerce küçük modül dosyasını (fastify, @google/genai…)
Windows diskinden 9P ile tek tek okuyor: `dist/index.js` ile açılış 7-14 sn sürdü. Bu, masaüstü
uygulamasında her yeni sohbetin ilk cevabını geciktiriyordu.

## Karar

1. `npm run build` = `tsc` + `node tools/bundle.mjs`. esbuild (`devDependencies`, sabit sürüm)
   `dist/index.js`'i bağımlılıklarıyla tek dosyaya, `dist/bridge.mjs`'e paketler.
2. `bin/claude-gemini.mjs` varsa `dist/bridge.mjs`'i, yoksa `dist/index.js`'i çalıştırır.
3. MCP sunucuları (`dist/*-mcp.js`) paketlenmez; az dosya yüklerler ve ayrı süreçtir.
4. Çıktı deterministiktir; CI'daki dist drift kontrolü aynen geçerlidir.

## Sonuçlar

- Açılış ölçüldü: `dist/index.js` 13,8 sn → `dist/bridge.mjs` 0,8 sn (bridge-only, ready satırına kadar).
- `dist/` ~3,5 MB büyür (paket commit'lidir).
- `PROJECT_ROOT` `import.meta.url`'den hesaplandığı için paket `dist/` altında kaldıkça yollar değişmez.

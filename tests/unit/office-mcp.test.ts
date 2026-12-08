// ADR-0004: office MCP çekirdeği — araç listesi, argüman doğrulama, betik çağrısı.
import { describe, it, expect } from 'vitest';
import { join } from 'path';
import { handle, IMAGE_TOOL, OFFICE_TOOLS, listTools, runOfficeTool, toolArgs } from '../../src/office.js';
import { IMAGE_TOOLS_PY, OFFICE_TOOLS_PY, visionModelPath } from '../../src/paths.js';
import { visionReady } from '../../src/docenv.js';

async function call(m: Record<string, unknown>): Promise<Record<string, unknown>> {
  let got: Record<string, unknown> = {};
  await handle(m as Parameters<typeof handle>[0], (r) => { got = r; });
  return got;
}

describe('office MCP', () => {
  it('tools/list belge araçlarını, fotoğraf araçları kuruluysa image_mask_edit\'i de verir', async () => {
    const r = await call({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const names = (r['result'] as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    expect(names).toEqual(['office_inspect', 'office_compare', ...(visionReady() ? ['image_mask_edit'] : [])]);
    expect(listTools(false).map((t) => t.name)).toEqual(['office_inspect', 'office_compare']);
    expect(listTools(true).map((t) => t.name)).toContain('image_mask_edit');
    expect(OFFICE_TOOLS[0]!.inputSchema.required).toEqual(['path']);
  });
  it('toolArgs: eksik argüman reddedilir, tam argüman betik komutuna çevrilir', () => {
    expect(toolArgs('office_inspect', {})).toBeNull();
    expect(toolArgs('office_compare', { original: 'a.xlsx' })).toBeNull();
    expect(toolArgs('office_inspect', { path: ' C:\\x.xlsx ' })).toEqual(['inspect', 'C:\\x.xlsx']);
    expect(toolArgs('office_compare', { original: 'a', edited: 'b' })).toEqual(['compare', 'a', 'b']);
    expect(toolArgs('bilinmeyen', { path: 'a' })).toBeNull();
  });
  it('image_mask_edit argümanları: bölge listede olmalı, strength 0..1 kırpılır (ADR-0007)', () => {
    expect(toolArgs('image_mask_edit', { path: 'a.png', region: 'hair' })).toBeNull();
    expect(toolArgs('image_mask_edit', { path: 'a.png', region: 'nose', color: 'blonde' })).toBeNull();
    expect(toolArgs('image_mask_edit', { path: 'a.png', region: 'hair', color: 'sarı' }))
      .toEqual(['recolor', visionModelPath(), 'a.png', 'hair', 'sarı', '', '1']);
    expect(toolArgs('image_mask_edit', { path: 'a.png', region: 'clothes', color: '#ff0000', output: 'b.png', strength: 3 }))
      .toEqual(['recolor', visionModelPath(), 'a.png', 'clothes', '#ff0000', 'b.png', '1']);
    expect(IMAGE_TOOL.inputSchema.required).toEqual(['path', 'region', 'color']);
    expect(IMAGE_TOOL.description).toContain('Read the output image');
  });
  it('image_tools.py doğrulaması modelden önce: bilinmeyen bölge, anlaşılmayan renk, olmayan dosya', async () => {
    const bad = await runOfficeTool(['recolor', 'm', 'x.png', 'nose', 'sarı'], 'python3', IMAGE_TOOLS_PY);
    expect(bad.ok).toBe(false); expect(bad.text).toContain('bilinmeyen bölge');
    const col = await runOfficeTool(['recolor', 'm', 'x.png', 'hair', 'gökkuşağı'], 'python3', IMAGE_TOOLS_PY);
    expect(col.ok).toBe(false); expect(col.text).toContain('renk anlaşılmadı');
    const nf = await runOfficeTool(['recolor', 'm', '/yok/x.png', 'hair', 'blonde'], 'python3', IMAGE_TOOLS_PY);
    expect(nf.ok).toBe(false); expect(nf.text).toContain('dosya yok');
  });
  it('image_tools.py: çıktı adı verilmezse ya da yalın adsa fotoğrafın yanına yazılır, orijinalin üzerine yazmaz', async () => {
    const { spawnSync } = await import('child_process');
    const code = 'import sys; sys.path.insert(0, sys.argv[1]); import image_tools as t; print(t.out_path("/a/b/x.png", "y.png")); print(t.out_path("/a/b/x.png", None)); print(t.host_path("C:\\\\U\\\\k.png"))';
    const r = spawnSync('python3', ['-c', code, join(IMAGE_TOOLS_PY, '..')], { encoding: 'utf8' });
    expect(r.stdout.trim().split('\n')).toEqual(['/a/b/y.png', '/a/b/x_duzenlendi.png', '/mnt/c/U/k.png']);
  });
  it('image_tools.py: çıktı orijinali ya da var olan dosyayı gösterse bile üzerine yazmaz; uzantısız ada kaynağın uzantısı eklenir', async () => {
    const { mkdtempSync, writeFileSync } = await import('fs');
    const { tmpdir } = await import('os');
    const { spawnSync } = await import('child_process');
    const d = mkdtempSync(join(tmpdir(), 'out-'));
    const src = join(d, 'x.png'); writeFileSync(src, 'a'); writeFileSync(join(d, 'y.png'), 'b');
    const code = 'import sys; sys.path.insert(0, sys.argv[1]); import image_tools as t; s = sys.argv[2]; print(t.out_path(s, "x.png")); print(t.out_path(s, s)); print(t.out_path(s, "y.png")); print(t.out_path(s, "sonuc"))';
    const r = spawnSync('python3', ['-c', code, join(IMAGE_TOOLS_PY, '..'), src], { encoding: 'utf8' });
    expect(r.stdout.trim().split('\n')).toEqual([join(d, 'x_2.png'), join(d, 'x_2.png'), join(d, 'y_2.png'), join(d, 'sonuc.png')]);
  });
  it('tools/call image_mask_edit: araçlar kurulu değilse kurulum yolunu söyler, kuruluysa image_tools.py çalışır', async () => {
    const calls: string[][] = [];
    const run = async (args: string[], _py?: string, script?: string): Promise<{ ok: boolean; text: string }> => { calls.push([script ?? '', ...args]); return { ok: true, text: 'SONUÇ: TAMAM' }; };
    const msg = { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'image_mask_edit', arguments: { path: 'a.png', region: 'hair', color: 'blonde' } } };
    let got: Record<string, unknown> = {};
    await handle(msg as Parameters<typeof handle>[0], (r) => { got = r; }, { vision: () => false, run });
    expect(JSON.stringify(got)).toContain('--setup-docs');
    expect(calls).toHaveLength(0);
    await handle(msg as Parameters<typeof handle>[0], (r) => { got = r; }, { vision: () => true, run });
    expect(calls[0]![0]).toBe(IMAGE_TOOLS_PY);
    await handle({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'office_inspect', arguments: { path: 'a.xlsx' } } } as Parameters<typeof handle>[0], () => {}, { vision: () => true, run });
    expect(calls[1]![0]).toBe(OFFICE_TOOLS_PY);
  });
  it.runIf(visionReady())('kurulu fotoğraf araçları: kişisiz görselde maske boş → okunur hata (model ve mediapipe yüklenir)', async () => {
    const { mkdtempSync } = await import('fs');
    const { tmpdir } = await import('os');
    const { spawnSync } = await import('child_process');
    const { docenvPython } = await import('../../src/paths.js');
    const f = join(mkdtempSync(join(tmpdir(), 'img-')), 'bos.png');
    spawnSync(docenvPython(), ['-I', '-c', 'import sys; from PIL import Image; Image.new("RGB", (64, 64), (200, 200, 200)).save(sys.argv[1])', f]);
    const r = await runOfficeTool(['recolor', visionModelPath(), f, 'hair', 'blonde'], docenvPython(), IMAGE_TOOLS_PY);
    expect(r.ok).toBe(false);
    expect(r.text).toContain('bulunamadı');
  });
  it('tools/call eksik argümanda isError döner, betik çağrılmaz', async () => {
    const r = await call({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'office_inspect', arguments: {} } });
    expect((r['result'] as { isError: boolean }).isError).toBe(true);
  });
  it('docenv yoksa kurulum yolunu söyler', async () => {
    const r = await runOfficeTool(['inspect', 'x.xlsx'], '/yok/python');
    expect(r.ok).toBe(false);
    expect(r.text).toContain('--setup-docs');
  });
  it('betik gerçek Python ile çalışır: olmayan dosya → okunur hata', async () => {
    const r = await runOfficeTool(['inspect', '/yok/dosya.xlsx'], 'python3', OFFICE_TOOLS_PY);
    expect(r.ok).toBe(false);
    expect(r.text).toContain('dosya yok');
  });
});

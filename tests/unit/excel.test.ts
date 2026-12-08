import { describe, it, expect } from 'vitest';
import { toolOp, handle, EXCEL_TOOLS, EXCEL_PS, psArgs } from '../../src/excel.js';
import { sanitizeSchema } from '../../src/tool-mapper.js';

type Out = Record<string, unknown>;
const call = (name: string, args: Record<string, unknown>, run: Parameters<typeof handle>[2]) =>
  new Promise<Out>((res) => void handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, (m) => res(m), run));

describe('excel MCP (ADR-0005)', () => {
  it('toolOp: zorunlu argümanlar ve hücre sınırı', () => {
    expect(toolOp('excel_read', {})).toBeNull();
    expect(toolOp('excel_write', { range: 'A1', values: [] })).toBeNull();
    expect(toolOp('excel_write', { range: 'A1', values: ['x'] })).toBeNull();
    expect(toolOp('excel_write', { range: 'A1', values: Array.from({ length: 5001 }, () => ['1']) })).toBeNull();
    expect(toolOp('excel_add_sheet', { name: ' ' })).toBeNull();
    expect(toolOp('bilinmeyen', {})).toBeNull();
    const w = toolOp('excel_write', { range: 'D1', values: [[1, null, '=SUM(A1:A2)']] });
    expect(w).toMatchObject({ op: 'write', values: [['1', '', '=SUM(A1:A2)']] });
    expect(toolOp('excel_context', {})).toMatchObject({ op: 'context' });
  });

  it('yedek: kitap başına yalnız ilk yazışta istenir (tam adla)', async () => {
    const jobs: Out[] = [];
    const run = async (job: Out) => { jobs.push({ ...job }); return { ok: true, text: JSON.stringify({ full_name: 'C:\\x\\Fiyat.xlsx' }) }; };
    await call('excel_write', { range: 'A1', values: [['1']] }, run);
    await call('excel_write', { range: 'A2', values: [['2']] }, run);
    expect(jobs[0]!['backedUp']).toEqual([]);
    expect(jobs[1]!['backedUp']).toEqual(['C:\\x\\Fiyat.xlsx']);
  });

  it('hata sonucu isError döner; eksik argüman PowerShell çağırmaz', async () => {
    let n = 0;
    const run = async () => { n++; return { ok: false, text: 'Excel acik degil' }; };
    const r = await call('excel_read', { range: 'A1' }, run);
    expect((r['result'] as Out)['isError']).toBe(true);
    await call('excel_read', {}, run);
    expect(n).toBe(1);
  });

  it('şemalar Gemini için geçerli: dizi alanları items taşır, tip dizisi yok', () => {
    for (const t of EXCEL_TOOLS) {
      const s = JSON.stringify(sanitizeSchema(t.inputSchema as Record<string, unknown>));
      expect(s).not.toContain('anyOf');
    }
    const w = sanitizeSchema(EXCEL_TOOLS.find((t) => t.name === 'excel_write')!.inputSchema as Record<string, unknown>);
    expect(w.properties!['values']).toMatchObject({ type: 'ARRAY', items: { type: 'ARRAY', items: { type: 'STRING' } } });
  });

  it('PowerShell betiği Excel başlatmaz, yalnız çalışanı bulur', () => {
    expect(EXCEL_PS).toContain("GetActiveObject('Excel.Application')");
    expect(EXCEL_PS).not.toMatch(/New-Object\s+-ComObject\s+Excel/i);
    expect(EXCEL_PS).not.toMatch(/\$wb\.Save\(\)/);
  });
  it('toolOp: aralık A1 biçiminde olmalı; tablo ve görünüm araçları eşlenir', () => {
    expect(toolOp('excel_format', { range: 'A1:D1\n\n4', bold: true })).toBeNull();
    expect(toolOp('excel_format', { range: 'Sayfa1!A1', bold: true })).toBeNull();
    expect(toolOp('excel_format', { range: 'A1:F1', copy_format_from: 'x y' })).toBeNull();
    for (const r of ['A1', 'a1:f5', '$A$1:$F$5', 'A:D', '1:3']) expect(toolOp('excel_format', { range: r, bold: true })).not.toBeNull();
    expect(toolOp('excel_table', { range: 'A1:F4' })?.['op']).toBe('table');
    expect(toolOp('excel_table', {})).toBeNull();
    expect(toolOp('excel_view', { freeze: 'none' })?.['op']).toBe('view');
    expect(toolOp('excel_view', { freeze: 'A2' })?.['op']).toBe('view');
    expect(toolOp('excel_view', { freeze: 'üst satır' })).toBeNull();
  });
  it('excel_chart: kaynak A1 parçaları (virgüllü olabilir), silme yalnız adla', () => {
    expect(toolOp('excel_chart', { source: 'A1:A4,C1:C4', type: 'pie' })?.['op']).toBe('chart');
    expect(toolOp('excel_chart', { source: 'A1:B4', position: 'H2' })?.['op']).toBe('chart');
    expect(toolOp('excel_chart', {})).toBeNull();
    expect(toolOp('excel_chart', { source: 'A1:B4; DROP' })).toBeNull();
    expect(toolOp('excel_chart', { source: 'A1:B4', position: 'sağ alt' })).toBeNull();
    expect(toolOp('excel_chart', { delete: true })).toBeNull();
    expect(toolOp('excel_chart', { delete: true, name: 'Pay' })?.['op']).toBe('chart');
  });

  it('excel_delete / excel_insert: A1 aralık, yön yalnız izinli değerler (EXCEL-DEL-1)', () => {
    expect(toolOp('excel_delete', { range: 'B:B' })?.['op']).toBe('delete');
    expect(toolOp('excel_delete', { range: '5:7' })?.['op']).toBe('delete');
    expect(toolOp('excel_delete', { range: 'C3:C9', shift: 'up' })?.['op']).toBe('delete');
    expect(toolOp('excel_delete', { range: 'B:B', shift: 'right' })).toBeNull();
    expect(toolOp('excel_delete', { range: 'Dağıtıcı' })).toBeNull();
    expect(toolOp('excel_delete', {})).toBeNull();
    expect(toolOp('excel_insert', { range: 'C:C' })?.['op']).toBe('insert');
    expect(toolOp('excel_insert', { range: 'B2:B6', shift: 'down' })?.['op']).toBe('insert');
    expect(toolOp('excel_insert', { range: 'B2:B6', shift: 'up' })).toBeNull();
    expect(EXCEL_PS).toContain('$r.Delete(');
    expect(toolOp('excel_format', { range: 'D1:E29', clear_format: true })?.['op']).toBe('format');
    expect(EXCEL_PS).toContain('$r.ClearFormats()');
    expect(EXCEL_PS).toContain('$r.Insert(');
  });
  it('silme ve ekleme de yazma gibi ilk değişiklikten önce yedek alır', async () => {
    const jobs: Record<string, unknown>[] = [];
    const run = async (j: Record<string, unknown>) => { jobs.push(j); return { ok: true, text: JSON.stringify({ full_name: 'C:\\x\\Liste.xlsx' }) }; };
    await call('excel_delete', { range: 'B:B' }, run);
    await call('excel_insert', { range: '2:2' }, run);
    expect(jobs[0]!['backedUp']).not.toContain('C:\\x\\Liste.xlsx');
    expect(jobs[1]!['backedUp']).toContain('C:\\x\\Liste.xlsx');
  });

  it('betik dosya olarak çalışır, kodlanmış komut yok (antivirüs davranış analizi)', () => {
    for (const warm of [false, true]) {
      const args = psArgs(warm);
      expect(args).not.toContain('-EncodedCommand');
      expect(args[args.indexOf('-File') + 1]).toMatch(/excel\.ps1$/);
      expect(args.includes('-Warm')).toBe(warm);
    }
    expect(EXCEL_PS).not.toMatch(/scriptblock\]::Create|EncodedCommand|Invoke-Expression/i);
    expect(EXCEL_PS).toContain('$xl.Union(');
    expect(EXCEL_PS).toContain('@@EXCEL-END@@');
    expect([...EXCEL_PS].every((c) => c.charCodeAt(0) < 128)).toBe(true);
  });

  it('iş parametresi iş nesnesiyle aynı adı taşımaz (PowerShell değişken adı büyük/küçük harf ayırmaz)', () => {
    // [string]$A + "$a = ... | ConvertFrom-Json" turned the job back into text: every op returned only the workbook.
    const m = EXCEL_PS.match(/function Invoke-ExcelJob\(\[string\]\$(\w+)\)/);
    expect(m).not.toBeNull();
    const assigned = [...EXCEL_PS.matchAll(/\$(\w+)\s*=(?!=)/g)].map((x) => x[1].toLowerCase());
    expect(assigned).not.toContain(m![1].toLowerCase());
    expect(EXCEL_PS).toMatch(/\$a = \[Text\.Encoding\]::UTF8\.GetString\(\[Convert\]::FromBase64String\(\$Job\)\) \| ConvertFrom-Json/);
  });
});

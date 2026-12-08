// QUADRO-2: the desktop app's helper (bin/quadro-helper.mjs) replaces the WSL bash/python helpers on Windows.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const HELPER = join(__dirname, '..', '..', 'bin', 'quadro-helper.mjs');
let home = '';
const run = (args: string[]) => execFileSync(process.execPath, [HELPER, ...args], { env: { ...process.env, GK_PROJECTS: home }, encoding: 'utf8' });
const line = (o: unknown) => JSON.stringify(o);

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'qh-'));
  const proj = join(home, 'C--Users-ali-Masa-st-');
  mkdirSync(proj);
  const bridge = [
    line({ type: 'user', message: { content: '<command-name>x</command-name>' } }),
    line({ type: 'user', message: { content: [{ type: 'text', text: 'Satış   tablosunu\nözetle' }] } }),
    line({ type: 'assistant', message: { id: 'msg_bridge_1', content: [{ type: 'text', text: 'Tamam' }, { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.xlsx' } }] } }),
    line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'sonuç' }] }] } }),
    line({ type: 'attachment', attachment: { snapshot: { additionalWorkingDirectories: [{ path: 'D:\\Veri' }] } } }),
  ].join('\n') + '\n';
  writeFileSync(join(proj, '11111111-1111-1111-1111-111111111111.jsonl'), bridge);
  const real = [line({ type: 'user', message: { content: 'gerçek claude' } }), line({ type: 'assistant', message: { id: 'msg_01abc', content: [] } })].join('\n');
  writeFileSync(join(proj, '22222222-2222-2222-2222-222222222222.jsonl'), real);
  const ctx = [line({ type: 'user', message: { content: [{ type: 'text', text: '[Etkin Excel] kitap: satis.xlsx · sayfa: Satis\n\nToplamı yaz\n\n[Hızlı kutu: cevabı en çok 3 kısa cümleyle, başlıksız yaz.]' }] } }), line({ type: 'assistant', message: { id: 'msg_bridge_2', content: [] } })].join('\n');
  writeFileSync(join(proj, '33333333-3333-3333-3333-333333333333.jsonl'), ctx);
  utimesSync(join(proj, '22222222-2222-2222-2222-222222222222.jsonl'), new Date(), new Date());
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

describe('quadro-helper (QUADRO-2)', () => {
  it('history: lists only bridge chats of the folder, keyed and titled like the app expects', () => {
    const want = Buffer.from(JSON.stringify([{ key: '/mnt/c/Users/ali/Masaüstü', dir: 'C:\\Users\\ali\\Masaüstü' }])).toString('base64');
    const rows = run(['history', want]).split('\n').filter((l) => l.startsWith('@@S ')).map((l) => JSON.parse(l.slice(4)));
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id.startsWith('3'))?.title).toBe('Toplamı yaz');
    expect(rows.find((r) => r.id.startsWith('1'))).toMatchObject({ key: '/mnt/c/Users/ali/Masaüstü', id: '11111111-1111-1111-1111-111111111111', title: 'Satış tablosunu özetle' });
  });

  it('transcript: events in order, tool results as text, extra folders last', () => {
    const lines = run(['transcript', join(home, 'C--Users-ali-Masa-st-', '11111111-1111-1111-1111-111111111111.jsonl')]).trim().split('\n');
    const ev = lines.filter((l) => l.startsWith('@@J ')).map((l) => JSON.parse(l.slice(4)));
    expect(ev.map((e) => e.type)).toEqual(['user', 'assistant', 'user']);
    expect(ev[2].message.content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 't1', content: 'sonuç' });
    expect(lines.at(-1)).toBe('@@D ["D:\\\\Veri"]');
  });

  it('checkdir: real folder only; status: log tail after the port list', () => {
    expect(run(['checkdir', home])).toMatch(/^@@DIR=/);
    expect(run(['checkdir', join(home, 'yok')])).toBe('');
    const log = join(home, 'b.log');
    writeFileSync(log, 'a\nb\nc\n');
    const out = run(['status', log, '2']);
    expect(out.split('@@LOG\n')[1]).toBe('b\nc\n');
  });
});

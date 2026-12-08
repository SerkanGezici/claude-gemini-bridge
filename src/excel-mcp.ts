// ADR-0005: `excel` MCP sunucusu (stdio, satır başına bir JSON-RPC mesajı).
// stdout YALNIZ protokol içindir — console stderr'e yönlendirilir, çekirdek ondan sonra yüklenir.
import { createInterface } from 'readline';

for (const k of ['log', 'info', 'warn', 'debug'] as const) console[k] = (...a: unknown[]) => console.error(...a);

const { handle, send, startWarmExcel, stopWarmExcel } = await import('./excel.js');
// EXCEL-WARM-1: the first call must not pay for starting PowerShell either (the server is only
// configured on Windows/WSL, see claude-args.ts).
startWarmExcel();
type Msg = Parameters<typeof handle>[0];

createInterface({ input: process.stdin }).on('close', () => { stopWarmExcel(); process.exit(0); }).on('line', (line) => {
  if (!line.trim()) return;
  let m: Msg;
  try { m = JSON.parse(line.replace(/^﻿/, '')) as Msg; } catch { return send({ id: null, error: { code: -32700, message: 'Parse error' } }); }
  void handle(m);
});

#!/usr/bin/env node
// QUADRO-2: helper for the desktop app, so the app needs no WSL, bash or python on Windows.
// Each command prints tagged lines (@@X ...) that the app parses; it never writes anything.
//   detect                         -> @@ROOT=, @@VERSION=, @@HOME=
//   history <base64 json [{key, dir}]> -> @@S {key, id, file, title, mtime} for each bridge chat (newest 25 per folder)
//   transcript <file.jsonl>        -> @@J {event} lines, then @@D [extra folders]
//   status <log file> <lines>      -> PORT n for each running bridge, then @@LOG and the log tail
//   checkdir <dir>                 -> @@DIR=<real path> when it is a folder
import { createReadStream, existsSync, openSync, readSync, closeSync, readdirSync, readFileSync, realpathSync, statSync, fstatSync } from 'fs';
import { createInterface } from 'readline';
import { homedir } from 'os';
import { basename, dirname, join } from 'path';
import { fileURLToPath } from 'url';
import http from 'http';

const out = (s) => process.stdout.write(s + '\n');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const projectsHome = () => process.env.GK_PROJECTS || join(homedir(), '.claude', 'projects');

/** Claude Code's folder name for a project: every character that is not an ASCII letter or digit becomes "-". */
export const encodeProject = (dir) => [...dir].map((c) => (/^[A-Za-z0-9]$/.test(c) ? c : '-')).join('').toLowerCase();

async function eachLine(file, fn) {
  const rl = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  let i = 0;
  for await (const L of rl) { if (fn(L, i++) === false) { rl.close(); break; } }
}

const userText = (o) => {
  let c = (o.message || {}).content;
  if (Array.isArray(c)) c = c.filter((b) => b && typeof b === 'object' && b.type === 'text').map((b) => b.text || '').join(' ');
  return typeof c === 'string' ? c.trim() : '';
};

async function history(arg) {
  const want = JSON.parse(Buffer.from(arg, 'base64').toString('utf8'));
  const home = projectsHome();
  let dirs = [];
  try { dirs = readdirSync(home); } catch { /* no chats yet */ }
  for (const { key, dir } of want) {
    const enc = encodeProject(dir);
    const files = [];
    for (const d of dirs) {
      if (d.toLowerCase() !== enc) continue;
      try { for (const f of readdirSync(join(home, d))) if (f.endsWith('.jsonl')) files.push(join(home, d, f)); } catch { /* skip */ }
    }
    const withTime = files.map((f) => { try { return { f, m: statSync(f).mtimeMs / 1000 }; } catch { return null; } }).filter(Boolean);
    withTime.sort((a, b) => b.m - a.m);
    let shown = 0;
    for (const { f, m } of withTime) {
      if (shown >= 25) break;
      // Only chats that ran through the bridge: its replies carry message ids "msg_bridge_…". The first reply decides.
      let title = '', bridge = null;
      try {
        await eachLine(f, (L, i) => {
          if (i > 3000 || (title && bridge !== null)) return false;
          if (bridge === null && L.includes('"type":"assistant"')) {
            if (L.includes('"id":"msg_bridge_')) bridge = true;
            else if (L.includes('"id":"msg_')) { bridge = false; return false; }
          }
          if (title || !L.includes('"type":"user"')) return true;
          let o; try { o = JSON.parse(L); } catch { return true; }
          if (o.type !== 'user' || o.isSidechain || o.isCompactSummary) return true;
          // The app puts an "[Etkin Excel] …" line before the user's words and a quick-box note after: the title is the words.
          const t = userText(o).replace(/^\[Etkin (Excel|pencere)\][^\n]*\n+/, '').replace(/\s*\[Hızlı kutu:[^\]]*\]\s*$/, '').trim();
          if (!t || t.startsWith('<') || t.startsWith('This session is being continued')) return true;
          title = t.split(/\s+/).join(' ').slice(0, 100);
          return true;
        });
      } catch { /* unreadable */ }
      if (title && bridge) { shown++; out('@@S ' + JSON.stringify({ key, id: basename(f).slice(0, -6), file: f, title, mtime: m })); }
    }
  }
}

function cut(v, n = 3000) {
  if (typeof v === 'string') return v.length <= n ? v : v.slice(0, n) + ' …';
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => cut(x, 600));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cut(x, 600)]));
  return v;
}

async function transcript(file) {
  const outEv = [];
  let dirs = [];
  await eachLine(file, (L) => {
    if (L.includes('"additionalWorkingDirectories"')) {
      try {
        const ad = ((JSON.parse(L).attachment || {}).snapshot || {}).additionalWorkingDirectories;
        if (Array.isArray(ad)) dirs = ad.map((d) => (typeof d === 'string' ? d : (d || {}).path || ''));
      } catch { /* skip */ }
    }
    if (!L.includes('"type":"user"') && !L.includes('"type":"assistant"')) return;
    let o; try { o = JSON.parse(L); } catch { return; }
    const t = o.type;
    if ((t !== 'user' && t !== 'assistant') || o.isSidechain) return;
    if (o.isCompactSummary) { outEv.push({ type: 'system', subtype: 'compact_boundary' }); return; }
    let c = (o.message || {}).content;
    if (typeof c === 'string') c = [{ type: 'text', text: c }];
    if (!Array.isArray(c)) return;
    const keep = [];
    for (const b of c) {
      if (!b || typeof b !== 'object') continue;
      if (b.type === 'text') {
        const tx = b.text || '';
        if (t === 'user' && (tx.trimStart().startsWith('<') || tx.startsWith('This session is being continued'))) continue;
        if (tx.trim()) keep.push({ type: 'text', text: tx });
      } else if (b.type === 'tool_use') keep.push({ type: 'tool_use', id: b.id, name: b.name, input: cut(b.input) });
      else if (b.type === 'tool_result') {
        let rc = b.content;
        if (Array.isArray(rc)) rc = rc.filter((x) => x && x.type === 'text').map((x) => x.text || '').join('\n');
        keep.push({ type: 'tool_result', tool_use_id: b.tool_use_id, content: cut(String(rc || '')), is_error: !!b.is_error });
      }
    }
    if (keep.length) outEv.push({ type: t, message: { content: keep } });
  });
  for (const e of outEv.slice(-600)) out('@@J ' + JSON.stringify(e));
  out('@@D ' + JSON.stringify(dirs.filter(Boolean)));
}

const health = (port) => new Promise((resolve) => {
  const req = http.get({ host: '127.0.0.1', port, path: '/health', timeout: 800 }, (res) => {
    let body = '';
    res.on('data', (c) => { body += c; if (body.length > 4096) req.destroy(); });
    res.on('end', () => resolve(body.includes('claude-gemini')));
  });
  req.on('error', () => resolve(false));
  req.on('timeout', () => { req.destroy(); resolve(false); });
});

/** Last `n` lines of a file, reading at most the last 512 KB. */
export function tail(file, n) {
  let fd;
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size, len = Math.min(size, 512 * 1024);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').split(/\r?\n/);
    if (len < size) lines.shift(); // first line is cut
    if (lines.at(-1) === '') lines.pop();
    return lines.slice(-n);
  } catch { return []; } finally { if (fd !== undefined) closeSync(fd); }
}

async function status(log, n) {
  const ports = [];
  for (let p = 8000; p < 8100; p += 20) {
    const batch = Array.from({ length: 20 }, (_, k) => p + k);
    const ok = await Promise.all(batch.map(health));
    batch.forEach((q, k) => { if (ok[k]) ports.push(q); });
  }
  out('@@PORTS');
  for (const p of ports) out('PORT ' + p);
  out('@@LOG');
  for (const L of tail(log, Math.max(1, Math.min(2000, Number(n) || 120)))) out(L);
}

function detect() {
  let version = '';
  try { version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version || ''; } catch { /* unknown */ }
  out('@@ROOT=' + root);
  out('@@VERSION=' + version);
  out('@@HOME=' + homedir());
}

function checkdir(dir) {
  try { const r = realpathSync.native(dir); if (statSync(r).isDirectory()) out('@@DIR=' + r); } catch { /* not a folder */ }
}

const [cmd, ...args] = process.argv.slice(2);
const run = { detect, history: () => history(args[0] || 'W10='), transcript: () => transcript(args[0]), status: () => status(args[0], args[1]), checkdir: () => checkdir(args[0]) }[cmd];
if (run && (cmd !== 'transcript' || (args[0] && existsSync(args[0])))) await run();
else if (!run) { process.stderr.write(`usage: quadro-helper detect|history|transcript|status|checkdir\n`); process.exitCode = 2; }

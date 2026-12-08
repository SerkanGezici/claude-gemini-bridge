// ADR-0004: `office` MCP sunucusunun çekirdeği (araç tanımları + JSON-RPC işleyici).
// İki belirleyici araç: office_inspect (yapı raporu) ve office_compare (orijinal ↔ yeni
// değer + biçim farkı). İş `assets/office_tools.py`'de, docenv Python'u ile koşar.
// Bağımlılıksız (MCP SDK yok). Giriş noktası: office-mcp.ts (stdio döngüsü).
import { spawn } from 'child_process';
import { IMAGE_TOOLS_PY, OFFICE_TOOLS_PY, docenvPython, visionModelPath } from './paths.js';
import { visionReady } from './docenv.js';

const TOOL_TIMEOUT_MS = 120_000;
const MAX_OUTPUT = 60_000;

export const OFFICE_TOOLS = [
  {
    name: 'office_inspect',
    description:
      'Deterministic structure report of an existing Excel (.xlsx), Word (.docx), PowerPoint (.pptx), PDF or image file, ' +
      'BEFORE editing it: every sheet row classified (repeated block header rows, section titles, rows without values), ' +
      'number formats such as currency, bold/fill, column widths, merged cells, formulas; Word styles/runs/tables/header-footer; ' +
      'PDF pages, text layer, fonts; image size and EXIF. Lines starting with DİKKAT are constraints your edit must respect.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'File path (absolute, relative to the working directory, or C:\\...).' } },
      required: ['path'],
    },
  },
  {
    name: 'office_compare',
    description:
      'Compare the original file with your edited copy AFTER saving: values moved/removed, number format, bold, fill and ' +
      'style losses, block headers the change missed, page/text-layer/EXIF losses, Excel files that will open with a repair ' +
      'prompt. The SONUÇ line counts problems; fix every SORUN line and compare again before reporting.',
    inputSchema: {
      type: 'object',
      properties: {
        original: { type: 'string', description: 'Original (unchanged) file path.' },
        edited: { type: 'string', description: 'Edited output file path.' },
      },
      required: ['original', 'edited'],
    },
  },
];

// ADR-0007: region photo edit with a local segmentation model; listed only when the vision tools are installed.
export const IMAGE_REGIONS = ['hair', 'skin', 'face', 'clothes', 'background'];
export const IMAGE_TOOL = {
  name: 'image_mask_edit',
  description:
    'Recolor one region of a PHOTO OF PEOPLE, found by a local segmentation model: hair, skin, face, clothes or background ' +
    '(e.g. "make the hair blonde", "make the shirt red", "make the background white"). Light and texture are kept; only that ' +
    'region changes. Writes a NEW file next to the original (<name>_duzenlendi.<ext>) unless output is given; the original is ' +
    'never changed. Never recolor regions yourself with pixel colour thresholds: they hit eyes, brows, lips and background too. ' +
    'After it returns, Read the output image and check it yourself before answering. It cannot add/remove objects, change ' +
    'shapes or generate images: say so plainly when asked for that.',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Photo path (absolute, relative to the working directory, or C:\\...).' },
      region: { type: 'string', enum: IMAGE_REGIONS, description: 'Region to recolor.' },
      color: { type: 'string', description: 'Target colour: #RRGGBB, or blonde, platinum, red, auburn, brown, black, gray, white, blue, green, pink, purple, orange.' },
      output: { type: 'string', description: 'Optional output path.' },
      strength: { type: 'number', description: 'Optional 0..1 (default 1): how far the region moves to the colour.' },
    },
    required: ['path', 'region', 'color'],
  },
};

export function listTools(vision = visionReady()): Array<typeof OFFICE_TOOLS[number] | typeof IMAGE_TOOL> {
  return vision ? [...OFFICE_TOOLS, IMAGE_TOOL] : [...OFFICE_TOOLS];
}

export function toolArgs(name: string, a: Record<string, unknown>): string[] | null {
  const s = (k: string): string | null => (typeof a[k] === 'string' && (a[k] as string).trim() ? (a[k] as string).trim() : null);
  if (name === 'office_inspect') {
    const p = s('path');
    return p ? ['inspect', p] : null;
  }
  if (name === 'office_compare') {
    const o = s('original');
    const e = s('edited');
    return o && e ? ['compare', o, e] : null;
  }
  if (name === 'image_mask_edit') {
    const p = s('path');
    const r = s('region');
    const c = s('color');
    if (!p || !r || !IMAGE_REGIONS.includes(r) || !c) return null;
    const st = typeof a['strength'] === 'number' && Number.isFinite(a['strength']) ? String(Math.max(0, Math.min(1, a['strength']))) : '1';
    return ['recolor', visionModelPath(), p, r, c, s('output') ?? '', st];
  }
  return null;
}

export function runOfficeTool(args: string[], python = docenvPython(), script = OFFICE_TOOLS_PY): Promise<{ ok: boolean; text: string }> {
  return new Promise((resolve) => {
    const p = spawn(python, ['-I', script, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    const timer = setTimeout(() => p.kill('SIGKILL'), TOOL_TIMEOUT_MS);
    // Parçalar sonda tek seferde UTF-8 çözülür (çok baytlı Türkçe karakter parça sınırında bölünmesin).
    p.stdout.on('data', (d: Buffer) => { out.push(d); });
    p.stderr.on('data', (d: Buffer) => { err.push(d); });
    p.on('error', (e) => {
      clearTimeout(timer);
      resolve({ ok: false, text: `office araçları çalışmadı (${e.message}). Kurulum: claude-gemini --setup-docs` });
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      const o = Buffer.concat(out).toString('utf8').trim();
      const e = Buffer.concat(err).toString('utf8').trim();
      let text = o || e.split('\n').slice(-5).join('\n') || `çıkış kodu ${code}`;
      if (text.length > MAX_OUTPUT) text = `${text.slice(0, MAX_OUTPUT)}\n…[${text.length - MAX_OUTPUT} karakter kırpıldı]`;
      resolve({ ok: code === 0, text });
    });
  });
}

export type Msg = { jsonrpc: '2.0'; id?: number | string; method?: string; params?: Record<string, unknown> };

export function send(m: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
}

type Deps = { vision: () => boolean; run: typeof runOfficeTool };
const DEFAULT_DEPS: Deps = { vision: visionReady, run: runOfficeTool };

export async function handle(m: Msg, out: (m: Record<string, unknown>) => void = send, deps: Deps = DEFAULT_DEPS): Promise<void> {
  if (m.id === undefined) return;
  switch (m.method) {
    case 'initialize':
      return out({ id: m.id, result: {
        protocolVersion: (m.params?.['protocolVersion'] as string) ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'office', version: '1.0.0' },
      } });
    case 'ping':
      return out({ id: m.id, result: {} });
    case 'tools/list':
      return out({ id: m.id, result: { tools: listTools(deps.vision()) } });
    case 'tools/call': {
      const name = String(m.params?.['name'] ?? '');
      const args = toolArgs(name, (m.params?.['arguments'] ?? {}) as Record<string, unknown>);
      if (!args) {
        return out({ id: m.id, result: { isError: true, content: [{ type: 'text', text: `${name}: eksik ya da bilinmeyen argüman` }] } });
      }
      if (name === 'image_mask_edit' && !deps.vision()) {
        return out({ id: m.id, result: { isError: true, content: [{ type: 'text', text: 'Fotoğraf araçları kurulu değil. Kurulum: claude-gemini --setup-docs' }] } });
      }
      const r = await deps.run(args, docenvPython(), name === 'image_mask_edit' ? IMAGE_TOOLS_PY : OFFICE_TOOLS_PY);
      return out({ id: m.id, result: { isError: !r.ok, content: [{ type: 'text', text: r.text }] } });
    }
    default:
      return out({ id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } });
  }
}

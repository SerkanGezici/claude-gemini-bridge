// ADR-0005: açık Excel'de canlı çalışma. Her çağrı Windows PowerShell 5.1'de COM ile çalışan
// Excel'e bağlanır (GetActiveObject PowerShell 7'de yok). Excel'i asla kendisi başlatmaz.
import { execFile, execFileSync, spawn } from 'child_process';
import { readFileSync } from 'fs';
import { EXCEL_PS1 } from './paths.js';
const PS_TIMEOUT_MS = 60_000;
const MAX_CELLS = 5000;
const BACKUP_FOLDER = 'Gemini Köprüsü';
const target = {
    workbook: { type: 'string', description: 'Çalışma kitabı adı (ör. "Fiyat.xlsx"); boşsa etkin kitap.' },
    sheet: { type: 'string', description: 'Sayfa adı; boşsa etkin sayfa.' },
};
export const EXCEL_TOOLS = [
    {
        name: 'excel_context',
        description: 'Açık Excel\'in durumu: etkin kitap (tam yol, kaydedilmemiş mi), sayfalar ve dolu alanları, etkin sayfa, ' +
            'seçili hücreler ve değerleri, etkin sayfanın ilk satırları. Excel\'de iş yapmadan önce ilk bunu çağır.',
        inputSchema: { type: 'object', properties: { ...target } },
    },
    {
        name: 'excel_read',
        description: 'Bir aralığın değerlerini okur (satır dizisi). formulas=true formülleri, as_text=true ekranda görünen ' +
            `biçimli metni verir. En çok ${MAX_CELLS} hücre.`,
        inputSchema: { type: 'object', required: ['range'], properties: {
                range: { type: 'string', description: 'A1 biçimi, ör. "A1:D20" ya da "B:B".' },
                formulas: { type: 'boolean' }, as_text: { type: 'boolean' }, ...target,
            } },
    },
    {
        name: 'excel_write',
        description: 'Açık kitaba değer ya da formül yazar; range sol üst hücredir, values satır dizisidir. Hücreye yazar gibi ' +
            'yorumlanır: "12.5" ya da "12,5" sayı, "30.11.2026" tarih, "%20" yüzde, "=SUM(A1:A3)" formül (İngilizce işlev adı, ' +
            'virgül ayırıcı). ' +
            'Kitaba ilk yazıştan önce otomatik yedek alınır (Geri Al çalışmaz); yedek yolu sonuçta döner.',
        inputSchema: { type: 'object', required: ['range', 'values'], properties: {
                range: { type: 'string', description: 'Sol üst hücre, ör. "E2".' },
                values: { type: 'array', items: { type: 'array', items: { type: 'string' } }, description: 'Satırlar; boş dize hücreyi temizler.' },
                ...target,
            } },
    },
    {
        name: 'excel_format',
        description: 'Aralığı biçimlendirir: sayı biçimi, kalın/italik, yazı tipi/boyutu, yazı ve dolgu rengi (#RRGGBB), yatay/dikey ' +
            'hizalama, girinti, kenarlık, satır yüksekliği, sütun genişliği, metni kaydır, içeriğe sığdır.',
        inputSchema: { type: 'object', required: ['range'], properties: {
                range: { type: 'string' },
                number_format: { type: 'string', description: 'İngilizce (yerelden bağımsız) Excel biçim kodu, ör. "#,##0.00 \\"₺\\"" ya da "dd.mm.yyyy"; Excel Türkçe gösterir.' },
                clear_format: { type: 'boolean', description: 'Önce aralığın bütün biçimini kaldırır (dolgu, kenarlık, sayı biçimi, yazı tipi); değerler kalır. Artık biçim temizliği bununla yapılır; beyaz dolgu "dolgu yok" değildir, kılavuz çizgilerini gizler.' },
                copy_format_from: { type: 'string', description: 'Biçimi buradan kopyala: aynı boyutta aralık hücre hücre eşlenir (E1:E5 → F1:F5), tek hücre hepsine uygulanır. "Diğerleriyle aynı biçim" için en güvenli yol.' },
                bold: { type: 'boolean' }, italic: { type: 'boolean' },
                font_color: { type: 'string' }, fill_color: { type: 'string', description: '#RRGGBB; "none" dolguyu kaldırır.' },
                align: { type: 'string', enum: ['left', 'center', 'right'] },
                wrap: { type: 'boolean' }, autofit: { type: 'boolean', description: 'Aralığın sütunlarını içeriğe sığdır.' },
                font_size: { type: 'number' }, font_name: { type: 'string', description: 'ör. "Calibri", "Segoe UI"' },
                valign: { type: 'string', enum: ['top', 'center', 'bottom'] }, indent: { type: 'number' },
                row_height: { type: 'number', description: 'punto, ör. 22' }, column_width: { type: 'number', description: 'karakter, ör. 14' },
                border: { type: 'string', enum: ['all', 'outline', 'inside', 'top', 'bottom', 'none'] },
                border_weight: { type: 'string', enum: ['thin', 'medium', 'thick'] }, border_color: { type: 'string', description: '#RRGGBB' },
                ...target,
            } },
    },
    {
        name: 'excel_table',
        description: 'Aralığı Excel tablosuna çevirir ("Tablo Olarak Biçimlendir"): hazır stil, bantlı satırlar, başlıkta süzgeç. ' +
            'Aralık başlık satırıyla başlar; toplam satırı varsa dahil etme. Elle verilmiş dolgu/yazı renkleri önce temizlenir.',
        inputSchema: { type: 'object', required: ['range'], properties: {
                range: { type: 'string', description: 'Başlık dahil veri aralığı, ör. "A1:F4".' },
                style: { type: 'string', description: 'ör. "TableStyleMedium2" (mavi), "TableStyleMedium9", "TableStyleLight9"; varsayılan TableStyleMedium2.' },
                banded_rows: { type: 'boolean' }, filter_buttons: { type: 'boolean' }, name: { type: 'string' },
                ...target,
            } },
    },
    {
        name: 'excel_view',
        description: 'Sayfa görünümü: başlık satırını/sütunu dondur (freeze: "A2" = 1. satır sabit, "B2" = 1. satır ve A sütunu, ' +
            '"none" kaldırır), kılavuz çizgilerini göster/gizle.',
        inputSchema: { type: 'object', properties: {
                freeze: { type: 'string' }, gridlines: { type: 'boolean' }, ...target,
            } },
    },
    {
        name: 'excel_chart',
        description: 'Sayfaya Excel grafiği ekler (veriye bağlı, veri değişince güncellenir). Kaynak başlık satırı/sütunuyla ' +
            'verilir; bitişik olmayan sütunlar virgülle ("A1:A4,D1:D4"). Aynı name ile çağrı o grafiği yeniden çizer; ' +
            'delete: true + name grafiği siler. Toplam satırını kaynağa katma.',
        inputSchema: { type: 'object', properties: {
                source: { type: 'string', description: 'ör. "A1:B4" ya da "A1:A4,D1:D4" (ilk satır seri adları, ilk sütun kategoriler)' },
                type: { type: 'string', enum: ['column', 'stacked_column', 'bar', 'line', 'line_markers', 'pie', 'doughnut', 'area', 'scatter'] },
                title: { type: 'string' },
                position: { type: 'string', description: 'Sol üst köşe hücresi, ör. "H2"; verilmezse verinin sağına konur.' },
                width: { type: 'number', description: 'punto, varsayılan 480' }, height: { type: 'number', description: 'punto, varsayılan 288' },
                series_in: { type: 'string', enum: ['columns', 'rows'], description: 'Seriler sütunlarda mı (varsayılan) satırlarda mı' },
                data_labels: { type: 'boolean' }, legend: { type: 'string', enum: ['bottom', 'right', 'top', 'left', 'none'] },
                name: { type: 'string', description: 'Grafiğin adı; sonradan düzenlemek/silmek için.' }, delete: { type: 'boolean' },
                ...target,
            } },
    },
    {
        name: 'excel_delete',
        description: 'Satır, sütun ya da hücre SİLER (Excel\'in kendi "Sil"i): sağdaki/alttaki veriler biçimleri, sütun ' +
            'genişlikleri ve formülleriyle birlikte kayar. Sütun silmek için "B:B" ya da "B:C", satır için "5:5" ver. Hücre bloğu ' +
            'verilirse shift ile yön seçilir. Sütun/satır kaldırmak için değerleri kaydırıp yeniden yazma; biçim yerinde kalır. ' +
            'Birden çok sayfada aynı işi her sayfa için ayrı çağır. Kitaba ilk değişiklikten önce otomatik yedek alınır.',
        inputSchema: { type: 'object', required: ['range'], properties: {
                range: { type: 'string', description: 'ör. "B:B" (B sütunu), "B:D", "5:7" (satırlar), "C3:C9" (hücre bloğu).' },
                shift: { type: 'string', enum: ['left', 'up'], description: 'Yalnız hücre bloğu için: sağdakiler sola mı (varsayılan), alttakiler yukarı mı kaysın.' },
                ...target,
            } },
    },
    {
        name: 'excel_insert',
        description: 'Boş satır, sütun ya da hücre EKLER (Excel\'in kendi "Ekle"si): var olanlar biçimleriyle sağa/aşağı kayar, ' +
            'yeni hücreler soldaki/üstteki biçimi alır. Sütun için "C:C" (C\'nin önüne 1 sütun), satır için "4:5" (2 satır). ' +
            'Ardından değerleri `excel_write` ile yaz. Kitaba ilk değişiklikten önce otomatik yedek alınır.',
        inputSchema: { type: 'object', required: ['range'], properties: {
                range: { type: 'string', description: 'ör. "C:C", "4:5", "B2:B6".' },
                shift: { type: 'string', enum: ['right', 'down'], description: 'Yalnız hücre bloğu için: var olanlar sağa mı (varsayılan), aşağı mı kaysın.' },
                ...target,
            } },
    },
    {
        name: 'excel_add_sheet',
        description: 'Etkin kitaba yeni sayfa ekler (sona).',
        inputSchema: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, workbook: target.workbook } },
    },
    {
        name: 'excel_save_copy',
        description: 'Kitabın kopyasını kaydeder (asıl dosyaya dokunmaz). path yoksa Belgeler\\Gemini Köprüsü klasörüne.',
        inputSchema: { type: 'object', properties: {
                file_name: { type: 'string', description: 'ör. "Fiyat-duzenlenmis.xlsx"' },
                path: { type: 'string', description: 'Tam Windows yolu (isteğe bağlı).' },
                workbook: target.workbook,
            } },
    },
];
const OPS = {
    excel_context: 'context', excel_read: 'read', excel_write: 'write',
    excel_format: 'format', excel_delete: 'delete', excel_insert: 'insert', excel_add_sheet: 'add_sheet', excel_save_copy: 'save_copy', excel_table: 'table', excel_view: 'view', excel_chart: 'chart',
};
/** Araç argümanlarını PowerShell'e gidecek işe çevirir; eksik/yanlışsa null. */
// A1 reference: cell, block, whole columns (A:D) or whole rows (1:5); no names, no comma-joined areas.
const A1_REF = /^(\$?[A-Z]{1,3}\$?\d+(:\$?[A-Z]{1,3}\$?\d+)?|\$?[A-Z]{1,3}:\$?[A-Z]{1,3}|\$?\d+:\$?\d+)$/i;
export function toolOp(name, a) {
    const op = OPS[name];
    if (!op)
        return null;
    const str = (k) => typeof a[k] === 'string' && a[k].trim() !== '';
    if (['read', 'write', 'format', 'table', 'delete', 'insert'].includes(op) && !str('range'))
        return null;
    if (op === 'delete' && a['shift'] !== undefined && !['left', 'up'].includes(a['shift']))
        return null;
    if (op === 'insert' && a['shift'] !== undefined && !['right', 'down'].includes(a['shift']))
        return null;
    if (op === 'chart') {
        if (a['delete'] === true) {
            if (!str('name'))
                return null;
        }
        else if (!str('source') || !a['source'].split(',').every((p) => A1_REF.test(p.trim())))
            return null;
        if (str('position') && !A1_REF.test(a['position'].trim()))
            return null;
    }
    for (const k of ['range', 'copy_format_from', 'freeze']) {
        if (str(k) && !(k === 'freeze' && a[k] === 'none') && !A1_REF.test(a[k].trim()))
            return null;
    }
    if (op === 'add_sheet' && !str('name'))
        return null;
    if (op === 'write') {
        const v = a['values'];
        if (!Array.isArray(v) || v.length === 0 || !v.every(Array.isArray))
            return null;
        const cells = v.reduce((n, r) => n + r.length, 0);
        if (cells === 0 || cells > MAX_CELLS)
            return null;
        const norm = v.map((r) => r.map((c) => (c === null || c === undefined ? '' : String(c))));
        return { ...a, op, values: norm, maxCells: MAX_CELLS, backupFolder: BACKUP_FOLDER };
    }
    return { ...a, op, maxCells: MAX_CELLS, backupFolder: BACKUP_FOLDER };
}
// Windows PowerShell 5.1 betiği (assets/excel.ps1): girdi base64 JSON, çıktı tek satır JSON. Excel'i başlatmaz.
export const EXCEL_PS = readFileSync(EXCEL_PS1, 'utf8');
/**
 * PowerShell argümanları: betik diskteki dosya olarak (-File) çalışır, iş stdin'den base64 satır olarak gelir
 * (komut satırı 32 767 karakter sınırı ve kod sayfası sorunu yok). -EncodedCommand + çalışırken kod üretme
 * kullanılmaz: Kaspersky davranış analizi bunu PDM:Trojan.Win32.Generic sayıp node.exe'yi öldürdü.
 */
export function psArgs(warm) {
    let file = EXCEL_PS1;
    // WSL: powershell.exe needs the Windows path. Elsewhere (plain Linux, CI) there is no wslpath and no Excel.
    if (process.platform !== 'win32') {
        try {
            file = execFileSync('wslpath', ['-w', EXCEL_PS1]).toString().trim();
        }
        catch { /* not WSL */ }
    }
    return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file, ...(warm ? ['-Warm'] : [])];
}
export function runExcelPs(job, exe = 'powershell.exe') {
    const payload = Buffer.from(JSON.stringify(job), 'utf8').toString('base64');
    return new Promise((resolve) => {
        const child = execFile(exe, psArgs(false), { timeout: PS_TIMEOUT_MS, maxBuffer: 16 << 20, windowsHide: true }, (err, stdout, stderr) => {
            const out = stdout.trim();
            if (!out) {
                resolve({ ok: false, text: `excel: PowerShell çıktı vermedi (${err?.message ?? ''} ${stderr.slice(0, 300)})`.trim() });
                return;
            }
            try {
                const o = JSON.parse(out);
                resolve(o['error'] ? { ok: false, text: String(o['error']) } : { ok: true, text: JSON.stringify(o) });
            }
            catch {
                resolve({ ok: false, text: `excel: çözümlenemeyen çıktı: ${out.slice(0, 300)}` });
            }
        });
        child.stdin?.on('error', () => { });
        child.stdin?.end(`${payload}\n`);
    });
}
// EXCEL-WARM-1: starting powershell.exe cost ~1.5 s of every 2-3 s call. One process per server is started
// up front (assets/excel.ps1 -Warm) and runs jobs one at a time: one base64 job per stdin line, each
// answer ends with END_MARK. A stuck job is killed (the next call starts a fresh process); if the warm process
// cannot start, the one-shot runExcelPs is used.
const END_MARK = '@@EXCEL-END@@';
let warm = null;
let queue = Promise.resolve();
function parseResult(out) {
    try {
        const o = JSON.parse(out);
        return o['error'] ? { ok: false, text: String(o['error']) } : { ok: true, text: JSON.stringify(o) };
    }
    catch {
        return { ok: false, text: `excel: çözümlenemeyen çıktı: ${out.slice(0, 300)}` };
    }
}
export function startWarmExcel(exe = 'powershell.exe') {
    if (warm)
        return true;
    let p;
    try {
        p = spawn(exe, psArgs(true), { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    }
    catch {
        return false;
    }
    const w = { p, buf: '', waiter: null };
    warm = w;
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (c) => {
        w.buf += c;
        const i = w.buf.indexOf(END_MARK);
        if (i < 0 || !w.waiter)
            return;
        const out = w.buf.slice(0, i).trim();
        w.buf = w.buf.slice(i + END_MARK.length).replace(/^\s+/, '');
        const wt = w.waiter;
        w.waiter = null;
        clearTimeout(wt.timer);
        wt.resolve(out ? parseResult(out) : { ok: false, text: 'excel: PowerShell çıktı vermedi' });
    });
    const gone = () => {
        if (warm === w)
            warm = null;
        const wt = w.waiter;
        w.waiter = null;
        if (wt) {
            clearTimeout(wt.timer);
            wt.resolve({ ok: false, text: 'excel: PowerShell süreci kapandı; tekrar dene' });
        }
    };
    p.on('exit', gone);
    p.on('error', gone);
    p.stdin.on('error', () => { });
    return true;
}
export function stopWarmExcel() { const w = warm; warm = null; w?.p.kill(); }
/** Hazır PowerShell'de sırayla çalıştırır; hazır süreç yoksa tek seferlik yola düşer. */
export function runExcelWarm(job) {
    const next = queue.then(() => new Promise((resolve) => {
        if (!startWarmExcel() || !warm) {
            void runExcelPs(job).then(resolve);
            return;
        }
        const w = warm;
        const timer = setTimeout(() => {
            if (warm === w)
                warm = null;
            w.waiter = null;
            w.p.kill();
            resolve({ ok: false, text: `excel: işlem ${PS_TIMEOUT_MS / 1000} sn'de bitmedi (Excel meşgul olabilir)` });
        }, PS_TIMEOUT_MS);
        w.waiter = { resolve, timer };
        w.p.stdin.write(`${Buffer.from(JSON.stringify(job), 'utf8').toString('base64')}\n`);
    }));
    queue = next.catch(() => undefined);
    return next;
}
/** Sunucu ömrü boyunca yedeği alınmış kitaplar (tam adla). */
const backedUp = new Set();
export function send(m) {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
}
export async function handle(m, out = send, run = runExcelWarm) {
    if (m.id === undefined)
        return;
    switch (m.method) {
        case 'initialize':
            return out({ id: m.id, result: {
                    protocolVersion: m.params?.['protocolVersion'] ?? '2025-06-18',
                    capabilities: { tools: {} },
                    serverInfo: { name: 'excel', version: '1.0.0' },
                } });
        case 'ping':
            return out({ id: m.id, result: {} });
        case 'tools/list':
            return out({ id: m.id, result: { tools: EXCEL_TOOLS } });
        case 'tools/call': {
            const name = String(m.params?.['name'] ?? '');
            const job = toolOp(name, (m.params?.['arguments'] ?? {}));
            if (!job) {
                return out({ id: m.id, result: { isError: true, content: [{ type: 'text', text: `${name}: eksik ya da geçersiz argüman (aralık A1 biçiminde tek parça olmalı, ör. "A1:F5", "A:D")` }] } });
            }
            // Yedek: kitaba bu sunucu ömründe ilk yazıştan önce (ADR-0005 madde 2); PowerShell tam adla karar verir.
            const changes = ['write', 'delete', 'insert'].includes(job['op']);
            if (changes)
                job['backedUp'] = [...backedUp];
            const r = await run(job);
            if (r.ok && changes) {
                try {
                    const o = JSON.parse(r.text);
                    if (o.full_name)
                        backedUp.add(o.full_name);
                }
                catch { /* yok */ }
            }
            return out({ id: m.id, result: { isError: !r.ok, content: [{ type: 'text', text: r.text }] } });
        }
        default:
            return out({ id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } });
    }
}

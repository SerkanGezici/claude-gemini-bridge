// DICTATE-1: `node dist/transcribe.mjs <wav>`, `--serve` ya da `--live` (DICTATE-2, canlı dikte) (stdin'den satır başına bir wav yolu, hazır
// bekleyen süreç). Her sonuç stdout'a tek satır JSON: {text, ms, model} ya da {error}. Günlük stderr'e gider.
import { createInterface } from 'readline';
for (const k of ['log', 'info', 'warn', 'debug'])
    console[k] = (...a) => console.error(...a);
const { transcribeWav } = await import('./transcribe.js');
async function one(file) {
    const t0 = Date.now();
    try {
        const { text, model } = await transcribeWav(file);
        process.stdout.write(`${JSON.stringify({ text, ms: Date.now() - t0, model })}\n`);
        return true;
    }
    catch (err) {
        process.stdout.write(`${JSON.stringify({ error: err.message.slice(0, 300) })}\n`);
        return false;
    }
}
if (process.argv[2] === '--live') {
    // DICTATE-2: stdin "start" ("start type": also type into the foreground window, DICTATE-3) / "stop" lines; stdout one JSON event per line (ready, started, partial, final text, error).
    const { LiveDictation } = await import('./dictate-live.js');
    const { appendFileSync, mkdirSync } = await import('fs');
    const { join } = await import('path');
    const { LOGS_DIR } = await import('./paths.js');
    // DICTATE-3: the desktop app drops this process's stderr, so the helper keeps its own log.
    try {
        mkdirSync(LOGS_DIR, { recursive: true });
    }
    catch { /* exists */ }
    const log = (msg) => {
        try {
            appendFileSync(join(LOGS_DIR, 'dictate.log'), `[${new Date().toLocaleTimeString('tr-TR')}] [${process.pid}] ${msg}\n`);
        }
        catch { /* no log */ }
    };
    const out = (e) => { process.stdout.write(`${JSON.stringify(e)}\n`); };
    const d = new LiveDictation(out, log);
    log('yardımcı başladı');
    d.warm();
    out({ event: 'ready' });
    let busy = Promise.resolve();
    // One failing command must not leave the chain rejected (every later command would be skipped silently).
    const run = (name, fn) => {
        busy = busy.then(fn).then(() => undefined, (e) => { log(`${name} hata: ${e?.stack ?? e}`); out({ error: `${name}: ${e?.message ?? e}` }); });
    };
    createInterface({ input: process.stdin }).on('line', (line) => {
        const cmd = line.trim();
        log(`komut: ${cmd}`);
        if (cmd === 'start' || cmd === 'start type')
            run('start', () => d.start(cmd === 'start type'));
        else if (cmd === 'stop')
            run('stop', () => d.stop());
    }).on('close', () => { log('stdin kapandı, çıkış'); void busy.then(() => { d.dispose(); process.exit(0); }); });
}
else if (process.argv[2] === '--serve') {
    let queue = Promise.resolve();
    createInterface({ input: process.stdin }).on('line', (line) => {
        const f = line.trim();
        if (!f)
            return;
        queue = queue.then(() => one(f).then(() => undefined));
    }).on('close', () => { void queue.then(() => process.exit(0)); });
}
else if (process.argv[2]) {
    process.exitCode = (await one(process.argv[2])) ? 0 : 1;
}
else {
    process.stdout.write(`${JSON.stringify({ error: 'wav yolu verilmedi' })}\n`);
    process.exitCode = 1;
}

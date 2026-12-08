// DICTATE-2: live dictation. Text appears while the user speaks instead of after the recording ends.
// The microphone is read by a warm Windows PowerShell recorder (assets/dictate-rec.ps1, 100 ms PCM chunks) that
// this helper starts; the audio streams into a Gemini Live session. Gemini sends the input transcript only when it
// detects a pause, so the pause detector is set short (2026-12-07 probe, 18 s of Turkish speech: default = one
// block at the end; silenceDurationMs 300 + END_SENSITIVITY_HIGH = one sentence ~0.3 s after each pause).
import { spawn, execFileSync } from 'child_process';
import { createInterface } from 'readline';
import { getAI } from './gemini-client.js';
import { DICTATE_REC_PS1 } from './paths.js';
import { LIVE_FALLBACK_MODEL, LIVE_TRANSCRIBE_MODEL, transcribeLive } from './transcribe.js';
export const LIVE_SILENCE_MS = 300;
const RATE = 16000;
const LEAD_SILENCE = Buffer.alloc(Math.round(RATE * 0.3) * 2); // without it the first word was clipped
const END_WAIT_MS = 6000; // after the last audio: how long to wait for the last sentence at most
const QUIET_MS = 1200; // ...and how long without a new sentence counts as done
/** Adds one transcript piece; a space goes between pieces unless the piece brings its own or is punctuation. */
export function appendPiece(text, piece) {
    if (!piece)
        return text;
    if (!text || /\s$/.test(text) || /^[\s.,;:!?)]/.test(piece))
        return text + piece;
    return `${text} ${piece}`;
}
/** What is still to be typed: the new end of the transcript. A transcript that does not continue what was
 *  typed (never seen: pieces only append) types nothing, since typed keys cannot be taken back safely. */
export function typedDelta(typed, full) {
    return full.startsWith(typed) ? full.slice(typed.length) : '';
}
export class LiveDictation {
    emit;
    log;
    rec = null;
    session = null;
    ready = false;
    flushed = false;
    failed = '';
    active = false;
    capturing = false; // audio is taken from "start" until the recorder's END, also after stop()
    text = '';
    queue = [];
    all = [];
    lastMsg = 0;
    recEnded = null;
    startedAt = 0;
    typeOut = false; // DICTATE-3: also type each new piece into the foreground window
    typed = '';
    note = '';
    closing = false; // our own closeSession(): its onclose is expected
    gen = 0; // dictation number: a late onclose of an earlier session is ignored
    constructor(emit, log = () => undefined) {
        this.emit = emit;
        this.log = log;
    }
    /** Starts the recorder ahead of time: its first start compiles the recorder (~2-5 s). Windows PowerShell 5.1
     *  (not pwsh): it is on every Windows PC, and the antivirus microphone permission is tied to this script. */
    warm() {
        if (this.rec && this.rec.exitCode === null)
            return;
        const script = process.platform === 'win32' ? DICTATE_REC_PS1 : execFileSync('wslpath', ['-w', DICTATE_REC_PS1]).toString().trim();
        const rec = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script]);
        this.log(`kayıt süreci başlatıldı (pid ${rec.pid})`);
        this.rec = rec;
        rec.stderr.on('data', () => undefined);
        rec.on('exit', () => { if (this.rec === rec)
            this.rec = null; if (this.active)
            this.emit({ error: 'kayıt süreci kapandı' }); });
        rec.on('error', (e) => this.emit({ error: `kayıt başlatılamadı: ${e.message}` }));
        createInterface({ input: rec.stdout }).on('line', (line) => this.onRecLine(line));
    }
    onRecLine(line) {
        if (!line.startsWith('PCM '))
            this.log(`kayıt: ${line.slice(0, 160)}`);
        if (line.startsWith('PCM ')) {
            if (this.capturing)
                this.audio(Buffer.from(line.slice(4), 'base64'));
            return;
        }
        if (line.startsWith('STARTED ')) {
            if (line === 'STARTED 0')
                this.emit({ event: 'started' });
            else {
                this.active = false;
                this.capturing = false;
                this.closeSession();
                this.emit({ error: `mikrofon açılamadı (${line.slice(8)})` });
            }
            return;
        }
        if (line === 'END') {
            this.capturing = false;
            this.recEnded?.();
            return;
        }
        if (line.startsWith('ERR '))
            this.emit({ error: `kayıt: ${line.slice(4)}` });
        // "TYPED n" only confirms a TYPE command.
    }
    audio(chunk) {
        this.all.push(chunk);
        if (this.flushed)
            this.send(chunk);
        else
            this.queue.push(chunk);
    }
    /** setupComplete can arrive before connect() resolves: send the queued audio once both are there. */
    flush() {
        if (!this.ready || !this.session || this.flushed)
            return;
        this.flushed = true;
        this.send(LEAD_SILENCE);
        for (const c of this.queue.splice(0))
            this.send(c);
    }
    send(chunk) {
        try {
            this.session?.sendRealtimeInput({ audio: { data: chunk.toString('base64'), mimeType: `audio/pcm;rate=${RATE}` } });
        }
        catch { /* closed */ }
    }
    /** `typeOut`: type the text into the foreground window as it arrives (global shortcut, any program). */
    start(typeOut = false) {
        this.log(`start${typeOut ? ' type' : ''} (active=${this.active})`);
        if (this.active)
            return;
        this.note = '';
        this.warm();
        const gen = ++this.gen;
        Object.assign(this, { closing: false, typeOut, typed: '', active: true, capturing: true, ready: false, flushed: false, failed: '', text: '', queue: [], all: [], lastMsg: 0, startedAt: Date.now() });
        this.rec?.stdin.write('start\n');
        getAI().live.connect({
            model: LIVE_TRANSCRIBE_MODEL,
            config: {
                inputAudioTranscription: {},
                realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: LIVE_SILENCE_MS, endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH' } },
            },
            callbacks: {
                onmessage: (m) => {
                    if (m.setupComplete) {
                        this.ready = true;
                        this.flush();
                    }
                    const piece = m.serverContent?.inputTranscription?.text;
                    if (piece) {
                        this.text = appendPiece(this.text, piece);
                        this.lastMsg = Date.now();
                        this.log(`parça ${piece.length} karakter`);
                        this.emit({ partial: this.text.trim() });
                        this.typeNew(this.text.trim());
                    }
                },
                onerror: (e) => { this.failed = String(e?.message ?? e); this.log(`Live hata: ${this.failed}`); },
                onclose: (e) => {
                    this.ready = false;
                    const why = `${String(e?.code ?? '')} ${String(e?.reason ?? '')}`.trim();
                    const expected = this.closing || gen !== this.gen; // our own close, or an earlier dictation's session
                    this.log(`Live kapandı ${why}${expected ? ' (beklenen)' : ''}`);
                    if (expected)
                        return;
                    // Closed by Gemini while listening: finish now (whole recording through the fallback model) and say why.
                    this.failed ||= `bağlantı kapandı ${why}`;
                    if (this.active) {
                        this.note = 'Gemini bağlantısı koptu, dikte kapatıldı';
                        void this.stop();
                    }
                },
            },
        }).then((s) => { this.session = s; this.log('Live açıldı'); if (!this.active && !this.capturing)
            this.closeSession();
        else
            this.flush(); }, (e) => { this.failed = e.message; this.log(`Live açılamadı: ${e.message}`); });
    }
    async stop() {
        this.log(`stop (active=${this.active})`);
        if (!this.active)
            return;
        this.active = false;
        const ended = new Promise((r) => { this.recEnded = r; setTimeout(r, 3000); });
        this.rec?.stdin.write('stop\n');
        await ended;
        this.recEnded = null;
        this.capturing = false;
        try {
            this.session?.sendRealtimeInput({ audioStreamEnd: true });
        }
        catch { /* closed */ }
        const endAt = Date.now();
        await new Promise((resolve) => {
            const tick = setInterval(() => {
                const now = Date.now();
                const quiet = now - Math.max(this.lastMsg, endAt) >= QUIET_MS;
                if (this.failed || now - endAt >= END_WAIT_MS || (quiet && now - endAt >= 800)) {
                    clearInterval(tick);
                    resolve();
                }
            }, 100);
        });
        this.closeSession();
        let text = this.text.trim();
        let model = LIVE_TRANSCRIBE_MODEL;
        if (this.failed && this.all.length) {
            // The live session broke: transcribe the whole recording once with the general Live model.
            try {
                text = await transcribeLive(Buffer.concat(this.all), RATE, LIVE_FALLBACK_MODEL);
                model = `${LIVE_FALLBACK_MODEL} (canlı oturum: ${this.failed.slice(0, 60)})`;
            }
            catch (e) {
                this.emit({ error: `yazıya çevrilemedi: ${e.message.slice(0, 120)}` });
                return;
            }
        }
        this.typeNew(text);
        this.log(`bitti: ${text.length} karakter, ${model}${this.failed ? `, hata: ${this.failed}` : ''}`);
        this.emit({ text, final: true, ms: Date.now() - this.startedAt, model, ...(this.note ? { note: this.note } : {}) });
    }
    /** Types only what is new since the last call; the transcript only grows by appending. */
    typeNew(full) {
        if (!this.typeOut)
            return;
        const add = typedDelta(this.typed, full);
        if (!add)
            return;
        this.typed = full;
        this.log(`yaz: ${add.length} karakter`);
        this.rec?.stdin.write(`TYPE ${Buffer.from(add, 'utf8').toString('base64')}\n`);
    }
    closeSession() {
        this.closing = true;
        try {
            this.session?.close();
        }
        catch { /* closed */ }
        this.session = null;
        this.ready = false;
        this.flushed = false;
    }
    dispose() { this.closeSession(); try {
        this.rec?.stdin.end();
    }
    catch { /* gone */ } }
}

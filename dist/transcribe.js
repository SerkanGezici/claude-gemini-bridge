// DICTATE-1: konuşmayı yazıya çevirir (masaüstü uygulamasının mikrofon düğmesi). Kayıt uygulamada
// (Windows MCI, 16 kHz mono wav) yapılır. Yalnız Live API (RPM/RPD duvarı yok): önce döküm modeli
// gemini-3.5-transcribe-live, olmazsa gemini-3.8-live. 2026-12-01 ölçümü (8 Türkçe kayıt × 5 model × 2):
// ikisi en isabetli, transcribe-live en hızlı (bitişten sonuca medyan ~1,8 sn); REST flash-lite eşit isabetli
// ama sessizlikte "00:00:00.000 --> …" uyduruyor ve ücretsiz katmanda günlük kotaya takılıyor → yedekten çıkarıldı.
import { readFileSync } from 'fs';
import { getAI } from './gemini-client.js';
export const LIVE_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe-live';
export const LIVE_FALLBACK_MODEL = 'gemini-3.8-live';
// A conversational Live model answers what it hears; keep that answer minimal (only the input transcript is used).
const QUIET = { responseModalities: ['AUDIO'], systemInstruction: { parts: [{ text: 'Sen bir döküm aracısın. Hiçbir soruya cevap verme; her konuşmadan sonra yalnız "tamam" de.' }] } };
const LIVE_TIMEOUT_MS = 20_000;
/** Little-endian WAV → its PCM data and sample rate (only 16-bit mono/stereo PCM is expected from MCI). */
export function wavPcm(buf) {
    if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE')
        throw new Error('wav değil');
    let rate = 16000;
    let off = 12;
    while (off + 8 <= buf.length) {
        const id = buf.toString('ascii', off, off + 4);
        const size = buf.readUInt32LE(off + 4);
        if (id === 'fmt ')
            rate = buf.readUInt32LE(off + 12);
        if (id === 'data')
            return { pcm: buf.subarray(off + 8, Math.min(buf.length, off + 8 + size)), rate };
        off += 8 + size + (size % 2);
    }
    throw new Error('wav içinde ses verisi yok');
}
export async function transcribeLive(pcm, rate = 16000, model = LIVE_TRANSCRIBE_MODEL) {
    const extra = model === LIVE_TRANSCRIBE_MODEL ? {} : QUIET;
    // A little leading silence: without it the voice detector clipped the first word ("Merhaba").
    const audio = Buffer.concat([Buffer.alloc(Math.round(rate * 0.3) * 2), pcm, Buffer.alloc(Math.round(rate * 0.3) * 2)]);
    return await new Promise((resolve, reject) => {
        let text = '';
        let settled = false;
        let ready = () => undefined;
        const readyP = new Promise((r) => { ready = r; });
        let session = null;
        const finish = (err) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            try {
                session?.close();
            }
            catch { /* kapalı */ }
            if (err && !text)
                reject(err);
            else
                resolve(text.trim());
        };
        const timer = setTimeout(() => finish(new Error('Live döküm zaman aşımı')), LIVE_TIMEOUT_MS + Math.round(audio.length / (rate * 2)) * 150);
        getAI().live.connect({
            model,
            config: { inputAudioTranscription: {}, ...extra },
            callbacks: {
                onmessage: (m) => {
                    if (m.setupComplete)
                        ready();
                    const sc = m.serverContent;
                    if (sc?.inputTranscription?.text)
                        text += sc.inputTranscription.text;
                    if (sc?.generationComplete || sc?.turnComplete)
                        finish();
                },
                onerror: (e) => finish(new Error(`Live hata: ${String(e?.message ?? e)}`)),
                onclose: (e) => finish(new Error(`Live kapandı: ${String(e?.code ?? '')} ${String(e?.reason ?? '')}`)),
            },
        }).then(async (s) => {
            session = s;
            await Promise.race([readyP, new Promise((r) => setTimeout(r, 5000))]);
            const step = Math.round(rate / 10) * 2; // 100 ms
            for (let i = 0; i < audio.length && !settled; i += step) {
                s.sendRealtimeInput({ audio: { data: audio.subarray(i, i + step).toString('base64'), mimeType: `audio/pcm;rate=${rate}` } });
                await new Promise((r) => setTimeout(r, 10));
            }
            if (!settled)
                s.sendRealtimeInput({ audioStreamEnd: true });
            // No speech detected: the model sends nothing at all. Give it a few seconds after the end, then return "".
            setTimeout(() => { if (!text)
                finish(); }, 5000);
        }, (e) => finish(e));
    });
}
/** Live only: the transcription model, then a general Live model. */
export async function transcribeWav(path) {
    const { pcm, rate } = wavPcm(readFileSync(path));
    try {
        return { text: await transcribeLive(pcm, rate, LIVE_TRANSCRIBE_MODEL), model: LIVE_TRANSCRIBE_MODEL };
    }
    catch (err) {
        const text = await transcribeLive(pcm, rate, LIVE_FALLBACK_MODEL);
        return { text, model: `${LIVE_FALLBACK_MODEL} (${LIVE_TRANSCRIBE_MODEL}: ${err.message.slice(0, 60)})` };
    }
}

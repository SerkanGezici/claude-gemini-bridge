import { describe, it, expect } from 'vitest';
import { wavPcm, LIVE_TRANSCRIBE_MODEL } from '../../src/transcribe.js';

function wav(samples: number, rate = 16000): Buffer {
  const data = Buffer.alloc(samples * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

describe('transcribe (DICTATE-1)', () => {
  it('wavPcm: veri bölümünü ve örnekleme hızını bulur', () => {
    const r = wavPcm(wav(1600, 16000));
    expect(r.rate).toBe(16000);
    expect(r.pcm.length).toBe(3200);
  });
  it('wavPcm: wav olmayanı reddeder', () => {
    expect(() => wavPcm(Buffer.from('not a wav file at all, really'))).toThrow();
  });
  it('Live döküm modeli kullanılır', () => {
    expect(LIVE_TRANSCRIBE_MODEL).toMatch(/live/);
  });
});

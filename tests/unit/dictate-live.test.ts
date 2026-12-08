import { describe, it, expect } from 'vitest';
import { appendPiece, typedDelta } from '../../src/dictate-live.js';

describe('DICTATE-2 appendPiece', () => {
  it('cümleleri tek boşlukla birleştirir, noktalama ve hazır boşluğu bozmaz', () => {
    expect(appendPiece('', 'Merhaba.')).toBe('Merhaba.');
    expect(appendPiece('Merhaba.', 'İşlemci 4. nesil.')).toBe('Merhaba. İşlemci 4. nesil.');
    expect(appendPiece('Fiyat 405', ' dolar')).toBe('Fiyat 405 dolar');
    expect(appendPiece('Tamam', ', gönder')).toBe('Tamam, gönder');
    expect(appendPiece('Aynı', '')).toBe('Aynı');
  });
});

describe('DICTATE-3 typedDelta', () => {
  it('yalnız yeni eklenen kısmı yazar, geri dönüşte hiçbir şey yazmaz', () => {
    expect(typedDelta('', 'Merhaba.')).toBe('Merhaba.');
    expect(typedDelta('Merhaba.', 'Merhaba. İşlemci 4. nesil.')).toBe(' İşlemci 4. nesil.');
    expect(typedDelta('Merhaba.', 'Merhaba.')).toBe('');
    expect(typedDelta('Merhaba dünya', 'Merhaba')).toBe('');
  });
});

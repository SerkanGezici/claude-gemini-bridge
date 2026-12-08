import { describe, it, expect } from 'vitest';
import { reportedInputTokens, estimateMessageTokens, compactableMessageTokens, turnMessageTokens, CLAUDE_AUTO_COMPACT_TRIGGER_TOKENS } from '../../src/context-manager.js';

const msgs = (chars: number) => [{ role: 'user' as const, content: 'x'.repeat(chars) }];

describe('LONGCTX-1 reportedInputTokens', () => {
  it('mesaj tahmini compactAt\'a ulaşınca Claude Code tetik eşiği (80K) bildirilir', () => {
    const m = msgs(120_000);
    const est = estimateMessageTokens(m);
    expect(reportedInputTokens(m, est)).toBe(CLAUDE_AUTO_COMPACT_TRIGGER_TOKENS);
  });

  it('ölçek doğrusal: yarısında 40K', () => {
    const m = msgs(60_000);
    const est = estimateMessageTokens(m);
    expect(reportedInputTokens(m, est * 2)).toBe(CLAUDE_AUTO_COMPACT_TRIGGER_TOKENS / 2);
  });

  it('0 (kapalı) ya da tetikten büyük compactAt → ham tahmin', () => {
    const m = msgs(10_000);
    expect(reportedInputTokens(m, 0)).toBe(estimateMessageTokens(m));
    expect(reportedInputTokens(m, 90_000)).toBe(estimateMessageTokens(m));
  });
});

describe('COMPACT-EST-1 yeniden eklenen bağlam özetleme tetiğini doldurmaz', () => {
  const reminder = '<system-reminder>\n' + 'k'.repeat(60_000) + '\n</system-reminder>';
  const sys = { role: 'system' as const, content: 'd'.repeat(39_000) };
  const convo = (n: number) => [
    { role: 'user' as const, content: [{ type: 'text' as const, text: reminder }, { type: 'text' as const, text: 'x'.repeat(n) }] },
  ];

  it('system mesajı ve <system-reminder> bloğu sayılmaz, sohbet sayılır', () => {
    const m = [...convo(3_000), sys] as any;
    const only = compactableMessageTokens(convo(3_000).map((x) => ({ ...x, content: [x.content[1]] })) as any);
    expect(compactableMessageTokens(m)).toBe(only);
    expect(estimateMessageTokens(m)).toBeGreaterThan(compactableMessageTokens(m) * 10);
  });

  it('yalnız yeniden eklenen bağlam büyükken tetik bildirilmez', () => {
    const m = [...convo(1_000), sys] as any;
    expect(reportedInputTokens(m, 45_000)).toBeLessThan(CLAUDE_AUTO_COMPACT_TRIGGER_TOKENS / 10);
  });

  it('sohbet compactAt\'a ulaşınca yine tetiklenir', () => {
    const m = [...convo(140_000), sys] as any;
    expect(reportedInputTokens(m, 45_000)).toBeGreaterThanOrEqual(CLAUDE_AUTO_COMPACT_TRIGGER_TOKENS);
  });

  it('şerit tahmini role:system mesajını saymaz (systemInstruction içinde sayılıyor)', () => {
    const m = [...convo(1_000), sys] as any;
    expect(turnMessageTokens(m)).toBe(estimateMessageTokens(convo(1_000) as any));
  });
});

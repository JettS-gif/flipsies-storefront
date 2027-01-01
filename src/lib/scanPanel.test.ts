import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearedForPanel, recallShopper, rememberShopper, snoozePanel } from './scanPanel';

const H = 3600_000;
beforeEach(() => {
  const m = new Map<string, string>();
  vi.stubGlobal('window', { localStorage: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v) } });
});

describe('scan panel memory', () => {
  it('"No thanks" keeps it away for two hours, then it may ask again', () => {
    snoozePanel(0);
    expect(clearedForPanel('a', H)).toBe(false);
    expect(clearedForPanel('a', 2 * H)).toBe(true);
  });
  it('does not ask again for a scan already sent, but the next tag is offered with details filled in', () => {
    rememberShopper({ name: 'Maria', phone: '2055550100', rep: 'r1' }, 'a', 0);
    expect(clearedForPanel('a', H)).toBe(false);
    expect(clearedForPanel('b', H)).toBe(true);
    expect(recallShopper(H)?.name).toBe('Maria');
    expect(recallShopper(12 * H)).toBeNull();
  });
  it('storage turned off: still offers, remembers nothing', () => {
    vi.stubGlobal('window', { get localStorage() { throw new Error('denied'); } });
    snoozePanel(0);
    expect(clearedForPanel('a', 1)).toBe(true);
    expect(recallShopper(1)).toBeNull();
  });
});

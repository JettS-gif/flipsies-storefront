import { describe, expect, it } from 'vitest';
import { isUsPhone, US_PHONE_PATTERN } from './phonePattern';

// Browsers anchor `pattern` and compile it with the v flag.
const ok = (s: string) => new RegExp(`^(?:${US_PHONE_PATTERN})$`, 'v').test(s);

describe('US_PHONE_PATTERN', () => {
  it.each(['2055550123', '(205) 555-0123', '205.555.0123', '+1 205 555 0123', '1-205-555-0123', ' 205 555 0123 '])('takes %s', (s) => { expect(ok(s)).toBe(true); expect(isUsPhone(s)).toBe(true); });
  it.each(['55501234', '555-0123', '205555012', '20555501234', '1055550123', 'call me'])('refuses %s', (s) => { expect(ok(s)).toBe(false); expect(isUsPhone(s)).toBe(false); });
  it('refuses a missing number', () => expect(isUsPhone(undefined)).toBe(false));
});

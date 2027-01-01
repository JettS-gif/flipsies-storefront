import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The backend charges the delivery price it signed in `fulfillment.quote`. Dropping the
// quote would not fail anything: the order is just priced again, or sent to a phone call.
const page = readFileSync('src/app/checkout/page.tsx', 'utf8').replace(/^\s*\/\/.*$/gm, '');
const route = readFileSync('src/app/api/create-payment-intent/route.ts', 'utf8');
const payload = page.slice(page.indexOf('fulfillment: {'), page.indexOf('visitor_id:'));

describe('delivery price sent with a web order', () => {
  it('returns the signed price for a picked slot and for 50 to 100 miles', () => {
    expect(payload).toMatch(/quote:\s*selectedSlot\.quote/);
    expect(payload).toMatch(/extended_delivery' \? \{ quote: availability\.quote \}/);
  });
  it('never sends a fee of its own', () => {
    expect(payload).not.toMatch(/delivery_fee/);
    expect(route).not.toMatch(/^\s*delivery_fee,/m);
  });
});

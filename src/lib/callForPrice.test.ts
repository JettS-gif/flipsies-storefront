import { describe, expect, it } from 'vitest';
import { isCallForPrice } from './callForPrice';
import { isFeedEligible } from './productFeed';
import type { Product } from './api';

// Call-for-price (Jett 2026-12-31): MLily's minimum advertised prices don't match ours. The
// backend sends these with price null and call_for_price true; these lock what the site does.


describe('call for price', () => {
  it('reads only the explicit flag', () => {
    expect(isCallForPrice({ call_for_price: true })).toBe(true);
    expect(isCallForPrice({ call_for_price: false })).toBe(false);
    expect(isCallForPrice({})).toBe(false);
    expect(isCallForPrice(null)).toBe(false);
  });


  it('a product sent without a price never reaches an ad feed', () => {
    const p = { id: 'x', sku: 'PNPC00Q0001C', retail_price: null, call_for_price: true, images: ['a.jpg'], category: 'Bedding' } as unknown as Product;
    expect(isFeedEligible(p)).toBe(false);
  });
});

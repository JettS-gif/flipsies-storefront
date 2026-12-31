import { describe, expect, it } from 'vitest';
import { isCallForPrice } from './callForPrice';
import { ladderFor, splitBySize } from './bedDeals';
import { isFeedEligible } from './productFeed';
import type { StorefrontPackage } from './packages';
import type { Product } from './api';

// Call-for-price (Jett 2026-12-31): MLily's minimum advertised prices don't match ours. The
// backend sends these with price null and call_for_price true; these lock what the site does.

const deal = (sku: string, name: string, price: number | null, cfp = false) =>
  ({ id: sku, sku, name, price, call_for_price: cfp, images: [] } as unknown as StorefrontPackage);

describe('call for price', () => {
  it('reads only the explicit flag', () => {
    expect(isCallForPrice({ call_for_price: true })).toBe(true);
    expect(isCallForPrice({ call_for_price: false })).toBe(false);
    expect(isCallForPrice({})).toBe(false);
    expect(isCallForPrice(null)).toBe(false);
  });

  it('an MLily mattress step leaves the bed ladder; the deal starts at the first priced step', () => {
    const all = [
      deal('UBF-07BKK-COMPLETE', 'Complete Queen Bed · 007 · Black · Dreamer 8" Mattress', null, true),
      deal('UBF-07BKK-COMPLETE-SIG', 'Complete Queen Bed · 007 · Black · Signature Mattress', 599.97),
      deal('UBF-07BKK-COMPLETE-BAM', 'Complete Queen Bed · 007 · Black · Bamboo EuroTop Mattress', 699.97),
    ];
    expect(ladderFor(all[1], all).map((p) => p.sku)).toEqual(['UBF-07BKK-COMPLETE-SIG', 'UBF-07BKK-COMPLETE-BAM']);
    expect(splitBySize(all).queen.map((p) => p.sku)).toEqual(['UBF-07BKK-COMPLETE-SIG']);
  });

  it('a product sent without a price never reaches an ad feed', () => {
    const p = { id: 'x', sku: 'PNPC00Q0001C', retail_price: null, call_for_price: true, images: ['a.jpg'], category: 'Bedding' } as unknown as Product;
    expect(isFeedEligible(p)).toBe(false);
  });
});

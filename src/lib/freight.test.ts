import { describe, it, expect } from 'vitest';
import { freightCartParam, freightFee } from './freight';

describe('freight', () => {
  it('charges a flat fee by distance', () => {
    expect([101, 499, 500, 1000].map(freightFee)).toEqual([300, 300, 350, 350]);
  });
  it('has no flat fee inside our own range, past 1,000 miles, or with no distance', () => {
    for (const m of [50, 100, 1001, NaN, null, undefined]) expect(freightFee(m)).toBeNull();
  });
  it('sends products and sets, and nothing when a fabric is being made to order', () => {
    expect(freightCartParam([{ product_id: 'a', qty: 2 }, { package_id: 'b', qty: 1 }])).toBe('p:a:2,k:b:1');
    expect(freightCartParam([{ product_id: 'a', fabric_id: 'f', qty: 1 }])).toBeUndefined();
    expect(freightCartParam([])).toBeUndefined();
  });
});

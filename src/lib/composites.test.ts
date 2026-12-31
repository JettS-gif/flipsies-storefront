import { describe, it, expect } from 'vitest';
import { splitPackages, compositesForFilters, sortComposites } from './composites';
import type { StorefrontPackage } from './packages';

const pkg = (o: Partial<StorefrontPackage>): StorefrontPackage => ({
  id: o.id || 'x', name: 'Bed', sku: null, description: null, price: 300, images: [],
  compare_at_price: 300, savings: 0, collection: null, room: 'Bedroom', category: 'Bed',
  in_stock: true, item_count: 2, items: [], ...o,
});

describe('splitPackages', () => {
  it('sends composites to the grid and everything else (incl. a missing kind) to set cards', () => {
    const r = splitPackages([pkg({ id: 'a', kind: 'composite' }), pkg({ id: 'b', kind: 'package' }), pkg({ id: 'c' })]);
    expect(r.composites.map((p) => p.id)).toEqual(['a']);
    expect(r.sets.map((p) => p.id)).toEqual(['b', 'c']);
  });
});

describe('compositesForFilters', () => {
  const list = [pkg({ id: 'cheap', price: 299.97 }), pkg({ id: 'dear', price: 899.99, in_stock: false })];

  it('applies price and availability', () => {
    expect(compositesForFilters(list, { price_max: '500' }).map((p) => p.id)).toEqual(['cheap']);
    expect(compositesForFilters(list, { price_min: '500' }).map((p) => p.id)).toEqual(['dear']);
    expect(compositesForFilters(list, { availability: 'in_stock' }).map((p) => p.id)).toEqual(['cheap']);
    expect(compositesForFilters(list, { availability: 'order' }).map((p) => p.id)).toEqual(['dear']);
  });

  it('shows nothing under a filter a composite was never tested against', () => {
    expect(compositesForFilters(list, { brand: 'Crown Mark' })).toEqual([]);
    expect(compositesForFilters(list, { color_family: 'Grey' })).toEqual([]);
  });

  it('ignores a malformed price rather than hiding everything', () => {
    expect(compositesForFilters(list, { price_max: 'abc' })).toHaveLength(2);
  });
});

describe('sortComposites', () => {
  it('follows the price sorts and leaves name order alone otherwise', () => {
    const l = [pkg({ id: 'b', price: 500 }), pkg({ id: 'a', price: 100 })];
    expect(sortComposites(l, 'price_asc').map((p) => p.id)).toEqual(['a', 'b']);
    expect(sortComposites(l, 'price_desc').map((p) => p.id)).toEqual(['b', 'a']);
    expect(sortComposites(l).map((p) => p.id)).toEqual(['b', 'a']);
  });
});

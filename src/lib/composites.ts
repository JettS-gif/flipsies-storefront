// Composites on the shop grid — one object shipped as several SKUs (bed = HB/FB +
// rail, table = top + base). Jett 2026-12-30: "We should not be showing any
// components on the website and keeping the cards strictly composite listings."
// So a composite is not merchandising like a set card; it IS the product, and it
// has to answer the same browse, filter and search a product tile would.
//
// The backend can only filter packages by room/collection/category/search; the
// rest of the shop filters are applied here or, where a composite carries no such
// fact (brand, colour family), it is left out rather than shown against a filter
// it was never tested against.

import type { StorefrontPackage } from '@/lib/packages';
import type { ShopSearchParams } from '@/lib/shopFilters';

export function splitPackages(pkgs: StorefrontPackage[]): {
  sets: StorefrontPackage[];
  composites: StorefrontPackage[];
} {
  const sets: StorefrontPackage[] = [];
  const composites: StorefrontPackage[] = [];
  for (const p of pkgs) (p.kind === 'composite' ? composites : sets).push(p);
  return { sets, composites };
}

const num = (v: string | undefined) => {
  if (v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * The composites a filtered grid should show. room / collection / search were
 * already applied by the backend; this applies price and availability, and
 * returns nothing under a brand or colour-family filter.
 */
export function compositesForFilters(composites: StorefrontPackage[], sp: ShopSearchParams): StorefrontPackage[] {
  if (sp.brand || sp.color_family) return [];
  const min = num(sp.price_min);
  const max = num(sp.price_max);
  return composites.filter((p) => {
    if (min !== null && p.price < min) return false;
    if (max !== null && p.price > max) return false;
    if (sp.availability === 'in_stock' && !p.in_stock) return false;
    if (sp.availability === 'order' && p.in_stock) return false;
    return true;
  });
}

/** Same order the product grid uses for price sorts; otherwise name order from the API. */
export function sortComposites(composites: StorefrontPackage[], sort?: string): StorefrontPackage[] {
  if (sort === 'price_asc') return [...composites].sort((a, b) => a.price - b.price);
  if (sort === 'price_desc') return [...composites].sort((a, b) => b.price - a.price);
  return composites;
}

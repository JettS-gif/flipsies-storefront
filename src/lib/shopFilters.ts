// Shared filter contract for /shop. Every filter is a URL param so a filtered
// view is shareable, back-button-able and server-rendered — no client state.

export type ShopSearchParams = {
  search?: string;
  room?: string;
  brand?: string;
  collection?: string;
  color_family?: string;
  price_min?: string;
  price_max?: string;
  availability?: string;
  /** '1' = clearance only. Linked from /deals. */
  clearance?: string;
  sort?: string;
  page?: string;
};

// Matches the limit the category and shop routes have always requested. It is
// exported so the page size and the paging arithmetic can never disagree.
export const PAGE_SIZE = 48;

/** Current page from the URL. Anything not a positive integer means page 1. */
export function pageOf(sp: Pick<ShopSearchParams, 'page'>): number {
  const n = Number.parseInt(sp.page ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

export function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / PAGE_SIZE));
}

export type FacetOption = { value: string; count: number; label?: string };
export type Facets = {
  total: number;
  brands: FacetOption[];
  rooms: FacetOption[];
  colorFamilies: FacetOption[];
  availability: FacetOption[];
  price: { min: number; max: number };
};

// Price buckets sized to the real distribution (median $399.97, p90 $1049.97) —
// even-thirds buckets would pile ~70% of the catalog into the first one.
export const PRICE_BUCKETS = [
  { label: 'Under $250',       min: undefined, max: '250' },
  { label: '$250 – $500',      min: '250',     max: '500' },
  { label: '$500 – $1,000',    min: '500',     max: '1000' },
  { label: '$1,000 – $2,000',  min: '1000',    max: '2000' },
  { label: '$2,000 & up',      min: '2000',    max: undefined },
] as const;

export const SORTS = [
  { value: '',           label: 'Featured' },
  { value: 'price_asc',  label: 'Price: low to high' },
  { value: 'price_desc', label: 'Price: high to low' },
  { value: 'newest',     label: 'Newest' },
] as const;

/** The params that count as "filtering" — drives the canonical + Clear all. */
export const FILTER_KEYS: (keyof ShopSearchParams)[] = [
  'room', 'brand', 'collection', 'color_family', 'price_min', 'price_max', 'availability', 'clearance', 'sort',
];

export function activeFilterCount(sp: ShopSearchParams): number {
  // price_min+price_max are one choice to a shopper, so count the pair once.
  const keys = FILTER_KEYS.filter(k => k !== 'price_max');
  return keys.filter(k => sp[k]).length;
}

/**
 * Build an /shop href with `patch` applied over the current params.
 * A null value removes the key — that's how a filter toggles itself off.
 */
export function buildHref(sp: ShopSearchParams, patch: Partial<Record<keyof ShopSearchParams, string | undefined | null>>): string {
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries(sp)) if (v) next[k] = String(v);
  // Changing any filter invalidates the page number: someone on page 4 of the
  // sofas who then picks Grey must land on page 1 of the new result set, not on
  // a page 4 that may no longer exist.
  if (Object.keys(patch).some((k) => k !== 'page')) delete next.page;
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined || v === '') delete next[k];
    else next[k] = String(v);
  }
  // `?page=1` is the same page as no param at all; emitting both would create a
  // duplicate URL for every list on the site.
  if (next.page === '1') delete next.page;
  const qs = new URLSearchParams(next).toString();
  return qs ? `/shop?${qs}` : '/shop';
}

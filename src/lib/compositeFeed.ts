// Composites in the shopping feeds.
//
// Since 2026-12-30 a multi-SKU item (bed = HB/FB + rails, table = top + base)
// lists ONLY as its composite; the pieces are unpublished (Jett: "We should not
// be showing any components on the website and keeping the cards strictly
// composite listings"). The feeds page /storefront/products, so the day the
// pieces came down ~56 beds and tables left Google, Meta and ChatGPT with
// nothing in their place. These rows put the item back, as the thing a shopper
// actually buys, linked to its /package page.
//
// A composite enters a feed exactly when it STANDS IN for an unlisted piece.
// `kind` alone is not enough: staff also file the UBF bed + mattress deals as
// composites, and both of those members are still published products with feed
// rows of their own — listing the deal too would be a third row for two items.
// The backend's ad labels (utils/adLabels.js isCompositeAdEligible) use the
// same test, so a labelled composite is always a feed row.
//
// The local (in-store) feed is left alone: it joins showroom bins by product id,
// and a composite has no bin of its own.

import { fetchPackages, type StorefrontPackage } from '@/lib/packages';
import type { FeedItem } from '@/lib/productFeed';
import { packageImages } from '@/lib/heroImage';

export function isFeedComposite(pkg: StorefrontPackage): boolean {
  return (
    pkg.kind === 'composite' &&
    Number(pkg.price) > 0 &&
    pkg.items.some((i) => i.listed === false) &&
    packageImages(pkg).length > 0
  );
}

// Staff name composites "Akerson · Drift Wood · King Bed", "Allan King Bed * Black"
// or "Chantilly: Black Velvet - King Bed"; a feed title is plain words.
function plainName(name: string): string {
  return name
    .replace(/\s*[·:*]\s*/g, ' ')
    .replace(/\s+-\s+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function mostCommon(values: (string | null | undefined)[]): string | null {
  const tally = new Map<string, number>();
  for (const v of values) if (v) tally.set(v, (tally.get(v) ?? 0) + 1);
  return [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

export function compositeAsFeedItem(pkg: StorefrontPackage): FeedItem {
  const brand = mostCommon(pkg.items.map((i) => i.vendor?.name));
  const name = plainName(pkg.name);
  const title = brand && !name.toLowerCase().startsWith(brand.toLowerCase()) ? `${brand} ${name}` : name;
  return {
    id: pkg.id,
    // Meta's id (metaRow swaps the SKU in): the package SKU, which its cart line carries.
    sku: pkg.sku ?? '',
    name: pkg.name,
    collection: pkg.collection,
    color: null,
    material: null,
    material_class: null,
    type: null,
    category: pkg.category,
    room: pkg.room,
    retail_price: pkg.price,
    compare_at_price: null,
    in_stock: pkg.in_stock,
    vendor: brand ? { name: brand } : undefined,
    sectional_piece_type: null,
    sectional_family: null,
    images: packageImages(pkg),
    description: pkg.description || `${title}. Sold complete, with every piece included.`,
    feed_title: title,
    feed_path: `/package/${pkg.id}`,
  };
}

export function compositeFeedItems(pkgs: StorefrontPackage[]): FeedItem[] {
  return pkgs.filter(isFeedComposite).map(compositeAsFeedItem);
}

/** Every published composite that belongs in a feed (~80; the endpoint caps at 250). */
export async function fetchFeedComposites(): Promise<FeedItem[]> {
  return compositeFeedItems(await fetchPackages({ kind: 'composite', limit: 250 }));
}

import { describe, it, expect } from 'vitest';
import type { StorefrontPackage, PackageItem } from '@/lib/packages';
import { compositeFeedItems, isFeedComposite, compositeAsFeedItem } from '@/lib/compositeFeed';
import { buildGoogleFeed, GOOGLE_FEED_COLUMNS } from '@/lib/googleFeed';
import { buildFeed, FEED_COLUMNS } from '@/lib/productFeed';
import { buildMetaFeed } from '@/lib/metaFeed';
import { SITE_URL } from '@/lib/site';

const piece = (o: Partial<PackageItem> = {}): PackageItem => ({
  id: 'p1', sku: 'B4630-K-HBFB', name: 'Akerson · Drift Wood · Headboard/Footboard · Bed Parts',
  collection: 'Akerson', room: 'Bedroom', category: 'Bed Parts', type: null, retail_price: 399.97,
  images: null, qty: 1, in_stock: true, listed: false, vendor: { name: 'Crown Mark' }, ...o,
});

const bed: StorefrontPackage = {
  id: 'pkg-uuid', name: 'Akerson · Drift Wood · King Bed', sku: 'B4630-K-HBFB-SET', description: null,
  kind: 'composite', price: 549.97, images: ['https://cdn.example.com/akerson.jpg'], compare_at_price: 0,
  savings: 0, collection: 'Akerson', room: 'Bedroom', category: 'Bed', in_stock: true, item_count: 2,
  items: [piece(), piece({ id: 'p2', sku: 'B4630-KQ-RAIL', name: 'Akerson · Rails · Bed' })],
};

const col = (feed: string, cols: readonly string[], name: string) =>
  feed.split('\n').slice(1, -1).map((r) => r.split('\t')[cols.indexOf(name)]);

describe('composites in the feeds', () => {
  it('only a composite standing in for an unlisted piece is a feed row', () => {
    expect(isFeedComposite(bed)).toBe(true);
    // UBF bed + mattress deal: both members are published products with rows of their own.
    const deal = { ...bed, items: bed.items.map((i) => ({ ...i, listed: true })) };
    expect(isFeedComposite(deal)).toBe(false);
    expect(isFeedComposite({ ...bed, kind: 'package' })).toBe(false);
    expect(isFeedComposite({ ...bed, price: 0 })).toBe(false);
  });

  it('a composite with no image of its own borrows a piece photo, and with none at all stays out', () => {
    const borrow = { ...bed, images: [], items: [piece({ images: ['https://cdn.example.com/hb.jpg'] })] };
    expect(isFeedComposite(borrow)).toBe(true);
    expect(isFeedComposite({ ...bed, images: [] })).toBe(false);
  });

  it('links the package page and titles it as brand plus plain name', () => {
    const [row] = compositeFeedItems([bed]);
    expect(row.feed_path).toBe('/package/pkg-uuid');
    expect(row.feed_title).toBe('Crown Mark Akerson Drift Wood King Bed');
    const feed = buildGoogleFeed([row]);
    expect(col(feed, GOOGLE_FEED_COLUMNS, 'link')).toEqual([`${SITE_URL}/package/pkg-uuid`]);
    expect(col(feed, GOOGLE_FEED_COLUMNS, 'title')).toEqual(['Crown Mark Akerson Drift Wood King Bed']);
    expect(col(feed, GOOGLE_FEED_COLUMNS, 'brand')).toEqual(['Crown Mark']);
    expect(col(feed, GOOGLE_FEED_COLUMNS, 'mpn')).toEqual(['B4630-K-HBFB-SET']);
    expect(col(feed, GOOGLE_FEED_COLUMNS, 'price')).toEqual(['549.97 USD']);
    expect(col(feed, GOOGLE_FEED_COLUMNS, 'product_type')).toEqual(['Bedroom > Bed']);
  });

  it('does not repeat a brand the name already starts with', () => {
    expect(compositeAsFeedItem({ ...bed, name: 'Crown Mark Akerson King Bed' }).feed_title).toBe('Crown Mark Akerson King Bed');
  });

  it('an out-of-stock composite lists as made to order, with a date', () => {
    const feed = buildGoogleFeed(compositeFeedItems([{ ...bed, in_stock: false }]));
    expect(col(feed, GOOGLE_FEED_COLUMNS, 'availability')).toEqual(['backorder']);
    expect(col(feed, GOOGLE_FEED_COLUMNS, 'availability_date')[0]).toMatch(/^\d{4}-\d{2}-\d{2}/);
  });

  it('the ChatGPT feed links the package page too', () => {
    expect(col(buildFeed(compositeFeedItems([bed])), FEED_COLUMNS, 'url')).toEqual([`${SITE_URL}/package/pkg-uuid`]);
  });

  it('Meta reads its label by package id and uses the package SKU as the id', () => {
    const feed = buildMetaFeed(compositeFeedItems([bed]), { 'pkg-uuid': ['deal'] });
    const [row] = feed.split('\n').slice(1, -1).map((r) => r.split('\t'));
    expect(row[0]).toBe('B4630-K-HBFB-SET');
    expect(row.at(-1)).toBe("['deal']");
  });
});

describe('composite titles', () => {
  it('drops the separators staff type into names', () => {
    expect(compositeAsFeedItem({ ...bed, name: 'Allan King Bed * Black' }).feed_title).toBe('Crown Mark Allan King Bed Black');
    expect(compositeAsFeedItem({ ...bed, name: 'Chantilly: Black Velvet - King Bed' }).feed_title).toBe('Crown Mark Chantilly Black Velvet King Bed');
  });
});

import Link from 'next/link';
import { api, type Product } from '@/lib/api';
import ProductCard from '@/components/ProductCard';
import BedDealsSection from '@/components/BedDealsSection';
import { fetchCompleteBeds } from '@/lib/bedDeals';
import { pickVaried } from '@/lib/pickVaried';
import { pageMetadata } from '@/lib/site';

export const metadata = pageMetadata({
  title: 'Deals & Clearance',
  description:
    'Clearance on discontinued-but-in-stock pieces plus the lowest-priced item in every room at Flipsies Furniture.',
  path: '/deals',
});

// Deals is two genuine value plays — NOT a Hi-Lo "% off" sale (EDLP intact):
//   1. Clearance: vendor-exited lines we still hold stock of. Final units,
//      not reorderable — the storefront `clearance` flag surfaces them here.
//   2. Lowest price in each room: the entry-price piece per room, so a shopper
//      scanning for the best value has one place to look.
// Both are server-fetched (revalidate 60 in api.ts) and fail soft to an empty
// section rather than crashing the page.

// Rooms we lead with, in merchandised order. Any other room the catalog
// returns is appended after these (Accessories always last — it's decor, not
// a furniture entry-price signal shoppers come to Deals for).
const ROOM_ORDER = ['Living Room', 'Bedroom', 'Dining Room', 'Mattresses', 'Office'];

function orderRooms(rooms: string[]): string[] {
  const known = ROOM_ORDER.filter(r => rooms.includes(r));
  const rest = rooms
    .filter(r => !ROOM_ORDER.includes(r) && r !== 'Accessories')
    .sort();
  const accessories = rooms.includes('Accessories') ? ['Accessories'] : [];
  return [...known, ...rest, ...accessories];
}

type Rail = { room: string; items: Product[]; total: number };

const CLEARANCE_TILES = 8;

// One rail per room, furniture first. This was a single list of the 48 cheapest
// items until 2027-01-01, which was candles and plants: about 750 clearance
// pieces, nearly all of the furniture, never appeared.
async function fetchClearanceByRoom(rooms: string[]): Promise<Rail[]> {
  const rails = await Promise.all(orderRooms(rooms).map(async (room): Promise<Rail> => {
    try {
      const res = await api.getProducts({
        clearance: '1',
        room,
        availability: 'in_stock',
        sort: 'newest',
        // Lone sectional pieces don't stand alone as Deals tiles; the builder sells them.
        exclude_sectionals: 'true',
        // A wide pool: tiles with no photo are dropped (Jett: no dark tiles), then the row is mixed.
        limit: 96,
      });
      return { room, items: pickVaried(res.data.filter(p => !!p.image_url), CLEARANCE_TILES), total: res.count };
    } catch {
      return { room, items: [], total: 0 };
    }
  }));
  return rails.filter(r => r.items.length > 0);
}

async function fetchLowestByRoom(rooms: string[]): Promise<{ room: string; items: Product[] }[]> {
  const ordered = orderRooms(rooms);
  const rails = await Promise.all(
    ordered.map(async room => {
      try {
        const res = await api.getProducts({
          room,
          availability: 'in_stock',
          sort: 'price_asc',
          exclude_sectionals: 'true',
          // Floor out $0 / unpriced component rows (foundations, package parts)
          // that price_asc would otherwise surface as bogus "lowest price" tiles.
          price_min: 1,
          limit: 4,
        });
        return { room, items: res.data };
      } catch {
        return { room, items: [] as Product[] };
      }
    }),
  );
  // Drop rooms that returned nothing so we never render an empty rail.
  return rails.filter(r => r.items.length > 0);
}

export default async function DealsPage() {
  const rooms = await api.getCategories().then(c => c.rooms || []).catch(() => [] as string[]);
  const [clearance, lowestByRoom, beds] = await Promise.all([
    fetchClearanceByRoom(rooms),
    fetchLowestByRoom(rooms),
    fetchCompleteBeds(),
  ]);
  const hasBeds = beds.queen.length > 0 || beds.king.length > 0;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <header className="text-center mb-10">
        <h1 className="text-3xl sm:text-4xl font-bold text-brand-charcoal">Deals &amp; Clearance</h1>
        <p className="text-brand-charcoal-light mt-3 max-w-xl mx-auto">
          Clearance on discontinued pieces we still have in stock — final units,
          while they last — plus the lowest-priced piece in every room.
        </p>
      </header>

      {/* ── Complete beds — first, because the in-store bed sign's QR lands on #beds ── */}
      <BedDealsSection queen={beds.queen} king={beds.king} />

      {/* ── Clearance — the reorient centerpiece ─────────────────────── */}
      {clearance.length > 0 && (
        <section className="mb-14">
          <div className="flex items-baseline justify-between gap-4 mb-5">
            <div>
              <h2 className="text-2xl font-bold text-brand-charcoal">Clearance — Final Units</h2>
              <p className="text-sm text-brand-charcoal-light mt-1">
                Discontinued lines we still hold stock of. Once they&apos;re gone,
                they&apos;re gone — these can&apos;t be reordered.
              </p>
            </div>
            <Link href="/shop?clearance=1" className="text-sm font-semibold text-brand-yellow-dark hover:underline whitespace-nowrap">
              See all clearance →
            </Link>
          </div>
          {clearance.map(({ room, items, total }) => (
            <div key={room} className="mb-10">
              <div className="flex items-baseline justify-between gap-4 mb-4">
                <h3 className="text-lg font-semibold text-brand-charcoal">{room}</h3>
                {total > items.length && (
                  <Link
                    href={`/shop?clearance=1&room=${encodeURIComponent(room)}`}
                    className="text-sm font-semibold text-brand-yellow-dark hover:underline whitespace-nowrap"
                  >
                    See all {total} →
                  </Link>
                )}
              </div>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
                {items.map(p => (
                  <ProductCard key={p.id} product={p} />
                ))}
              </div>
            </div>
          ))}
        </section>
      )}

      {/* ── Lowest price in each room ─────────────────────────────────── */}
      {lowestByRoom.map(({ room, items }) => (
        <section key={room} className="mb-12">
          <div className="flex items-baseline justify-between gap-4 mb-5">
            <h2 className="text-xl font-bold text-brand-charcoal">
              Lowest Prices in {room}
            </h2>
            <Link
              href={`/shop?room=${encodeURIComponent(room)}&sort=price_asc`}
              className="text-sm font-semibold text-brand-yellow-dark hover:underline whitespace-nowrap"
            >
              Shop all →
            </Link>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
            {items.map(p => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        </section>
      ))}

      {/* ── Empty state — only when BOTH sections are empty ───────────── */}
      {clearance.length === 0 && lowestByRoom.length === 0 && !hasBeds && (
        <div className="text-center bg-brand-warm-gray rounded-2xl p-10 max-w-2xl mx-auto">
          <div className="text-4xl mb-4">🏷️</div>
          <h2 className="text-xl font-semibold text-brand-charcoal mb-2">
            No active deals at the moment
          </h2>
          <p className="text-sm text-brand-charcoal-light mb-6">
            Our clearance picks rotate as we sell through discontinued stock.
            Check back soon, or browse the full catalog.
          </p>
          <div className="flex flex-wrap gap-4 justify-center">
            <Link href="/shop" className="btn-brand text-sm">Browse the Catalog</Link>
            <Link href="/locations" className="btn-outline text-sm">Visit a Showroom</Link>
          </div>
        </div>
      )}
    </div>
  );
}

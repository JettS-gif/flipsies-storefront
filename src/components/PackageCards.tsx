import Link from '@/components/HoverPrefetchLink';
import type { StorefrontPackage } from '@/lib/packages';
import CatalogImage from './CatalogImage';
import { packageHero } from '@/lib/heroImage';
import { isCallForPrice, CALL_FOR_PRICE_LABEL } from '@/lib/callForPrice';

const money = (n: number) =>
  n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 });

// Package cards for the shop grid — one "Akerson 5PC Bedroom Set" tile per
// collection instead of five near-identical piece tiles (bed, dresser, mirror,
// nightstand, chest). Same merchandising play as SectionalFamilyCards.
//
// The collection badge is the drill-in: it routes to the flat piece list for
// that collection, so a shopper who wants just the chest can still get there.
export default function PackageCards({
  packages,
  title = 'Complete the room — save on the set',
  // The default claims a set discount; a bundle priced at the sum of its pieces
  // (the complete-bed deals) must say something else.
  subtitle = 'Buy the whole set for less than the pieces separately.',
}: {
  packages: StorefrontPackage[];
  title?: string;
  subtitle?: string;
}) {
  if (packages.length === 0) return null;
  return (
    <section className="mb-10">
      <div className="flex items-end justify-between mb-4 gap-4">
        <div>
          <h2 className="text-xl font-bold text-brand-charcoal">{title}</h2>
          <p className="text-sm text-brand-charcoal-light mt-0.5">
            {subtitle}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
        {packages.map((p) => {
          // Was inlined here, and this was the ONLY one of the three package
          // surfaces that had a fallback at all — which is why a card could
          // show a photo and its own detail page could not. Now shared.
          const hero = packageHero(p);
          return (
            <div
              key={p.id}
              className="group relative bg-white rounded-xl border border-brand-border overflow-hidden hover:shadow-lg hover:border-brand-yellow transition-all"
            >
              <Link href={`/package/${p.id}`} className="block">
                <div className="relative aspect-[4/3] bg-brand-warm-gray flex items-center justify-center overflow-hidden">
                  {hero ? (
                    <CatalogImage src={hero} alt={p.name} width={600} className="w-full h-full object-cover" loading="lazy" />
                  ) : (
                    <span className="text-4xl opacity-30">🛏</span>
                  )}
                  {p.savings > 0 && (
                    <span className="absolute top-2 left-2 bg-brand-yellow text-brand-charcoal text-[11px] font-bold px-2 py-1 rounded-full shadow-sm">
                      Save {money(p.savings)}
                    </span>
                  )}
                  {!p.in_stock && (
                    <span className="absolute bottom-2 left-2 bg-white/90 text-brand-charcoal-light text-[11px] font-semibold px-2 py-1 rounded-full">
                      Special order
                    </span>
                  )}
                </div>
              </Link>
              <div className="p-4">
                <Link href={`/package/${p.id}`} className="block">
                  <h3 className="text-sm font-semibold text-brand-charcoal group-hover:text-brand-yellow-dark transition-colors line-clamp-2">
                    {p.name}
                  </h3>
                </Link>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <span className="text-base font-bold text-brand-charcoal">{isCallForPrice(p) ? CALL_FOR_PRICE_LABEL : money(p.price)}</span>
                  {/* A struck-through number with no stated basis reads as a
                      Hi-Lo "was" price, which is exactly what came off the
                      product cards. Here it is the sum of our OWN a-la-carte
                      piece prices, so the label has to say so. */}
                  {!isCallForPrice(p) && p.compare_at_price > p.price && (
                    <span className="text-xs text-brand-charcoal-light">
                      <span className="line-through">{money(p.compare_at_price)}</span> as pieces
                    </span>
                  )}
                </div>
                <p className="text-xs text-brand-charcoal-light mt-1">{p.item_count} pieces</p>
                {/* The badge doubles as the drill-in to the individual pieces —
                    a shopper who only wants the chest starts here. */}
                {p.collection && (
                  <Link
                    href={`/shop?collection=${encodeURIComponent(p.collection)}`}
                    className="inline-block mt-2 text-[11px] font-semibold text-brand-green border border-brand-green/30 bg-brand-green/5 px-2 py-0.5 rounded-full hover:bg-brand-green/10 transition-colors"
                  >
                    {p.collection} — shop pieces
                  </Link>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

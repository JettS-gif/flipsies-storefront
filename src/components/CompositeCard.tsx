import Link from '@/components/HoverPrefetchLink';
import type { StorefrontPackage } from '@/lib/packages';
import ProductCardImage from '@/components/ProductCardImage';
import { packageHero } from '@/lib/heroImage';
import { isCallForPrice, CALL_FOR_PRICE_LABEL } from '@/lib/callForPrice';

// A composite is ONE object shipped as several SKUs (a bed = headboard/footboard +
// rails), and since 2026-12-30 it is that item's only listing — its pieces are off the
// site. So it wears the product tile, not the set card: no "N pieces", no "save on the
// set", no "shop pieces" drill-in, because to the shopper there are no pieces. Mirrors
// ProductCard's layout so the two sit in one grid without a seam.
export default function CompositeCard({ pkg }: { pkg: StorefrontPackage }) {
  const hero = packageHero(pkg);
  const subtitle = pkg.category || '';
  return (
    <Link
      href={`/package/${pkg.id}`}
      className="group block bg-white rounded-xl border border-brand-border overflow-hidden
        hover:shadow-lg hover:border-brand-yellow transition-all duration-200"
    >
      <div className="aspect-[4/3] bg-brand-warm-gray flex items-center justify-center relative overflow-hidden">
        {hero ? (
          <ProductCardImage src={hero} alt={pkg.name} />
        ) : (
          <div className="text-center p-4">
            <div className="text-4xl mb-2 opacity-20">{/table|dining/i.test(subtitle) ? '🍽' : '🛏'}</div>
            <div className="text-xs text-brand-charcoal-light opacity-40 font-mono">{pkg.sku}</div>
          </div>
        )}
        {!pkg.in_stock && (
          <div className="absolute top-2 right-2">
            <span className="bg-brand-charcoal text-white text-[10px] font-medium px-2 py-0.5 rounded-full">
              Special Order
            </span>
          </div>
        )}
      </div>
      <div className="p-4">
        <h3 className="text-sm font-semibold text-brand-charcoal leading-snug line-clamp-2 group-hover:text-brand-yellow-dark transition-colors">
          {pkg.name}
        </h3>
        {subtitle && <p className="text-xs text-brand-charcoal-light mt-1">{subtitle}</p>}
        <div className="mt-3 flex items-baseline gap-2">
          <span className="text-lg font-bold text-brand-charcoal">{isCallForPrice(pkg) ? CALL_FOR_PRICE_LABEL : `$${Number(pkg.price).toFixed(2)}`}</span>
        </div>
      </div>
    </Link>
  );
}

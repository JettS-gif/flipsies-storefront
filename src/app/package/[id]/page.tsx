import { cache } from 'react';
import { thumb } from '@/lib/img';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import JsonLd from '@/components/JsonLd';
import AddPackageToCartButton from '@/components/AddPackageToCartButton';
import CallForPrice from '@/components/CallForPrice';
import { isCallForPrice } from '@/lib/callForPrice';
import { fetchPackage } from '@/lib/packages';
import { fetchLadder } from '@/lib/bedDeals';
import MattressPicker from '@/components/MattressPicker';
import { SITE_URL, SITE_NAME } from '@/lib/site';
import { publicDescription } from '@/lib/publicDescription';
import { packageImages } from '@/lib/heroImage';
import CatalogImage from '@/components/CatalogImage';

interface Props {
  params: Promise<{ id: string }>;
}

// Shared between generateMetadata and the page so one request = one fetch.
const getPackage = cache((id: string) => fetchPackage(id));

const money = (n: number) =>
  n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const pkg = await getPackage(id);
  if (!pkg) return { title: 'Set Not Found', robots: { index: false, follow: false } };
  const description =
    (isCallForPrice(pkg) ? `${pkg.name} at ${SITE_NAME}. Call a showroom for our price.` : `${pkg.name} — ${money(pkg.price)} at ${SITE_NAME}`) +
    (isCallForPrice(pkg) ? '' : pkg.savings > 0 ? `, saving ${money(pkg.savings)} over buying the pieces separately.` : '.');
  const path = `/package/${id}`;
  return {
    title: pkg.name,
    description,
    alternates: { canonical: path },
    openGraph: { type: 'website', url: path, title: pkg.name, description },
    twitter: { title: pkg.name, description },
  };
}

export default async function PackagePage({ params }: Props) {
  const { id } = await params;
  const pkg = await getPackage(id);
  if (!pkg) notFound();
  // Complete-bed bundles: the other mattress steps for this bed (empty otherwise).
  const ladder = await fetchLadder(pkg);

  const url = `${SITE_URL}/package/${pkg.id}`;
  // packageImages, not pkg.images: 26 of 77 published packages carry no images
  // of their own and 24 of those have a component photo available — for the
  // Crown Mark bedroom sets that photo IS the styled set shot, attached to the
  // bed. Before this the card borrowed it and this page did not, so clicking a
  // package card with a photo landed on a page with none.
  const shown = packageImages(pkg);
  const hero = shown[0] || null;
  // 1200 explicitly — same reason as the PDP: the API hands out the 600 bucket,
  // whose short side never reaches the 800px Google recommends for the images it
  // reads out of structured data when it crawls.
  //
  // Fed from the same list as the hero, deliberately: an imageless package used
  // to emit Product structured data with an empty image array, which Google
  // treats as an invalid offer — so these 24 were both blank to a shopper AND
  // unrankable. Whatever we show a person is what we tell a crawler.
  const absImages = shown.map((u) =>
    thumb(u.startsWith('http') ? u : `${SITE_URL}${u}`, 1200));
  // Most package descriptions are buying notes carrying our own cost and the
  // vendor's price break — see lib/publicDescription.
  const pkgDesc = publicDescription(pkg.description);

  // The price the customer pays is the BUNDLE price, and it is the price the
  // offer must advertise — the components' individual retail is the strike-
  // through, not the offer. Mirrors the product page's rule that structured
  // data tracks what is actually rendered.
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': `${url}#package`,
    name: pkg.name,
    ...(pkg.sku ? { sku: pkg.sku } : {}),
    ...(absImages.length ? { image: absImages } : {}),
    ...(pkgDesc ? { description: pkgDesc } : {}),
    ...(pkg.category ? { category: pkg.category } : {}),
    // No Offer for a call-for-price set: it would publish the forbidden price (lib/callForPrice.ts).
    ...(isCallForPrice(pkg) ? {} : { offers: {
      '@type': 'Offer',
      url,
      priceCurrency: 'USD',
      price: Number(pkg.price).toFixed(2),
      availability: pkg.in_stock ? 'https://schema.org/InStock' : 'https://schema.org/PreOrder',
      itemCondition: 'https://schema.org/NewCondition',
      seller: { '@id': `${SITE_URL}/#organization` },
    } }),
    ...(pkg.items.length
      ? {
          isRelatedTo: pkg.items.map((i) => ({
            '@type': 'Product',
            name: i.name,
            ...(i.sku ? { sku: i.sku } : {}),
          })),
        }
      : {}),
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <JsonLd id="ld-package" data={ld} />

      <nav className="text-sm text-brand-charcoal-light mb-6">
        <Link href="/shop" className="hover:underline">Shop</Link>
        <span className="mx-2">/</span>
        <span className="text-brand-charcoal">{pkg.name}</span>
      </nav>

      <div className="grid md:grid-cols-2 gap-10">
        <div className="bg-brand-warm-gray rounded-xl overflow-hidden aspect-[4/3] flex items-center justify-center">
          {hero ? (
            <CatalogImage src={hero} alt={pkg.name} width={1200} className="w-full h-full object-cover" />
          ) : (
            <span className="text-6xl opacity-30">🛏</span>
          )}
        </div>

        <div>
          <h1 className="text-3xl font-bold text-brand-charcoal">{pkg.name}</h1>
          {pkg.collection && (
            <Link
              href={`/shop?collection=${encodeURIComponent(pkg.collection)}`}
              className="inline-block mt-2 text-xs font-semibold text-brand-green border border-brand-green/30 bg-brand-green/5 px-2.5 py-1 rounded-full hover:bg-brand-green/10 transition-colors"
            >
              {pkg.collection} — shop individual pieces
            </Link>
          )}

          {isCallForPrice(pkg) ? <CallForPrice /> : (
          <div className="mt-5 flex items-baseline gap-3">
            <span className="text-3xl font-bold text-brand-charcoal">{money(pkg.price)}</span>
            {pkg.compare_at_price > pkg.price && (
              <>
                <span className="text-lg text-brand-charcoal-light line-through">{money(pkg.compare_at_price)}</span>
                <span className="bg-brand-yellow text-brand-charcoal text-xs font-bold px-2 py-1 rounded-full">
                  Save {money(pkg.savings)}
                </span>
              </>
            )}
          </div>
          )}

          {/* States what the struck-through number IS. The product-level
              "Compare at" anchor was removed sitewide as Hi-Lo framing; this
              one survives only because it compares against our own a-la-carte
              piece prices, and that has to be said rather than implied. */}
          {!isCallForPrice(pkg) && pkg.compare_at_price > pkg.price && (
            <p className="text-xs text-brand-charcoal-light mt-1.5">
              compared with buying the {pkg.item_count} pieces individually
            </p>
          )}

          <p className="text-sm text-brand-charcoal-light mt-2">
            {pkg.in_stock ? 'In stock — all pieces available' : 'Special order'}
          </p>

          {pkgDesc && (
            <p className="text-sm text-brand-charcoal-light mt-4 leading-relaxed">{pkgDesc}</p>
          )}

          <MattressPicker current={pkg} ladder={ladder} />

          {!isCallForPrice(pkg) && <AddPackageToCartButton
            pkg={{
              id: pkg.id, sku: pkg.sku, name: pkg.name,
              price: pkg.price, images: pkg.images, category: pkg.category,
              in_stock: pkg.in_stock,
            }}
          />}

          <div className="mt-8">
            <h2 className="text-sm font-semibold text-brand-charcoal mb-3">
              What&apos;s included ({pkg.item_count} pieces)
            </h2>
            <ul className="divide-y divide-brand-border border border-brand-border rounded-lg overflow-hidden">
              {pkg.items.map((i) => (
                <li key={i.id} className="flex items-center gap-3 px-4 py-3 bg-white">
                  <div className="w-12 h-12 shrink-0 bg-brand-warm-gray rounded flex items-center justify-center overflow-hidden">
                    {i.images?.[0] ? (
                      <CatalogImage src={i.images[0]} alt={i.name} width={160} className="w-full h-full object-cover" loading="lazy" />
                    ) : (
                      <span className="text-lg opacity-30">📦</span>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    {/* A composite's rail or headboard has no page of its own (off the site since
                        2026-12-30), so linking it would 404. */}
                    {i.listed === false ? (
                      <span className="text-sm text-brand-charcoal line-clamp-1">{i.name}</span>
                    ) : (
                      <Link href={`/product/${i.id}`} className="text-sm text-brand-charcoal hover:text-brand-yellow-dark transition-colors line-clamp-1">
                        {i.name}
                      </Link>
                    )}
                    <p className="text-xs text-brand-charcoal-light">
                      {i.qty > 1 ? `${i.qty} × ` : ''}
                      {i.retail_price != null && !i.call_for_price ? money(Number(i.retail_price)) : ''}
                      {!i.in_stock && ' · special order'}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}

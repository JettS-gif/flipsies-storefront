import { cache } from 'react';
import { thumb } from '@/lib/img';
import { api } from '@/lib/api';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { landingPath, normalizeProductId, type Landing } from '@/lib/productLanding';
import TrackEvent from '@/components/TrackEvent';
import type { Metadata } from 'next';
import AddToCartButton from '@/components/AddToCartButton';
import CallForPrice from '@/components/CallForPrice';
import { isCallForPrice } from '@/lib/callForPrice';
import WishlistButton from '@/components/WishlistButton';
import ProductGallery from '@/components/ProductGallery';
import ColorSelector from '@/components/ColorSelector';
import FabricSelector from '@/components/FabricSelector';
import FabricPicker from '@/components/FabricPicker';
import MechanismSelector from '@/components/MechanismSelector';
import CustomizeWizard from '@/components/CustomizeWizard';
import RelatedProducts from '@/components/RelatedProducts';
import SimilarProducts from '@/components/SimilarProducts';
import JsonLd from '@/components/JsonLd';
import { SITE_URL } from '@/lib/site';
import { financeMonthly, FINANCE_HEADLINE, FINANCE_DISCLOSURE } from '@/lib/financing';
import { publicDescription } from '@/lib/publicDescription';
import { productTitle, productMetaDescription } from '@/lib/productTitle';
import { dimensionSchema, availabilityUrl, priceValidUntil, shippingDetailsSchema, merchantReturnPolicySchema } from '@/lib/productSchema';
import { validGtin } from '@/lib/productFeed';
import { warrantyForBrand, brandSlug } from '@/lib/warranty';
import SeeItInPerson from '@/components/SeeItInPerson';
import TrustBlock from '@/components/TrustBlock';
import FitCheck from '@/components/FitCheck';
import ScanDeliveryQuote from '@/components/ScanDeliveryQuote';
import ScanPanel from '@/components/ScanPanel';
import { brandByName } from '@/lib/brands';

interface Props {
  params: Promise<{ id: string }>;
}

// ISR: cache the RENDERED page, not just its data (added 2026-08-22).
//
// The data fetch already carried `next: { revalidate: 60 }`, but that only
// caches the API response — the page still rendered on every single request,
// so every hit was a function invocation. With 3,056 published products a
// crawler walks the whole catalog in about half an hour and then walks it
// again, paying full render cost each time. meta-externalagent was measured at
// ~6,000 page renders/hour on 2026-08-20; the resulting bill was 63.37M edge
// requests and 55.17M function invocations, which Vercel then multiplied into
// 261.32M observability events ($313.58 of a $583.13 cycle).
//
// This page is safe to cache because it takes NO dynamic input: no
// searchParams, no cookies(), no headers(). (The /shop and /shop/[category]
// pages read searchParams for pagination, which forces dynamic rendering —
// they cannot take this treatment without restructuring pagination into route
// segments.)
//
// 300s is a deliberate trade, not a default: the PDP renders `in_stock` and
// price server-side, so those can be up to 5 minutes stale. That cannot cause
// an oversell — checkout re-checks against /storefront/check-availability with
// `cache: 'no-store'` (app/checkout/page.tsx:506), so the authoritative check
// happens with money on the table. Lower this if stock accuracy on the PDP
// itself starts to matter more than the render cost.
export const revalidate = 300;

// Memoize so generateMetadata and the page component share one fetch per
// request instead of hitting the backend twice.
const getProduct = cache((id: string) => api.getProduct(id));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const id = normalizeProductId((await params).id);
  try {
    const product = await getProduct(id);
    const name = productTitle(product);
    const description = productMetaDescription(product, publicDescription(product.description));
    const path = `/product/${id}`;
    return {
      title: name,
      description,
      alternates: { canonical: path },
      openGraph: { type: 'website', url: path, title: name, description },
      twitter: { title: name, description },
    };
  } catch {
    return { title: 'Product Not Found', robots: { index: false, follow: false } };
  }
}

export default async function ProductPage({ params }: Props) {
  const { id: rawId } = await params;
  const id = normalizeProductId(rawId);

  // An old link to a product we have since unpublished lands on the package
  // that now sells it, its frame page, or its room — not "Page Not Found"
  // (105 dead landings in 30 days from Google, saved links and Facebook,
  // including a paid ad). The backend's 404 carries the target. redirect()
  // works by throwing, so it runs AFTER the try/catch, never inside it.
  let product;
  let landing: Landing | null = null;
  try {
    product = await getProduct(id);
  } catch (err) {
    landing = (err as { landing?: Landing } | null)?.landing ?? null;
  }
  if (!product) {
    const to = landingPath(landing);
    if (to) redirect(to);
    notFound();
  }

  const p = product;
  // Feeds the <h1>, breadcrumb, gallery alt text, JSON-LD name and the
  // TrackEvent label — see lib/productTitle for why it is no longer
  // `collection — color`.
  const displayName = productTitle(p);
  // Staff use `description` as a scratch field during inventory counts, so it
  // is not safe to render unfiltered — see lib/publicDescription.
  const publicDesc = publicDescription(p.description);
  const inStock = p.in_stock;
  const callForPrice = isCallForPrice(p);

  const details = [
    p.type && { label: 'Type', value: p.type },
    p.category && { label: 'Category', value: p.category },
    p.room && { label: 'Room', value: p.room },
    p.material && { label: 'Material', value: p.material },
    p.material_class && { label: 'Material Class', value: p.material_class },
    p.dimensions && { label: 'Dimensions', value: p.dimensions },
    p.vendor?.name && { label: 'Brand', value: p.vendor.name },
    p.sku && { label: 'SKU', value: p.sku },
  ].filter(Boolean) as { label: string; value: string }[];

  // Warranty for this product's brand — the PDP links STRAIGHT to the
  // manufacturer's warranty (page or hosted PDF) when we have it; only brands
  // with no direct doc fall back to their section on /warranty.
  const warranty = warrantyForBrand(p.vendor?.name);
  // Brand profile for this vendor, if we have one — links the PDP brand label
  // to the /brands story page.
  const brandProfile = brandByName(p.vendor?.name);

  // Made-to-order summary for fabric frames: colours we stock vs the full
  // orderable fabric library vs the production lead window.
  const inStockColors = p.variants?.filter((v) => v.in_stock).length ?? 0;
  const leadLabel =
    p.lead && (p.lead.min_weeks || p.lead.max_weeks)
      ? p.lead.min_weeks && p.lead.max_weeks && p.lead.min_weeks !== p.lead.max_weeks
        ? `${p.lead.min_weeks}–${p.lead.max_weeks} weeks`
        : `${p.lead.min_weeks || p.lead.max_weeks} weeks`
      : null;

  // The guided CustomizeWizard (Model B) replaces the inline mechanism selector +
  // fabric picker for every Southern Motion + Chairs America fabric frame:
  //   • Southern Motion — carries `mechanisms` (sold by reclining mechanism). The
  //     wizard uses the per-colour swatch grid when the frame has verified
  //     colours, else the fabric-line grid — so it covers ALL SoMo frames.
  //   • Chairs America — no mechanism, but a fabric-graded frame: a grade→price
  //     map (grade_prices) lets the fabric-line step price by grade. This
  //     naturally excludes the 700 sectional (per-piece, no grade map) and any
  //     CA frame not yet in the price sheet — those keep the inline picker.
  // Anything else keeps the inline picker below.
  const hasMech = (p.mechanisms?.length ?? 0) > 0;
  const hasFabrics = (p.fabrics?.length ?? 0) > 0;
  const useWizard = hasFabrics && (hasMech || p.grade_prices != null);
  // Clearance is never reordered, so at zero it is gone — checkout refuses it.
  // A frame with a fabric library is exempt: it can still be made in another cover.
  const soldOut = !!p.clearance && !inStock && !hasFabrics;

  const productUrl = `${SITE_URL}/product/${p.id}`;
  const galleryImages = p.images ?? [];
  // Ask for the 1200 bucket EXPLICITLY rather than passing the API's URL
  // through. Structured-data images are how Google sees this product when it
  // CRAWLS the site (rich results, free Merchant listings) — the separate path
  // from the feed, which already pins 1200 in feedImageUrl.
  //
  // Since BE a96db9f the API hands out the 600 bucket, whose long side is capped
  // at 600, so its SHORT side is always under 600 — never near the 800x800
  // Google recommends. Measured across 12 catalog images: 0/12 reached an 800px
  // short side at 600, 6/12 did at 1200, and 1200 was genuinely larger for
  // 11/12 (the twelfth has a 391x360 source, which no bucket can fix — the
  // derivatives never upscale).
  const absImages = galleryImages.map((u) => {
    const abs = u.startsWith('http') ? u : `${SITE_URL}${u}`;
    return thumb(abs, 1200);
  });

  const productLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': `${productUrl}#product`,
    name: displayName,
    ...(p.sku ? { sku: p.sku } : {}),
    // The vendor's own part number ("101-113-14" is Southern Motion's), which is
    // how Google decides our listing and a discounter's listing are the same
    // physical product. Without it we cannot win the shared-SKU comparison at
    // all.
    ...(p.sku ? { mpn: p.sku } : {}),
    // Better still where we have it. Validated rather than trusted: a
    // wrong-length GTIN does not fail closed, it matches us to somebody else's
    // product. Sourced from vendor APIs, so most of the catalog has none.
    ...(validGtin(p.upc) ? { gtin: validGtin(p.upc) } : {}),
    ...(absImages.length ? { image: absImages } : {}),
    ...(publicDesc ? { description: publicDesc } : {}),
    ...(p.vendor?.name ? { brand: { '@type': 'Brand', name: p.vendor.name } } : {}),
    ...(p.material ? { material: p.material } : {}),
    ...(p.category ? { category: p.category } : {}),
    // Parsed out of the free-text `dimensions` string that 43% of the catalog
    // carries; blank axes are omitted rather than guessed.
    ...dimensionSchema(p.dimensions),
    // No Offer for a call-for-price item: an Offer needs a price, and publishing one is exactly
    // what the vendor forbids. Google treats a Product without an Offer as non-shoppable.
    ...(callForPrice ? {} : { offers: {
      '@type': 'Offer',
      url: productUrl,
      priceCurrency: 'USD',
      price: Number(p.retail_price).toFixed(2),
      priceValidUntil: priceValidUntil(),
      availability: availabilityUrl(!!inStock, soldOut),
      itemCondition: 'https://schema.org/NewCondition',
      seller: { '@id': `${SITE_URL}/#organization` },
      ...(shippingDetailsSchema(!!inStock) ?? {}),
      ...merchantReturnPolicySchema(!!p.clearance),
    } }),
  };

  const breadcrumbLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Shop', item: `${SITE_URL}/shop` },
      ...(p.category
        ? [{ '@type': 'ListItem', position: 2, name: p.category, item: `${SITE_URL}/shop/${encodeURIComponent(p.category)}` }]
        : []),
      { '@type': 'ListItem', position: p.category ? 3 : 2, name: displayName, item: productUrl },
    ],
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <JsonLd id="ld-product" data={[productLd, breadcrumbLd]} />
      {/* First-party product view — feeds the Website dashboard's "what are people
          looking at" panel, and the viewed-a-lot / cannot-buy signal. */}
      <TrackEvent type="product_view" productId={p.id} sku={p.sku} name={displayName}
        price={p.retail_price} category={p.category} />
      {/* Breadcrumb */}
      <nav className="flex items-center gap-2 text-sm text-brand-charcoal-light mb-8">
        <Link href="/shop" className="hover:text-brand-charcoal transition-colors">Shop</Link>
        {p.category && (
          <>
            <span>/</span>
            <Link href={`/shop/${encodeURIComponent(p.category)}`} className="hover:text-brand-charcoal transition-colors">
              {p.category}
            </Link>
          </>
        )}
        <span>/</span>
        <span className="text-brand-charcoal font-medium truncate max-w-[200px]">{displayName}</span>
      </nav>

      <div className="grid lg:grid-cols-2 gap-10 lg:gap-16">
        {/* Full image gallery — main + thumbnails from product.images[]. */}
        <ProductGallery images={galleryImages} alt={displayName} />

        {/* Product info */}
        <div>
          {p.vendor?.name && (
            <div className="text-xs font-mono text-brand-charcoal-light uppercase tracking-widest mb-2">
              {brandProfile ? (
                <Link href={`/brands/${brandProfile.slug}`} className="hover:text-brand-charcoal transition-colors">
                  {p.vendor.name}
                </Link>
              ) : (
                p.vendor.name
              )}
            </div>
          )}

          <h1 className="text-2xl sm:text-3xl font-bold text-brand-charcoal leading-tight">
            {displayName}
          </h1>

          {/* Size right under the title (Jett 2026-10-07): a box spring or bed
              whose size only lived in a dropdown further down read as sizeless. */}
          {p.size && (
            <p className="mt-2">
              <span className="inline-block text-sm font-bold uppercase tracking-wide bg-brand-charcoal text-white px-3 py-1 rounded">
                Size: {p.size}
              </span>
            </p>
          )}

          {p.sectional_piece_type && (
            <span className="inline-block mt-2 text-xs bg-brand-green-light text-brand-green px-3 py-1 rounded-full font-medium">
              Sectional — {p.sectional_piece_type}
            </span>
          )}

          {/* "Build your own sectional" CTA — only shown on sectional
              pieces. Deep-links to the /sectionals wizard with the
              family (and color, if the product has one) pre-seeded so
              the shopper doesn't have to re-pick. Phase 3.A.1. */}
          {p.sectional_piece_type && p.sectional_family && (
            <Link
              href={`/sectionals?family=${encodeURIComponent(p.sectional_family)}${p.color ? `&color=${encodeURIComponent(p.color)}` : ''}`}
              className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-brand-yellow-dark hover:text-brand-charcoal transition-colors"
            >
              <span className="text-base">🛋</span>
              Build a complete {p.sectional_family} sectional
              <span aria-hidden>→</span>
            </Link>
          )}

          {/* Price — or, for a vendor whose advertised-price rules don't match ours
              (lib/callForPrice.ts), the call block in its place. */}
          {callForPrice ? (
            <CallForPrice productId={p.id} />
          ) : (
            <div className="mt-6 flex items-baseline gap-3">
              <span className="text-3xl font-bold text-brand-charcoal">
                ${Number(p.retail_price).toFixed(2)}
              </span>
            </div>
          )}

          {/* 12-month monthly estimate — the Synchrony everyday program, a
              deferred-interest offer, so the Reg Z disclosure sits right under it
              (lib/financing.ts). */}
          {!callForPrice && financeMonthly(Number(p.retail_price)) != null && (
            <div className="mt-2 text-sm text-brand-charcoal-light">
              <p>
                or about{" "}
                <span className="font-semibold text-brand-charcoal">${financeMonthly(Number(p.retail_price))}/mo</span>{" "}
                for 12 months* —{" "}
                <Link href="/financing" className="text-brand-yellow-dark hover:underline">{FINANCE_HEADLINE}</Link>
              </p>
              <p className="mt-1 text-xs">*{FINANCE_DISCLOSURE}</p>
            </div>
          )}

          {/* Availability.
              "Ask about lead time" was the old out-of-stock line, and it asked
              the customer a question we already know the answer to. Every one of
              the 527 published-but-unstocked products has vendor lead weeks on
              file — checked 2026-08-04, zero missing — and this page already
              computes `leadLabel` from them for the made-to-order colourway
              copy below. So the number was on the page the whole time; the
              availability badge just was not using it.
              Why it matters here specifically: this is the moment someone
              decides. A shopper who reaches checkout and only THEN discovers a
              4-6 week wait goes back to the cart and leaves, which is exactly
              the session that prompted this (Barrett Ottoman, 2026-08-04).
              The vague fallback survives for anything genuinely missing lead
              data — better to ask than to invent a date. */}
          <div className="mt-4">
            {inStock ? (
              <span className="text-sm text-brand-green font-medium">In Stock — Ready for delivery</span>
            ) : soldOut ? (
              <span className="text-sm text-brand-charcoal font-medium">
                Sold out — this was a final clearance piece and can&rsquo;t be reordered
              </span>
            ) : leadLabel ? (
              <span className="text-sm text-brand-yellow-dark font-medium">
                Made to Order — ships in {leadLabel}
              </span>
            ) : (
              <span className="text-sm text-brand-yellow-dark font-medium">Special Order — Ask about lead time</span>
            )}
          </div>

          {/* Bank Shot A/B: guided wizard replaces the inline mechanism selector +
              fabric picker (both skipped below when useWizard). Everywhere else:
              inline mechanism choice above colour/fabric, in-stock mechanisms link
              to their live PDP, made-to-order show priced-from; fabric is the
              faceted per-colour FabricPicker below. */}
          {useWizard ? (
            <CustomizeWizard product={p} />
          ) : p.mechanisms && p.mechanisms.length > 1 ? (
            <MechanismSelector mechanisms={p.mechanisms} currentId={p.id} />
          ) : null}

          {/* Variant siblings — colorways (Jofran/Fusion) or mattress sizes
              (MLily). Same component, axis from the backend's variant_axis. */}
          {p.variants && p.variants.length > 1 && (
            <ColorSelector variants={p.variants} currentId={p.id} axis={p.variant_axis} />
          )}

          {/* CTA Buttons */}
          <div className="mt-8 flex flex-col sm:flex-row gap-3">
            {soldOut && (
              <Link
                href={p.category ? `/shop/${encodeURIComponent(p.category)}` : '/shop'}
                className="btn-brand text-base px-8 py-3 text-center"
              >
                See similar pieces
              </Link>
            )}
            {!callForPrice && !soldOut && <AddToCartButton product={{
              id: p.id,
              sku: p.sku,
              name: p.name,
              collection: p.collection,
              color: p.color,
              retail_price: p.retail_price,
              image_url: p.image_url,
              category: p.category,
              // Same two values the availability badge above renders, carried
              // into the cart line so the wait follows the item instead of
              // being discovered at the delivery step.
              in_stock: inStock,
              lead_label: leadLabel,
            }} />}
            <WishlistButton productId={p.id} />
            <Link href="/locations" className="btn-outline text-base px-8 py-3 text-center">
              Visit Showroom
            </Link>
          </div>

          {!soldOut && <ScanDeliveryQuote productId={p.id} />}
          {!soldOut && <ScanPanel productId={p.id} />}
          <FitCheck dimensions={p.dimensions} />
          {!soldOut && <TrustBlock inStock={inStock} />}

        </div>
      </div>

      {/* Full made-to-order fabric library (Chairs America) — full-width below the
          gallery: a floated zoom window on the left with swatches flowing around
          it, so the shopper doesn't scroll and the void beside/under the window
          is filled. Priced per grade off the frame's map, SKU minted at checkout. */}
      {!useWizard && p.fabrics && p.fabrics.length > 0 && (
        <div className="mt-10 mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-brand-charcoal-light">
          {inStockColors > 0 && (
            <span>
              <span className="font-semibold text-brand-charcoal">{inStockColors}</span>{' '}
              {inStockColors === 1 ? 'colour' : 'colours'} in stock
            </span>
          )}
          {inStockColors > 0 && <span className="text-brand-border">·</span>}
          <span>
            orderable in <span className="font-semibold text-brand-charcoal">{p.fabrics.length} fabrics</span>
          </span>
          {leadLabel && (
            <>
              <span className="text-brand-border">·</span>
              <span>made to order in <span className="font-semibold text-brand-charcoal">{leadLabel}</span></span>
            </>
          )}
        </div>
      )}
      {!useWizard && p.fabrics && p.fabrics.length > 0 && (() => {
        const frame = { id: p.id, sku: p.sku, name: p.name, collection: p.collection, category: p.category, image_url: p.image_url };
        // Per-colour faceted picker once any line has verified swatches; else the
        // line-composite selector (falls back cleanly as verification progresses).
        return p.fabrics.some((f) => (f.colors?.length ?? 0) > 0)
          ? <FabricPicker frame={frame} fabrics={p.fabrics} fromPrice={Number(p.retail_price)} />
          : <FabricSelector frame={frame} fabrics={p.fabrics} fromPrice={Number(p.retail_price)} />;
      })()}

      {/* Where can I see this in person? Sits directly under the buy area:
          "I want to try it first" is the biggest objection on a sofa, so the
          answer belongs next to the decision, not buried under the spec table.
          Renders nothing when the piece is on no floor. */}
      <SeeItInPerson onDisplayAt={p.on_display_at} onDisplaySiblings={p.on_display_siblings} />

      {/* Product info — below the fabric picker (Jett): description, details,
          financing, warranty. */}
      <div className="mt-10 max-w-3xl">
        {/* Description */}
        {publicDesc && (
          <div>
            <h2 className="text-sm font-semibold text-brand-charcoal uppercase tracking-wider mb-3">Description</h2>
            <p className="text-sm text-brand-charcoal-light leading-relaxed">{publicDesc}</p>
          </div>
        )}

        {/* Details table */}
        {details.length > 0 && (
          <div className="mt-8">
            <h2 className="text-sm font-semibold text-brand-charcoal uppercase tracking-wider mb-3">Details</h2>
            <div className="border border-brand-border rounded-lg overflow-hidden">
              {details.map((d, i) => (
                <div key={d.label} className={`flex text-sm ${i > 0 ? 'border-t border-brand-border' : ''}`}>
                  <span className="w-32 sm:w-40 shrink-0 px-4 py-3 bg-brand-warm-gray text-brand-charcoal-light font-medium">
                    {d.label}
                  </span>
                  <span className="px-4 py-3 text-brand-charcoal">{d.value}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Financing note */}
        <div className="mt-8 bg-brand-warm-gray rounded-lg p-4">
          <p className="text-sm text-brand-charcoal-light">
            <span className="font-semibold text-brand-charcoal">Financing available</span> — Synchrony, Progressive Leasing, and 1st Franklin options.
            <Link href="/financing" className="text-brand-yellow-dark hover:underline ml-1">Learn more</Link>
          </p>
        </div>

        {/* Warranty note — links straight to the manufacturer's warranty (page
            or hosted PDF) when we have the doc; brands without one fall back to
            their section on /warranty. */}
        {p.vendor?.name && (
          <div className="mt-3 bg-brand-warm-gray rounded-lg p-4">
            <p className="text-sm text-brand-charcoal-light">
              <span className="font-semibold text-brand-charcoal">Warranty</span> — covered by the {p.vendor.name}{' '}manufacturer&apos;s warranty.
              {warranty?.url ? (
                <a
                  href={warranty.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-brand-yellow-dark hover:underline ml-1"
                >
                  View {p.vendor.name} warranty
                </a>
              ) : (
                <Link
                  href={warranty ? `/warranty#${brandSlug(p.vendor.name)}` : '/warranty'}
                  className="text-brand-yellow-dark hover:underline ml-1"
                >
                  View coverage
                </Link>
              )}
            </p>
          </div>
        )}
      </div>

      {/* Coordinate rail: the rest of this suite in the fabric you're viewing. */}
      <RelatedProducts collection={p.collection} color={p.color} excludeId={p.id} />
      {/* Comparison rail: top sellers of this category, then closest on price. */}
      <SimilarProducts
        category={p.category}
        price={Number(p.retail_price)}
        excludeCollection={p.collection}
        excludeId={p.id}
      />
    </div>
  );
}

import { api } from '@/lib/api';
import type { Product, SearchSuggestion } from '@/lib/api';
import { THIN_RESULT_MAX } from '@/lib/api';
import ProductCard from '@/components/ProductCard';
import SectionalFamilyCards from '@/components/SectionalFamilyCards';
import ShopFilters from '@/components/ShopFilters';
import Link from 'next/link';
import { pageMetadata } from '@/lib/site';
import { fetchSectionalFamilies, type SectionalFamily } from '@/lib/sectional';
import { fetchFacets } from '@/lib/facets';
import { fetchPackages, type StorefrontPackage } from '@/lib/packages';
import PackageCards from '@/components/PackageCards';
import CompositeCard from '@/components/CompositeCard';
import { splitPackages, compositesForFilters, sortComposites } from '@/lib/composites';
import CollectionCards, { type CollectionCard } from '@/components/CollectionCards';
import { buildCollectionCards, normColl } from '@/lib/collectionCards';
import { shownResultCount } from '@/lib/resultCount';
import TrackEvent from '@/components/TrackEvent';
import { notFound } from 'next/navigation';
import { SORTS, buildHref, activeFilterCount, PAGE_SIZE, pageOf, pageCount, type ShopSearchParams } from '@/lib/shopFilters';
import { isBareSectionalQuery, isSectionalQuery, matchSectionalFamilies } from '@/lib/sectionalSearch';
import { SHOWROOMS } from '@/lib/site';
import Pagination from '@/components/Pagination';
import type { Metadata } from 'next';

// Every FILTERED view (/shop?color_family=Grey&…) still canonicals back to
// /shop. That's the point: faceted URLs multiply into thousands of
// near-duplicates and would otherwise dilute the page we pay to rank. Do not
// make the canonical reflect the filters.
//
// The page number is the one exception, and it is not a facet: /shop?page=3
// holds 48 products that appear nowhere else, so canonicalising it to /shop
// would declare them duplicates of a page they are absent from. It therefore
// self-canonicals, and every other param is still discarded.
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const sp = await searchParams;
  const page = pageOf(sp);
  // A FILTERED view is noindex/nofollow (2026-08-22). The canonical above
  // already stopped facets diluting rankings; what it could not do is stop a
  // crawler fetching every combination to find that canonical. Nine filter
  // dimensions multiply into millions of URLs and meta-externalagent walked
  // them — 2.2M hits on /shop in 12 hours against a ~3,100-URL catalogue.
  // Pagination is deliberately still indexable: ?page=3 holds 48 products that
  // appear nowhere else, so it is real content, not a near-duplicate.
  const filtered = activeFilterCount(sp) > 0;
  return pageMetadata({
    title: page > 1 ? `Shop All Furniture — Page ${page}` : 'Shop All Furniture',
    description: 'Browse our full collection of sofas, sectionals, bedroom sets, dining furniture, and more at Flipsies Furniture.',
    path: page > 1 ? `/shop?page=${page}` : '/shop',
    noindex: filtered,
  });
}

const CATEGORY_MAP: Record<string, { label: string; icon: string }> = {
  'Sofa':           { label: 'Sofas', icon: '🛋' },
  // Single canonical sectional category after migrations/consolidate_sectional_categories.sql
  // collapsed the legacy "Sectional Piece" and "Sectional Part" buckets into "Sectional".
  'Sectional':      { label: 'Sectionals', icon: '🔲' },
  'Loveseat':       { label: 'Loveseats', icon: '🛋' },
  'Recliner':       { label: 'Recliners', icon: '💺' },
  'Chair':          { label: 'Chairs', icon: '🪑' },
  'Ottoman':        { label: 'Ottomans', icon: '🟫' },
  'Table':          { label: 'Tables', icon: '🍽' },
  'Bed':            { label: 'Beds', icon: '🛏' },
  'Dresser':        { label: 'Dressers', icon: '🗄' },
  'Nightstand':     { label: 'Nightstands', icon: '🛏' },
  'Mattress':       { label: 'Mattresses', icon: '💤' },
  'Desk':           { label: 'Desks', icon: '💼' },
  'Lamp':           { label: 'Lamps', icon: '💡' },
};

interface Props {
  searchParams: Promise<ShopSearchParams>;
}

export default async function ShopPage({ searchParams }: Props) {
  const sp = await searchParams;
  const { search } = sp;
  const page = pageOf(sp);
  const nActive = activeFilterCount(sp);
  // Room browse (e.g. ?room=Bedroom) is a "show me the collections" intent, not a
  // piece-level query — so it KEEPS the collapsed set cards instead of hiding
  // them. Search, an explicit ?collection= drill-in, and a colour-intent query
  // still escape to the flat piece grid below.
  const roomBrowse = !!sp.room && !search && !sp.collection && !sp.color_family && !sp.clearance;

  // Hard ceiling, checked BEFORE any fetch, and the only check that works when
  // the products query itself rejects the offset — which it does: getProducts
  // THROWS on an out-of-range offset rather than returning an empty page, so
  // anything that waits on `count` never runs for exactly the URLs this exists
  // to stop. Verified live 2026-09-04: the first attempt at this guard sat
  // behind `loaded` and fired on none of page=70/100/300/1000/99999.
  //
  // The catalogue is ~45 pages (real content through page 40, empty by 50), so
  // 250 is ~5x headroom. Being early also means an absurd page costs no render
  // and no backend call at all, which is the half that shows up on the bill.
  const MAX_PAGE = 250;
  if (page > MAX_PAGE) notFound();

  let products: Product[] = [];
  let categories: string[] = [];
  let families: SectionalFamily[] = [];
  let packages: StorefrontPackage[] = [];
  let facets = null;
  let count = 0;
  // Whether the product query actually answered. The out-of-range guard below
  // MUST NOT fire on a backend failure: count stays 0 in the catch, which would
  // make pageCount(0) === 1 and 404 every real page 2+ during a blip — the
  // opposite of the graceful degradation the rest of this function is built for,
  // and a fast way to have a crawler drop pages that exist.
  let loaded = false;

  // Room browse groups by collection client-side, so fetch enough to cover a
  // whole room's pieces before the packaged ones are suppressed (no paging yet).
  // Declared outside the try so the did-you-mean pass below can re-run the same
  // query under a different term without rebuilding the shopper's filters.
  // Room browse fetches the whole room because it collapses to one card per
  // collection; every other view is a flat product list and pages 48 at a time.
  const params: Record<string, string | number> = roomBrowse
    ? { limit: 1000, exclude_sectionals: 1 }
    : { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE, exclude_sectionals: 1 };
  if (search) params.search = search;
  // Pass filters straight through — the endpoint owns the semantics (colour
  // forces the base table, availability reads the generated qty, etc).
  for (const k of ['room', 'brand', 'collection', 'color_family', 'price_min', 'price_max', 'availability', 'clearance', 'sort'] as const) {
    if (sp[k]) params[k] = sp[k]!;
  }

  // EVERY promise carries its own fallback. Promise.all is all-or-nothing, so a
  // sibling failure used to take the whole page's data with it — and worse, when
  // MORE THAN ONE rejected, only the first reached the catch below. The rest
  // were unobserved and surfaced as unhandled rejections.
  //
  // That is not hypothetical: 2026-08-20 08:16 CDT (Sentry FLIPSIES-STOREFRONT-1),
  // during the Postgres saturation, /storefront/facets and /storefront/categories
  // both returned 500. Two rejections — one caught, one unhandled — and the shop
  // page rendered with NO PRODUCTS even though the products call itself was fine.
  //
  // Facets and categories are page CHROME. A shopper can still browse a grid
  // without a filter rail; they cannot browse an empty one. Degrading each
  // dataset independently is what keeps the storefront useful through a backend
  // blip instead of blank.
  // Composites (a bed sold as one object; its rails and headboard are off the site) answer a
  // search, a room or a collection drill-in — the places their pieces used to be found. Not the
  // bare Shop All grid, where ~110 beds ahead of page 1 would bury the catalog; they keep their
  // category and room pages there.
  const compositeScope = page === 1 && !!(search || roomBrowse || sp.collection);

  try {
    const [prodRes, catRes, famList, pkgList, facetRes] = await Promise.all([
      // Deliberately the ONLY one without a fallback: there is no useful shop
      // page without products, so this failure should reach the catch below and
      // be logged as a real one. With every sibling now guarded it is also the
      // only promise that can reject, which is what makes an unobserved
      // rejection impossible here.
      api.getProducts(params),
      api.getCategories().catch(() => ({ categories: [] as string[] })),
      fetchSectionalFamilies().catch(() => []),
      // Packages are merchandising, not a filtered result set — a shopper who
      // narrowed to "grey, under $500" is shopping pieces, so the set cards are
      // hidden below rather than fetched and filtered. Same call the sectional
      // family cards make.
      fetchPackages({ search, collection: sp.collection, room: sp.room, limit: compositeScope ? 250 : undefined }).catch(() => []),
      fetchFacets().catch(() => null),
    ]);
    products = prodRes.data || [];
    count = prodRes.count || 0;
    categories = catRes.categories || [];
    families = famList || [];
    packages = pkgList || [];
    facets = facetRes;
    loaded = true;
  } catch (e) {
    console.error('Failed to load products:', e);
  }

  // ── Out-of-range pagination is not a page ────────────────────────────────
  //
  // Without this, /shop?page=1000000 answered 200 with an empty grid, an
  // "index, follow" robots tag and a canonical pointing AT ITSELF — i.e. every
  // integer was a distinct URL that told the crawler it was real, unique
  // content worth indexing and worth following. That is an infinite crawl
  // space, and unlike the nine facet params it is not disallowed in robots.txt,
  // because pagination is deliberately indexable (?page=3 holds 48 products
  // that appear nowhere else).
  //
  // It got walked. 2026-09-04: 50M requests to /shop in 30 days, 78% of all
  // site traffic, against a 272-URL sitemap; 173K in one 12h window from
  // meta-webindexer alone at 0% cache-hit. The crawler was not malfunctioning —
  // it asked for page N, we said "200, real, index me, follow me", so it asked
  // for N+1. Nothing in the response could have told it to stop.
  //
  // /shop/[category] already had this guard (added 2026-08-22 alongside the
  // facet nofollow); the parent /shop route was missed, which is exactly why
  // /shop is 50M and /shop/[category] is 3M.
  //
  // Room browse (?room=) is bounded at page 1 rather than by pageCount: it
  // fetches the whole room and renders NO pagination, so every page>1 is the
  // same page under a different URL.
  //
  // NOTE ON STATUS CODE: src/app/shop/loading.tsx makes this segment stream, so
  // notFound() lands as HTTP 200 carrying <meta name="robots" content=
  // "noindex"> rather than a true 404 — the same caveat documented on the
  // category route. noindex stops the space being indexed and re-walked; a true
  // 404 (the stronger "drop this from your queue" signal) needs a check ahead
  // of the render, i.e. middleware. Filed as the follow-up.
  //
  // Three ways to know a page is past the end, in descending confidence. The
  // third matters because getProducts THROWS on an out-of-range offset, so
  // `loaded` is false for most of the band this guard covers — and an outage
  // and a refused offset are not the same thing. `categories` comes from a
  // sibling call that carries its own .catch fallback, so a non-empty list
  // proves the backend answered and it was this OFFSET it rejected. In a real
  // outage every sibling falls back too, categories is empty, and we degrade
  // to rendering instead of 404-ing pages that exist.
  const pastEnd = loaded ? page > pageCount(count) : categories.length > 0;
  if (page > 1 && (roomBrowse || pastEnd)) notFound();

  // When searching, only surface the family cards that match the query. When a
  // retail filter is on, hide them entirely: the cards are built from the
  // sectional families endpoint, which knows nothing about price/brand/colour —
  // leaving them up would contradict the filter the shopper just set.
  // Extracted so the did-you-mean pass can re-match on the substituted term.
  // Sectionals are excluded from the product grid and surface ONLY as these
  // cards, so a "corner couch" → "sectional" correction that skipped this would
  // hand back an empty page while holding the right answer.
  const matchFamilies = (term: string) => matchSectionalFamilies(families, term);

  const shownFamilies = nActive > 0
    ? []
    : search
      ? matchFamilies(search)
      : families;

  // Set cards hide the moment the shopper filters — including via a package's
  // own "Akerson — shop pieces" badge, which sets ?collection=. That's the
  // drill-in working as intended: the badge trades the set card for the pieces.
  // An intent-driven query ("chest") must never be answered with a set tile.
  const { sets, composites } = splitPackages(packages);
  const shownPackages = (roomBrowse || nActive === 0) ? sets : [];
  const shownComposites = compositeScope ? sortComposites(compositesForFilters(composites, sp), sp.sort) : [];

  // Room browse collapses to ONE card per collection — see lib/collectionCards.
  // Shared with /shop/<room-slug>, which is the canonical room URL we ask Google
  // to index; two implementations of "what is a room browse" would drift.
  const packagedCollections = new Set(shownPackages.map((p) => normColl(p.collection)).filter(Boolean));

  let collectionCards: CollectionCard[] = [];
  let shownProducts = products;
  if (roomBrowse) {
    const collapsed = buildCollectionCards(products, packagedCollections);
    collectionCards = collapsed.cards;
    shownProducts = collapsed.loose; // only uncollected pieces remain as individual tiles
  }
  // ── Did-you-mean ─────────────────────────────────────────────────────────
  // Runs ONLY on the dead end: the shopper searched and every surface came back
  // empty. The two extra round trips are unavoidably sequential — we cannot
  // know a correction is needed until the first result returns empty — and that
  // is affordable precisely here, because the alternative on this path is
  // showing someone a blank page.
  //
  // What we log does NOT change. TrackEvent below still records the shopper's
  // ORIGINAL words and the original zero count. That zero is the unmet-demand
  // signal the whole website panel is built on; rewriting it to look like a hit
  // would destroy the data that tells Jett what to stock. Substitution is a
  // display concern only, and the banner always tells the shopper we did it.
  let suggestion: SearchSuggestion | null = null;
  let suggested: {
    products: Product[];
    count: number;
    packages: StorefrontPackage[];
    composites: StorefrontPackage[];
    families: SectionalFamily[];
  } | null = null;

  const foundNothing = !!search
    && shownProducts.length === 0
    // A bare "sectional sofa" gets every family card, but still needs the synonym
    // pass: the 19 one-piece sectionals in the grid answer to "sectional".
    && (shownFamilies.length === 0 || isBareSectionalQuery(search!))
    && shownPackages.length === 0
    && shownComposites.length === 0
    && collectionCards.length === 0;

  // THIN — the search worked, but barely. `count` is the server's total for the
  // shopper's own words, so this is "we answered, with almost nothing".
  //
  // Why this exists: the correction layer used to fire only at exactly zero, so
  // nine known vocabulary gaps never reached it. "sofa bed" returns three
  // `678 BEDFORD PARK` sofas — matching the token "bed" inside "BEDFORD" — while
  // 14 actual sleepers sit unshown, and 3 > 0 meant no banner and no correction.
  //
  // Deliberately NOT triggered when the shopper has narrowed with filters: three
  // results under four active facets is a working filter, not a failing search,
  // and appending a synonym's products would fight the narrowing they just did.
  const foundThin = !!search
    && !foundNothing
    && nActive === 0
    && count > 0
    && count <= THIN_RESULT_MAX;

  if (foundNothing || foundThin) {
    try {
      // The thin path asks for synonyms only — see suggestAlternatives. Their
      // spelling demonstrably worked, so the trigram speller has nothing to add
      // and plenty to get wrong on a rare collection or model name.
      suggestion = await api.getSearchSuggestion(search!, { thin: foundThin });
      if (suggestion.suggestion) {
        const term = suggestion.suggestion;
        const [prodRes, pkgList] = await Promise.all([
          api.getProducts({ ...params, search: term }),
          fetchPackages({ search: term, collection: sp.collection, room: sp.room, limit: 250 }).catch(() => []),
        ]);
        const sFamilies = nActive > 0 ? [] : matchFamilies(term);
        // The suggestion's own count came from the UNFILTERED published catalog,
        // so it can promise results the shopper's active filters then remove
        // ("nightstand" under color_family=Grey). Only swap the view once the
        // re-run actually produced something under those same filters —
        // otherwise a banner would announce results that aren't there, which is
        // worse than the honest empty state.
        const split = splitPackages(pkgList);
        const sSets = nActive > 0 && !roomBrowse ? [] : split.sets;
        const sComposites = page === 1 ? sortComposites(compositesForFilters(split.composites, sp), sp.sort) : [];
        if ((prodRes.data?.length || 0) > 0 || sSets.length > 0 || sComposites.length > 0 || sFamilies.length > 0) {
          // APPEND on the thin path, REPLACE on the empty one. The shopper's own
          // hits are real products that matched their words — hiding them to show
          // a synonym's shelf would be a downgrade, and for some terms the hit is
          // not in the mapped set at all ("armoire" finds one Michael Amini piece
          // that is NOT among the 56 accent cabinets). Deduped by id so a product
          // matching both phrasings is not shown twice, and theirs stay first.
          const seen = new Set(shownProducts.map((p) => p.id));
          const extraProducts = (prodRes.data || []).filter((p) => !seen.has(p.id));
          const seenPkg = new Set(shownPackages.map((p) => p.id));
          const extraPackages = sSets.filter((p) => !seenPkg.has(p.id));
          const seenComp = new Set(shownComposites.map((p) => p.id));
          const extraComposites = sComposites.filter((p) => !seenComp.has(p.id));

          suggested = foundThin
            ? {
                products: [...shownProducts, ...extraProducts],
                // Their total plus what the synonym genuinely added. Using the
                // suggestion's own count would double-count the overlap and
                // print a number the grid does not contain.
                count: count + extraProducts.length,
                packages: [...shownPackages, ...extraPackages],
                composites: [...shownComposites, ...extraComposites],
                families: shownFamilies.length ? shownFamilies : sFamilies,
              }
            : {
                products: prodRes.data || [],
                count: prodRes.count || 0,
                packages: sSets,
                composites: sComposites,
                families: sFamilies,
              };
        }
      }
    } catch (e) {
      // A dead-end search must not also 500.
      console.error('Did-you-mean lookup failed:', e);
    }
  }

  // "audrey sectional": a name we do not have, for a thing we do. Show what is on
  // the floor and say so. Recorded as the zero it was (shownFamilies is untouched).
  const sectionalFallback = !suggested && foundNothing && nActive === 0
    && shownFamilies.length === 0 && isSectionalQuery(search!) && families.length > 0;

  // What the grid actually renders: the substituted set when we found a better
  // phrasing, otherwise the shopper's own (empty) result.
  const gridProducts = suggested ? suggested.products : shownProducts;
  const gridPackages = suggested ? suggested.packages : shownPackages;
  const gridComposites = suggested ? suggested.composites : shownComposites;
  const gridFamilies = suggested ? suggested.families : sectionalFallback ? families : shownFamilies;
  const gridCount    = suggested ? suggested.count    : count;

  // What the shopper can actually SEE. gridCount is the server's count of grid
  // PRODUCTS only, and sectional pieces are deliberately kept out of the grid —
  // they collapse into one "Build yours" family card. So a search for a
  // sectional collection by name rendered a family card above the words
  // "0 products found", on the same screen (measured 2026-09-19: searching
  // "turner" showed the Turner Sectional card and a zero).
  //
  // That is not cosmetic. 212 published sectional pieces across 33 families, 24
  // of them with stock, answer a name search that way — Long Island, Tori,
  // Remington, Staley, Amelia, Kimpton, Turner and the rest. It also poisons the
  // unmet-demand panel, because the shopper's search records results_count 0 and
  // reads back as "we do not carry it" for a collection sitting on the floor.
  //
  // Counting the cards rather than the rows fixes the contradiction without
  // touching the merchandising decision underneath it: pieces STAY out of the
  // grid, because a shopper looking for "Turner" wants the sectional, not nine
  // LSF/RSF/corner tiles.
  const gridShownCount = shownResultCount(gridCount, gridFamilies.length, gridPackages.length + gridComposites.length);

  const catHref = (c: string) => (c === 'Sectional' ? '/sectionals' : `/shop/${encodeURIComponent(c)}`);

  const title = search ? `Results for "${search}"`
    : sp.clearance ? (sp.room ? `${sp.room} Clearance` : 'Clearance') : 'Shop All';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      {/* First-party search event. Fired ONLY when the shopper actually
          searched — a room/filter browse is not a search and would drown the
          real queries. `count` is the server's total match count, not the
          length of the paged slice, so a search that matched nothing records
          results_count = 0. That zero is the most valuable row in the whole
          system: it is a customer naming something we do not carry, or do not
          call what they call it. `count` is deliberately the ORIGINAL query's
          count, never the did-you-mean substitute's — correcting the words on
          screen must not erase the fact that the shopper's own words found
          nothing. */}
      {search && (
        <TrackEvent
          type="search"
          query={search}
          /* The shopper's OWN words, and everything those words surfaced —
             products PLUS the sectional families and packages the grid does not
             hold. Deliberately the un-substituted sets (`count`, `shownFamilies`,
             `shownPackages`), never the grid* ones.
             This is NOT the substitution rule bending: a family match is the
             shopper's own term hitting a collection we showed them, not a
             did-you-mean. Recording 0 there said "we do not carry it" about a
             sectional sitting on the floor — 13 terms and 19 visitors read that
             way between 2026-08-01 and 09-19 (turner, liberty, gatlin,
             rendezvous, royster, the Tori queries), and searchSynonyms.js is
             curated FROM this table, so the lie compounds into the synonym map.
             A rescued term still records its own 0; `rescue.shown` settles that
             case and is untouched here. */
          resultsCount={shownResultCount(count, shownFamilies.length, shownPackages.length + shownComposites.length)}
          /* The did-you-mean outcome, recorded next to that 0 rather than
             instead of it. Without this the table cannot tell a term we
             genuinely do not carry from one the synonym map already answers —
             and utils/searchSynonyms.js is curated from exactly that table, so
             the ambiguity feeds back into the map. `shown` is the honest field:
             a suggestion can exist and still be filtered away above, in which
             case the shopper saw an empty shelf regardless. */
          rescue={
            suggestion?.via
              ? {
                  via:   suggestion.via,
                  term:  suggestion.suggestion,
                  count: suggestion.count ?? null,
                  shown: !!suggested,
                }
              : null
          }
        />
      )}

      {/* Header */}
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-brand-charcoal">{title}</h1>
        <p className="text-brand-charcoal-light mt-1">
          {/* "result" while searching, because a match can be a sectional family
              or a package card rather than a grid tile; browse keeps "products
              available", where the number really is the product total. */}
          {search
            ? `${gridShownCount} result${gridShownCount !== 1 ? 's' : ''} found`
            : `${gridCount} product${gridCount !== 1 ? 's' : ''} available`}
        </p>
        {/* Never substitute silently. The shopper sees their words came up empty
            and exactly what we searched instead — the link makes that
            substitution the real query, so it is shareable and bookmarkable. */}
        {suggested && suggestion?.suggestion && (
          <p className="text-brand-charcoal-light mt-2 text-sm">
            {foundThin ? (
              <>
                Only {count} match{count === 1 ? '' : 'es'} for{' '}
                <span className="font-semibold">&ldquo;{search}&rdquo;</span> — also showing results for{' '}
                <Link
                  href={buildHref(sp, { search: suggestion.suggestion })}
                  className="font-semibold text-brand-charcoal hover:underline"
                >
                  {suggestion.suggestion}
                </Link>
                .
              </>
            ) : (
              <>
                No matches for <span className="font-semibold">&ldquo;{search}&rdquo;</span> — showing results for{' '}
                <Link
                  href={buildHref(sp, { search: suggestion.suggestion })}
                  className="font-semibold text-brand-charcoal hover:underline"
                >
                  {suggestion.suggestion}
                </Link>{' '}
                instead.
              </>
            )}
          </p>
        )}
        {sectionalFallback && (
          <p className="text-brand-charcoal-light mt-2 text-sm">
            No exact match for <span className="font-semibold">&ldquo;{search}&rdquo;</span> — here are the
            sectionals we have.
          </p>
        )}
        {/* "do you take layaways" returned a blank page (2026-09-12). A policy
            question has no product answer, so point it at the page that has one
            — whether or not the fallback search found products. */}
        {search && /lay[\s-]?aways?/i.test(search) && (
          <p className="mt-2 text-sm text-brand-charcoal">
            Yes, we offer layaway &mdash;{' '}
            <Link href="/layaway" className="font-semibold text-brand-yellow-dark hover:underline">
              here&rsquo;s how to get started
            </Link>
            .
          </p>
        )}
        {search && (
          <Link href="/shop" className="text-sm text-brand-yellow-dark hover:underline mt-2 inline-block">
            Clear search
          </Link>
        )}
      </div>

      <div className="flex gap-8">
        {/* Left rail — filters FIRST, then categories.
            Order matters: there are 125 distinct categories, and listing them
            all above the filters buried the filters ~2000px down the page, well
            past where anyone scrolls. Filters are the primary retail control;
            the category long tail is a nav aid. The category list is capped and
            scrolls inside itself for the same reason. */}
        <aside className="hidden lg:block w-56 shrink-0">
          {/* Filters stay available while searching — narrowing a result set is
              exactly when they earn their keep. */}
          {facets && <ShopFilters facets={facets} sp={sp} />}
          {!search && (
            <nav className="space-y-1 mt-6 border-t border-brand-border pt-4">
              <h2 className="text-xs font-semibold text-brand-charcoal uppercase tracking-wider mb-2">Categories</h2>
              <div className="max-h-72 overflow-y-auto pr-1 -mr-1">
                <Link
                  href="/shop"
                  className="block px-2 py-1.5 text-sm font-medium text-brand-charcoal bg-brand-warm-gray rounded-md"
                >
                  All Products
                </Link>
                {categories.map(cat => {
                  const mapped = CATEGORY_MAP[cat];
                  return (
                    <Link
                      key={cat}
                      href={catHref(cat)}
                      className="block px-2 py-1.5 text-sm text-brand-charcoal-light hover:text-brand-charcoal
                        hover:bg-brand-warm-gray rounded-md transition-colors"
                    >
                      {mapped?.icon || '📦'} {mapped?.label || cat}
                    </Link>
                  );
                })}
              </div>
            </nav>
          )}
        </aside>

        {/* Product grid */}
        {/* min-w-0: see shop/[category] — the pill strip otherwise widens the page. */}
        <div className="flex-1 min-w-0">
          {/* Sort — Links, not a <select>, so the whole rail stays server-rendered
              and each sort is a real shareable URL. */}
          <div className="flex items-center justify-between gap-4 mb-4 flex-wrap">
            <div className="text-sm text-brand-charcoal-light">
              {nActive > 0 && (
                <span>
                  {gridCount} match{gridCount !== 1 ? 'es' : ''} ·{' '}
                  <Link href={buildHref({ search }, {})} className="text-brand-yellow-dark hover:underline">
                    Clear filters
                  </Link>
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1 text-xs">
              <span className="text-brand-charcoal-light mr-1">Sort</span>
              {SORTS.map(s => {
                const active = (sp.sort ?? '') === s.value;
                return (
                  <Link
                    key={s.value || 'featured'}
                    href={buildHref(sp, { sort: s.value || null })}
                    aria-current={active ? 'true' : undefined}
                    className={`px-2.5 py-1 rounded-full border transition-colors whitespace-nowrap ${
                      active
                        ? 'border-brand-yellow bg-brand-yellow/10 text-brand-charcoal font-semibold'
                        : 'border-brand-border text-brand-charcoal-light hover:border-brand-charcoal-light'
                    }`}
                  >
                    {s.label}
                  </Link>
                );
              })}
            </div>
          </div>

          {/* Mobile filters — the rail is desktop-only, so surface the active
              state and a way out rather than stranding phone shoppers. */}
          {facets && (
            <details className="lg:hidden mb-4 border border-brand-border rounded-lg">
              <summary className="px-4 py-2.5 text-sm font-semibold text-brand-charcoal cursor-pointer">
                Filter{nActive > 0 ? ` (${nActive})` : ''}
              </summary>
              <div className="px-4 pb-4">
                <ShopFilters facets={facets} sp={sp} />
              </div>
            </details>
          )}

          {/* Mobile category pills */}
          {!search && (
            <div className="lg:hidden flex gap-2 overflow-x-auto pb-4 mb-4 -mx-1 px-1">
              <Link href="/shop"
                className="shrink-0 px-4 py-2 rounded-full text-xs font-medium bg-brand-charcoal text-white">
                All
              </Link>
              {categories.slice(0, 8).map(cat => (
                <Link key={cat} href={`/shop/${encodeURIComponent(cat)}`}
                  className="shrink-0 px-4 py-2 rounded-full text-xs font-medium border border-brand-border
                    text-brand-charcoal-light hover:border-brand-yellow transition-colors whitespace-nowrap">
                  {CATEGORY_MAP[cat]?.label || cat}
                </Link>
              ))}
            </div>
          )}

          {/* Bundles as set cards, not five near-identical piece tiles */}
          <PackageCards packages={gridPackages} />

          {/* Non-packaged collections collapsed to one card each (room browse) */}
          <CollectionCards collections={collectionCards} />

          {/* Sectionals as family cards (built via the wizard), not piece tiles */}
          <SectionalFamilyCards families={gridFamilies} />

          {gridProducts.length > 0 || gridComposites.length > 0 ? (
            <>
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
                {gridComposites.map(c => (
                  <CompositeCard key={c.id} pkg={c} />
                ))}
                {gridProducts.map(p => (
                  <ProductCard key={p.id} product={p} />
                ))}
              </div>
              {/* Room browse shows the whole room already, and a did-you-mean
                  substitution is displaying a DIFFERENT query's results — paging
                  either would page a set the URL does not describe. */}
              {!roomBrowse && !suggested && (
                <Pagination
                  page={page}
                  total={pageCount(count)}
                  hrefFor={(n) => buildHref(sp, { page: n > 1 ? String(n) : null })}
                />
              )}
            </>
          ) : gridFamilies.length === 0 && gridPackages.length === 0 && collectionCards.length === 0 ? (
            <div className="text-center py-20 text-brand-charcoal-light">
              <div className="text-4xl mb-4">📦</div>
              <p>{search ? `No products match "${search}".` : 'No products found. Check back soon!'}</p>
              {search && (
                <>
                  <Link href="/shop" className="text-brand-yellow-dark hover:underline mt-2 inline-block">
                    Browse all products
                  </Link>
                  <p className="mt-4 text-sm">
                    We can often order what isn&rsquo;t listed. Call{' '}
                    <a href={`tel:${SHOWROOMS[0].phone.replace(/\D/g, '')}`} className="text-brand-yellow-dark hover:underline">
                      {SHOWROOMS[0].phone}
                    </a>{' '}
                    and ask.
                  </p>
                  {/* Not everything typed here is a product. The 2026-09-04 sweep of
                      zero-result searches turned up "careers", "job openings",
                      "irondale store" and "store hous"[sic] — people using the
                      product search as site navigation, because an empty state that
                      only offers more products has nowhere for them to go. No search
                      fix can ever answer those; a signpost can. */}
                  <p className="mt-8 text-sm">
                    Looking for something other than furniture?{' '}
                    <Link href="/locations" className="text-brand-yellow-dark hover:underline">
                      Store hours &amp; locations
                    </Link>
                    {' · '}
                    <Link href="/careers" className="text-brand-yellow-dark hover:underline">
                      Careers
                    </Link>
                    {' · '}
                    <Link href="/contact" className="text-brand-yellow-dark hover:underline">
                      Contact us
                    </Link>
                  </p>
                </>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

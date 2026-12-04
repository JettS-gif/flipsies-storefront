// The old GoDaddy store's product URLs: /shop/ols/products/<slug>[/v/<variant>].
//
// That store is gone, but its Meta catalog ("Flipsies", fed by the GoDaddy app)
// is still live and still links every product here. Meta's catalog product
// tiles sent ~19k paid-social sessions to these URLs Aug–Nov 2026 (47% of all
// site traffic in GA4), and every one hit our 404. Each old product now lands
// on the closest category we carry — most of that catalog was never our stock
// (Theodore Alexander, Maitland-Smith…), so a category, not a product, is the
// honest match.
//
// The map was generated 2026-12-04 from every /shop/ols slug seen in
// site_events: longest live category name contained in the slug, else a room
// by keyword, else /shop. Destinations were checked live to return 200.
import map from './legacyGodaddyRedirects.json';

const MAP = map as Record<string, string>;

/** Where an old GoDaddy path should land. `segments` are the parts after /shop/ols. */
export function legacyGodaddyDestination(segments: string[] | undefined): string {
  const parts = (segments || []).filter(Boolean);
  // /shop/ols/products/<slug>/v/<variant> → the slug alone decides.
  if (parts[0] === 'products' && parts[1]) {
    const slug = decodeURIComponent(parts[1]).toLowerCase();
    return MAP[slug] || '/shop';
  }
  return '/shop';
}

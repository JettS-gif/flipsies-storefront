import { describe, it, expect } from 'vitest';
import { legacyGodaddyDestination } from './legacyGodaddy';
import map from './legacyGodaddyRedirects.json';

describe('old GoDaddy store URLs', () => {
  it('sends the busiest dead links to a matching category', () => {
    expect(legacyGodaddyDestination(['products', 'francesco-molon-burl-wood-curio-cabinet-individually-bevelled-glass-panes'])).toBe('/shop/curio-cabinet');
    expect(legacyGodaddyDestination(['products', 'athens-sofa-in-bandero-tobacco'])).toBe('/shop/sofa');
    expect(legacyGodaddyDestination(['products', 'theodore-alexander-circular-dining-extending-mahogany-jupe-table'])).toBe('/shop/dining-table');
  });
  it('ignores the /v/<variant> suffix', () => {
    expect(legacyGodaddyDestination(['products', 'flipsies-upholstery-genuine-leather-manual-swivel-recliners', 'v', 'FLP-PHL-LTH-RCL-RC-GRY']))
      .toBe(legacyGodaddyDestination(['products', 'flipsies-upholstery-genuine-leather-manual-swivel-recliners']));
  });
  it('an unknown slug or bare /shop/ols lands on the full catalog, never a 404', () => {
    expect(legacyGodaddyDestination(['products', 'never-seen-before'])).toBe('/shop');
    expect(legacyGodaddyDestination(undefined)).toBe('/shop');
    expect(legacyGodaddyDestination(['collections', 'x'])).toBe('/shop');
  });
  it('every destination is an internal storefront path and none chains through a known redirect', () => {
    for (const d of Object.values(map as Record<string, string>)) {
      expect(d).toMatch(/^\/(shop(\/[a-z0-9-]+)?|sectionals)$/);
      expect(['/shop/sectional', '/shop/sectionals', '/shop/home-office', '/shop/deals']).not.toContain(d);
    }
  });
});

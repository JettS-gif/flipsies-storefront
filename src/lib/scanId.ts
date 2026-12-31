// This tab's showroom scan of a product (a floor tag -> /scan/[sku] -> /product/<id>?scan=<id>).
// Read in the browser so product pages stay statically cached. The id moves from the URL into
// sessionStorage, keyed by product, so a shared or bookmarked link doesn't carry someone else's
// scan while a reload in the same tab keeps it. Shared by the delivery-quote card and the
// call-for-price block (the in-store price is shown only to a scanner).

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readScanId(productId: string): string | null {
  try {
    const key = `flipsies_scan_${productId}`;
    const fromUrl = new URL(window.location.href).searchParams.get('scan');
    if (fromUrl && UUID.test(fromUrl)) sessionStorage.setItem(key, fromUrl);
    const id = sessionStorage.getItem(key);
    return id && UUID.test(id) ? id : null;
  } catch {
    return null;   // private mode / storage off: behaves as an unscanned visit
  }
}

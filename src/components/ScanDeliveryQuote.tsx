'use client';

// ── Showroom scan → delivery quote (Jett 2026-12-03) ───────────────────────
// A floor tag lands here via /scan/[sku] → /product/<id>?scan=<scan id>. For
// that shopper only, offer the delivery quote right under the buttons. It is an
// OFFER, never a gate (Jett's call): the product page is what they scanned for.
// Filling it in saves a lead tied to this scan (product + showroom) and pings
// the rep on the clock at that store.
//
// Reads the URL on the client so the product page stays statically cached.
// The id moves from the URL into sessionStorage, keyed by product, so a shared
// or bookmarked link doesn't carry someone else's scan, while a reload in the
// same tab still shows the card.

import { useEffect, useState, useSyncExternalStore } from 'react';
import CheckDelivery from '@/components/CheckDelivery';
import { trackEvent } from '@/lib/analytics';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const noSubscribe = () => () => {};

/** This tab's scan of this product: the URL's ?scan= first (kept for reloads), else the stored one. */
function readScanId(productId: string): string | null {
  try {
    const key = `flipsies_scan_${productId}`;
    const fromUrl = new URL(window.location.href).searchParams.get('scan');
    if (fromUrl && UUID.test(fromUrl)) sessionStorage.setItem(key, fromUrl);
    const id = sessionStorage.getItem(key);
    return id && UUID.test(id) ? id : null;
  } catch {
    return null;   // private mode / storage off: no card, the page works as before
  }
}

export default function ScanDeliveryQuote({ productId }: { productId: string }) {
  // Server (and the cached page) render nothing; the browser reads its own scan.
  const scanId = useSyncExternalStore(noSubscribe, () => readScanId(productId), () => null);
  const [open, setOpen] = useState(false);

  // Drop ?scan= from the address bar once it's stored, so a copied link doesn't carry it.
  useEffect(() => {
    if (!scanId) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has('scan')) return;
    url.searchParams.delete('scan');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }, [scanId]);

  if (!scanId) return null;

  if (!open) {
    return (
      <div className="mt-6 rounded-2xl border-2 border-brand-yellow bg-brand-yellow-light p-5">
        <p className="text-base font-semibold text-brand-charcoal">Taking this one home?</p>
        <p className="text-sm text-brand-charcoal-light mt-1">
          See your delivery price and open dates. Takes about 30 seconds.
        </p>
        <button
          type="button"
          onClick={() => { setOpen(true); trackEvent('scan_quote_open', { product_id: productId }); }}
          className="btn-brand mt-4 w-full sm:w-auto px-6 py-3 text-base"
        >
          Get my delivery quote
        </button>
      </div>
    );
  }

  return (
    <div className="mt-6">
      <CheckDelivery
        source="qr_scan"
        scanEventId={scanId}
        heading="Delivery to your home"
        blurb="Enter your address for delivery dates and pricing. We'll save this piece with your quote."
      />
    </div>
  );
}

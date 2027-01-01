// ── Storefront packages ─────────────────────────────────────────────────────
//
// A package is a bundle of products sold at one group price (bedroom suite,
// table + 4 chairs). The grid merchandises a collection as ONE package card
// instead of five near-identical piece tiles — same play as the sectional
// family cards, one level up.
//
// Two kinds come back (the backend gates on is_published AND status='active'):
//   'package'   — a bundle of separately-sold pieces, published only with a real
//                 vendor price break. Renders as a set card.
//   'composite' — ONE object shipped as several SKUs (bed = HB/FB + rail, table =
//                 top + base). It is the only listing for that item — its pieces are
//                 unpublished (Jett 2026-12-30) — so it renders like a product tile,
//                 wherever its category would. See lib/composites.ts.
//
// The endpoint never returns cost or unit counts; components carry an
// `in_stock` boolean only. Mirrors the /storefront/products contract.

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'https://deliverdesk-backend-production.up.railway.app';

// Both package reads are gated by the shared secret — see catalogAuth() in
// lib/api.ts for why the variable must not be NEXT_PUBLIC_ and why this may
// only be attached to endpoints the browser never calls. Both fetchers below
// are reached solely from server components (app/package/[id]/page.tsx and the
// shop pages), verified 2026-08-20.
import type { Landing } from '@/lib/productLanding';
import { catalogAuth, serverUa } from './api';

export interface PackageItem {
  id: string;
  sku: string;
  name: string;
  collection: string | null;
  room: string | null;
  category: string | null;
  type: string | null;
  retail_price: number | null;
  /** An MLily piece: its own price is withheld online, the bundle's is not (lib/callForPrice.ts). */
  call_for_price?: boolean;
  images: string[] | null;
  qty: number;
  in_stock: boolean;
  /** False when the piece has no product page of its own (a composite's rail). */
  listed?: boolean;
  vendor?: { name: string } | null;
}

export interface StorefrontPackage {
  id: string;
  name: string;
  sku: string | null;
  description: string | null;
  kind?: 'package' | 'composite';
  price: number;
  images: string[];
  /** Sum of component retail x qty — computed server-side, never stored. */
  compare_at_price: number;
  /** compare_at_price - price, floored at 0. */
  savings: number;
  /** Badge for the card; derived from the components' collection. */
  collection: string | null;
  room: string | null;
  category: string | null;
  /** True only when EVERY component can be covered. */
  in_stock: boolean;
  item_count: number;
  items: PackageItem[];
}

export interface PackageQuery {
  search?: string;
  collection?: string;
  room?: string;
  category?: string;
  kind?: 'package' | 'composite';
  limit?: number;
  offset?: number;
}

/**
 * Fetch published packages. Revalidates on the same 60s cadence as products
 * (lib/api.ts) so a price or publish flip shows up within the minute.
 */
export async function fetchPackages(q: PackageQuery = {}): Promise<StorefrontPackage[]> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  }
  const res = await fetch(`${API_BASE}/storefront/packages${qs.toString() ? `?${qs}` : ''}`, {
    next: { revalidate: 60 },
    headers: { ...serverUa(), ...catalogAuth() },
  });
  if (!res.ok) return [];
  const json = await res.json();
  return (json?.data as StorefrontPackage[]) || [];
}

/** A package sale tag's QR carries the package SKU; resolve it to the package id (published only). */
export async function fetchPackageIdBySku(sku: string): Promise<string | null> {
  const res = await fetch(`${API_BASE}/storefront/packages/scan/${encodeURIComponent(sku)}`, {
    next: { revalidate: 60 },
    headers: { ...serverUa(), ...catalogAuth() },
  });
  if (!res.ok) return null;
  const json = await res.json();
  return typeof json?.id === 'string' ? json.id : null;
}

/** The package, or where its old link should land when it is no longer listed. */
export async function fetchPackage(id: string): Promise<{ pkg: StorefrontPackage | null; landing: Landing | null }> {
  // ?gone=1 for the same reason as api.getProduct: a 404 never replaces Next's stored copy.
  const res = await fetch(`${API_BASE}/storefront/packages/${id}?gone=1`, {
    next: { revalidate: 60 },
    headers: { ...serverUa(), ...catalogAuth() },
  });
  if (!res.ok) return { pkg: null, landing: null };
  const body = await res.json();
  return body?.gone ? { pkg: null, landing: body.landing ?? null } : { pkg: body as StorefrontPackage, landing: null };
}

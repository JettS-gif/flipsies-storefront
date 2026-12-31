// Flat-rate freight past our own trucks (Jett 2026-12-31).
//
// DISPLAY ONLY. The backend decides whether a cart qualifies and what it pays
// (DeliverDeskBackEnd utils/storefrontFreight.js); these numbers exist for pages
// that have no cart to ask about. Its test fails if the two disagree.

import { DELIVERY } from './policy';

export const FREIGHT_FEE_UNDER_500 = 300;
export const FREIGHT_FEE_500_PLUS = 350;
export const FREIGHT_MIN_MERCHANDISE = 400;
export const FREIGHT_MAX_MILES = 1000;

/** The flat fee at this distance, or null when it has to be quoted. */
export function freightFee(miles: number | null | undefined): number | null {
  if (miles == null || !Number.isFinite(miles)) return null;
  if (miles <= DELIVERY.quotedMaxMiles || miles > FREIGHT_MAX_MILES) return null;
  return miles < 500 ? FREIGHT_FEE_UNDER_500 : FREIGHT_FEE_500_PLUS;
}

/**
 * `cart` for check-availability. A made-to-order fabric line returns undefined: it
 * is not in stock to ship, so the backend must not offer a flat rate for the cart.
 */
export function freightCartParam(
  items: Array<{ product_id?: string; package_id?: string; fabric_id?: string; qty: number }>,
): string | undefined {
  if (!items.length || items.some(i => i.fabric_id || !(i.package_id || i.product_id))) return undefined;
  return items.map(i => (i.package_id ? `k:${i.package_id}:${i.qty}` : `p:${i.product_id}:${i.qty}`)).join(',');
}

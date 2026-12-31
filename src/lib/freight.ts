// Freight estimates for shoppers past our own trucks (100+ miles).
//
// Rates are Jett's (2026-12-31), off our freight account: furniture is
// palletized and priced by distance and linear feet, and every order so far has
// fit under 8 linear feet, so distance is the only input. Under 500 miles has
// run $250-300, 500-1,000 about $350; past 1,000 we quote each one by hand.
//
// Furniture only. Accessories go by parcel at different prices, which is why
// the copy says so wherever an estimate shows.

import { DELIVERY } from './policy';

export const FREIGHT_MAX_ESTIMATE_MILES = 1000;

/** The estimate as customer-facing text, or null when it has to be quoted. */
export function freightEstimate(miles: number | null | undefined): string | null {
  if (miles == null || !Number.isFinite(miles)) return null;
  if (miles <= DELIVERY.quotedMaxMiles || miles > FREIGHT_MAX_ESTIMATE_MILES) return null;
  return miles < 500 ? '$250–$300' : 'about $350';
}

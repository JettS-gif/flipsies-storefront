// Call-for-price (Jett 2026-12-31): MLily sets minimum advertised prices that do not match ours,
// so the website must not show a price for its products. The backend strips the price from every
// public read (DeliverDeskBackEnd utils/callForPrice.js) and flags the item `call_for_price: true`;
// web checkout refuses it on its own. A bundle containing one keeps its own price and sells (Jett,
// same day: "Exempt the bundles" — the $499 complete-bed promo is bed + MLily Dreamer). This file
// is the one place the storefront asks the question, so a card and a PDP cannot disagree.

export const CALL_FOR_PRICE_LABEL = 'Call for our price';

export function isCallForPrice(x: { call_for_price?: boolean | null } | null | undefined): boolean {
  return x?.call_for_price === true;
}

// Showroom numbers, as on /contact.
export const SHOWROOM_PHONES = [
  { name: 'Hoover', display: '(205) 238-5076', href: 'tel:2052385076' },
  { name: 'Irondale', display: '(205) 957-4001', href: 'tel:2059574001' },
] as const;

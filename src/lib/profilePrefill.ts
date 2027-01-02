import type { PortalProfile } from './customerSession';

// What a signed-in customer's saved profile puts into checkout (Jett 2027-01-01 portal queue: "saved address
// into checkout"). Only fills a field the customer has left empty, so it never overwrites what they typed or a
// delivery slot restored with its own address.
export interface CheckoutFields {
  name: string; email: string; phone: string;
  street: string; city: string; stateCode: string; zip: string;
  pickupStore: '' | 'Hoover' | 'Irondale';
}

export function prefillFromProfile(cur: CheckoutFields, p: PortalProfile | null, addressLocked: boolean): Partial<CheckoutFields> {
  if (!p) return {};
  const out: Partial<CheckoutFields> = {};
  const fullName = [p.first_name, p.last_name].map(s => (s || '').trim()).filter(Boolean).join(' ');
  if (!cur.name.trim() && fullName) out.name = fullName;
  if (!cur.email.trim() && p.email) out.email = p.email.trim();
  const digits = String(p.phone || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  if (!cur.phone.trim() && digits.length === 10) out.phone = digits;
  // The address moves as a unit: half a saved address mixed into half a typed one is how a truck gets lost.
  const typedAny = [cur.street, cur.city, cur.zip].some(s => s.trim());
  if (!addressLocked && !typedAny && p.address && p.city && /^\d{5}(-\d{4})?$/.test(p.zip || '')) {
    out.street = p.address.trim(); out.city = p.city.trim(); out.zip = p.zip.trim();
    if (/^[A-Za-z]{2}$/.test(p.state || '')) out.stateCode = p.state.toUpperCase();
  }
  if (!cur.pickupStore) {
    if (/^hoover/i.test(p.store || '')) out.pickupStore = 'Hoover';
    else if (/^irondale/i.test(p.store || '')) out.pickupStore = 'Irondale';
  }
  return out;
}

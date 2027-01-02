import { describe, it, expect } from 'vitest';
import { prefillFromProfile, type CheckoutFields } from './profilePrefill';
import type { PortalProfile } from './customerSession';

const EMPTY: CheckoutFields = { name: '', email: '', phone: '', street: '', city: '', stateCode: 'AL', zip: '', pickupStore: '' };
const P: PortalProfile = { first_name: 'Jan', last_name: 'Hall', email: 'jan@example.com', phone: '+12055550100',
  address: '1 Main St', city: 'Hoover', state: 'AL', zip: '35244', store: 'Irondale Showroom', prefs: { sms_alerts: false, email_alerts: false } };

describe('prefillFromProfile', () => {
  it('fills an empty checkout from the profile', () => {
    expect(prefillFromProfile(EMPTY, P, false)).toEqual({ name: 'Jan Hall', email: 'jan@example.com', phone: '2055550100',
      street: '1 Main St', city: 'Hoover', zip: '35244', stateCode: 'AL', pickupStore: 'Irondale' });
  });
  it('never overwrites what the customer typed', () => {
    const r = prefillFromProfile({ ...EMPTY, name: 'J', email: 'x@y.z', street: '9 Oak' }, P, false);
    expect(r.name).toBeUndefined(); expect(r.email).toBeUndefined(); expect(r.street).toBeUndefined(); expect(r.city).toBeUndefined();
  });
  it('leaves a restored delivery-slot address alone', () => {
    expect(prefillFromProfile(EMPTY, P, true).street).toBeUndefined();
  });
  it('skips an incomplete saved address', () => {
    expect(prefillFromProfile(EMPTY, { ...P, zip: '' }, false).street).toBeUndefined();
  });
  it('no profile, no change', () => {
    expect(prefillFromProfile(EMPTY, null, false)).toEqual({});
  });
});

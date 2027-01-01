'use client';

// ShippingQuoteRequest — what an out-of-radius shopper sees instead of a dead end.
//
// Until 2026-09-23 checkout told anyone past 100 miles to phone the store and
// stopped there. The business ships: Fort Worth, Warrensburg and Milton all
// went out in September at roughly $1,195 of merchandise plus $343 of freight.
// And the demand is measured, not assumed — 63 of 177 captured leads are
// outside the radius, averaging 868 miles, 43 of them inside 1,000 miles where
// LTL is still economic. One customer 958 miles away reached this exact screen,
// phoned, and bought. The sale survived because she called; this is so the next
// one does not have to.
//
// Two deliberate restraints in the copy:
//
//   1. A cart that qualifies for flat-rate freight never gets here; it books at
//      checkout. This is for the rest, so it says why, and only names the flat
//      fee when adding to the cart would earn it.
//   2. "Usually about a week" is an ESTIMATE, not a promise (Jett: "I don't
//      think it should be a guarantee but it's a solid estimate"). A retailer
//      whose About page promises no fake sales does not get to invent a
//      delivery guarantee either, and the honest version still beats every
//      national's published SLA.

import { isUsPhone, PHONE_ERROR } from '@/lib/phonePattern';
import { useState } from 'react';
import { api } from '@/lib/api';
import { freightFee, FREIGHT_MAX_MILES, FREIGHT_MIN_MERCHANDISE } from '@/lib/freight';

export interface ShippingQuoteCartLine {
  sku?: string;
  name?: string;
  qty?: number;
  unit_price?: number;
}

interface Props {
  distanceMiles?: number;
  storePhone: string;
  /** Prefilled from whatever checkout already collected — never re-ask. */
  defaults?: {
    name?: string;
    email?: string;
    phone?: string;
    address?: string;
    city?: string;
    state?: string;
    zip?: string;
  };
  cart?: ShippingQuoteCartLine[];
  cartTotal?: number;
  /** The backend's reason this cart has no flat freight rate. */
  reason?: string;
}

export default function ShippingQuoteRequest({
  distanceMiles,
  storePhone,
  defaults = {},
  cart = [],
  cartTotal,
  reason,
}: Props) {
  const [name, setName]   = useState(defaults.name  ?? '');
  const [email, setEmail] = useState(defaults.email ?? '');
  const [phone, setPhone] = useState(defaults.phone ?? '');
  const [note, setNote]   = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent]       = useState(false);
  const [error, setError]     = useState<string | null>(null);

  const far = distanceMiles != null && distanceMiles > FREIGHT_MAX_MILES;
  const fee = freightFee(distanceMiles);
  const short = reason === 'below_minimum' && cartTotal != null ? FREIGHT_MIN_MERCHANDISE - cartTotal : 0;
  const tel = storePhone.replace(/\D/g, '');

  async function submit() {
    if (!email.trim() && !phone.trim()) {
      setError('Add an email address or a phone number so we can send the quote.');
      return;
    }
    if (phone.trim() && !isUsPhone(phone)) {
      setError(PHONE_ERROR);
      return;
    }
    setSending(true);
    setError(null);
    try {
      await api.requestShippingQuote({
        name: name.trim() || undefined,
        email: email.trim() || undefined,
        phone: phone.trim() || undefined,
        address: defaults.address,
        city: defaults.city,
        state: defaults.state,
        zip: defaults.zip,
        distance_miles: distanceMiles,
        cart,
        cart_total: cartTotal,
        customer_note: note.trim() || undefined,
      });
      setSent(true);
    } catch {
      // Never strand them: the phone number is always the fallback, and it is
      // right there in the error.
      setError('That didn’t send. Please try again, or call us and we’ll quote it on the spot.');
    } finally {
      setSending(false);
    }
  }

  if (sent) {
    return (
      <div className="rounded-lg border-2 border-brand-green bg-brand-green/5 px-4 py-5 text-sm">
        <p className="font-semibold text-brand-charcoal mb-2">Got it — we’ll be in touch with a shipping quote.</p>
        <p className="text-brand-charcoal-light">
          We’ve saved your cart with the request, so you won’t need to build it again.
          If you’d rather sort it now, call us at{' '}
          <a href={`tel:${tel}`} className="underline font-medium">{storePhone}</a>.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-lg border-2 border-brand-yellow bg-brand-yellow-light px-4 py-5 text-sm">
      <p className="font-semibold text-brand-charcoal mb-2">
        We ship nationwide — let’s get you a freight quote
      </p>

      <p className="text-brand-charcoal-light mb-3">
        You’re about {distanceMiles != null ? `${Math.round(distanceMiles)} miles` : 'outside'} from our
        showrooms, so this is past our own delivery trucks. We ship anywhere in the lower 48 by freight
        instead.{' '}
        {far ? (
          <>
            At this distance freight can get expensive, and we’d rather tell you that up front than
            after you’ve waited on a number. Send the request and we’ll price it honestly — if it
            doesn’t make sense, we’ll say so.
          </>
        ) : (
          <>
            For pieces we have in stock, delivery is usually about a week — a day or two to reach the
            freight line, then two or three days on the road. That’s typical, not a guarantee.
          </>
        )}
      </p>

      {fee && short > 0 ? (
        <p className="text-brand-charcoal-light mb-4">
          Freight to your area is a flat{' '}
          <span className="font-semibold text-brand-charcoal">${fee}</span> on orders of
          ${FREIGHT_MIN_MERCHANDISE} or more. Add ${short.toFixed(2)} to your cart and you can book it
          online now, or send the request and we’ll quote this order as it is.
        </p>
      ) : (
        <p className="text-brand-charcoal-light mb-4">
          Freight depends on size and where it’s going, so we quote it rather than guess.
          Tell us where to send it and we’ll come back with a real number.
        </p>
      )}

      <p className="text-brand-charcoal-light mb-4">
        Freight comes to your door. Bringing it inside and setting it up are only part of our local
        delivery.
      </p>

      {/* Not a <form>: this renders inside the checkout form, and a nested form is invalid. */}
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <input
            type="text" value={name} onChange={e => setName(e.target.value)}
            placeholder="Your name"
            className="w-full rounded-md border border-brand-charcoal/20 px-3 py-2"
          />
          <input
            type="tel" value={phone} onChange={e => setPhone(e.target.value)}
            placeholder="Phone"
            className="w-full rounded-md border border-brand-charcoal/20 px-3 py-2"
          />
        </div>
        <input
          type="email" value={email} onChange={e => setEmail(e.target.value)}
          placeholder="Email"
          className="w-full rounded-md border border-brand-charcoal/20 px-3 py-2"
        />
        <textarea
          value={note} onChange={e => setNote(e.target.value)}
          placeholder="Anything we should know? (delivery access, timing, stairs…)"
          rows={2}
          className="w-full rounded-md border border-brand-charcoal/20 px-3 py-2"
        />

        {error && <p className="text-red-700">{error}</p>}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={submit} disabled={sending}
            className="btn-brand text-base px-6 py-2.5 disabled:opacity-60"
          >
            {sending ? 'Sending…' : 'Request a shipping quote'}
          </button>
          <a href={`tel:${tel}`} className="text-brand-charcoal-light underline">
            or call {storePhone}
          </a>
        </div>
      </div>
    </div>
  );
}

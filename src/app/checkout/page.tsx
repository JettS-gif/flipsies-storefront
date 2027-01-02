'use client';

import { useState, useEffect, useRef, useMemo, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useCart, type CartItem } from '@/context/CartContext';
import { canContinueFulfillment } from '@/lib/checkoutReadiness';
import { freightCartParam } from '@/lib/freight';
import { US_PHONE_PATTERN } from '@/lib/phonePattern';
import { leadSignature, shouldSendLead } from '@/lib/checkoutLead';
import { addDaysCT, earliestFulfillmentDateCT, NEXT_DAY_CUTOFF_LABEL } from '@/lib/ct';
import { trackEvent } from '@/lib/analytics';
import { visitorId, track } from '@/lib/siteEvents';
import { purchased } from '@/lib/events';
import { checkoutLeadCaptured } from '@/lib/googleLead';
import { Elements, PaymentElement, useStripe, useElements } from '@stripe/react-stripe-js';
import { getStripe } from '@/lib/stripe';
import { api, type AvailableSlot, type CheckAvailabilityResponse } from '@/lib/api';
import { loadStoredSlot, saveStoredSlot, clearStoredSlot } from '@/lib/deliverySlot';
import { isSignedIn, portalGetProfile } from '@/lib/customerSession';
import { prefillFromProfile } from '@/lib/profilePrefill';
import { DELIVERY } from '@/lib/policy';
import { stripeReturnOutcome, PAYMENT_NOT_COMPLETED_MESSAGE } from '@/lib/stripeReturn';
import Link from 'next/link';
import ShippingQuoteRequest from '@/components/ShippingQuoteRequest';

// GA4 purchase must survive the Stripe redirect-return, which reloads the
// page and clears cart + component state. So we stash the payload at
// intent-creation (cart still populated) and fire once from whichever
// success path runs — removed-before-fire guarantees exactly one event.
const PENDING_PURCHASE_KEY = 'flipsies_pending_purchase';

function toGaItems(items: CartItem[]) {
  return items.map((i) => ({
    item_id:       i.sku || i.product_id,
    item_name:     i.name,
    price:         i.price,
    quantity:      i.qty,
    item_category: i.category || undefined,
  }));
}

function firePurchase() {
  try {
    const raw = sessionStorage.getItem(PENDING_PURCHASE_KEY);
    if (!raw) return;
    sessionStorage.removeItem(PENDING_PURCHASE_KEY); // fire exactly once
    const payload = JSON.parse(raw);
    trackEvent('purchase', payload);
    // First-party half, inside the SAME remove-before-fire guard so it inherits
    // the exactly-once property rather than needing its own. Deliberately not
    // routed through lib/events.purchased()'s GA4 path — GA4 is already covered
    // by the line above, and double-firing would double-count revenue, which is
    // the one number nobody forgives being wrong.
    purchased(
      payload?.transaction_id || '',
      Number(payload?.value) || 0,
      Array.isArray(payload?.items) ? payload.items.length : 0,
    );
  } catch { /* sessionStorage/JSON unavailable — skip */ }
}

// Format a YYYY-MM-DD date as "Mon, Apr 13" etc. without pulling in a date
// library. Explicitly uses noon so DST shifts don't trip the day boundary.
function formatDayLabel(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00`);
  return d.toLocaleDateString('en-US', {
    weekday: 'short',
    month:   'short',
    day:     'numeric',
  });
}

// ── Step indicators ──────────────────────────────────────────────

const STEPS = ['Info', 'Fulfillment', 'Payment', 'Confirmation'] as const;

function StepBar({ current }: { current: number }) {
  return (
    <div className="flex items-center gap-2 mb-8">
      {STEPS.map((label, i) => (
        <div key={label} className="flex items-center gap-2">
          <div
            className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
              i < current
                ? 'bg-brand-green text-white'
                : i === current
                ? 'bg-brand-yellow text-brand-charcoal'
                : 'bg-brand-warm-gray text-brand-charcoal-light'
            }`}
          >
            {i < current ? '✓' : i + 1}
          </div>
          <span
            className={`text-xs font-medium hidden sm:inline ${
              i === current ? 'text-brand-charcoal' : 'text-brand-charcoal-light'
            }`}
          >
            {label}
          </span>
          {i < STEPS.length - 1 && (
            <div className="w-6 sm:w-10 h-px bg-brand-border" />
          )}
        </div>
      ))}
    </div>
  );
}

// ── Payment form (uses Stripe Elements context) ──────────────────

// Stripe's own codes and nothing else: never the message, which can echo input.
function trackPaymentFailure(stage: string, e?: { type?: string; code?: string; decline_code?: string } | null) {
  track({
    event_type: 'payment_failed',
    payload: {
      stage,
      type: e?.type ?? null,
      code: e?.code ?? null,
      decline_code: e?.decline_code ?? null,
    },
  });
}

function PaymentForm({
  onSuccess,
  total,
  invoiceNumber,
}: {
  onSuccess: () => void;
  total: number;
  invoiceNumber: string;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!stripe || !elements) return;

    setProcessing(true);
    setError(null);

    const { error: stripeError } = await stripe.confirmPayment({
      elements,
      confirmParams: {
        return_url: `${window.location.origin}/checkout?status=success&invoice=${invoiceNumber}`,
      },
      redirect: 'if_required',
    });

    if (stripeError) {
      trackPaymentFailure('confirm', stripeError);
      setError(stripeError.message || 'Payment failed');
      setProcessing(false);
    } else {
      onSuccess();
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <h2 className="text-lg font-semibold text-brand-charcoal mb-4">Payment</h2>
      <div className="border border-brand-border rounded-lg p-4 mb-4">
        <PaymentElement onLoadError={(ev) => trackPaymentFailure('form_load', ev.error)} />
      </div>
      {error && (
        <p className="text-sm text-red-500 mb-4">{error}</p>
      )}
      <button
        type="submit"
        disabled={!stripe || processing}
        className="btn-brand w-full text-base py-3 disabled:opacity-50"
      >
        {processing ? 'Processing...' : `Pay $${total.toFixed(2)}`}
      </button>
    </form>
  );
}

// ── Main checkout page ───────────────────────────────────────────

export default function CheckoutPage() {
  const router = useRouter();
  const { items, subtotal, clearCart, itemCount } = useCart();

  const [step, setStep] = useState(0);
  // What the last abandoned-checkout lead send carried — see captureLead.
  const leadSent = useRef<string | null>(null);

  // Customer info
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');

  // Fulfillment
  const [fulfillmentType, setFulfillmentType] = useState<'delivery' | 'pickup'>('delivery');
  // Delivery address captured as DISCRETE FIELDS (2026-08-12, Jett: "separate
  // the fields ... this makes sure we capture all the data we need for a real
  // pairing").
  //
  // It used to be one freeform box, and routes/store.js ran decomposeAddress()
  // over whatever the customer typed — which works when they put the commas in
  // the right places and silently yields a NULL city/ZIP when they don't. That
  // is not a cosmetic gap: a partial address does not error, Google resolves it
  // to a street centroid and returns HTTP 200, so a truck routes to roughly the
  // right neighbourhood. 16 of 498 delivery orders carry no city or ZIP today.
  //
  // `address` below stays as a COMPOSED string because the availability API,
  // the stored-slot helper and the order payload all take one. The parts are
  // now the source of truth and the string is derived from them, rather than
  // the reverse.
  const [street, setStreet] = useState('');
  const [city, setCity]     = useState('');
  const [stateCode, setStateCode] = useState('AL'); // in-range deliveries are all AL
  const [zip, setZip]       = useState('');

  /**
   * The composed single-line address every existing consumer still expects:
   * the availability check, the stored slot, and the order payload's `address`.
   * Built in the canonical "street, city, ST zip" shape so decomposeAddress on
   * the backend parses it cleanly even for callers that only read the string.
   */
  const address = useMemo(() => {
    const tail = [stateCode.trim(), zip.trim()].filter(Boolean).join(' ');
    return [street.trim(), city.trim(), tail].filter(Boolean).join(', ');
  }, [street, city, stateCode, zip]);

  /** Every part present — what the backend's delivery guard requires. */
  const addressComplete =
    street.trim().length >= 4 && city.trim().length >= 2 &&
    stateCode.trim().length === 2 && /^\d{5}(-\d{4})?$/.test(zip.trim());

  // Invalidate a previously-checked slot whenever any part of the address
  // changes — otherwise a slot priced for the old address could be submitted
  // against the new one. Previously wired to the single input's onChange; it
  // has to watch all four now or editing just the ZIP would slip through.
  const addressKey = `${street}|${city}|${stateCode}|${zip}`;
  const lastAddressKeyRef = useRef(addressKey);
  useEffect(() => {
    if (lastAddressKeyRef.current === addressKey) return;
    lastAddressKeyRef.current = addressKey;
    setAvailability(null);
    setSelectedSlot(null);
    clearStoredSlot();
  }, [addressKey]);

  // Pickup state (Phase 2.B). No default store: it used to preselect
  // Hoover, so a shopper could book without ever choosing one. The date
  // picker starts at the next-day cutoff's earliest date (lib/ct.ts), the
  // same rule the delivery path uses. Time is a loose preset — "Any time" covers most customers,
  // specific windows help warehouse sequence the day.
  const [pickupStore, setPickupStore] = useState<'' | 'Hoover' | 'Irondale'>('');

  // A signed-in customer's saved details fill whatever is still empty once the profile arrives. The ref reads the
  // fields as they are at that moment, not as they were on mount, so a fast typist is never overwritten.
  const fieldsNow = useRef({ name, email, phone, street, city, stateCode, zip, pickupStore });
  fieldsNow.current = { name, email, phone, street, city, stateCode, zip, pickupStore };
  useEffect(() => {
    if (!isSignedIn()) return;
    const addressLocked = !!loadStoredSlot();
    let cancelled = false;
    (async () => {
      const r = await portalGetProfile();
      if (cancelled || !r.ok) return;
      const f = prefillFromProfile(fieldsNow.current, r.profile, addressLocked);
      if (f.name) setName(f.name);
      if (f.email) setEmail(f.email);
      if (f.phone) setPhone(f.phone);
      if (f.street && f.city && f.zip) { setStreet(f.street); setCity(f.city); setZip(f.zip); if (f.stateCode) setStateCode(f.stateCode); }
      if (f.pickupStore) setPickupStore(f.pickupStore);
    })();
    return () => { cancelled = true; };
  }, []);
  const [pickupDate,  setPickupDate]  = useState('');
  const [pickupTime,  setPickupTime]  = useState('Any time during business hours');

  // Earliest pickup date: tomorrow before 4 PM Central, the day after from then
  // on. Computed per render so a tab left open past the cutoff moves with it.
  // CENTRAL, not the shopper's clock. This is a client component, so
  // `new Date()` was the CUSTOMER's timezone and `.toISOString()` then
  // converted it to UTC before slicing — so a Central shopper after 7pm got a
  // minimum a day later than the rule requires, and valid pickup days
  // were silently unavailable. A shopper in another timezone got a different
  // answer again. The store's calendar is the only one that matters here.
  const minPickupDate = earliestFulfillmentDateCT();

  // No weekday rule. Pickups ran only Tue/Thu/Sat from 2026-07-04 until the
  // backend dropped it on 2026-08-23 (818d4a4, "pickups book on any open day
  // again"). That change missed this repo, so the website kept offering three
  // days a week for three weeks while the store booked any day. Both
  // showrooms are open seven days, so the cutoff is the only rule, and the
  // server enforces it (utils/storefrontOrder/slotGuards.js).

  /**
   * The dates a shopper may actually choose.
   *
   * Jett, 2026-09-04: *"the pickup scheduling is confusing and poorly
   * displayed… scheduling next day doesn't throw an error but pops up a bubble
   * saying value must be greater than that date… there is no indication of our
   * pick up schedule prior to the error."*
   *
   * The rules were already correct and already enforced — but only AFTER the
   * shopper committed. A native <input type="date"> cannot grey out weekdays,
   * so every invalid day still looked available, and the only feedback for the
   * old 48h rule was the browser's own `min` bubble, which says "value must be
   * greater than…" and explains nothing.
   *
   * So the picker becomes a list of valid dates instead. Nothing before the
   * earliest date is offered, so there is no invalid choice left to warn about.
   */
  const pickupDateOptions = useMemo(() => {
    const out: { value: string; label: string }[] = [];
    // Two weeks of days: plenty of choice without an endless list. Starts at
    // the earliest date, so the first option is already legal.
    for (let i = 0; i < 14; i++) {
      const ds = addDaysCT(i, minPickupDate);
      out.push({
        value: ds,
        // Noon-UTC anchored and formatted in UTC for the same reason the
        // weekday is: the label must name the store's day, not the browser's.
        label: new Date(`${ds}T12:00:00Z`).toLocaleDateString('en-US', {
          timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric',
        }),
      });
    }
    return out;
  }, [minPickupDate]);

  // Availability check state — tracks the /storefront/check-availability
  // roundtrip + the slot the customer picked. Response mirrors the backend
  // discriminated union so the JSX can switch on `availability?.status`.
  const [checkingAvail, setCheckingAvail]   = useState(false);
  const [availability, setAvailability]     = useState<CheckAvailabilityResponse | null>(null);
  const [selectedSlot, setSelectedSlot]     = useState<AvailableSlot | null>(null);
  const [availError, setAvailError]         = useState<string | null>(null);
  // "Pay now, call me to schedule" — see canContinueFulfillment for why a
  // logistics gap must never end the sale.
  const [scheduleByCall, setScheduleByCall] = useState(false);
  // Set from the order response when the server could NOT keep the picked slot
  // and deferred it to a call. The summary must stop showing that slot and its
  // fee, because neither was booked nor charged.
  const [serverScheduledByCall, setServerScheduledByCall] = useState(false);

  // Rehydrate a previously-picked slot from localStorage on mount. The
  // helper enforces both the 24h TTL and the next-day cutoff, so by the
  // time we get a truthy result it's guaranteed still valid. Pre-fills
  // the address input + selectedSlot so the customer doesn't have to
  // re-pick if they already chose one on the product page or home widget.
  useEffect(() => {
    const stored = loadStoredSlot();
    if (stored) {
      // Prefer the discrete parts. A slot saved before 2026-08-12 only has the
      // composed string, so fall back to splitting it — best-effort, and the
      // customer can correct any field before checking availability again.
      if (stored.street || stored.city || stored.zip) {
        setStreet(stored.street || '');
        setCity(stored.city || '');
        setStateCode(stored.state || 'AL');
        setZip(stored.zip || '');
      } else if (stored.address) {
        const parts = stored.address.split(',').map(s => s.trim()).filter(Boolean);
        setStreet(parts[0] || '');
        setCity(parts[1] || '');
        const tail = (parts[2] || '').match(/^([A-Za-z]{2})\s*(\d{5}(?:-\d{4})?)?$/);
        if (tail) { setStateCode(tail[1].toUpperCase()); setZip(tail[2] || ''); }
      }
      const rehydrated: AvailableSlot = {
        date:               stored.date,
        time_label:         stored.time_label,
        hour_label:         stored.hour_label,
        time_mins:          stored.time_mins,
        price:              stored.price,
        quote:              stored.quote,
        proximity_label:    stored.proximity_label,
        saturday_surcharge: stored.saturday_surcharge || 0,
      };
      setSelectedSlot(rehydrated);
      // Synthesize an availability response so the slot picker UI has
      // something to render. The list contains just the saved slot so
      // the customer can confirm it or click "Check Availability" again
      // to refresh.
      setAvailability({ status: 'in_range', slots: [rehydrated] });
    }
  }, []);

  // Payment
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [total, setTotal] = useState(0);
  // The server's tax, so the breakdown adds up to the server's total. The 10%
  // guess it replaces was wrong for every shipped order, which carries no tax.
  const [serverTax, setServerTax] = useState<number | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [creatingIntent, setCreatingIntent] = useState(false);
  // 409 now_special_order from /store/order: lines the cart showed "In Stock"
  // sold out before payment. A shortage no longer refuses the sale (Jett
  // 09-28: never reject payment over logistics) — the shopper either confirms
  // ordering it as a special order or goes back to the cart. Never silently
  // converted: they were promised stock, so they choose.
  const [specialOrderItems, setSpecialOrderItems] = useState<Array<{
    product_id: string;
    sku: string;
    name?: string | null;
    requested: number;
    qty_available: number;
  }> | null>(null);

  /**
   * Put the shopper back at the top of the page.
   *
   * The Pay button sits at the BOTTOM of a long step, and swapping the step's
   * content does not move the scroll position — so the confirmation renders
   * above where the shopper is standing and they are left looking at the
   * footer with no visible sign the payment worked. Jett, 2026-09-04, having
   * just paid: *"my one preference would be the order confirmed page snapping
   * the user back to top of page instead of leaving them in the footer after
   * payment is completed."*
   *
   * 'auto' rather than 'smooth': after a payment the shopper wants the
   * confirmation now, and an animated scroll reads as more waiting. Guarded
   * because this runs on the one path where the money has already moved — it
   * must never be the thing that throws.
   */
  function scrollToTop() {
    try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch { /* non-fatal */ }
  }

  // Payment redirect that came back without paying (stripeReturnOutcome).
  const [returnError, setReturnError] = useState<string | null>(null);

  // Handle return from Stripe redirect
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const outcome = stripeReturnOutcome(params);
    if (outcome === 'failed') {
      // Cart, slot and pending purchase stay as they are: a retry with the same
      // cart reuses the unpaid invoice (utils/storefrontOrder/reuse.js).
      trackPaymentFailure('redirect_return');
      setReturnError(PAYMENT_NOT_COMPLETED_MESSAGE);
      window.history.replaceState({}, '', '/checkout');
      return;
    }
    if (outcome === 'succeeded' || outcome === 'processing') {
      if (outcome === 'succeeded') firePurchase();
      else {
        try { sessionStorage.removeItem(PENDING_PURCHASE_KEY); } catch { /* non-fatal */ }
      }
      clearCart();
      clearStoredSlot();
      setInvoiceNumber(params.get('invoice') || '');
      setStep(3);
      // Same reason as the in-page path in handlePaymentSuccess: a browser can
      // restore the previous scroll offset across this redirect, dropping the
      // shopper into the footer with the confirmation off-screen above them.
      scrollToTop();
      // Clean URL
      window.history.replaceState({}, '', '/checkout');
    }
  }, [clearCart]);

  // Fire GA4 begin_checkout once, the moment the cart has hydrated with
  // items (itemCount is 0 pre-hydration, so the ref-guard emits a single
  // event when items are first present rather than on every re-render).
  const beganCheckout = useRef(false);
  useEffect(() => {
    if (!beganCheckout.current && itemCount > 0) {
      beganCheckout.current = true;
      trackEvent('begin_checkout', {
        currency: 'USD',
        value:    subtotal,
        items:    toGaItems(items),
      });
      // Same event, first-party. Rides the existing guard so the two channels
      // agree on what counted as a checkout start, and carries the cart value
      // so the dashboard can show reached-checkout vs completed without
      // needing GA4 to answer it.
      track({ event_type: 'begin_checkout', payload: { value: subtotal, item_count: itemCount } });
    }
  }, [itemCount, subtotal, items]);

  // Redirect if cart is empty and not on confirmation
  if (itemCount === 0 && step < 3) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-20 text-center">
        <h1 className="text-2xl font-bold text-brand-charcoal mb-3">Your cart is empty</h1>
        <Link href="/shop" className="btn-brand text-base px-8 py-3 mt-4 inline-block">
          Shop Now
        </Link>
      </div>
    );
  }

  // Step 1: Customer info
  function handleInfoSubmit(e: FormEvent) {
    e.preventDefault();

    // Capture the lead HERE, at the moment they commit their details and move
    // toward payment. The invoice is not created until the Stripe step, so
    // anyone who leaves before that previously vanished without trace —
    // measured 2026-08-05: 2 shoppers reached checkout, 0 invoices, 0 leads.
    //
    // Deliberately NOT awaited and deliberately swallowing every error. This is
    // the money path: a lost lead costs a phone call, a blocked checkout costs
    // the sale. Nothing below may delay setStep.
    //
    // Going Back and forward again is the same lead; captureLead only sends
    // when something is new, and the server upserts on email regardless.
    captureLead();
    setReturnError(null);
    setStep(1);
  }

  /**
   * Send the abandoned-checkout lead whenever it has something NEW to carry.
   *
   * Called from the Continue handler and from leaving the email AND phone
   * fields. Firing only on submit meant we captured nobody who typed their
   * address in and then hesitated (measured 2026-08-06), so the email blur
   * stays. But firing ONCE on that blur shipped every lead without a phone —
   * phone comes after email on this form — and the one-shot guard then blocked
   * the send that had one: 25 of 36 checkout leads carried no phone, including
   * Kyle Knudson's on 2026-09-14. src/lib/checkoutLead.ts decides; the rule is
   * unit-tested there.
   *
   * NOT a marketing signup. Reaching checkout is not consent to be marketed to
   * — that is what /storefront/subscribe and marketing_status are for. This
   * lands as a lead the office can call, nothing more.
   *
   * Fire-and-forget and swallows everything: this is the money path, and a lost
   * lead costs a phone call while a blocked checkout costs the sale.
   */
  function captureLead() {
    const next = leadSignature(email, phone);
    if (!shouldSendLead(leadSent.current, next)) return;
    leadSent.current = next;
    api
      .captureCheckoutLead({ name: name.trim() || undefined, email: email.trim(), phone: phone.trim() || undefined })
      // Google Ads lead conversion — once per session, Google-sourced visits
      // only, no PII, no Meta mirror. The rule lives in lib/googleLead.ts.
      .then(() => { checkoutLeadCaptured(); })
      .catch(() => { /* fire-and-forget — never surface, never block */ });
  }

  // A made-to-order cart has no slot to pick: delivery is quoted and billed when
  // the item arrives, so "has a selected slot" is the wrong readiness test for it.
  const deliveryOnArrival = availability?.status === 'delivery_on_arrival';
  // Past 50 miles but inside the freight threshold: the backend has quoted a
  // round-trip estimate, so there is no slot to pick and the sale may proceed.
  const extendedDelivery = availability?.status === 'extended_delivery';
  const freight = availability?.status === 'freight';

  // SINGLE SOURCE for "may this cart continue to payment" — the submit handler
  // and the button's `disabled` prop both read this. The rule itself lives in
  // src/lib/checkoutReadiness.ts so it is unit-tested; see that file for why.
  const canContinue = canContinueFulfillment({
    fulfillmentType,
    hasSelectedSlot:   !!selectedSlot,
    deliveryOnArrival,
    // Freight is the same shape: a real fee, and no slot to pick.
    extendedDelivery:  extendedDelivery || freight,
    // The order still needs an address to tax and to call about.
    scheduleByCall:    scheduleByCall && addressComplete,
    hasPickupStore:    !!pickupStore,
    hasPickupDate:     !!pickupDate,
  });

  // Step 2: Fulfillment — "Continue to Payment" button handler.
  function handleFulfillmentSubmit(e: FormEvent) {
    e.preventDefault();
    // Guard against accidental skips: each fulfillment mode has its own
    // required fields before we'll create a payment intent.
    if (fulfillmentType === 'delivery' && !canContinue) {
      setAvailError(
        availability
          ? 'Please pick a delivery slot before continuing.'
          : 'Please check availability for your address before continuing.',
      );
      return;
    }
    if (fulfillmentType === 'pickup') {
      if (!pickupStore) {
        setAvailError('Please pick a store location (Hoover or Irondale).');
        return;
      }
      if (!pickupDate) {
        setAvailError('Please select a pickup date.');
        return;
      }
      // Only reachable when a day was picked before the cutoff and submitted
      // after it. The backend re-checks too.
      if (pickupDate < minPickupDate) {
        setAvailError(`Next-day pickup closes at ${NEXT_DAY_CUTOFF_LABEL} Central. Please pick a later day.`);
        return;
      }
    }
    setAvailError(null);
    createPaymentIntent();
  }

  // Hit /storefront/check-availability with the entered address. Updates
  // the availability state with one of the four discriminated shapes; the
  // JSX in step 1 branches on status to render the right layout.
  async function runAvailabilityCheck() {
    const trimmed = address.trim();
    if (trimmed.length < 10) {
      setAvailError('Please enter a full street address (number, street, city, state, ZIP).');
      return;
    }
    setCheckingAvail(true);
    setAvailError(null);
    setSelectedSlot(null);
    clearStoredSlot();
    try {
      // Pass the cart's product ids so the backend can answer
      // `delivery_on_arrival` for a made-to-order cart rather than offering
      // slots we cannot honour. Package lines have no product_id and are
      // expanded server-side at submit, so they're simply omitted here.
      const productIds = items.map(i => i.product_id).filter(Boolean) as string[];
      // Lines the fabric wizard configured must be judged on the CHOSEN
      // fabric's stock, not the frame's. Without this a made-to-order colourway
      // on a stocked frame was offered real dated slots (2026-07-31).
      const fabricPairs = items
        .filter(i => i.product_id && i.fabric_id)
        .map(i => `${i.product_id}:${i.fabric_id}`);
      const resp = await api.checkAvailability(
        trimmed, productIds, fabricPairs, visitorId(), freightCartParam(items),
      );
      setAvailability(resp);
    } catch (err) {
      console.error('[checkout] check-availability failed:', err);
      setAvailability(null);
      setAvailError('Unable to check availability right now. Please try again in a moment.');
    } finally {
      setCheckingAvail(false);
    }
  }

  // Called when the customer taps a specific slot chip. Persists to
  // localStorage with a 24h TTL so subsequent navigation (back to cart,
  // product page, etc.) remembers the choice.
  function handleSlotPick(slot: AvailableSlot) {
    setSelectedSlot(slot);
    setScheduleByCall(false);
    saveStoredSlot({
      address:            address.trim(),
      // Persist the parts too, so returning to checkout refills the four
      // inputs instead of re-parsing the composed string.
      street:             street.trim(),
      city:               city.trim(),
      state:              stateCode.trim(),
      zip:                zip.trim(),
      date:               slot.date,
      time_label:         slot.time_label,
      hour_label:         slot.hour_label,
      time_mins:          slot.time_mins,
      price:              slot.price,
      quote:              slot.quote,
      proximity_label:    slot.proximity_label,
      saturday_surcharge: slot.saturday_surcharge || 0,
    });
  }

  // The alternative to a slot: pay now, and the office calls to book and price
  // delivery. Drops any picked or remembered slot so the two can't both apply.
  function chooseScheduleByCall() {
    setScheduleByCall(true);
    setSelectedSlot(null);
    clearStoredSlot();
    setAvailError(null);
  }

  // Create payment intent when moving to payment step. Forwards the
  // selected delivery slot (date + time window + fee) so the backend
  // /store/order handler can create the invoice with the right delivery
  // metadata and the Stripe webhook can auto-create the delivery order
  // on successful payment.
  async function createPaymentIntent(acceptSpecialOrder = false) {
    setCreatingIntent(true);
    setPaymentError(null);
    setSpecialOrderItems(null);
    setServerScheduledByCall(false);

    // The delivery step already told the shopper which lines are made to order
    // (delivery_on_arrival lists them), so those don't get asked a second time.
    const toldMadeToOrder = new Set(
      availability?.status === 'delivery_on_arrival'
        ? availability.special_orders.map(s => s.sku)
        : [],
    );
    const stockFlags = (i: CartItem) => ({
      shown_in_stock: i.in_stock === true && !toldMadeToOrder.has(i.sku),
      accept_special_order: acceptSpecialOrder,
    });

    try {
      const res = await fetch('/api/create-payment-intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          // A package line posts { package_id, qty } and nothing else — the
          // backend expands it into component lines and re-derives the price
          // from the packages row, so anything we sent would be ignored.
          items: items.map(i => (
            i.package_id
              ? { package_id: i.package_id, qty: i.qty, ...stockFlags(i) }
              : {
                  ...stockFlags(i),
                  product_id: i.product_id,
                  sku: i.sku,
                  name: i.name,
                  price: i.price,
                  qty: i.qty,
                  // Made-to-order fabric pick — the backend mints/swaps the
                  // fabric child and prices it off the frame's grade map.
                  ...(i.fabric_id ? {
                    fabric_id: i.fabric_id,
                    // Colourway id — the backend validates it against the named
                    // fabric and derives the label from the catalog, so the
                    // colourway lands in the invoice and the minted child's
                    // `color` rather than surviving only as this display string.
                    ...(i.fabric_color_id ? { fabric_color_id: i.fabric_color_id } : {}),
                    fabric_name: i.fabric_name,
                  } : {}),
                }
          )),
          customer: { name, email, phone: phone || undefined },
          fulfillment: {
            type: fulfillmentType,
            // Delivery path sends the typed address. Pickup path sends
            // the selected store's address so the invoice detail view
            // in DeliverDesk shows a meaningful location instead of
            // a blank line.
            address: fulfillmentType === 'delivery'
              ? address.trim()
              : (pickupStore === 'Hoover'
                  ? '1709 Montgomery Hwy S, Hoover, AL 35244 (in-store pickup)'
                  : '1811 Crestwood Blvd, Irondale, AL 35210 (in-store pickup)'),
            // The same address as discrete parts. `address` above stays for
            // every existing reader; these let routes/store.js populate
            // customer_street/city/state/zip from what the customer actually
            // entered instead of parsing them back out of a string. Sent for
            // deliveries only — a pickup has no customer address.
            ...(fulfillmentType === 'delivery' ? {
              street: street.trim(),
              city:   city.trim(),
              state:  stateCode.trim(),
              zip:    zip.trim(),
            } : {}),
            // Delivery path uses the slot's date + time_window.
            // Pickup path uses the picker + preset time preference.
            ...(selectedSlot && fulfillmentType === 'delivery' && !scheduleByCall ? {
              date:        selectedSlot.date,
              time_window: selectedSlot.time_label,
              quote:       selectedSlot.quote,
            } : {}),
            ...(!selectedSlot && !scheduleByCall && fulfillmentType === 'delivery'
              && availability?.status === 'extended_delivery' ? { quote: availability.quote } : {}),
            ...(fulfillmentType === 'delivery' && scheduleByCall ? { schedule_by_call: true } : {}),
            ...(fulfillmentType === 'delivery' && freight ? { freight: true } : {}),
            ...(fulfillmentType === 'pickup' && pickupDate ? {
              date:        pickupDate,
              time_window: pickupTime,
              store:       pickupStore,
            } : {}),
          },
          // No delivery fee here: the backend charges the price it signed in
          // `fulfillment.quote`, so an edited request cannot change it.
          // First-party attribution: carries this browser's visitor id onto the
          // invoice so a sale can be joined back to the traffic that produced
          // it. Best-effort — a shopper with storage disabled sends nothing and
          // the order proceeds exactly as before.
          visitor_id: visitorId(),
        }),
      });

      if (!res.ok) {
        const err = await res.json();
        if (res.status === 409 && err.error === 'now_special_order' && Array.isArray(err.items)) {
          setSpecialOrderItems(err.items);
          return;
        }
        // `message` first — the backend ships a human sentence there, naming the
        // offending items where it can. `error` is the raw code, so reading it
        // first showed customers strings like "items_require_fabric_code" with
        // nothing actionable in them.
        throw new Error(err.message || err.detail || err.error || 'Failed to create order');
      }

      const data = await res.json();
      setClientSecret(data.clientSecret);
      setInvoiceNumber(data.invoice_number);
      setTotal(data.total);
      const tax = Number(data.total) - Number(data.subtotal) - Number(data.delivery_fee);
      setServerTax(Number.isFinite(tax) ? Math.max(0, Math.round(tax * 100) / 100) : null);
      setServerScheduledByCall(data.schedule_by_call === true);
      // Stash the GA4 purchase payload now, while the cart is still
      // populated and we hold the authoritative backend total — it must
      // outlive the Stripe redirect-return that clears cart + page state.
      try {
        sessionStorage.setItem(PENDING_PURCHASE_KEY, JSON.stringify({
          transaction_id: data.invoice_number,
          value:          data.total,
          currency:       'USD',
          items:          toGaItems(items),
        }));
      } catch { /* sessionStorage unavailable — purchase event just won't fire */ }
      setStep(2);
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setCreatingIntent(false);
    }
  }

  function handlePaymentSuccess() {
    firePurchase();
    clearCart();
    clearStoredSlot();
    setStep(3);
    scrollToTop();
  }

  const taxRate = 0.10;
  const estimatedTax = subtotal * taxRate;

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-10">
      <h1 className="text-2xl font-bold text-brand-charcoal mb-2">Checkout</h1>
      <StepBar current={step} />

      {returnError && step < 3 && (
        <div role="alert" className="mb-6 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          {returnError}
        </div>
      )}

      {/* ── Step 0: Customer Info ── */}
      {step === 0 && (
        <form onSubmit={handleInfoSubmit} className="space-y-4">
          <h2 className="text-lg font-semibold text-brand-charcoal mb-2">Your Information</h2>
          <div>
            <label className="block text-sm font-medium text-brand-charcoal mb-1">Full Name *</label>
            <input
              type="text"
              required
              value={name}
              onChange={e => setName(e.target.value)}
              className="w-full border border-brand-border rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-yellow"
              placeholder="John Smith"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-brand-charcoal mb-1">Email *</label>
            <input
              type="email"
              required
              value={email}
              onChange={e => setEmail(e.target.value)}
              // Capture the moment they finish the field, not when they click
              // Continue. Someone who types their email and then stalls on the
              // delivery step is exactly the lead we were losing.
              onBlur={captureLead}
              className="w-full border border-brand-border rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-yellow"
              placeholder="john@example.com"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-brand-charcoal mb-1">Phone</label>
            <input
              type="tel"
              required
              pattern={US_PHONE_PATTERN}
              title="Enter a 10-digit phone number, so we can reach you about your order"
              autoComplete="tel"
              value={phone}
              onChange={e => setPhone(e.target.value)}
              // The email blur already sent the lead, without this. Resend now
              // so the office gets a number to call (see captureLead).
              onBlur={captureLead}
              className="w-full border border-brand-border rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-yellow"
              placeholder="(205) 555-0123"
            />
          </div>

          {/* Order summary mini */}
          <div className="bg-brand-warm-gray rounded-lg p-4 mt-6">
            <p className="text-sm text-brand-charcoal-light">
              {itemCount} {itemCount === 1 ? 'item' : 'items'} — Subtotal:{' '}
              <span className="font-semibold text-brand-charcoal">${subtotal.toFixed(2)}</span>
            </p>
          </div>

          <button type="submit" className="btn-brand w-full text-base py-3 mt-4">
            Continue to Fulfillment
          </button>
        </form>
      )}

      {/* ── Step 1: Fulfillment ── */}
      {step === 1 && (
        <form onSubmit={handleFulfillmentSubmit} className="space-y-4">
          <h2 className="text-lg font-semibold text-brand-charcoal mb-2">How would you like to receive your order?</h2>

          <div className="grid sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setFulfillmentType('delivery')}
              className={`p-4 rounded-lg border-2 text-left transition-colors ${
                fulfillmentType === 'delivery'
                  ? 'border-brand-yellow bg-brand-yellow-light'
                  : 'border-brand-border hover:border-brand-charcoal-light'
              }`}
            >
              <span className="text-lg">🚚</span>
              <p className="font-semibold text-brand-charcoal mt-1">Delivery</p>
              {/* Read from policy, never a literal. This said "Starting at $99"
                  from 2026-04-06 until 2026-08-14 — stale from the moment the
                  rate moved to $199 on 2026-08-06, and shown at the exact
                  moment of purchase. */}
              {/* 2026-12-10: was "Starting at $199" — the out-of-range figure,
                  above what most local shoppers are charged. */}
              <p className="text-xs text-brand-charcoal-light">With assembly, from ${DELIVERY.feeFromUsd}</p>
            </button>
            <button
              type="button"
              onClick={() => setFulfillmentType('pickup')}
              className={`p-4 rounded-lg border-2 text-left transition-colors ${
                fulfillmentType === 'pickup'
                  ? 'border-brand-yellow bg-brand-yellow-light'
                  : 'border-brand-border hover:border-brand-charcoal-light'
              }`}
            >
              <span className="text-lg">🏬</span>
              <p className="font-semibold text-brand-charcoal mt-1">In-Store Pickup</p>
              <p className="text-xs text-brand-charcoal-light">Free — Hoover or Irondale</p>
            </button>
          </div>

          {fulfillmentType === 'delivery' && (
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-brand-charcoal mb-1">Delivery Address *</label>

                {/* Discrete fields, not one freeform box. The backend needs
                    city and ZIP as their own columns to route a truck and to
                    quote a fee; parsing them back out of a typed string only
                    works when the customer punctuates it the way we hope. */}
                <div className="space-y-2">
                  <input
                    type="text"
                    required
                    autoComplete="address-line1"
                    value={street}
                    onChange={e => setStreet(e.target.value)}
                    className="w-full border border-brand-border rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-yellow"
                    placeholder="Street address"
                    aria-label="Street address"
                  />
                  <div className="grid grid-cols-[1fr_5rem_7rem] gap-2">
                    <input
                      type="text"
                      required
                      autoComplete="address-level2"
                      value={city}
                      onChange={e => setCity(e.target.value)}
                      className="border border-brand-border rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-yellow"
                      placeholder="City"
                      aria-label="City"
                    />
                    <input
                      type="text"
                      required
                      autoComplete="address-level1"
                      maxLength={2}
                      value={stateCode}
                      onChange={e => setStateCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
                      className="border border-brand-border rounded-lg px-3 py-2.5 text-sm uppercase focus:outline-none focus:ring-2 focus:ring-brand-yellow"
                      placeholder="ST"
                      aria-label="State"
                    />
                    <input
                      type="text"
                      required
                      inputMode="numeric"
                      autoComplete="postal-code"
                      maxLength={10}
                      value={zip}
                      onChange={e => setZip(e.target.value.replace(/[^\d-]/g, ''))}
                      className="border border-brand-border rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-yellow"
                      placeholder="ZIP"
                      aria-label="ZIP code"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={runAvailabilityCheck}
                    disabled={checkingAvail || !addressComplete}
                    className="btn-brand w-full px-4 py-2.5 text-sm disabled:opacity-50"
                  >
                    {checkingAvail ? 'Checking…' : 'Check Availability'}
                  </button>
                </div>

                <p className="text-xs text-brand-charcoal-light mt-1">
                  Order in-stock items by {NEXT_DAY_CUTOFF_LABEL} Central for the next open delivery day. Our own trucks cover about 100 miles around Irondale;
                  further out, we ship by freight.
                </p>
              </div>

              {availError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                  {availError}
                </div>
              )}

              {/* ── in_range: slot picker ───────────────────────────── */}
              {availability?.status === 'in_range' && availability.slots.length > 0 && (() => {
                // Group slots by date for a two-level layout: day header,
                // then a horizontal strip of time chips under it. Each
                // chip shows the time + the slot's quoted price so the
                // customer can shop across different days based on the
                // drive-time-tier pricing.
                const byDate = availability.slots.reduce<Record<string, AvailableSlot[]>>((acc, s) => {
                  (acc[s.date] ||= []).push(s);
                  return acc;
                }, {});
                const sortedDates = Object.keys(byDate).sort();
                return (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-medium text-brand-charcoal">
                        Pick a delivery window
                      </p>
                      {selectedSlot && (
                        <p className="text-xs text-brand-green font-medium">
                          ✓ {formatDayLabel(selectedSlot.date)} @ {selectedSlot.hour_label ?? selectedSlot.time_label} — ${selectedSlot.price.toFixed(2)}
                        </p>
                      )}
                    </div>
                    {/* Estimate disclaimer (Jett 2026-08-01). Slots are hour
                        windows now; the crew is routed to a concrete time
                        inside the window and real routes slip. Say so where the
                        customer chooses, not only on the invoice — the same
                        sentence is on the printed invoice (invoicePdf.js) and
                        the in-store picker. */}
                    <p className="text-xs text-brand-charcoal-light bg-brand-yellow-light border border-brand-yellow rounded-lg px-3 py-2 leading-snug">
                      Delivery windows are an <span className="font-semibold">estimate, not a guarantee</span>.
                      We&apos;ll confirm your arrival time the day before and call if the route runs long.
                    </p>
                    <div className="max-h-96 overflow-y-auto rounded-lg border border-brand-border divide-y divide-brand-border">
                      {sortedDates.map(dateStr => (
                        <div key={dateStr} className="p-3">
                          <div className="text-xs font-semibold text-brand-charcoal mb-2">
                            {formatDayLabel(dateStr)}
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {byDate[dateStr].map(slot => {
                              const isPicked =
                                selectedSlot?.date === slot.date &&
                                selectedSlot?.time_mins === slot.time_mins;
                              return (
                                <button
                                  key={`${slot.date}-${slot.time_mins}`}
                                  type="button"
                                  onClick={() => handleSlotPick(slot)}
                                  className={`rounded-md border px-3 py-2 text-xs text-left transition-colors ${
                                    isPicked
                                      ? 'border-brand-yellow bg-brand-yellow-light font-semibold'
                                      : 'border-brand-border hover:border-brand-charcoal-light bg-white'
                                  }`}
                                >
                                  <div className="text-brand-charcoal">{slot.hour_label ?? slot.time_label}</div>
                                  <div className="text-brand-charcoal-light mt-0.5">
                                    ${slot.price.toFixed(2)}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* ── extended_delivery: past 50mi, still sellable ─────────
                  This case used to fall into out_of_range below and end the
                  sale. It is now a quote: $2 per mile of round-trip travel,
                  scheduled by hand. Says ESTIMATED deliberately — the same
                  route has cost between $231 and $300, so a firm number is one
                  we might have to break. */}
              {availability?.status === 'extended_delivery' && (
                <div className="rounded-lg border-2 border-brand-yellow bg-brand-yellow-light px-4 py-5 text-sm">
                  <p className="font-semibold text-brand-charcoal mb-2">
                    We can deliver — it&apos;s a little further out
                  </p>
                  {/* Copy changed 2026-08-27 with the decision to CHARGE this
                      fee at checkout rather than bill it later. It previously
                      said "we'll confirm that figure ... before anything is
                      scheduled", which is the wrong promise to make on money we
                      are about to take — the delivery DAY is still arranged by
                      hand, and that is what the second line now says. */}
                  <p className="text-brand-charcoal-light mb-3">
                    Your address is about {availability.distance_miles} miles from our Irondale
                    store, past our standard 50-mile range. We can still bring it to you — delivery
                    to your address is{' '}
                    <span className="font-semibold text-brand-charcoal">
                      ${availability.delivery_fee}
                    </span>
                    , included in your total below.
                  </p>
                  <p className="text-brand-charcoal-light">
                    Place your order now and we&apos;ll call to agree a delivery day. Questions
                    first? Call{' '}
                    <a
                      href={`tel:${availability.store_phone.replace(/\D/g, '')}`}
                      className="font-semibold underline"
                    >
                      {availability.store_phone}
                    </a>
                    .
                  </p>
                </div>
              )}

              {/* ── freight: past our trucks, flat rate, book now ─────── */}
              {availability?.status === 'freight' && (
                <div className="rounded-lg border-2 border-brand-yellow bg-brand-yellow-light px-4 py-5 text-sm">
                  <p className="font-semibold text-brand-charcoal mb-2">
                    We&apos;ll ship it to your door for ${availability.delivery_fee}
                  </p>
                  <p className="text-brand-charcoal-light mb-3">
                    You&apos;re about {availability.distance_miles} miles from our showrooms, so your order
                    goes by freight at one flat price, included in your total. It usually takes about a
                    week. That&apos;s typical, not a guarantee.
                  </p>
                  <p className="text-brand-charcoal-light">
                    Freight comes to your door. Bringing it inside and setting it up are only part of our
                    local delivery. Questions first? Call{' '}
                    <a
                      href={`tel:${availability.store_phone.replace(/\D/g, '')}`}
                      className="font-semibold underline"
                    >
                      {availability.store_phone}
                    </a>
                    .
                  </p>
                </div>
              )}

              {/* ── out_of_range: past our trucks, but we ship ──────────
                  Was a dead end that said "give us a call" and stopped. The
                  business ships — three orders went to TX, MO and DE in
                  September — and 63 of 177 captured leads are outside the
                  radius at an average of 868 miles, so this branch was turning
                  away demand we already knew how to fulfil. Now it captures a
                  quote request WITH the cart, into an admin-only pipeline
                  (separate from sales leads by design). The phone number stays
                  on screen: some people would still rather just call. */}
              {availability?.status === 'out_of_range' && (
                <ShippingQuoteRequest
                  distanceMiles={availability.distance_miles}
                  storePhone={availability.store_phone}
                  defaults={{ name, email, phone, address: street, city, state: stateCode, zip }}
                  cart={items.map(i => ({
                    sku: i.sku, name: i.name, qty: i.qty, unit_price: i.price,
                  }))}
                  cartTotal={subtotal}
                  reason={availability.freight_reason}
                />
              )}

              {/* ── geocode_failed: retry ───────────────────────────── */}
              {availability?.status === 'geocode_failed' && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                  {availability.message}
                </div>
              )}

              {/* ── delivery_on_arrival: made-to-order, no slot to pick ── */}
              {availability?.status === 'delivery_on_arrival' && (
                <div className="rounded-lg border border-brand-yellow bg-brand-yellow/10 px-4 py-4 text-sm">
                  <p className="font-semibold text-brand-charcoal mb-1">
                    {availability.mixed
                      ? 'We’ll call you to arrange delivery'
                      : 'We’ll schedule delivery when your order arrives'}
                  </p>
                  <p className="text-brand-charcoal-light mb-2">{availability.message}</p>
                  {/* On a mixed cart, name BOTH groups. "Some items are ready
                      now" is only reassuring if the customer can see which. */}
                  {availability.mixed && availability.in_stock_items.length > 0 && (
                    <>
                      <p className="font-medium text-brand-charcoal mb-1">Ready now</p>
                      <ul className="mb-2 list-disc pl-5 text-brand-charcoal-light">
                        {availability.in_stock_items.map(it => (
                          <li key={it.sku}>{it.name} <span className="opacity-70">({it.sku})</span></li>
                        ))}
                      </ul>
                    </>
                  )}
                  {availability.special_orders.length > 0 && (
                    <>
                      {availability.mixed && (
                        <p className="font-medium text-brand-charcoal mb-1">Made to order (6-8 weeks)</p>
                      )}
                      <ul className="mb-2 list-disc pl-5 text-brand-charcoal-light">
                        {availability.special_orders.map(it => (
                          <li key={it.sku}>{it.name} <span className="opacity-70">({it.sku})</span></li>
                        ))}
                      </ul>
                    </>
                  )}
                  <p className="text-brand-charcoal-light">
                    <span className="font-semibold">No delivery charge today.</span>{' '}
                    {availability.mixed
                      ? 'We’ll quote the fee when we speak — it depends on whether you’d like one delivery or two.'
                      : 'We’ll quote the fee for your address and collect it when we book your delivery.'}
                  </p>
                  {availability.store_phone && (
                    <p className="mt-2 text-brand-charcoal-light">
                      Questions?{' '}
                      <a
                        href={`tel:${availability.store_phone.replace(/\D/g, '')}`}
                        className="underline font-semibold text-brand-charcoal"
                      >
                        Call {availability.store_phone}
                      </a>
                    </p>
                  )}
                </div>
              )}

              {/* ── unavailable: no slots in window ─────────────────── */}
              {availability?.status === 'unavailable' && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-4 text-sm">
                  <p className="font-semibold text-red-800 mb-1">No available delivery windows</p>
                  <p className="text-red-700 mb-2">{availability.message}</p>
                  {availability.store_phone && (
                    <a
                      href={`tel:${availability.store_phone.replace(/\D/g, '')}`}
                      className="text-red-800 underline font-semibold"
                    >
                      Call {availability.store_phone}
                    </a>
                  )}
                </div>
              )}

              {/* ── call-to-schedule: the way through when no slot works ──
                  Logistics must never end a sale (Jett 2026-09-28). Offered
                  whenever the address is complete — no slots, none that suit,
                  or the check itself failing — except where the cart already
                  has its own no-slot answer (made-to-order, extended range) or
                  needs a freight quote rather than local delivery. */}
              {addressComplete && !deliveryOnArrival && !extendedDelivery && !freight
                && availability?.status !== 'out_of_range' && (
                <button
                  type="button"
                  onClick={chooseScheduleByCall}
                  aria-pressed={scheduleByCall}
                  className={`w-full rounded-lg border px-4 py-3 text-left text-sm transition-colors ${
                    scheduleByCall
                      ? 'border-brand-yellow bg-brand-yellow-light'
                      : 'border-brand-border bg-white hover:border-brand-charcoal-light'
                  }`}
                >
                  <span className="block font-semibold text-brand-charcoal">
                    {scheduleByCall ? '✓ ' : '📞 '}
                    {availability?.status === 'in_range' && availability.slots.length > 0
                      ? 'None of these times work? Pay now and we’ll call you'
                      : 'Pay now and we’ll call you to schedule delivery'}
                  </span>
                  <span className="block text-brand-charcoal-light mt-0.5">
                    No delivery charge today. We’ll call to set a delivery time and quote the fee for your address.
                  </span>
                </button>
              )}
            </div>
          )}

          {fulfillmentType === 'pickup' && (
            <div className="space-y-4">
              {/* Store selector — 2 showrooms, defaulted to Hoover */}
              <div>
                <label className="block text-sm font-medium text-brand-charcoal mb-2">
                  Pick up from <span className="text-red-500">*</span>
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setPickupStore('Hoover')}
                    className={`p-4 rounded-lg border-2 text-left transition-colors ${
                      pickupStore === 'Hoover'
                        ? 'border-brand-yellow bg-brand-yellow-light'
                        : 'border-brand-border hover:border-brand-charcoal-light'
                    }`}
                  >
                    <p className="font-semibold text-brand-charcoal">Hoover Showroom</p>
                    <p className="text-xs text-brand-charcoal-light mt-1">
                      1709 Montgomery Hwy S<br />Hoover, AL 35244
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPickupStore('Irondale')}
                    className={`p-4 rounded-lg border-2 text-left transition-colors ${
                      pickupStore === 'Irondale'
                        ? 'border-brand-yellow bg-brand-yellow-light'
                        : 'border-brand-border hover:border-brand-charcoal-light'
                    }`}
                  >
                    <p className="font-semibold text-brand-charcoal">Irondale Showroom</p>
                    <p className="text-xs text-brand-charcoal-light mt-1">
                      1811 Crestwood Blvd<br />Irondale, AL 35210
                    </p>
                  </button>
                </div>
              </div>

              {/* Date picker — only legal dates are offered, so there is no
                  invalid choice to reject. Replaced <input type="date"> on
                  2026-09-04, when the only feedback for the lead-time rule was the
                  browser's own "value must be greater than…" bubble, which
                  names no rule at all. */}
              <div>
                <label className="block text-sm font-medium text-brand-charcoal mb-1">
                  Pickup date <span className="text-red-500">*</span>
                </label>
                {/* The schedule is stated ABOVE the control, not under it. It
                    was already written here as small grey text below the input,
                    where it was read only after something had gone wrong. */}
                <p className="text-sm text-brand-charcoal mb-2">
                  Pick up <strong>any day</strong>. Order by {NEXT_DAY_CUTOFF_LABEL} Central for next-day pickup of in-stock items.
                </p>
                <select
                  value={pickupDate}
                  onChange={e => { setPickupDate(e.target.value); setAvailError(null); }}
                  className="w-full sm:w-72 border border-brand-border rounded-lg px-4 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-brand-yellow"
                >
                  <option value="">Choose a pickup day…</option>
                  {pickupDateOptions.map(o => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </div>

              {/* Time preference — preset windows, defaults to "Any time" */}
              <div>
                <label className="block text-sm font-medium text-brand-charcoal mb-1">
                  Pickup time preference
                </label>
                <select
                  value={pickupTime}
                  onChange={e => setPickupTime(e.target.value)}
                  className="w-full sm:w-80 border border-brand-border rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-yellow"
                >
                  <option>Any time during business hours</option>
                  <option>Morning (10:00 AM - 12:00 PM)</option>
                  <option>Early afternoon (12:00 PM - 2:00 PM)</option>
                  <option>Late afternoon (2:00 PM - 5:00 PM)</option>
                </select>
                <p className="text-xs text-brand-charcoal-light mt-1">
                  Our warehouse team will have your order staged and ready during your preferred window.
                </p>
              </div>

              {/* Free callout */}
              <div className="bg-brand-green-light border border-brand-green rounded-lg px-4 py-3 text-sm text-brand-green">
                <strong>Free</strong> — no delivery charge on in-store pickup. Bring a truck or SUV for larger pieces.
              </div>
            </div>
          )}

          {paymentError && (
            <p className="text-sm text-red-500">{paymentError}</p>
          )}

          {specialOrderItems && specialOrderItems.length > 0 && (
            <div className="rounded-lg border-2 border-brand-yellow bg-brand-yellow-light px-4 py-4 text-sm">
              <p className="font-semibold text-brand-charcoal mb-2">
                {specialOrderItems.length === 1 ? 'This item just sold out' : 'These items just sold out'}
              </p>
              <p className="text-brand-charcoal-light mb-3">
                We can order {specialOrderItems.length === 1 ? 'it' : 'them'} for you. You&apos;ll review your total before paying, and we&apos;ll call you when {specialOrderItems.length === 1 ? 'it arrives' : 'they arrive'} to set up delivery or pickup.
              </p>
              <ul className="list-disc list-inside text-brand-charcoal mb-4">
                {specialOrderItems.map(it => {
                  const lead = items.find(c => c.sku === it.sku)?.lead_label;
                  return (
                    <li key={it.product_id}>
                      {it.name || it.sku} — arrives in {lead || '6-8 weeks'}
                    </li>
                  );
                })}
              </ul>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => createPaymentIntent(true)}
                  disabled={creatingIntent}
                  className="btn-brand text-sm px-4 py-2"
                >
                  {creatingIntent ? 'Placing order…' : 'Order it for me'}
                </button>
                <Link href="/cart" className="btn-outline inline-block text-sm px-4 py-2">
                  Back to Cart
                </Link>
              </div>
            </div>
          )}

          {/* The button below is disabled until both are set; say which is missing. */}
          {fulfillmentType === 'pickup' && !canContinue && (
            <p className="text-sm text-brand-charcoal">
              {!pickupStore ? 'Choose Hoover or Irondale' : 'Choose a pickup day'} to continue.
            </p>
          )}

          <div className="flex gap-3 mt-6">
            <button type="button" onClick={() => setStep(0)} className="btn-outline flex-1 py-3">
              Back
            </button>
            <button
              type="submit"
              // Reads the same predicate as handleFulfillmentSubmit — see
              // canContinueFulfillment. Do not re-inline the condition here: a
              // disabled button never fires its handler, so a divergence between
              // the two silently blocks the sale with no error on screen.
              disabled={creatingIntent || !canContinue}
              className="btn-brand flex-1 py-3 disabled:opacity-50"
            >
              {creatingIntent ? 'Creating Order...' : 'Continue to Payment'}
            </button>
          </div>
        </form>
      )}

      {/* ── Step 2: Payment ── */}
      {step === 2 && clientSecret && (
        <Elements
          stripe={getStripe()}
          options={{
            clientSecret,
            appearance: {
              theme: 'stripe',
              variables: {
                colorPrimary: '#C48E0A',
                borderRadius: '8px',
              },
            },
          }}
        >
          <div className="mb-4 bg-brand-warm-gray rounded-lg p-4">
            <div className="flex justify-between text-sm mb-1">
              <span className="text-brand-charcoal-light">Subtotal</span>
              <span>${subtotal.toFixed(2)}</span>
            </div>
            {/* Delivery fee line only when a slot is actually picked on
                the delivery path. Pickup and empty-slot orders omit it. */}
            {selectedSlot && fulfillmentType === 'delivery' && !scheduleByCall && !serverScheduledByCall && (
              <>
                <div className="flex justify-between text-sm mb-1">
                  <span className="text-brand-charcoal-light">
                    Delivery — {formatDayLabel(selectedSlot.date)} @ {selectedSlot.hour_label ?? selectedSlot.time_label}
                  </span>
                  <span>${selectedSlot.price.toFixed(2)}</span>
                </div>
                {selectedSlot.saturday_surcharge && selectedSlot.saturday_surcharge > 0 && (
                  <div className="flex justify-between text-xs text-brand-charcoal-light mb-1 pl-3">
                    <span>↳ includes ${selectedSlot.saturday_surcharge} weekend fee</span>
                  </div>
                )}
              </>
            )}
            {/* Extended range has no slot to name, so it needs its own row.
                Without it Subtotal + Tax does not reconcile with Total — and
                Total is the server's number, so the gap would be real money the
                breakdown could not explain. */}
            {extendedDelivery && fulfillmentType === 'delivery'
              && availability?.status === 'extended_delivery' && (
              <div className="flex justify-between text-sm mb-1">
                <span className="text-brand-charcoal-light">
                  Delivery — {availability.distance_miles} mi, day arranged by phone
                </span>
                <span>${availability.delivery_fee.toFixed(2)}</span>
              </div>
            )}
            {availability?.status === 'freight' && fulfillmentType === 'delivery' && !serverScheduledByCall && (
              <div className="flex justify-between text-sm mb-1">
                <span className="text-brand-charcoal-light">Freight to your door</span>
                <span>${availability.delivery_fee.toFixed(2)}</span>
              </div>
            )}
            {/* Made-to-order: no fee is charged now, but say so rather than
                silently omitting the line — an absent delivery row on a
                delivery order reads as "delivery is free", which it isn't. */}
            {deliveryOnArrival && fulfillmentType === 'delivery' && (
              <div className="flex justify-between text-sm mb-1">
                <span className="text-brand-charcoal-light">Delivery</span>
                <span className="text-brand-charcoal-light">
                  {availability?.status === 'delivery_on_arrival' && availability.mixed
                    ? 'We’ll call to arrange'
                    : 'Quoted on arrival'}
                </span>
              </div>
            )}
            {/* Call-to-schedule: chosen, or applied by the server because the
                picked time could no longer be booked. Either way nothing was
                charged for delivery, and the shopper must not think a time is
                booked. */}
            {(scheduleByCall || serverScheduledByCall) && (
              <>
                {fulfillmentType === 'delivery' && (
                  <div className="flex justify-between text-sm mb-1">
                    <span className="text-brand-charcoal-light">Delivery</span>
                    <span className="text-brand-charcoal-light">We’ll call to schedule &amp; quote</span>
                  </div>
                )}
                {serverScheduledByCall && !scheduleByCall && (
                  <p className="text-xs text-brand-charcoal bg-brand-yellow-light border border-brand-yellow rounded px-3 py-2 my-2">
                    {freight && fulfillmentType === 'delivery'
                      ? 'We couldn’t confirm the freight rate for this order, so there’s no shipping charge today. Your order is still placed — we’ll call you to arrange shipping and quote it.'
                      : fulfillmentType === 'delivery'
                      ? 'The time you picked is no longer available, so there’s no delivery charge today. Your order is still placed — we’ll call you to book a time and quote delivery.'
                      : 'The pickup time you picked is too soon for us to have it ready. Your order is still placed — we’ll call you to set a pickup time.'}
                  </p>
                )}
              </>
            )}
            <div className="flex justify-between text-sm mb-1">
              <span className="text-brand-charcoal-light">Tax</span>
              <span>${(serverTax ?? estimatedTax).toFixed(2)}</span>
            </div>
            <div className="flex justify-between font-semibold text-brand-charcoal border-t border-brand-border pt-2 mt-2">
              <span>Total</span>
              <span>${total.toFixed(2)}</span>
            </div>
          </div>

          <PaymentForm
            onSuccess={handlePaymentSuccess}
            total={total}
            invoiceNumber={invoiceNumber}
          />

          <button
            type="button"
            onClick={() => setStep(1)}
            className="btn-outline w-full py-3 mt-3"
          >
            Back
          </button>
        </Elements>
      )}

      {/* ── Step 3: Confirmation ── */}
      {step === 3 && (
        <div className="text-center py-10">
          <div className="w-16 h-16 mx-auto bg-brand-green-light rounded-full flex items-center justify-center mb-6">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--brand-green)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="20 6 9 17 4 12" />
            </svg>
          </div>
          <h2 className="text-2xl font-bold text-brand-charcoal mb-2">Order Confirmed!</h2>
          {invoiceNumber && (
            <p className="text-sm text-brand-charcoal-light mb-2">
              Order number: <span className="font-mono font-semibold text-brand-charcoal">{invoiceNumber}</span>
            </p>
          )}
          <p className="text-sm text-brand-charcoal-light mb-8 max-w-md mx-auto">
            Thank you for your order! A confirmation is on its way to{' '}
            {email ? <span className="font-semibold text-brand-charcoal">{email}</span> : 'your email'}.
            {' '}Our team will reach out to confirm your {fulfillmentType === 'delivery' ? 'delivery' : 'pickup'}.
          </p>
          <div className="flex flex-wrap gap-3 justify-center">
            {invoiceNumber && email && (
              <Link
                href={`/track-order?invoice=${encodeURIComponent(invoiceNumber)}&email=${encodeURIComponent(email)}`}
                className="btn-brand text-base px-8 py-3"
              >
                Track Your Order
              </Link>
            )}
            <Link href="/shop" className="btn-outline text-base px-8 py-3">
              Continue Shopping
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

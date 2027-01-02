'use client';

// ── Customer order detail + status (Phase 2) ──────────────────────────────────
//
// Full status for one of the signed-in customer's orders: payment summary,
// delivery progress (invoice + linked delivery-order status), per-line
// fulfillment, and — for custom/special orders — the production timeline and
// customer-visible update feed (backend reuses the Phase-E getPublicCustomOrder).

import { useEffect, useState } from 'react';
import { useRouter, useParams } from 'next/navigation';
import Link from 'next/link';
import {
  isSignedIn,
  clearCustomerSession,
  portalGetOrder,
  portalRequestReschedule,
  portalStartPayment,
  type OrderDetail,
  type CustomOrderView,
} from '@/lib/customerSession';
import {
  statusLabel,
  fulfillmentLabel,
  deliveryStatusLabel,
  money,
  orderDate,
} from '@/lib/orderLabels';
import { SHOWROOM_PHONES } from '@/lib/callForPrice';

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-white rounded-2xl border border-brand-border p-5 sm:p-6 shadow-sm">
      {children}
    </div>
  );
}

function CustomOrderTimeline({ co }: { co: CustomOrderView }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold text-brand-charcoal">Custom order status</span>
        <span className="text-xs px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
          {co.stage_label}
        </span>
      </div>

      {co.cancelled ? (
        <p className="text-sm text-red-700">
          This custom order was cancelled{co.cancel_reason ? `: ${co.cancel_reason}` : '.'}
        </p>
      ) : (
        <ol className="space-y-2">
          {co.stage_timeline.map(step => (
            <li key={step.key} className="flex items-center gap-3">
              <span
                className={
                  'w-2.5 h-2.5 rounded-full shrink-0 ' +
                  (step.current
                    ? 'bg-brand-charcoal ring-2 ring-brand-charcoal/30'
                    : step.passed
                    ? 'bg-brand-charcoal'
                    : 'bg-brand-border')
                }
              />
              <span
                className={
                  'text-sm ' +
                  (step.current
                    ? 'font-semibold text-brand-charcoal'
                    : step.passed
                    ? 'text-brand-charcoal'
                    : 'text-brand-charcoal-light')
                }
              >
                {step.label}
              </span>
            </li>
          ))}
        </ol>
      )}

      {co.promised_by && !co.cancelled && (
        <p className="text-xs text-brand-charcoal-light">
          Estimated ready by {orderDate(co.promised_by)}
        </p>
      )}

      {co.timeline.length > 0 && (
        <div className="border-t border-brand-border pt-3 space-y-2">
          <p className="text-xs font-semibold text-brand-charcoal-light uppercase tracking-wide">Updates</p>
          {co.timeline.map((ev, i) => (
            <div key={i} className="text-sm text-brand-charcoal">
              <span className="text-brand-charcoal-light">{orderDate(ev.created_at)} — </span>
              {ev.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Store days are Central; the customer's device may not be.
function ctDay(offsetDays: number): string {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

// A plain YYYY-MM-DD read at noon UTC so no timezone shifts it a day.
function dayLabel(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  return isNaN(d.getTime()) ? ymd : d.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
}

const MIN_PAYMENT = 20;

function PayBalance({ invoiceNumber, balance }: { invoiceNumber: string; balance: number }) {
  const [amount, setAmount] = useState(balance.toFixed(2));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [storeLink, setStoreLink] = useState<string | null>(null);

  const pay = async () => {
    const n = Math.round(Number(amount) * 100) / 100;
    if (!Number.isFinite(n) || n <= 0) { setErr('Enter an amount greater than zero.'); return; }
    if (n > balance) { setErr(`The balance is ${money(balance)}.`); return; }
    if (n < Math.min(MIN_PAYMENT, balance)) { setErr(`Pay at least ${money(MIN_PAYMENT)}, or the full balance.`); return; }
    setBusy(true); setErr(null); setStoreLink(null);
    const r = await portalStartPayment(invoiceNumber, n);
    if (r.ok && r.url) { window.location.href = r.url; return; }
    setBusy(false);
    setErr(r.message || 'We could not start that payment. Please call the store.');
    if (r.url) setStoreLink(r.url);
  };

  return (
    <div className="mt-4 border-t border-brand-border pt-4">
      <label className="block text-sm text-brand-charcoal mb-2" htmlFor="pay-amount">Pay the balance, or part of it</label>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center border border-brand-border rounded-lg px-3 py-2">
          <span className="text-sm text-brand-charcoal-light mr-1">$</span>
          <input id="pay-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}
            className="w-24 text-sm outline-none" />
        </div>
        <button type="button" onClick={pay} disabled={busy}
          className="bg-brand-charcoal text-white text-sm font-semibold rounded-lg px-4 py-2 disabled:opacity-50">
          {busy ? 'Opening secure payment…' : 'Pay now'}
        </button>
      </div>
      {err && <p className="text-sm text-red-700 mt-2">{err}</p>}
      {storeLink && <a href={storeLink} className="text-sm font-semibold underline mt-1 inline-block">Open the link the store sent</a>}
      <p className="text-xs text-brand-charcoal-light mt-2">Paid on our secure payment page. Your balance updates once it goes through.</p>
    </div>
  );
}

// Who to ask about this order. With no store on record, both showrooms are listed.
function AskUs({ contact }: { contact: NonNullable<OrderDetail['contact']> }) {
  const phones = SHOWROOM_PHONES.filter(p => !contact.store || p.name === contact.store);
  return (
    <Card>
      <p className="text-sm font-semibold text-brand-charcoal mb-2">Questions about this order?</p>
      <p className="text-sm text-brand-charcoal mb-3">
        {contact.rep_first_name ? `${contact.rep_first_name} helped you${contact.store ? ` at our ${contact.store} showroom` : ''}. Call and ask for ${contact.rep_first_name}, or anyone on the team can help.`
          : `Call our ${contact.store ? `${contact.store} showroom` : 'showrooms'} and anyone on the team can help.`}
      </p>
      <div className="flex flex-wrap gap-3">
        {phones.map(p => (
          <a key={p.name} href={p.href} className="border border-brand-border rounded-lg px-4 py-2 text-sm font-semibold text-brand-charcoal hover:bg-brand-warm-gray">
            Call {p.name} {p.display}
          </a>
        ))}
      </div>
    </Card>
  );
}

function RescheduleRequest({ invoiceNumber, onSent }: { invoiceNumber: string; onSent: (dates: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const [dates, setDates] = useState<string[]>(['', '', '']);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const min = ctDay(1);
  const max = ctDay(90);

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}
        className="mt-3 text-sm font-semibold text-brand-charcoal underline hover:no-underline">
        Need a different day?
      </button>
    );
  }

  const submit = async () => {
    const picked = dates.filter(Boolean);
    if (!picked.length) { setErr('Pick at least one day that works for you.'); return; }
    setBusy(true); setErr(null);
    const r = await portalRequestReschedule(invoiceNumber, picked, note);
    setBusy(false);
    if (r.ok) { onSent(picked); return; }
    setErr(r.message || 'We could not send that. Please call the store.');
  };

  return (
    <div className="mt-4 border-t border-brand-border pt-4">
      <p className="text-sm text-brand-charcoal mb-2">Pick up to three days that work for you. We&apos;ll call to confirm the new day and time.</p>
      <div className="flex flex-wrap gap-2 mb-3">
        {dates.map((d, i) => (
          <input key={i} type="date" min={min} max={max} value={d} aria-label={`Choice ${i + 1}`}
            onChange={(e) => setDates(dates.map((x, j) => (j === i ? e.target.value : x)))}
            className="border border-brand-border rounded-lg px-3 py-2 text-sm" />
        ))}
      </div>
      <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2}
        placeholder="Anything we should know? (optional, e.g. mornings only)"
        className="w-full border border-brand-border rounded-lg px-3 py-2 text-sm mb-3" />
      {err && <p className="text-sm text-red-700 mb-2">{err}</p>}
      <div className="flex gap-3">
        <button type="button" onClick={submit} disabled={busy}
          className="bg-brand-charcoal text-white text-sm font-semibold rounded-lg px-4 py-2 disabled:opacity-50">
          {busy ? 'Sending…' : 'Send request'}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-sm text-brand-charcoal-light underline">Cancel</button>
      </div>
    </div>
  );
}

export default function OrderDetailPage() {
  const router = useRouter();
  const params = useParams<{ invoice: string }>();
  const invoiceNumber = Array.isArray(params.invoice) ? params.invoice[0] : params.invoice;

  const [order,    setOrder]    = useState<OrderDetail | null>(null);
  const [state,    setState]    = useState<'loading' | 'ok' | 'notfound' | 'error'>('loading');

  useEffect(() => {
    if (!isSignedIn()) {
      router.replace('/account/login');
      return;
    }
    let cancelled = false;
    (async () => {
      const r = await portalGetOrder(invoiceNumber);
      if (cancelled) return;
      if (r.unauthorized) {
        clearCustomerSession();
        router.replace('/account/login');
        return;
      }
      if (r.notFound) { setState('notfound'); return; }
      if (!r.ok || !r.order) { setState('error'); return; }
      setOrder(r.order);
      setState('ok');
    })();
    return () => { cancelled = true; };
  }, [router, invoiceNumber]);

  return (
    <div className="bg-brand-warm-gray min-h-[calc(100vh-4rem)]">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-12">
        <Link href="/account" className="text-sm text-brand-charcoal-light hover:text-brand-charcoal underline">
          ← All orders
        </Link>

        {state === 'loading' && (
          <div className="mt-6 text-sm text-brand-charcoal-light">Loading order…</div>
        )}

        {state === 'notfound' && (
          <div className="mt-6"><Card>
            <p className="text-sm text-brand-charcoal">We couldn&apos;t find that order on your account.</p>
          </Card></div>
        )}

        {state === 'error' && (
          <div className="mt-6"><Card>
            <p className="text-sm text-red-700">Something went wrong loading this order. Please try again.</p>
          </Card></div>
        )}

        {state === 'ok' && order && (
          <div className="mt-6 space-y-4">
            {/* Header */}
            <div className="flex items-start justify-between gap-3">
              <div>
                <h1 className="text-2xl font-bold text-brand-charcoal">{order.invoice_number}</h1>
                <div className="flex items-center gap-2 mt-1 flex-wrap">
                  <span className="text-xs px-2 py-0.5 rounded-full bg-white border border-brand-border text-brand-charcoal-light">
                    {order.channel === 'online' ? 'Online' : 'In-store'}
                  </span>
                  <span className="text-xs text-brand-charcoal-light">{orderDate(order.date)}</span>
                </div>
              </div>
              <span className="text-sm font-semibold text-brand-charcoal text-right shrink-0">
                {statusLabel(order.status)}
              </span>
            </div>

            {/* Payment */}
            <Card>
              <div className="flex items-center justify-between text-sm">
                <span className="text-brand-charcoal-light">Order total</span>
                <span className="font-semibold text-brand-charcoal">{money(order.total)}</span>
              </div>
              <div className="flex items-center justify-between text-sm mt-1">
                <span className="text-brand-charcoal-light">Paid</span>
                <span className="text-brand-charcoal">{money(order.amount_paid)}</span>
              </div>
              {order.balance_due > 0 && (
                <div className="flex items-center justify-between text-sm mt-1">
                  <span className="text-brand-charcoal-light">Balance due</span>
                  <span className="font-semibold text-red-700">{money(order.balance_due)}</span>
                </div>
              )}
              {order.balance_due > 0 && order.status !== 'delivered' && (
                <PayBalance invoiceNumber={order.invoice_number} balance={order.balance_due} />
              )}
            </Card>

            {/* Delivery */}
            <Card>
              <p className="text-sm font-semibold text-brand-charcoal mb-2">Delivery</p>
              {order.delivery.order_status ? (
                <p className="text-sm text-brand-charcoal">
                  {deliveryStatusLabel(order.delivery.order_status)}
                  {order.delivery.order_date ? ` — ${orderDate(order.delivery.order_date)}` : ''}
                  {order.delivery.order_window ? ` (${order.delivery.order_window})` : ''}
                </p>
              ) : order.delivery.mode === 'pickup' ? (
                <p className="text-sm text-brand-charcoal">In-store pickup</p>
              ) : order.delivery.date ? (
                <p className="text-sm text-brand-charcoal">
                  Scheduled for {orderDate(order.delivery.date)}
                  {order.delivery.time ? ` (${order.delivery.time})` : ''}
                </p>
              ) : (
                <p className="text-sm text-brand-charcoal-light">
                  We&apos;ll reach out to schedule your delivery.
                </p>
              )}
              {order.reschedule?.pending ? (
                <p className="mt-3 text-sm text-brand-charcoal">
                  We have your request for {order.reschedule.pending.preferred_dates.map(dayLabel).join(', ')}. We&apos;ll call you to set the new day.
                </p>
              ) : order.reschedule?.allowed ? (
                <RescheduleRequest invoiceNumber={order.invoice_number}
                  onSent={(picked) => setOrder({ ...order, reschedule: { allowed: false, pending: { requested_at: new Date().toISOString(), preferred_dates: picked } } })} />
              ) : null}
            </Card>

            {/* Items */}
            <Card>
              <p className="text-sm font-semibold text-brand-charcoal mb-3">Items</p>
              <ul className="space-y-3">
                {order.items.map((it, i) => (
                  <li key={i} className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm text-brand-charcoal">
                        {it.name}
                        {it.qty > 1 ? <span className="text-brand-charcoal-light"> × {it.qty}</span> : null}
                      </p>
                      {it.is_custom && (
                        <span className="text-xs text-amber-800">Custom / special order</span>
                      )}
                    </div>
                    {it.fulfillment_status && (
                      <span className="text-xs text-brand-charcoal-light text-right shrink-0">
                        {fulfillmentLabel(it.fulfillment_status)}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </Card>

            {order.contact && <AskUs contact={order.contact} />}

            {/* Custom order timelines */}
            {order.custom_orders.map((co, i) => (
              <Card key={i}><CustomOrderTimeline co={co} /></Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

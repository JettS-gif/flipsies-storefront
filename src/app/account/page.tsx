'use client';

// ── Customer account home (Phase 1) ───────────────────────────────────────────
//
// Authed landing + unified order history (online + in-store). Reads the session
// from localStorage after mount (SSR-safe), then loads /portal/orders. A 401
// means the token expired → sign out. Phase 2 adds per-order delivery/custom-
// order status detail.

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  getCustomer,
  isSignedIn,
  clearCustomerSession,
  portalGetOrders,
  portalGetGiftCards,
  portalGetLoans,
  portalGetStoreCredit,
  type StoreCreditEntry,
  type LoanAccount,
  type CustomerProfile,
  type OrderCard,
  type PublicGiftCard,
} from '@/lib/customerSession';
import { statusLabel, money, orderDate } from '@/lib/orderLabels';
import { cents, loanDay } from '@/lib/loanFormat';

// Gift cards saved to this account (from the card's /gift/<code> page). Renders
// nothing when there are none, or when the list can't load: the orders below are
// the page's job and a gift card hiccup must not crowd them out.
function GiftCardsSection() {
  const [cards, setCards] = useState<PublicGiftCard[]>([]);
  useEffect(() => {
    let cancelled = false;
    portalGetGiftCards().then(r => { if (!cancelled && r.ok) setCards(r.cards); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  if (!cards.length) return null;
  return (
    <div className="mb-8">
      <h2 className="text-sm font-semibold text-brand-charcoal uppercase tracking-wide mb-3">Your gift cards</h2>
      <ul className="space-y-3">
        {cards.map((c, i) => (
          <li key={`${c.last4}-${i}`} className="bg-white rounded-2xl border border-brand-border p-4 sm:p-5 shadow-sm flex items-center justify-between">
            <span className="text-sm text-brand-charcoal">Gift card ending {c.last4}</span>
            <span className="text-lg font-semibold text-brand-charcoal">{money(c.balance)}</span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-brand-charcoal-light mt-2">Use a gift card at either showroom or over the phone.</p>
    </div>
  );
}

// Store credit. Renders nothing at a zero balance or when it can't load, like the sections around it.
function StoreCreditSection() {
  const [balance, setBalance] = useState(0);
  const [history, setHistory] = useState<StoreCreditEntry[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let cancelled = false;
    portalGetStoreCredit().then(r => { if (!cancelled && r.ok) { setBalance(r.balance); setHistory(r.history); } }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  if (!(balance > 0)) return null;
  return (
    <div className="mb-8">
      <h2 className="text-sm font-semibold text-brand-charcoal uppercase tracking-wide mb-3">Store credit</h2>
      <div className="bg-white rounded-2xl border border-brand-border p-4 sm:p-5 shadow-sm">
        <div className="flex items-center justify-between">
          <span className="text-sm text-brand-charcoal">Available to spend</span>
          <span className="text-lg font-semibold text-brand-charcoal">{money(balance)}</span>
        </div>
        {history.length > 0 && (
          <button type="button" onClick={() => setOpen(!open)} className="text-xs text-brand-charcoal-light underline mt-2">
            {open ? 'Hide history' : 'Show history'}
          </button>
        )}
        {open && (
          <ul className="mt-3 space-y-1">
            {history.map((h, i) => (
              <li key={i} className="flex justify-between text-xs text-brand-charcoal">
                <span>{orderDate(h.date)} · {h.label}{h.invoice_number ? ` (${h.invoice_number})` : ''}</span>
                <span>{h.amount < 0 ? '−' : '+'}{money(Math.abs(h.amount))}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="text-xs text-brand-charcoal-light mt-2">Use store credit at either showroom or over the phone.</p>
    </div>
  );
}

// Flipsies financing on this account. Renders nothing when there is none, or when the list can't load: most
// customers have no contract, and a financing hiccup must not crowd out their orders.
function FinancingSection() {
  const [loans, setLoans] = useState<LoanAccount[]>([]);
  useEffect(() => {
    let cancelled = false;
    portalGetLoans().then(r => { if (!cancelled && r.ok) setLoans(r.loans); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  if (!loans.length) return null;
  return (
    <div id="financing" className="mb-8 scroll-mt-24">
      <h2 className="text-sm font-semibold text-brand-charcoal uppercase tracking-wide mb-3">Your financing</h2>
      <ul className="space-y-3">
        {loans.map(l => (
          <li key={l.contractNumber}>
            <Link
              href={`/account/loans/${encodeURIComponent(l.contractNumber)}`}
              className="block bg-white rounded-2xl border border-brand-border p-4 sm:p-5 shadow-sm hover:border-brand-charcoal-light transition-colors"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <span className="font-semibold text-brand-charcoal">{l.product}</span>
                  <p className="text-xs text-brand-charcoal-light mt-1">Contract {l.contractNumber}</p>
                  {l.paidOff ? (
                    <p className="text-sm text-green-700 mt-2">Paid off</p>
                  ) : l.pastDueCents > 0 ? (
                    <p className="text-sm text-red-700 mt-2">{cents(l.pastDueCents)} past due</p>
                  ) : l.nextDue ? (
                    <p className="text-sm text-brand-charcoal mt-2">Next: {cents(l.nextDue.amountCents)} due {loanDay(l.nextDue.due)}</p>
                  ) : null}
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-semibold text-brand-charcoal">{cents(l.principalCents)}</div>
                  <div className="text-xs text-brand-charcoal-light mt-0.5">balance</div>
                  {!l.paidOff && <div className="text-xs underline mt-1">View &amp; pay →</div>}
                </div>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function AccountHomePage() {
  const router = useRouter();
  const [ready,    setReady]    = useState(false);
  const [customer, setCustomer] = useState<CustomerProfile | null>(null);
  const [orders,   setOrders]   = useState<OrderCard[] | null>(null); // null = still loading
  const [loadErr,  setLoadErr]  = useState(false);

  useEffect(() => {
    if (!isSignedIn()) {
      router.replace('/account/login');
      return;
    }
    setCustomer(getCustomer());
    setReady(true);

    let cancelled = false;
    (async () => {
      const r = await portalGetOrders();
      if (cancelled) return;
      if (r.unauthorized) {
        // Token expired/invalid — drop the session and re-auth.
        clearCustomerSession();
        router.replace('/account/login');
        return;
      }
      if (!r.ok) { setLoadErr(true); setOrders([]); return; }
      setOrders(r.orders);
    })();
    return () => { cancelled = true; };
  }, [router]);

  function signOut() {
    clearCustomerSession();
    router.replace('/account/login');
  }

  if (!ready) {
    return (
      <div className="bg-brand-warm-gray min-h-[calc(100vh-4rem)]">
        <div className="max-w-2xl mx-auto px-4 sm:px-6 py-16 text-sm text-brand-charcoal-light">
          Loading…
        </div>
      </div>
    );
  }

  const name = customer?.first_name || 'there';

  return (
    <div className="bg-brand-warm-gray min-h-[calc(100vh-4rem)]">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-16">
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-2xl font-bold text-brand-charcoal">Welcome back, {name}</h1>
          <button
            type="button"
            onClick={signOut}
            className="text-sm text-brand-charcoal-light hover:text-brand-charcoal underline"
          >
            Sign out
          </button>
        </div>

        <FinancingSection />

        <StoreCreditSection />
        <GiftCardsSection />

        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-brand-charcoal uppercase tracking-wide">
            Your orders
          </h2>
          <span className="flex gap-4">
            <Link href="/account/profile" className="text-sm text-brand-charcoal-light hover:text-brand-charcoal underline">
              Profile →
            </Link>
            <Link href="/account/wishlist" className="text-sm text-brand-charcoal-light hover:text-brand-charcoal underline">
              Saved items →
            </Link>
          </span>
        </div>

        {/* Loading */}
        {orders === null && (
          <div className="bg-white rounded-2xl border border-brand-border p-6 text-sm text-brand-charcoal-light shadow-sm">
            Loading your orders…
          </div>
        )}

        {/* Error */}
        {orders !== null && loadErr && (
          <div className="bg-white rounded-2xl border border-brand-border p-6 text-sm text-red-700 shadow-sm">
            We couldn&apos;t load your orders right now. Please refresh in a moment.
          </div>
        )}

        {/* Empty */}
        {orders !== null && !loadErr && orders.length === 0 && (
          <div className="bg-white rounded-2xl border border-brand-border p-6 sm:p-8 text-center shadow-sm">
            <p className="text-sm text-brand-charcoal">You don&apos;t have any orders yet.</p>
            <p className="pt-3">
              <Link href="/" className="text-sm underline hover:text-brand-charcoal">Start shopping →</Link>
            </p>
          </div>
        )}

        {/* Order list */}
        {orders !== null && orders.length > 0 && (
          <ul className="space-y-3">
            {orders.map(o => (
              <li key={o.invoice_number}>
                <Link
                  href={`/account/orders/${encodeURIComponent(o.invoice_number)}`}
                  className="block bg-white rounded-2xl border border-brand-border p-4 sm:p-5 shadow-sm hover:border-brand-charcoal-light transition-colors"
                >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-brand-charcoal">{o.invoice_number}</span>
                      <span className="text-xs px-2 py-0.5 rounded-full bg-brand-warm-gray text-brand-charcoal-light">
                        {o.channel === 'online' ? 'Online' : 'In-store'}
                      </span>
                      {o.type === 'custom_order' && (
                        <span className="text-xs px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                          Custom order
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-brand-charcoal-light mt-1">{orderDate(o.date)}</p>
                    {o.items_preview.length > 0 && (
                      <p className="text-sm text-brand-charcoal mt-2 truncate">
                        {o.items_preview.join(', ')}
                        {o.item_count > o.items_preview.length ? ` + ${o.item_count - o.items_preview.length} more` : ''}
                      </p>
                    )}
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-semibold text-brand-charcoal">{money(o.total)}</div>
                    <div className="text-xs text-brand-charcoal-light mt-0.5">{statusLabel(o.status)}</div>
                    {o.balance_due > 0 && (
                      <div className="text-xs text-red-700 mt-0.5">{money(o.balance_due)} due</div>
                    )}
                  </div>
                </div>
                </Link>
              </li>
            ))}
          </ul>
        )}

        <p className="pt-6">
          <Link href="/" className="text-sm underline hover:text-brand-charcoal">
            ← Back to the storefront
          </Link>
        </p>
      </div>
    </div>
  );
}

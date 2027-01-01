'use client';

// ── Financing contract detail + payment ───────────────────────────────────────
//
// A signed-in customer's Flipsies financing contract: balance, payoff, next
// payment, what they bought, schedule, history, and a payment form. The amount
// the customer picks is bounded again by the backend (never above the live
// payoff), and the Stripe webhook, not this page, records the payment.

import { useEffect, useState, type FormEvent } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { loadStripe, type Stripe } from '@stripe/stripe-js';
import { Elements, PaymentElement, useStripe, useElements } from '@stripe/react-stripe-js';
import {
  isSignedIn,
  clearCustomerSession,
  portalGetLoans,
  portalStartLoanPayment,
  type LoanAccount,
} from '@/lib/customerSession';
import { cents, loanDay } from '@/lib/loanFormat';

const STORE_PHONE = '(205) 957-4001';

function PayForm({ amountCents, onDone }: { amountCents: number; onDone: (processing: boolean) => void }) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!stripe || !elements) return;
    setBusy(true);
    setError(null);
    const { error: err, paymentIntent } = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: window.location.href.split('?')[0] + '?paid=1' },
      redirect: 'if_required',
    });
    if (err) {
      setError(err.message || 'That payment did not go through. Please try again.');
      setBusy(false);
      return;
    }
    onDone(paymentIntent?.status === 'processing');
  }

  return (
    <form onSubmit={submit}>
      <div className="border border-brand-border rounded-lg p-4 mb-4">
        <PaymentElement />
      </div>
      {error && <p className="text-sm text-red-600 mb-3">{error}</p>}
      <button type="submit" disabled={!stripe || busy} className="btn-brand w-full text-base py-3 disabled:opacity-50">
        {busy ? 'Processing…' : `Pay ${cents(amountCents)}`}
      </button>
    </form>
  );
}

export default function LoanPage() {
  const router = useRouter();
  const params = useParams<{ contract: string }>();
  const contractNumber = decodeURIComponent(String(params?.contract || ''));
  const [loan, setLoan] = useState<LoanAccount | null | undefined>(undefined); // undefined = loading
  const [loadErr, setLoadErr] = useState(false);
  const [choice, setChoice] = useState('next');
  const [other, setOther] = useState('');
  const [payMsg, setPayMsg] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [intent, setIntent] = useState<{ secret: string; stripe: Promise<Stripe | null>; amountCents: number } | null>(null);
  const [done, setDone] = useState<null | 'paid' | 'processing'>(null);

  useEffect(() => {
    if (!isSignedIn()) { router.replace('/account/login'); return; }
    // Back from a redirect-based method (Stripe appends ?paid=1 via return_url): read it before the fetch, show it after.
    const returned = new URLSearchParams(window.location.search).get('paid');
    if (returned) window.history.replaceState(null, '', window.location.pathname);
    let cancelled = false;
    portalGetLoans().then((r) => {
      if (cancelled) return;
      if (returned) setDone('paid');
      if (r.unauthorized) { clearCustomerSession(); router.replace('/account/login'); return; }
      if (!r.ok) { setLoadErr(true); setLoan(null); return; }
      setLoan(r.loans.find((l) => l.contractNumber === contractNumber) || null);
    }).catch(() => { if (!cancelled) { setLoadErr(true); setLoan(null); } });
    return () => { cancelled = true; };
  }, [router, contractNumber]);

  const shell = (body: React.ReactNode) => (
    <div className="bg-brand-warm-gray min-h-[calc(100vh-4rem)]">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-12">
        <p className="mb-4"><Link href="/account" className="text-sm underline hover:text-brand-charcoal">← Your account</Link></p>
        {body}
      </div>
    </div>
  );
  const card = 'bg-white rounded-2xl border border-brand-border p-5 sm:p-6 shadow-sm mb-4';

  if (loan === undefined) return shell(<div className={card}><p className="text-sm text-brand-charcoal-light">Loading your financing…</p></div>);
  if (!loan) {
    return shell(
      <div className={card}>
        <p className="text-sm text-brand-charcoal">
          {loadErr ? 'We couldn’t load your financing right now. Please refresh in a moment.' : 'We couldn’t find that contract on your account.'}
        </p>
        <p className="text-sm text-brand-charcoal-light mt-2">Questions? Call {STORE_PHONE}.</p>
      </div>,
    );
  }

  const options: { key: string; label: string; amount: number }[] = [];
  if (loan.pastDueCents > 0) options.push({ key: 'next', label: 'Past-due amount', amount: loan.pastDueCents });
  else if (loan.nextDue) options.push({ key: 'next', label: 'Next payment', amount: loan.nextDue.amountCents });
  options.push({ key: 'payoff', label: 'Pay it all off', amount: loan.payoffCents });

  async function startPayment() {
    setPayMsg(null);
    const amount = choice === 'other'
      ? Math.round(Number(other.replace(/[$,\s]/g, '')) * 100)
      : (options.find((o) => o.key === choice)?.amount || 0);
    if (!(amount >= 100)) { setPayMsg('Enter an amount of at least $1.00.'); return; }
    if (amount > loan!.payoffCents) { setPayMsg(`The most you can pay is your payoff, ${cents(loan!.payoffCents)}.`); return; }
    setStarting(true);
    const r = await portalStartLoanPayment(loan!.contractNumber, amount);
    setStarting(false);
    if (r.unauthorized) { clearCustomerSession(); router.replace('/account/login'); return; }
    if (!r.ok || !r.clientSecret || !r.publishableKey) { setPayMsg(r.message || 'We couldn’t start the payment. Please try again.'); return; }
    setIntent({ secret: r.clientSecret, stripe: loadStripe(r.publishableKey), amountCents: amount });
  }

  return shell(
    <>
      <div className={card}>
        <h1 className="text-xl font-bold text-brand-charcoal">{loan.product}</h1>
        <p className="text-sm text-brand-charcoal-light mb-4">Contract {loan.contractNumber}</p>
        {done === 'paid' && <p className="text-sm bg-green-50 text-green-800 rounded-lg p-3 mb-4">Payment received. Thank you! It can take a minute to show below.</p>}
        {done === 'processing' && <p className="text-sm bg-green-50 text-green-800 rounded-lg p-3 mb-4">Your bank payment is being confirmed. You don’t need to pay again.</p>}
        <p className="text-sm text-brand-charcoal-light">Balance</p>
        <p className="text-3xl font-bold text-brand-charcoal">{cents(loan.principalCents)}</p>
        {loan.paidOff ? (
          <p className="text-green-700 font-semibold mt-2">Paid off. Thank you!</p>
        ) : loan.pastDueCents > 0 ? (
          <p className="text-red-700 font-semibold mt-2">{cents(loan.pastDueCents)} is past due ({loan.daysLate} days).</p>
        ) : loan.nextDue ? (
          <p className="mt-2 text-brand-charcoal">Next payment: <b>{cents(loan.nextDue.amountCents)}</b> due <b>{loanDay(loan.nextDue.due)}</b>.</p>
        ) : null}
        <dl className="mt-4 text-sm divide-y divide-brand-border">
          <div className="flex justify-between py-2"><dt>Payoff today</dt><dd className="font-semibold">{cents(loan.payoffCents)}</dd></div>
          <div className="flex justify-between py-2"><dt>Paid so far</dt><dd>{cents(loan.paidCents)}</dd></div>
          {loan.accruedInterestCents > 0 && (
            <div className="flex justify-between py-2"><dt>Interest since {loanDay(loan.maturity)}</dt><dd className="text-red-700">{cents(loan.accruedInterestCents)}</dd></div>
          )}
          {loan.maturity && !loan.paidOff && (
            <div className="flex justify-between py-2"><dt>Pay in full by</dt><dd>{loanDay(loan.maturity)}</dd></div>
          )}
        </dl>
      </div>

      {!loan.paidOff && !done && (
        <div className={card}>
          <h2 className="text-lg font-semibold text-brand-charcoal mb-3">Make a payment</h2>
          {!intent ? (
            <>
              {options.map((o) => (
                <label key={o.key} className="flex items-center gap-2 border border-brand-border rounded-lg p-3 mb-2 cursor-pointer">
                  <input type="radio" name="amt" checked={choice === o.key} onChange={() => setChoice(o.key)} />
                  <span>{o.label}: <b>{cents(o.amount)}</b></span>
                </label>
              ))}
              <label className="flex items-center gap-2 border border-brand-border rounded-lg p-3 mb-2 cursor-pointer">
                <input type="radio" name="amt" checked={choice === 'other'} onChange={() => setChoice('other')} />
                <span className="shrink-0">Another amount</span>
                <input
                  type="text" inputMode="decimal" placeholder="$0.00" value={other}
                  onFocus={() => setChoice('other')} onChange={(e) => setOther(e.target.value)}
                  className="flex-1 min-w-0 border border-brand-border rounded-md px-2 py-1"
                />
              </label>
              {payMsg && <p className="text-sm text-red-600 my-2">{payMsg}</p>}
              <button type="button" onClick={startPayment} disabled={starting} className="btn-brand w-full text-base py-3 mt-2 disabled:opacity-50">
                {starting ? 'One moment…' : 'Continue to payment'}
              </button>
            </>
          ) : (
            <Elements stripe={intent.stripe} options={{ clientSecret: intent.secret, appearance: { theme: 'stripe', variables: { colorPrimary: '#C48E0A', borderRadius: '8px' } } }}>
              <PayForm amountCents={intent.amountCents} onDone={(processing) => setDone(processing ? 'processing' : 'paid')} />
            </Elements>
          )}
          <p className="text-xs text-brand-charcoal-light mt-3">
            Card or bank account. Your details go straight to Stripe; Flipsies never sees them. Prefer to pay in person? Visit either store or call {STORE_PHONE}.
          </p>
        </div>
      )}

      <div className={card}>
        <details>
          <summary className="font-semibold cursor-pointer">What you bought</summary>
          <ul className="mt-2 text-sm">
            {loan.items.map((i, k) => <li key={k} className="py-1">{i.description}{i.qty > 1 ? ` ×${i.qty}` : ''}</li>)}
          </ul>
        </details>
      </div>
      <div className={card}>
        <details>
          <summary className="font-semibold cursor-pointer">Payment schedule</summary>
          <ul className="mt-2 text-sm divide-y divide-brand-border">
            {loan.schedule.map((r) => (
              <li key={r.n} className="flex justify-between py-2">
                <span>{loanDay(r.due)}</span>
                <span>{cents(r.amountCents)} <span className={r.status === 'paid' ? 'text-green-700' : r.status === 'late' ? 'text-red-700' : 'text-brand-charcoal-light'}>{r.status}</span></span>
              </li>
            ))}
          </ul>
        </details>
      </div>
      {loan.history.length > 0 && (
        <div className={card}>
          <details>
            <summary className="font-semibold cursor-pointer">Payments made</summary>
            <ul className="mt-2 text-sm divide-y divide-brand-border">
              {loan.history.map((h, k) => <li key={k} className="flex justify-between py-2"><span>{loanDay(h.date)}</span><span>{cents(h.amountCents)}</span></li>)}
            </ul>
          </details>
        </div>
      )}
      <p className="text-xs text-brand-charcoal-light">Questions about your account? Call {STORE_PHONE}.</p>
    </>,
  );
}

'use client';

import Link from 'next/link';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { CALL_FOR_PRICE_LABEL, SHOWROOM_PHONES } from '@/lib/callForPrice';
import { readScanId } from '@/lib/scanId';
import { api } from '@/lib/api';
import { trackEvent } from '@/lib/analytics';

const noSubscribe = () => () => {};
const INPUT = 'w-full border border-brand-border rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-yellow';

// Shown in place of the price and Add to Cart for a call-for-price item (lib/callForPrice.ts).
// - A shopper who just scanned the tag in a showroom sees the in-store price (Jett 2026-12-31:
//   "as long as the scan is the only path"). The backend proves the scan; this only asks.
// - Everyone else gets the call buttons and a short "request our price" form, which becomes a
//   sales lead for the rep on the clock (Jett 2026-12-31).
// The page around it is statically cached, so all of this runs in the browser.
export default function CallForPrice({ productId }: { productId: string }) {
  const scanId = useSyncExternalStore(noSubscribe, () => readScanId(productId), () => null);
  const [scanPrice, setScanPrice] = useState<number | null>(null);

  useEffect(() => {
    if (!scanId) return;
    let live = true;
    api.scanPrice(scanId, productId).then(p => { if (live) setScanPrice(p); });
    return () => { live = false; };
  }, [scanId, productId]);

  if (scanPrice != null) {
    return (
      <div className="mt-6 rounded-xl border border-brand-border bg-brand-warm-gray p-4">
        <p className="text-sm font-semibold uppercase tracking-wide text-brand-charcoal-light">Showroom price</p>
        <p className="text-3xl font-bold text-brand-charcoal">${scanPrice.toFixed(2)}</p>
        <p className="mt-1 text-sm text-brand-charcoal-light">
          Ask anyone on the floor and we&apos;ll ring it up for you here.
        </p>
      </div>
    );
  }

  return (
    <div className="mt-6 rounded-xl border border-brand-border bg-brand-warm-gray p-4">
      <p className="text-2xl font-bold text-brand-charcoal">{CALL_FOR_PRICE_LABEL}</p>
      <p className="mt-1 text-sm text-brand-charcoal-light">
        The manufacturer doesn&apos;t let us show this price online. Call either showroom, leave your
        number and we&apos;ll text it to you, or come see it in person.
      </p>
      <div className="mt-3 flex flex-col sm:flex-row gap-2">
        {SHOWROOM_PHONES.map((s) => (
          <a key={s.name} href={s.href} className="btn-brand text-center text-base px-5 py-2.5">
            Call {s.name} {s.display}
          </a>
        ))}
        <Link href="/locations" className="btn-outline text-center text-base px-5 py-2.5">
          Visit a showroom
        </Link>
      </div>
      <PriceRequestForm productId={productId} scanId={scanId} />
    </div>
  );
}

function PriceRequestForm({ productId, scanId }: { productId: string; scanId: string | null }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');   // honeypot: people never see it
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  if (state === 'sent') {
    return (
      <p className="mt-4 text-sm font-semibold text-brand-charcoal">
        Got it. Someone from our team will text or call you with our price shortly.
      </p>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        className="mt-3 text-sm font-semibold text-brand-charcoal underline underline-offset-2"
        onClick={() => { setOpen(true); trackEvent('price_request_open', { product_id: productId }); }}
      >
        Text me the price
      </button>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (name.trim().length < 2) return setError('Please enter your name.');
    if (phone.replace(/\D/g, '').length < 10) return setError('Please enter a phone number we can call or text.');
    setState('sending');
    try {
      await api.requestPrice({
        name: name.trim(), phone, email: email.trim() || undefined, product_id: productId,
        ...(scanId ? { scan_event_id: scanId } : {}), ...(website ? { website } : {}),
      });
      setState('sent');
      trackEvent('price_request_sent', { product_id: productId });
    } catch (err) {
      setState('idle');
      const msg = (err as { message?: string })?.message;
      setError(msg || 'That did not go through. Please call us instead.');
    }
  }

  return (
    <form onSubmit={submit} className="mt-4 grid gap-2 sm:grid-cols-2">
      <input className={INPUT} placeholder="Your name" autoComplete="name" value={name} onChange={e => setName(e.target.value)} />
      <input className={INPUT} placeholder="Mobile number" type="tel" autoComplete="tel" value={phone} onChange={e => setPhone(e.target.value)} />
      <input className={`${INPUT} sm:col-span-2`} placeholder="Email (optional)" type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} />
      <input
        tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" name="website"
        value={website} onChange={e => setWebsite(e.target.value)}
      />
      {error && <p className="sm:col-span-2 text-sm text-red-700">{error}</p>}
      <button type="submit" className="btn-brand sm:col-span-2 py-2.5" disabled={state === 'sending'}>
        {state === 'sending' ? 'Sending…' : 'Text me our price'}
      </button>
      <p className="sm:col-span-2 text-xs text-brand-charcoal-light">
        We&apos;ll only use your number to send this price. No marketing.
      </p>
    </form>
  );
}

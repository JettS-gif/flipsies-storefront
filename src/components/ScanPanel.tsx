'use client';

// ── Showroom scan → "want this sent to your phone?" (Jett 2027-01-01) ───────
// Slides up a few seconds AFTER the scanned piece and its price are on screen. An offer, never a gate:
// it arrives as a small bar that leaves the photo and price in view (the full form covered both on a
// phone), opens only when tapped, has no backdrop, and "No thanks" keeps it away for two hours on this phone.
// Sending it saves a lead, texts the piece, and tells the rep they picked. Rules: backend utils/scanPanel.js.

import Link from 'next/link';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { api } from '@/lib/api';
import { trackEvent } from '@/lib/analytics';
import { readScanId } from '@/lib/scanId';
import { clearedForPanel, recallShopper, rememberShopper, snoozePanel } from '@/lib/scanPanel';

const noSubscribe = () => () => {};
const DELAY_MS = 4000;
const INPUT = 'w-full border border-brand-border rounded-lg px-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-brand-yellow';

type Floor = { store: string; reps: { id: string; name: string }[] }[];

export default function ScanPanel({ productId }: { productId: string }) {
  const scanId = useSyncExternalStore(noSubscribe, () => readScanId(productId), () => null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(false);
  const [floor, setFloor] = useState<Floor>([]);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [rep, setRep] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [promos, setPromos] = useState(false);
  const [website, setWebsite] = useState('');   // honeypot: people never see it
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'saved'>('idle');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!scanId || !clearedForPanel(scanId)) return;
    let live = true;
    const t = setTimeout(async () => {
      const r = await api.openScanPanel(scanId, productId);
      if (!live || !r) return;                 // expired scan or no connection: show nothing
      const known = recallShopper();
      if (known) { setName(known.name); setPhone(known.phone); setRep(known.rep); }
      setFloor(r.floor);
      setOpen(true);
      trackEvent('scan_panel_shown', { product_id: productId });
    }, DELAY_MS);
    return () => { live = false; clearTimeout(t); };
  }, [scanId, productId]);

  if (!open || !scanId) return null;

  const close = () => { if (state === 'idle') snoozePanel(); setOpen(false); };
  const chosen = floor.some(f => f.reps.some(r => r.id === rep)) ? rep : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (name.trim().length < 2) return setError('Please enter your first name.');
    if (phone.replace(/\D/g, '').length < 10) return setError('Please enter a mobile number we can text.');
    if (!consent) return setError('Please tick the box so we can text you.');
    setState('sending');
    try {
      const r = await api.sendScanText({
        scan_event_id: scanId!, product_id: productId, name: name.trim(), phone, consent, promos,
        ...(chosen ? { rep_id: chosen } : {}), ...(website ? { website } : {}),
      });
      rememberShopper({ name: name.trim(), phone, rep: chosen }, scanId!);
      setState(r.texted || r.repeat ? 'sent' : 'saved');
      trackEvent('scan_text_sent', { product_id: productId });
    } catch (err) {
      setState('idle');
      setError((err as { message?: string })?.message || 'That did not go through. Ask anyone on the floor and we will help.');
    }
  }

  return (
    <div role="dialog" aria-label="Send this piece to your phone"
      className="fixed inset-x-0 bottom-0 z-50 max-h-[85vh] overflow-y-auto rounded-t-2xl border-t-4 border-brand-yellow bg-white p-5 shadow-2xl sm:left-auto sm:right-6 sm:bottom-6 sm:w-[26rem] sm:rounded-2xl sm:border">
      {state === 'sent' || state === 'saved' ? (
        <div>
          <p className="text-lg font-bold text-brand-charcoal">
            {state === 'sent' ? 'Sent. Check your texts.' : 'Saved. We have your number with this piece.'}
          </p>
          <p className="mt-1 text-sm text-brand-charcoal-light">Questions? Anyone on the floor can help.</p>
          <button type="button" onClick={close} className="btn-outline mt-4 w-full py-3 text-base">Keep looking</button>
        </div>
      ) : !form ? (
        <div>
          <p className="text-base font-bold text-brand-charcoal">Want this sent to your phone?</p>
          <p className="mt-0.5 text-sm text-brand-charcoal-light">We&apos;ll text you this piece and a link back to it.</p>
          <div className="mt-3 flex items-center gap-3">
            <button type="button" className="btn-brand flex-1 py-3 text-base" onClick={() => { setForm(true); trackEvent('scan_panel_opened', { product_id: productId }); }}>Yes, text it to me</button>
            <button type="button" onClick={close} className="px-2 py-3 text-sm font-semibold text-brand-charcoal-light underline underline-offset-2">No thanks</button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} noValidate>
          <p className="text-lg font-bold text-brand-charcoal">Want this sent to your phone?</p>
          <p className="mt-1 text-sm text-brand-charcoal-light">We&apos;ll text you this piece and a link to come back to it.</p>
          <div className="mt-3 grid gap-2">
            <input className={INPUT} placeholder="First name" aria-label="First name" autoComplete="given-name" value={name} onChange={e => setName(e.target.value)} />
            <input className={INPUT} placeholder="Mobile number" aria-label="Mobile number" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={e => setPhone(e.target.value)} />
            <input tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" name="website" value={website} onChange={e => setWebsite(e.target.value)} />
          </div>
          {floor.length > 0 && (
            <fieldset className="mt-3">
              <legend className="text-sm font-semibold text-brand-charcoal">Who&apos;s helping you today? <span className="font-normal text-brand-charcoal-light">(optional)</span></legend>
              {floor.map(f => (
                <div key={f.store} className="mt-2 flex flex-wrap items-center gap-2">
                  {floor.length > 1 && <span className="w-full text-xs text-brand-charcoal-light">{f.store}</span>}
                  {f.reps.map(r => (
                    <button key={r.id} type="button" aria-pressed={rep === r.id} onClick={() => setRep(rep === r.id ? null : r.id)}
                      className={`rounded-full border px-4 py-2 text-sm font-semibold text-brand-charcoal ${rep === r.id ? 'border-brand-charcoal bg-brand-yellow' : 'border-brand-border bg-white'}`}>
                      {r.name}
                    </button>
                  ))}
                </div>
              ))}
            </fieldset>
          )}
          <label className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-brand-charcoal-light">
            <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} className="mt-0.5 h-4 w-4 flex-shrink-0 accent-brand-yellow" />
            <span>
              Flipsies Furniture may text me about this piece and my visit. Not a condition of purchase. Msg &amp; data rates may
              apply; message frequency varies. Reply STOP to opt out, HELP for help.{' '}
              <Link href="/terms" className="underline">SMS Terms</Link> and <Link href="/privacy" className="underline">Privacy Policy</Link>.
            </span>
          </label>
          <label className="mt-2 flex items-start gap-2 text-xs leading-relaxed text-brand-charcoal-light">
            <input type="checkbox" checked={promos} onChange={e => setPromos(e.target.checked)} className="mt-0.5 h-4 w-4 flex-shrink-0 accent-brand-yellow" />
            <span>Also text me about new arrivals and promotions. (optional)</span>
          </label>
          {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
          <button type="submit" disabled={state === 'sending'} className="btn-brand mt-4 w-full py-3 text-base">
            {state === 'sending' ? 'Sending…' : 'Text it to me'}
          </button>
          <button type="button" onClick={close} className="mt-2 w-full py-2 text-sm font-semibold text-brand-charcoal-light underline underline-offset-2">No thanks</button>
        </form>
      )}
    </div>
  );
}

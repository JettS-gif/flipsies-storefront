'use client';

// ── Account profile ───────────────────────────────────────────────────────────
//
// The signed-in customer edits their own name, email, address, preferred store
// and alert preferences (backend /portal/profile). The phone is shown but not
// editable: it is how they sign in. Orders keep their own copy of the address,
// so saving here never changes an order already placed.

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  isSignedIn,
  clearCustomerSession,
  portalGetProfile,
  portalSaveProfile,
  type PortalProfile,
} from '@/lib/customerSession';

const fmtPhone = (p: string) => {
  const d = p.replace(/\D/g, '').slice(-10);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p;
};

export default function ProfilePage() {
  const router = useRouter();
  const [form, setForm] = useState<PortalProfile | null>(null);
  const [stores, setStores] = useState<string[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!isSignedIn()) { router.replace('/account/login'); return; }
    let cancelled = false;
    portalGetProfile().then((r) => {
      if (cancelled) return;
      if (r.unauthorized) { clearCustomerSession(); router.replace('/account/login'); return; }
      if (!r.ok || !r.profile) { setLoadErr(true); return; }
      setForm(r.profile);
      setStores(r.stores);
    }).catch(() => { if (!cancelled) setLoadErr(true); });
    return () => { cancelled = true; };
  }, [router]);

  const set = (k: keyof PortalProfile, v: string) => { setMsg(null); setForm((f) => (f ? { ...f, [k]: v } : f)); };
  const setPref = (k: 'sms_alerts' | 'email_alerts', v: boolean) => { setMsg(null); setForm((f) => (f ? { ...f, prefs: { ...f.prefs, [k]: v } } : f)); };

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    if (!form.first_name.trim()) { setMsg({ ok: false, text: 'Enter your first name.' }); return; }
    setSaving(true);
    setMsg(null);
    const { phone: _phone, ...edit } = form; // the phone is the login; never sent
    void _phone;
    const r = await portalSaveProfile(edit);
    setSaving(false);
    if (r.unauthorized) { clearCustomerSession(); router.replace('/account/login'); return; }
    if (!r.ok || !r.profile) { setMsg({ ok: false, text: r.message || 'We couldn’t save your changes. Please try again.' }); return; }
    setForm(r.profile);
    setMsg({ ok: true, text: 'Saved.' });
  }

  const input = 'w-full border border-brand-border rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-yellow';
  const label = 'block text-sm font-medium text-brand-charcoal mb-1';
  const card = 'bg-white rounded-2xl border border-brand-border p-5 sm:p-6 shadow-sm mb-4';

  return (
    <div className="bg-brand-warm-gray min-h-[calc(100vh-4rem)]">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-12">
        <p className="mb-4"><Link href="/account" className="text-sm underline hover:text-brand-charcoal">← Your account</Link></p>
        <h1 className="text-2xl font-bold text-brand-charcoal mb-6">Your profile</h1>

        {!form && !loadErr && <div className={card}><p className="text-sm text-brand-charcoal-light">Loading…</p></div>}
        {loadErr && <div className={card}><p className="text-sm text-red-700">We couldn’t load your profile. Please refresh in a moment.</p></div>}

        {form && (
          <form onSubmit={save}>
            <div className={card}>
              <h2 className="text-sm font-semibold text-brand-charcoal uppercase tracking-wide mb-4">About you</h2>
              <div className="grid sm:grid-cols-2 gap-4">
                <div><label className={label}>First name *</label><input className={input} autoComplete="given-name" value={form.first_name} onChange={(e) => set('first_name', e.target.value)} /></div>
                <div><label className={label}>Last name</label><input className={input} autoComplete="family-name" value={form.last_name} onChange={(e) => set('last_name', e.target.value)} /></div>
                <div className="sm:col-span-2"><label className={label}>Email</label><input className={input} type="email" autoComplete="email" value={form.email} onChange={(e) => set('email', e.target.value)} /></div>
                <div className="sm:col-span-2">
                  <label className={label}>Phone</label>
                  <p className="text-sm text-brand-charcoal">{fmtPhone(form.phone)}</p>
                  <p className="text-xs text-brand-charcoal-light mt-1">This is how you sign in. To change it, call either store.</p>
                </div>
              </div>
            </div>

            <div className={card}>
              <h2 className="text-sm font-semibold text-brand-charcoal uppercase tracking-wide mb-1">Delivery address</h2>
              <p className="text-xs text-brand-charcoal-light mb-4">Used to fill in checkout. Orders you’ve already placed keep the address they were placed with.</p>
              <div className="grid sm:grid-cols-6 gap-4">
                <div className="sm:col-span-6"><label className={label}>Street address</label><input className={input} autoComplete="street-address" value={form.address} onChange={(e) => set('address', e.target.value)} /></div>
                <div className="sm:col-span-3"><label className={label}>City</label><input className={input} autoComplete="address-level2" value={form.city} onChange={(e) => set('city', e.target.value)} /></div>
                <div className="sm:col-span-1"><label className={label}>State</label><input className={input} autoComplete="address-level1" maxLength={2} value={form.state} onChange={(e) => set('state', e.target.value.toUpperCase())} /></div>
                <div className="sm:col-span-2"><label className={label}>ZIP</label><input className={input} autoComplete="postal-code" inputMode="numeric" value={form.zip} onChange={(e) => set('zip', e.target.value)} /></div>
              </div>
            </div>

            <div className={card}>
              <h2 className="text-sm font-semibold text-brand-charcoal uppercase tracking-wide mb-4">Your store</h2>
              <select className={input} value={form.store} onChange={(e) => set('store', e.target.value)}>
                <option value="">No preference</option>
                {stores.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>

            <div className={card}>
              <h2 className="text-sm font-semibold text-brand-charcoal uppercase tracking-wide mb-1">Alerts</h2>
              <p className="text-xs text-brand-charcoal-light mb-3">Price drops and back-in-stock news on items you’ve saved. You can turn these off any time.</p>
              <label className="flex items-start gap-2 py-2 text-sm cursor-pointer">
                <input type="checkbox" className="mt-0.5" checked={form.prefs.sms_alerts} onChange={(e) => setPref('sms_alerts', e.target.checked)} />
                <span>Text me at {fmtPhone(form.phone)}. Message and data rates may apply; reply STOP to opt out.</span>
              </label>
              <label className="flex items-start gap-2 py-2 text-sm cursor-pointer">
                <input type="checkbox" className="mt-0.5" checked={form.prefs.email_alerts} onChange={(e) => setPref('email_alerts', e.target.checked)} />
                <span>Email me{form.email ? ` at ${form.email}` : ' (add an email above)'}.</span>
              </label>
            </div>

            {msg && <p className={`text-sm mb-3 ${msg.ok ? 'text-green-700' : 'text-red-700'}`}>{msg.text}</p>}
            <button type="submit" disabled={saving} className="btn-brand w-full text-base py-3 disabled:opacity-50">
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

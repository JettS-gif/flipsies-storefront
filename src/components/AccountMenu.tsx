'use client';

// Header account menu (Jett 2027-01-01): sign in, your orders, financing, saved items, track an order, sign out.
// Signed-in state lives in localStorage (lib/customerSession), read through useSyncExternalStore so the server
// render and the first client render agree (signed out) and the menu updates the moment someone signs in or out.

import Link from 'next/link';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { clearCustomerSession, getCustomer, getCustomerToken, subscribeCustomerSession } from '@/lib/customerSession';

// The snapshot must be a stable primitive: the profile JSON string, or '' when signed out.
const snapshot = () => (getCustomerToken() ? window.localStorage.getItem('flipsies_customer') || '{}' : '');
const serverSnapshot = () => '';

export function useCustomerName(): { signedIn: boolean; firstName: string } {
  const raw = useSyncExternalStore(subscribeCustomerSession, snapshot, serverSnapshot);
  if (!raw) return { signedIn: false, firstName: '' };
  return { signedIn: true, firstName: getCustomer()?.first_name || '' };
}

export const ACCOUNT_LINKS_SIGNED_IN = [
  { href: '/account', label: 'Your orders' },
  { href: '/account#financing', label: 'Financing' },
  { href: '/account/wishlist', label: 'Saved items' },
  { href: '/account/profile', label: 'Profile & alerts' },
  { href: '/track-order', label: 'Track an order' },
];
export const ACCOUNT_LINKS_SIGNED_OUT = [
  { href: '/account/login', label: 'Sign in or create an account' },
  { href: '/track-order', label: 'Track an order' },
];

export default function AccountMenu() {
  const router = useRouter();
  const { signedIn, firstName } = useCustomerName();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);

  const links = signedIn ? ACCOUNT_LINKS_SIGNED_IN : ACCOUNT_LINKS_SIGNED_OUT;
  const item = 'block px-4 py-2.5 text-sm text-brand-charcoal hover:bg-brand-warm-gray';

  return (
    <div className="relative hidden md:block" ref={box}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={signedIn ? 'Your account' : 'Sign in'}
        className="flex items-center gap-1.5 p-2 hover:bg-brand-warm-gray rounded-lg transition-colors"
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21a8 8 0 0116 0" />
        </svg>
        <span className="text-sm font-medium text-brand-charcoal-light max-w-[8rem] truncate">
          {signedIn ? (firstName ? `Hi, ${firstName}` : 'Account') : 'Sign in'}
        </span>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 mt-2 w-60 bg-white border border-brand-border rounded-xl shadow-lg py-2 z-50">
          {links.map((l) => (
            <Link key={l.href} href={l.href} role="menuitem" className={item} onClick={() => setOpen(false)}>{l.label}</Link>
          ))}
          {signedIn && (
            <button
              type="button" role="menuitem"
              className={`${item} w-full text-left border-t border-brand-border mt-1 pt-3`}
              onClick={() => { setOpen(false); clearCustomerSession(); router.push('/'); }}
            >
              Sign out
            </button>
          )}
        </div>
      )}
    </div>
  );
}

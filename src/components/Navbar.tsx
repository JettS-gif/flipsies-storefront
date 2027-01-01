'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import SearchBar from './SearchBar';
import CartButton from './CartButton';
import AccountMenu, { useCustomerName, ACCOUNT_LINKS_SIGNED_IN, ACCOUNT_LINKS_SIGNED_OUT } from './AccountMenu';
import { clearCustomerSession } from '@/lib/customerSession';

const NAV_LINKS = [
  { href: '/shop', label: 'Shop' },
  { href: '/sectionals', label: 'Sectionals' },
  { href: '/deals', label: 'Deals' },
  { href: '/brands', label: 'Brands' },
  { href: '/warranty', label: 'Warranty' },
  { href: '/locations', label: 'Locations' },
];

export default function Navbar() {
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const { signedIn, firstName } = useCustomerName();
  const accountLinks = signedIn ? ACCOUNT_LINKS_SIGNED_IN : ACCOUNT_LINKS_SIGNED_OUT;

  return (
    <header className="sticky top-0 z-50 bg-white border-b border-brand-border">
      <nav className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Logo */}
          <Link href="/" className="flex items-center shrink-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/logo.jpg"
              alt="Flipsies Furniture"
              className="h-10 w-auto object-contain"
            />
          </Link>

          {/* Desktop nav */}
          <div className="hidden md:flex items-center gap-8">
            {NAV_LINKS.map(link => (
              <Link
                key={link.href}
                href={link.href}
                className="text-sm font-medium text-brand-charcoal-light hover:text-brand-charcoal transition-colors"
              >
                {link.label}
              </Link>
            ))}
          </div>

          {/* Right side */}
          <div className="flex items-center gap-2">
            <SearchBar />
            <AccountMenu />
            <CartButton />

            {/* Mobile hamburger */}
            <button
              className="md:hidden p-2 hover:bg-brand-warm-gray rounded-lg"
              onClick={() => setMenuOpen(!menuOpen)}
              aria-label="Toggle menu"
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                {menuOpen ? (
                  <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round"/>
                ) : (
                  <>
                    <line x1="3" y1="6" x2="21" y2="6"/>
                    <line x1="3" y1="12" x2="21" y2="12"/>
                    <line x1="3" y1="18" x2="21" y2="18"/>
                  </>
                )}
              </svg>
            </button>
          </div>
        </div>

        {/* Mobile menu */}
        {menuOpen && (
          <div className="md:hidden border-t border-brand-border py-4 space-y-1">
            {NAV_LINKS.map(link => (
              <Link
                key={link.href}
                href={link.href}
                className="block px-3 py-2.5 text-sm font-medium text-brand-charcoal-light hover:bg-brand-warm-gray rounded-lg"
                onClick={() => setMenuOpen(false)}
              >
                {link.label}
              </Link>
            ))}
            <div className="border-t border-brand-border mt-3 pt-3">
              <p className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-brand-charcoal-light">
                {signedIn ? (firstName ? `Hi, ${firstName}` : 'Your account') : 'Account'}
              </p>
              {accountLinks.map(link => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="block px-3 py-2.5 text-sm font-medium text-brand-charcoal-light hover:bg-brand-warm-gray rounded-lg"
                  onClick={() => setMenuOpen(false)}
                >
                  {link.label}
                </Link>
              ))}
              {signedIn && (
                <button
                  type="button"
                  className="block w-full text-left px-3 py-2.5 text-sm font-medium text-brand-charcoal-light hover:bg-brand-warm-gray rounded-lg"
                  onClick={() => { setMenuOpen(false); clearCustomerSession(); router.push('/'); }}
                >
                  Sign out
                </button>
              )}
            </div>
          </div>
        )}
      </nav>
    </header>
  );
}

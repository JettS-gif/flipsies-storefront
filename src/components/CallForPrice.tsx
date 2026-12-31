import Link from 'next/link';
import { CALL_FOR_PRICE_LABEL, SHOWROOM_PHONES } from '@/lib/callForPrice';

// Product / bundle page block shown in place of the price and Add to Cart for a call-for-price
// item (lib/callForPrice.ts). No form on purpose: the public lead endpoint requires a delivery
// address, and a new public write endpoint needs Jett's OK first.
export default function CallForPrice() {
  return (
    <div className="mt-6 rounded-xl border border-brand-border bg-brand-warm-gray p-4">
      <p className="text-2xl font-bold text-brand-charcoal">{CALL_FOR_PRICE_LABEL}</p>
      <p className="mt-1 text-sm text-brand-charcoal-light">
        The manufacturer doesn&apos;t let us show this price online. Call either showroom and we&apos;ll
        give it to you on the spot, or come see it in person.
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
    </div>
  );
}

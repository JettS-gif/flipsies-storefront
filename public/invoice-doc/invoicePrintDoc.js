// Invoice print DOCUMENT — pure: invoice in, HTML string out.
//
// Extracted from invPrint() on 2026-08-04 so the SAME document staff prints can
// be served to a customer from a share link (Jett: "texting them a copy of the
// printed template ... consistent across what they see"). Before this there were
// already two divergent renderings of an invoice — this print view and the
// pdfkit PDF the email path sends, which lacks the SMS opt-in block
// (docs/BACKLOG.md:1069). A third would have made it worse, so the customer page
// consumes THIS file rather than reimplementing it.
//
// MUST stay free of `window`, `document` and `api`: a verbatim copy is vendored
// into flipsies-storefront/public/invoice-doc/ to render the public share page,
// and that copy is locked byte-for-byte by the storefront parity contract test.
// Anything referencing browser globals or the authed API client would break the
// public page. (The `window.print()` / QRCode references inside the returned
// HTML string are fine — they run in the document, not in this module.)

import { CUSTOM_ORDER_DEPOSIT_PCT, requiredDeposit } from './depositThresholds.js';
import { balanceDue } from './invoiceBalanceGate.js';
import { escapeHtml } from './format.js';
import { resolveStoreLocation } from './storeLocations.js';
import { groupInvoiceLines } from './packageGrouping.js';

const e = (s) => escapeHtml(s == null ? '' : s);

// The printed return terms restate the PUBLISHED policy: flipsies-storefront
// src/lib/policy.ts (RETURNS, confirmed by Jett 2026-08-05), which also feeds
// /returns and the Google merchant return-policy schema. This file cannot import
// it (the storefront vendors THIS file, not the other way round), so the figures
// are mirrored here and held equal by printReturnTerms.contract.test.js. The
// customer signs this page, so it must never promise less, or more, than the
// website does. It previously said "All sales are final" and "Delivery fees are
// non-refundable once a delivery date is scheduled"; the site says neither.
export const PRINT_RETURN_TERMS = Object.freeze({
  defectiveSwapHours:   24,
  changeOfMindDays:     7,
  restockingFeePercent: 20,
});

export function buildInvoicePrintHtml(inv) {
  const items       = inv.items || [];
  const isTaxExempt = !!inv.tax_exempt;
  // If the invoice is tax-exempt (resale cert, state fleet, etc.) we
  // force the displayed tax rate to 0 so the printed totals line up
  // with what the customer actually owes. Pre-fix we'd compute the
  // statutory rate and print it as a line item, which confused
  // B2B customers ("why is there tax on my tax-exempt order?").
  const TAX_RATE    = isTaxExempt ? 0 : Number(inv.tax_rate ?? 0.10);
  // Printed to the hundredth: live rates run 9.43%, 9.53%, 9.98%, and a
  // whole-number label ("9%") disagreed with the tax amount beside it.
  const taxPct      = String(Number((TAX_RATE * 100).toFixed(2)));
  // Read persisted DB columns; do NOT recompute tax/total in JS. The
  // DB trigger + ck_invoices_total_internally_consistent guarantee
  // these add up. Past divergence (haul_away migration regressed the
  // tax base; printed Sales tax differed from on-screen) is closed
  // by reading inv.tax_amount instead of recomputing it.
  const subtotal     = Number(inv.subtotal || 0);
  const deliveryFee  = Number(inv.delivery_fee  || 0);
  const assemblyFee  = Number(inv.assembly_fee  || 0);
  const haulAwayFee  = Number(inv.haul_away_fee || 0);
  const tax          = Number(inv.tax_amount || 0);
  const grandTotal   = Number(inv.total || 0);
  const paid        = Number(inv.amount_paid || 0);
  const balance     = balanceDue(inv); // grandTotal === inv.total; nets returns_credit

  // ── "Your savings today" — merchandise vs merchandise, both PRE-TAX ───────
  //
  // Kim Lagrone's quote (INV-20260920-4818, 2026-09-20) printed $407.97 off
  // on a $499.88 discount. The old sum compared a goods-only regular-price
  // figure WITH tax added (regularTotal × 1.10) against inv.total, which also
  // carries delivery, assembly and haul-away. So every fee was silently
  // subtracted from the customer's savings — off by fee × (1 + tax) on every
  // quote that had one, which is nearly all of them. Jett: "It looks like its
  // comparing the after tax total instead of the subtotal."
  //
  // Fees are identical whether you pay our regular price or the quoted one, so
  // they cancel and have no business in a savings figure. Tax likewise.
  // Compare the goods: what the merchandise normally sells for here, against
  // what they are paying for it.
  //
  // WORDING (Jett, 2026-09-20): the caption is "regular price", never
  // "retail". `products.retail_price` is OUR list price — printTagsCore labels
  // it "our price" — while `compare_at_price` is the market anchor. Printing
  // our own price under the MSRP word is the inflated give EDLP exists to
  // avoid (see ptBuildSaleTag's wasLabel), and the storefront About Us page
  // promises customers "no inflated MSRPs, no fake sales".
  const regularTotal = items.reduce((s, i) => {
    const qty     = Number(i.qty || 1);
    const line    = Number(i.unit_price || 0) * qty;
    const regular = Number(i.product?.retail_price || 0) * qty;
    // A line with no catalog price (freeform, custom order) has no "was"
    // price. Count it at what they are paying so it cancels out, rather than
    // contributing 0 to the regular total while its price sits in the subtotal
    // — which reads as a discount running backwards.
    return s + (regular > 0 ? regular : line);
  }, 0);
  const savings      = regularTotal - subtotal;
  const showDiscount = savings > 0.01;

  const isLayaway = inv.type === 'layaway' || inv.status === 'layaway';
  // A voided invoice must never print looking like a live one (fraud-defense,
  // audit C6) — stamp it and color the status red.
  const isVoided = inv.status === 'voided';
  const isQuote   = inv.type === 'quote';
  // Date-only strings (sale_date = YYYY-MM-DD) are parsed as UTC midnight
  // by `new Date(...)` which renders as the prior day in Central Time.
  // Pin date-only values to local noon so the printed invoice matches
  // what the salesperson entered.
  const rawDate   = inv.sale_date || inv.created_at;
  const dateObj   = typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
    ? new Date(rawDate + 'T12:00:00')
    : new Date(rawDate);
  const dateStr   = dateObj.toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'});

  // Item rows. A package renders as ONE row — name, contents, set price — never
  // as its component lines. Jett 2026-08-23: "for the customer and invoice having
  // one row bundling a bedroom suite makes sense."
  //
  // Grouping comes from utils/packageGrouping so the customer copy, the invoice
  // form and the detail view cannot disagree about what a package is. This file
  // previously carried its own consecutive-run loop, which produced two headers
  // for one package if anything reordered the lines between them.
  const itemRows = (() => {
    const out = [];

    for (const entry of groupInvoiceLines(items)) {
      if (entry.kind === 'package') {
        const savingsCell = entry.savings > 0.01
          ? '<div style="font-size:11px;color:#D98C00;font-weight:500;margin-top:3px;">saves $' + entry.savings.toFixed(2) + ' vs buying separately</div>'
          : '';
        out.push(
          '<tr style="border-bottom:1px solid #eee;background:#F4FBF7;">' +
          '<td style="padding:6px 10px;font-family:monospace;font-size:11px;color:#13684E;">SET</td>' +
          '<td style="padding:6px 10px;font-size:13px;">' +
            '<div style="font-weight:600;color:#13684E;">' + e(entry.name) + '</div>' +
            '<div style="font-size:11.5px;color:#5A6B62;margin-top:2px;line-height:1.45;">Includes ' + e(entry.contents) + '</div>' +
            savingsCell +
          '</td>' +
          '<td style="text-align:center;padding:6px 10px;font-size:13px;">' + entry.units + '</td>' +
          '<td style="text-align:right;padding:6px 10px;font-size:13px;">$' + entry.group_total.toFixed(2) + '</td>' +
          '<td style="text-align:right;padding:6px 10px;font-size:13px;font-weight:600;">$' + entry.group_total.toFixed(2) + '</td>' +
          '</tr>'
        );
        continue;
      }

      const i         = entry.item;
      const regular   = Number(i.product?.retail_price || 0);
      const price     = Number(i.unit_price || 0);
      const qty       = Number(i.qty || 1);
      const lineTotal = price * qty;

      // 2026-05-08 — post pass-through migration discount lives in
      // unit_price, so the struck regular price goes INLINE next to
      // the discounted price (per Jett: "original price with a strike
      // through next to the new line item price"). The separate column
      // was dropped to make the savings legible at a glance.
      //
      // The struck figure is CAPTIONED "reg." (Jett, 2026-09-20). An
      // unlabelled strikethrough is the compare-at claim — "cheaper than the
      // market" — and this number is our own list price, so it must say so.
      // Same rule ptBuildSaleTag's wasLabel enforces on the floor.
      const priceCellInner = (regular > 0 && regular > price)
        ? '<span style="color:#999;text-decoration:line-through;font-size:11px;margin-right:6px;">reg. $' + regular.toFixed(2) + '</span>$' + price.toFixed(2)
        : '$' + price.toFixed(2);
      // 2026-05-02: render fabric / custom-config as a sub-line under the
      // item name. Pre-fix the customer's printed invoice didn't surface
      // the fabric they picked (e.g. "172 Parkway / Sand") even though
      // the form modal showed it correctly — customers couldn't verify
      // their config at hand-off. Prefer fabric_label (human "Vendor —
      // Color Name"), fall back to fabric_code, then custom_config.
      const fabricLine = i.fabric_label || i.fabric_code || i.custom_config;
      const subLineHtml = fabricLine
        ? '<div style="font-size:11px;color:#7C5C0C;margin-top:2px;font-style:italic;">🧵 ' + e(String(fabricLine)) + '</div>'
        : '';
      out.push(
        '<tr style="border-bottom:1px solid #eee;">' +
        '<td style="padding:6px 10px;font-family:monospace;font-size:11px;color:#0C447C;">' + e(i.sku||'—') + '</td>' +
        '<td style="padding:6px 10px;font-size:13px;">' + e(i.name||i.description||'—') + subLineHtml + '</td>' +
        '<td style="text-align:center;padding:6px 10px;font-size:13px;">' + qty + '</td>' +
        '<td style="text-align:right;padding:6px 10px;font-size:13px;">' + priceCellInner + '</td>' +
        '<td style="text-align:right;padding:6px 10px;font-size:13px;font-weight:600;">$' + lineTotal.toFixed(2) + '</td>' +
        '</tr>'
      );
    }
    return out.join('');
  })();

  // Savings live IN the totals stack (Jett 2026-10-07), as the two lines that
  // arrive at Subtotal: Regular price − Your savings = Subtotal. The separate
  // green banner restated Subtotal as "Your price" and needed a "before delivery
  // & tax" caveat so it would not read as the amount owed; inside the stack the
  // arithmetic says that by itself.
  const savingsRows = showDiscount
    ? '<div style="display:flex;justify-content:space-between;padding:5px 0;font-size:13px;color:#888;">' +
        '<span>Regular price</span><span>$' + regularTotal.toFixed(2) + '</span></div>' +
      '<div style="display:flex;justify-content:space-between;padding:5px 0;font-size:13px;font-weight:700;color:#1D9E75;">' +
        '<span>Your savings</span><span>&minus;$' + savings.toFixed(2) + '</span></div>'
    : '';

  const layawayBlock = isLayaway
    ? '<div style="border:1px solid #F5E6B2;background:#FEF9EC;border-radius:8px;padding:14px 16px;margin-bottom:20px;font-size:12px;color:#7C5C0C;">' +
        '<strong>Layaway Agreement:</strong> A 20% non-refundable deposit is required to hold layaway items. ' +
        'Remaining balance is due before delivery or pickup. Layaway items will be held for 90 days. ' +
        'Items not paid in full within 90 days may be returned to inventory with no refund of deposit.</div>'
    : '';

  const paidRow = !isQuote
    ? '<div style="display:flex;justify-content:space-between;padding:5px 0;font-size:13px;">' +
        '<span style="color:#1D9E75;">Amount paid</span><span style="color:#1D9E75;">$' + paid.toFixed(2) + '</span></div>' +
        '<div style="display:flex;justify-content:space-between;padding:7px 0;font-size:15px;font-weight:800;border-top:2px solid #e5e5e3;margin-top:4px;color:' + (balance > 0 ? '#c0392b' : '#1D9E75') + ';">' +
        '<span>Balance due</span><span>$' + balance.toFixed(2) + '</span></div>'
    : '';

  // Itemize each payment so the customer sees the date, method, and amount of
  // every payment (e.g. a store-credit + credit-card split). The data is already
  // in inv.payments (invoice_payments rows); the rolled-up "Amount paid" total
  // below still shows the sum. Labels mirror PAYMENT_METHODS in views/invoices.js
  // (kept inline so the print util has no view dependency).
  const PRINT_PAY_LABELS = {
    cash: 'Cash', check: 'Check', credit_card: 'Credit Card', paypal: 'PayPal',
    zelle: 'Zelle', synchrony: 'Synchrony', progressive: 'Progressive Leasing',
    '1st_franklin': '1st Franklin', acima: 'Acima', kafene: 'Kafene', flipsies_credit: 'Flipsies Credit', store_credit: 'Store Credit',
  };
  const payments = Array.isArray(inv.payments) ? inv.payments : [];
  const paymentsBlock = (!isQuote && payments.length)
    ? payments.map((p) => {
        const when = p.payment_date || p.created_at;
        const whenObj = typeof when === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(when)
          ? new Date(when + 'T12:00:00') : new Date(when);
        const whenStr = when ? whenObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
        const label = PRINT_PAY_LABELS[p.method] || p.method || 'Payment';
        const ref = p.reference_number ? ' · Ref ' + e(p.reference_number) : '';
        return '<div style="display:flex;justify-content:space-between;padding:4px 0;font-size:12px;color:#555;">' +
          '<span>' + e(whenStr) + (whenStr ? ' · ' : '') + e(label) + ref + '</span>' +
          '<span>$' + Number(p.amount || 0).toFixed(2) + '</span></div>';
      }).join('')
    : '';

  const notesBlock = inv.notes
    ? '<div style="background:#FEF9EC;border:1px solid #F5E6B2;border-radius:8px;padding:12px 16px;margin-bottom:20px;">' +
        '<div style="font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:#888;margin-bottom:4px;">Notes</div>' +
        '<div style="font-size:12px;color:#555;line-height:1.6;">' + e(inv.notes) + '</div></div>'
    : '';

  // UltaCare policy number (Savannah W 2026-08-16: "even having it printed on
  // invoice"). Deliberately its OWN block rather than a line inside Notes: the
  // customer is handed a separate paper certificate carrying this number, and
  // the whole point is that the two can be matched when they file a claim.
  // Buried in a free-text notes paragraph it is not findable, which is the
  // status quo this replaces.
  const warrantyBlock = inv.warranty_number
    ? '<div style="border:1px solid #ddd;border-radius:8px;padding:10px 16px;margin-bottom:20px;' +
        'display:flex;align-items:baseline;gap:10px;">' +
        '<div style="font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:#888;">' +
        'UltaCare warranty #</div>' +
        '<div style="font-size:15px;font-weight:700;color:#1a1a1a;letter-spacing:.02em;">' +
        e(inv.warranty_number) + '</div>' +
        '<div style="font-size:11px;color:#888;margin-left:auto;">Keep with your warranty certificate</div>' +
      '</div>'
    : '';

  const salespersonLine = inv.salesperson?.name
    ? '<div style="font-size:12px;color:#555;margin-top:2px;">Sales: ' + e(inv.salesperson.name) + '</div>'
    : '';

  const phoneLine = inv.customer_phone
    ? '<div style="font-size:12px;color:#555;margin-top:3px;">' + e(inv.customer_phone) + '</div>'
    : '';

  const addrLine = inv.customer_address
    ? '<div style="font-size:12px;color:#555;margin-top:3px;">' + e(inv.customer_address) + '</div>'
    : '';

  const layawayBadge = isLayaway
    ? '<span style="margin-left:8px;background:#FEF9EC;color:#7C5C0C;padding:1px 8px;border-radius:10px;font-size:11px;font-weight:600;">Layaway</span>'
    : '';

  // Escaped like phoneLine: a web order stores the phone exactly as typed, and
  // this popup shares the staff app's origin and its login token — review 2026-11-14.
  const smsPhone = inv.customer_phone ? e(inv.customer_phone) : '______________________';

  // Resolve the selling showroom for the printed header + pickup block:
  // inv.location → salesperson.store → Irondale default (see storeLocations.js).
  const store = resolveStoreLocation(inv);

  // How the goods leave the building — read once, so the one-line summary in
  // Details and the banner under the totals cannot disagree.
  //
  // trulyDeferred (2026-05-02) is a positive-state gate: "Delivery Charge: Not
  // Yet Paid" only when there is genuinely no fulfillment commitment. Gating on
  // inv.delivery_later alone printed it beside a real Scheduled Delivery banner
  // when a stray /deliver-later call or the slot-expiry sweep had set the flag.
  const isPickup   = inv.delivery_mode === 'pickup' || !!inv.pickup_date;
  const isDelivery = !isPickup && (inv.delivery_mode === 'schedule' || !!inv.delivery_date);
  const trulyDeferred = !!inv.delivery_later && !(Number(inv.delivery_fee || 0) > 0)
    && !inv.delivery_date && !inv.delivery_order_id && !isPickup;
  const shortDate = (d) => new Date(d + 'T12:00:00')
    .toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const longDate  = (d) => new Date(d + 'T12:00:00')
    .toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  // The date and window ride at the TOP of page 1: with the banner below the
  // totals (2026-10-03), a long ticket would otherwise push the delivery date
  // to page 2 — and it is the first thing a customer or a crew looks for.
  const fulfillmentLine = isQuote ? ''
    : isPickup   ? `Pickup at ${e(store.name)} &middot; ${inv.pickup_date ? e(shortDate(inv.pickup_date)) + (inv.pickup_time ? ', ' + e(inv.pickup_time) : '') : 'date to be set'}`
    : isDelivery ? `Delivery &middot; ${inv.delivery_date ? e(shortDate(inv.delivery_date)) + (inv.delivery_time ? ', ' + e(inv.delivery_time) : '') : 'date to be set'}`
    : trulyDeferred ? 'Delivery not yet scheduled'
    : '';

  // Raw status keys carry underscores ("partially_returned", "en_route"), which
  // printed verbatim on the customer's copy.
  const statusText = String(inv.status || '').replace(/_/g, ' ');
  const statusLabel = statusText.charAt(0).toUpperCase() + statusText.slice(1);

  // Delivery address differs from Bill To only when the order carries its own.
  const deliverTo = inv.address && inv.address !== inv.customer_address ? inv.address : '';

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${isQuote ? 'Quote' : 'Invoice'} ${e(inv.invoice_number)} \u2014 Flipsies Furniture</title>
  <style>
    * { box-sizing:border-box; margin:0; padding:0; }
    body { font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif; color:#1a1a1a; background:white; padding:32px; font-size:13px; }
    @media print { body { padding:16px; } .no-print { display:none !important; } @page { margin:12mm 14mm; } }
    table { border-collapse:collapse; width:100%; }
    th { background:#f5f5f3; text-align:left; padding:9px 10px; font-size:11px; font-weight:600; color:#666; text-transform:uppercase; letter-spacing:.05em; border-bottom:2px solid #e5e5e3; }
    .void-stamp { position:fixed; top:44%; left:50%; transform:translate(-50%,-50%) rotate(-26deg);
      font-size:120px; font-weight:800; letter-spacing:10px; color:rgba(224,75,74,0.18);
      border:8px solid rgba(224,75,74,0.18); padding:6px 46px; border-radius:14px;
      pointer-events:none; z-index:9999; white-space:nowrap;
      -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  </style>
</head>
<body>
  ${isVoided ? '<div class="void-stamp">VOID</div>' : ''}
  <div class="no-print" style="margin-bottom:24px;display:flex;gap:10px;align-items:center;">
    <button onclick="window.print()" style="background:#0C447C;color:white;border:none;padding:9px 20px;border-radius:6px;font-size:13px;font-weight:600;cursor:pointer;">\uD83D\uDDA8 Print / Save as PDF</button>
    <button onclick="window.close()" style="background:#f0f0ee;color:#333;border:none;padding:9px 16px;border-radius:6px;font-size:13px;cursor:pointer;">Close</button>
    <span style="font-size:12px;color:#888;margin-left:4px;">Tip: choose "Save as PDF" in the print dialog</span>
  </div>

  <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:24px;padding-bottom:20px;border-bottom:2px solid #0C447C;">
    <div>
      <div style="font-size:26px;font-weight:800;color:#0C447C;letter-spacing:-.5px;">Flipsies Furniture</div>
      <div style="font-size:12px;color:#555;margin-top:4px;line-height:1.8;">
        <strong style="color:#333;">${e(store.name)}</strong><br>
        ${e(store.address)}<br>
        ${e(store.phone)} &nbsp;&middot;&nbsp; ${e(store.website)}
      </div>
    </div>
    <div style="text-align:right;">
      <div style="font-size:22px;font-weight:800;color:#0C447C;">${isQuote ? 'QUOTE' : 'INVOICE'}</div>
      <div style="font-family:monospace;font-size:14px;font-weight:600;margin-top:2px;">${e(inv.invoice_number)}</div>
      <div style="font-size:12px;color:#888;margin-top:4px;">${dateStr}</div>
      ${salespersonLine}
    </div>
  </div>

  <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-bottom:24px;">
    <div style="background:#f8f8f8;border-radius:8px;padding:14px 16px;">
      <div style="font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:#888;margin-bottom:6px;">Bill To</div>
      <div style="font-size:15px;font-weight:700;">${inv.customer_name ? e(inv.customer_name) : '&mdash;'}</div>
      ${phoneLine}
      ${addrLine}
    </div>
    <div style="background:#f8f8f8;border-radius:8px;padding:14px 16px;">
      <div style="font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:#888;margin-bottom:6px;">Details</div>
      <div style="font-size:12px;color:#555;line-height:2;">
        <span style="color:#888;">Status:</span>
        <strong style="margin-left:6px;${isVoided ? 'color:#E04B4A;' : ''}">${e(statusLabel)}</strong>
        ${layawayBadge}
        ${fulfillmentLine ? `<br><strong style="color:#0C447C;">${fulfillmentLine}</strong>` : ''}
      </div>
    </div>
  </div>

  ${isQuote ? `
  <div style="background:#FEF3E1;border:2px solid #F0A500;border-radius:10px;
    padding:18px 20px;margin-bottom:24px;text-align:center;">
    <div style="font-size:28px;font-weight:900;color:#92580A;letter-spacing:.08em;">
      QUOTE
    </div>
    <div style="font-size:12px;color:#92580A;margin-top:6px;line-height:1.5;">
      This is an estimate only. Prices and availability are subject to change.<br>
      Valid for 30 days from the date above.
    </div>
  </div>` : ''}

  <div style="margin-bottom:24px;">
    <table>
      <thead>
        <tr>
          <th style="width:80px;">SKU</th>
          <th>Description</th>
          <th style="text-align:center;width:48px;">Qty</th>
          <th style="text-align:right;width:140px;">Your Price</th>
          <th style="text-align:right;width:90px;">Total</th>
        </tr>
      </thead>
      <tbody>
        ${itemRows || '<tr><td colspan="5" style="padding:20px;text-align:center;color:#aaa;">No items</td></tr>'}
      </tbody>
    </table>
  </div>

  <!-- padding-right:10px is load-bearing, not cosmetic. Measured in Chrome at
       Letter with the @page margins below: every figure in this stack — Total,
       Balance due, Amount paid — landed at x=694, which IS the content-box edge.
       Zero slack. The items table's money column has 10px of cell padding and
       ends at 684, so the two were never aligned AND this one had nothing to
       give: any printer hardware margin, a "Minimum margins" dialog choice, or
       sub-pixel rounding clipped the last digit ("cutting off the right margin,
       last digit only partially displayed" — operator, 2026-08-06).
       width 260 -> 270 with box-sizing:border-box keeps the label column at its
       original 260px, so only the gutter changes. -->
  <div style="display:flex;justify-content:flex-end;margin-bottom:24px;">
    <div style="width:270px;padding-right:10px;">
      ${savingsRows}
      <div style="display:flex;justify-content:space-between;padding:5px 0;font-size:13px;">
        <span style="color:#888;">Subtotal</span><span>$${subtotal.toFixed(2)}</span>
      </div>
      ${deliveryFee > 0 ? `
      <div style="display:flex;justify-content:space-between;padding:5px 0;font-size:13px;">
        <span style="color:#888;">${isQuote ? 'Est. delivery fee' : 'Delivery fee'}</span><span>$${deliveryFee.toFixed(2)}</span>
      </div>` : ''}
      ${assemblyFee > 0 ? `
      <div style="display:flex;justify-content:space-between;padding:5px 0;font-size:13px;">
        <span style="color:#888;">Assembly</span><span>$${assemblyFee.toFixed(2)}</span>
      </div>` : ''}
      ${isTaxExempt ? `
      <div style="display:flex;justify-content:space-between;padding:5px 0;font-size:13px;
        background:#fdfbf4;border:1px dashed #e8dcb0;border-radius:4px;padding:4px 8px;margin:4px 0;">
        <span style="color:#6b4e1c;font-weight:600;">TAX EXEMPT${inv.tax_exempt_reason ? ' — ' + e(inv.tax_exempt_reason) : ''}</span>
        <span style="color:#6b4e1c;font-weight:600;">$0.00</span>
      </div>` : `
      <div style="display:flex;justify-content:space-between;padding:5px 0;font-size:13px;">
        <span style="color:#888;">${inv.tax_kind === 'rental' ? 'Rental tax' : 'Sales tax'} (${taxPct}%)</span><span>$${tax.toFixed(2)}</span>
      </div>`}
      ${haulAwayFee > 0 ? `
      <div style="display:flex;justify-content:space-between;padding:5px 0;font-size:13px;">
        <span style="color:#888;">Haul-away <span style="font-size:10px;color:#bbb;">(not taxed)</span></span><span>$${haulAwayFee.toFixed(2)}</span>
      </div>` : ''}
      <div style="display:flex;justify-content:space-between;padding:7px 0;font-size:15px;font-weight:800;border-top:2px solid #1a1a1a;margin-top:4px;">
        <span>Total</span><span>$${grandTotal.toFixed(2)}</span>
      </div>
      ${paymentsBlock}
      ${paidRow}
    </div>
  </div>

  <!-- Fulfillment sits BELOW the totals (Jett 2026-10-03): "get as much of the
       actual invoice on page 1 as possible". Its date and window also print as one
       line in Details at the top, so a long ticket cannot push them to page 2. The
       QUOTE banner stays at the top: it tells the customer this is only an estimate. -->
  ${trulyDeferred ? `
  <div style="background:#FFF8E1;border:2px solid #F0A500;border-radius:10px;
    padding:18px 20px;margin-bottom:24px;">
    <div style="font-size:13px;font-weight:800;color:#7C4A00;text-transform:uppercase;
      letter-spacing:.06em;margin-bottom:8px;">📦 Delivery Charge: Not Yet Paid</div>
    <div style="font-size:15px;font-weight:700;color:#7C4A00;">
      This invoice does not include the delivery fee.
    </div>
    <div style="font-size:13px;color:#92580A;margin-top:6px;line-height:1.6;">
      A separate charge will be billed once your delivery is scheduled.
    </div>
  </div>` : ''}

  ${isQuote ? '' : isPickup ? `
  <div style="background:#E6F1FB;border:2px solid #0C447C;border-radius:10px;
    padding:18px 20px;margin-bottom:24px;">
    <div style="font-size:13px;font-weight:800;color:#0C447C;text-transform:uppercase;
      letter-spacing:.06em;margin-bottom:8px;">📦 Customer Pick Up</div>
    <div style="font-size:18px;font-weight:800;color:#0C447C;">
      Flipsies Furniture — ${e(store.name)}
    </div>
    <div style="font-size:15px;font-weight:600;color:#1a1a1a;margin-top:4px;">
      ${e(store.address)}
    </div>
    ${inv.pickup_date ? `
    <div style="margin-top:10px;padding-top:10px;border-top:1px solid #9FC3E8;
      font-size:13px;color:#333;">
      <span style="color:#0C447C;font-weight:600;">Scheduled:</span>
      ${e(longDate(inv.pickup_date))}
      ${inv.pickup_time ? `at <strong>${e(inv.pickup_time)}</strong>` : ''}
    </div>` : ''}
  </div>` : isDelivery ? `
  <div style="background:#E8F5E9;border:2px solid #2E7D32;border-radius:10px;
    padding:14px 20px;margin-bottom:24px;">
    <div style="font-size:13px;font-weight:800;color:#2E7D32;text-transform:uppercase;
      letter-spacing:.06em;margin-bottom:6px;">🚚 Scheduled Delivery</div>
    ${deliverTo ? `
    <div style="font-size:14px;font-weight:600;color:#1a1a1a;margin-bottom:4px;">
      Delivery to: ${e(deliverTo)}
    </div>` : ''}
    <div style="font-size:13px;color:#333;">
      <span style="color:#2E7D32;font-weight:600;">Date:</span>
      ${inv.delivery_date ? e(longDate(inv.delivery_date)) : 'to be scheduled'}
      ${inv.delivery_time ? `&nbsp;&nbsp;<span style="color:#2E7D32;font-weight:600;">Window:</span> <strong>${e(inv.delivery_time)}</strong>` : ''}
    </div>
  </div>` : ''}

  ${warrantyBlock}
  ${notesBlock}

  <div style="border:1.5px solid #0C447C;border-radius:10px;padding:16px 18px;margin-bottom:20px;">
    <div style="font-size:13px;font-weight:700;color:#0C447C;margin-bottom:6px;">&#128241; Text Message Updates</div>
    <div style="font-size:12px;color:#444;margin-bottom:10px;line-height:1.6;">
      Get text messages about your order &mdash; delivery arrival windows, pickup-ready alerts,
      custom-order status updates, and an occasional review request after your purchase.
    </div>
    <div style="display:flex;align-items:flex-start;gap:10px;margin-bottom:12px;">
      <div style="width:18px;height:18px;border:2px solid #0C447C;border-radius:3px;flex-shrink:0;margin-top:1px;"></div>
      <div style="font-size:12px;color:#333;line-height:1.6;">
        Yes! I agree to receive account, order, delivery, and review-request text messages
        from Flipsies Furniture at:
        <span style="font-family:monospace;font-weight:600;color:#0C447C;margin-left:4px;">${smsPhone}</span><br>
        <span style="font-size:11px;color:#999;">Consent is not a condition of purchase. Message frequency varies.
        Msg &amp; data rates may apply. Reply STOP to opt out, HELP for help.</span>
      </div>
    </div>
    <div style="display:flex;align-items:center;gap:12px;font-size:12px;color:#555;">
      <span>Customer initials: ___________</span>
      <span style="margin-left:auto;">Date: ___________</span>
    </div>
    <div style="display:flex;align-items:center;gap:10px;margin-top:10px;padding-top:8px;border-top:1px dashed #d5d5d5;">
      <div id="inv-sms-terms-qr" style="flex-shrink:0;line-height:0;"></div>
      <div style="font-size:10px;color:#777;line-height:1.5;">
        Full SMS Terms &amp; Privacy Policy:<br>
        flipsiesfurniture.com/terms &nbsp;&middot;&nbsp; flipsiesfurniture.com/privacy
      </div>
    </div>
  </div>

  ${layawayBlock}

  <div style="margin-top:8px;padding-top:16px;border-top:1px solid #e5e5e3;">
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-bottom:16px;">
      <div>
        <div style="border-bottom:1px solid #333;margin-bottom:4px;height:36px;"></div>
        <div style="font-size:11px;color:#888;">Customer Signature</div>
      </div>
      <div>
        <div style="border-bottom:1px solid #333;margin-bottom:4px;height:36px;"></div>
        <div style="font-size:11px;color:#888;">Date</div>
      </div>
    </div>
    <div style="font-size:10px;color:#888;line-height:1.6;">
      <strong style="color:#555;">Returns &amp; exchanges.</strong>
      Damaged or defective on arrival: we swap it within ${PRINT_RETURN_TERMS.defectiveSwapHours} hours at no charge &mdash;
      please inspect every piece before our team leaves.
      Changed your mind: tell us within ${PRINT_RETURN_TERMS.changeOfMindDays} days of delivery or pickup. The piece must
      come back exactly as delivered (no marks, stains, smoke or pet odor, no wear). Still sealed in its factory packaging:
      no restocking fee. Out of the box: ${PRINT_RETURN_TERMS.restockingFeePercent}% restocking fee. Credit is issued as
      store credit. Return it to either showroom at no charge, or we can collect it for a quoted fee.
      Custom orders, floor models and clearance items are not returnable except for manufacturer defects.
      Flipsies Furniture is not responsible for damage during customer-arranged transport.
      Full policy: flipsiesfurniture.com/returns. By signing above, customer acknowledges receipt of merchandise
      and agrees to these terms.
    </div>
  </div>

  <!-- Google Review QR -->
  <div style="margin-top:24px;padding-top:20px;border-top:1px solid #e5e5e3;text-align:center;">
    <div style="font-size:13px;font-weight:700;color:#0C447C;margin-bottom:6px;">Love your new furniture?</div>
    <div style="font-size:12px;color:#555;margin-bottom:12px;">Scan the QR code below to leave us a Google review — it means the world to us!</div>
    <div id="inv-review-qr" style="display:inline-block;"></div>
    <div style="font-size:10px;color:#aaa;margin-top:6px;">Flipsies Furniture — Thank you for your business!</div>
  </div>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js" integrity="sha384-3zSEDfvllQohrq0PHL1fOXJuC/jSOO34H46t6UQfobFOmxE5BpjjaIJY5F2/bMnU" crossorigin="anonymous"><\/script>
  <script>
    new QRCode(document.getElementById('inv-review-qr'), {
      text: 'https://g.page/r/flipsies-furniture/review',
      width: 100, height: 100,
      colorDark: '#0C447C', colorLight: '#ffffff',
      correctLevel: QRCode.CorrectLevel.M
    });
    new QRCode(document.getElementById('inv-sms-terms-qr'), {
      text: 'https://www.flipsiesfurniture.com/terms',
      width: 56, height: 56,
      colorDark: '#0C447C', colorLight: '#ffffff',
      correctLevel: QRCode.CorrectLevel.M
    });
  <\/script>
</body>
</html>`;

  return html;
}

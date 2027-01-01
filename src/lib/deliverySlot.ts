// ── Delivery slot persistence ───────────────────────────────────────────────
// Stores a customer's currently selected delivery slot in localStorage so it
// survives navigation between the product page, cart, and checkout.
//
// Two layers of freshness gating:
//   1. TTL: slots older than SLOT_TTL_MS are considered stale and ignored.
//      24 hours is long enough to survive a typical shopping session but
//      short enough that a customer who left a cart open for a day gets
//      re-prompted with current driver capacity.
//   2. Next-day cutoff: a slot earlier than the first bookable date (lib/ct.ts)
//      is ignored regardless of TTL. Prevents "I picked a Wednesday slot on
//      Monday, got distracted until Tuesday night, now Wednesday morning is
//      too close to ship" scenarios.
//
// Callers should treat this as a hint, not a commitment — the backend
// re-checks the cutoff on /store/order anyway.

import { earliestFulfillmentDateCT } from './ct';

export interface StoredSlot {
  /** Normalized address string used to fetch the slot */
  address: string;
  /**
   * The same address as discrete parts (2026-08-12). Checkout captures street /
   * city / state / ZIP separately now, and `address` above is composed FROM
   * these — kept because the availability API and every existing reader take a
   * single string.
   *
   * All optional so a slot saved before this shipped still rehydrates; readers
   * fall back to splitting `address` on commas. Same forward-compat shape as
   * `hour_label` below.
   */
  street?: string;
  city?: string;
  state?: string;
  zip?: string;
  /** YYYY-MM-DD in server-local timezone */
  date: string;
  /**
   * The CONCRETE committed time, e.g. "12:15 PM". Sent back as the order's
   * time_window; the dispatch board places the stop here. Display hour_label.
   */
  time_label: string;
  /**
   * Customer-facing window, e.g. "12:00 PM – 1:00 PM" (2026-08-01). Optional
   * so a slot saved before this shipped still rehydrates — readers fall back
   * to time_label.
   */
  hour_label?: string;
  /** Minutes from midnight on the slot's date */
  time_mins: number;
  /** Delivery fee the scheduling engine quoted for this slot */
  price: number;
  /** The backend's signature on that fee (lib/api AvailableSlot.quote). */
  quote?: string;
  /** "Within 15 min" / "Open day" / etc. — for display */
  proximity_label: string;
  /** Saturday convenience fee already baked into `price`. 0 on weekdays. */
  saturday_surcharge?: number;
  /** ISO timestamp when the slot was saved — used for TTL comparison */
  savedAt: string;
}

const STORAGE_KEY   = 'flipsies_delivery_slot';
const SLOT_TTL_MS   = 24 * 60 * 60 * 1000;       // 24h

function isSlotFresh(slot: StoredSlot): boolean {
  const savedAtMs = new Date(slot.savedAt).getTime();
  if (isNaN(savedAtMs)) return false;
  if (Date.now() - savedAtMs > SLOT_TTL_MS) return false;

  // Two Central calendar dates, compared as strings: no zone arithmetic to get wrong.
  return slot.date >= earliestFulfillmentDateCT();
}

/**
 * Load the currently saved slot, or null if none/stale/expired.
 * Automatically clears stale entries so repeated reads don't keep
 * returning invalid data.
 */
export function loadStoredSlot(): StoredSlot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const slot = JSON.parse(raw) as StoredSlot;
    if (!slot.address || !slot.date || !slot.time_label) return null;
    if (!isSlotFresh(slot)) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return slot;
  } catch {
    return null;
  }
}

/**
 * Persist a slot selection. Overwrites any existing entry.
 */
export function saveStoredSlot(slot: Omit<StoredSlot, 'savedAt'>): void {
  if (typeof window === 'undefined') return;
  try {
    const full: StoredSlot = { ...slot, savedAt: new Date().toISOString() };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(full));
  } catch {
    // Quota exceeded or private browsing — ignore silently
  }
}

/**
 * Clear the stored slot. Call this after a successful checkout so the next
 * visitor doesn't see a stale selection.
 */
export function clearStoredSlot(): void {
  if (typeof window === 'undefined') return;
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}

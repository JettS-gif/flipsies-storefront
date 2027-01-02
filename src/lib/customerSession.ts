// ── Customer portal session (Phase 0) ─────────────────────────────────────────
//
// Client-side session for the storefront customer portal. Holds the aud:'customer'
// JWT the backend issues at /portal/verify-otp plus a small display profile.
//
// Storage: localStorage, mirroring how the storefront already persists cart
// (`flipsies_cart`) and delivery slot. The token is low-privilege (a customer
// can only read their own orders/status), so localStorage is an acceptable
// Phase-0 tradeoff. HARDENING FOLLOW-UP: move to an httpOnly cookie set via a
// Next route handler so the token isn't reachable from JS (XSS exfil), once the
// portal carries anything more sensitive than read-own-order.

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL ||
  'https://deliverdesk-backend-production.up.railway.app';

const TOKEN_KEY   = 'flipsies_customer_token';
const PROFILE_KEY = 'flipsies_customer';

export interface CustomerProfile {
  id: string;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  email: string | null;
}

// Fired on sign-in and sign-out so the header's account menu updates in the same tab (the storage event only
// reaches OTHER tabs).
export const SESSION_EVENT = 'flipsies-customer-session';

/** For useSyncExternalStore: re-render on sign-in/out here or in another tab. */
export function subscribeCustomerSession(onChange: () => void): () => void {
  window.addEventListener(SESSION_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(SESSION_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

// ── Storage helpers (SSR-safe: no-op / null when window is absent) ─────────────
export function getCustomerToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(TOKEN_KEY);
}

export function getCustomer(): CustomerProfile | null {
  if (typeof window === 'undefined') return null;
  const raw = window.localStorage.getItem(PROFILE_KEY);
  if (!raw) return null;
  try { return JSON.parse(raw) as CustomerProfile; }
  catch { return null; }
}

export function saveCustomerSession(token: string, customer: CustomerProfile) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(TOKEN_KEY, token);
  window.localStorage.setItem(PROFILE_KEY, JSON.stringify(customer));
  window.dispatchEvent(new Event(SESSION_EVENT));
}

export function clearCustomerSession() {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(TOKEN_KEY);
  window.localStorage.removeItem(PROFILE_KEY);
  window.dispatchEvent(new Event(SESSION_EVENT));
}

export function isSignedIn(): boolean {
  return !!getCustomerToken();
}

// ── Portal auth API ────────────────────────────────────────────────────────────
// Raw fetch (not the shared api.ts request() helper) so callers can branch on
// HTTP status — mirrors staff-login/page.tsx, the established twin of this flow.

export interface RequestOtpResult {
  ok: boolean;
  status: number;
  dev?: boolean;
  /** DEV_MODE only — the backend echoes the code so wire-tests can complete. */
  devCode?: string;
}

/** Signing in from a gift card page. A sold card nobody has saved lets a NEW
 *  phone create an account (first_name required then); the card is saved to
 *  whichever account signs in. Backend: routes/store.js /portal/verify-otp. */
export interface GiftSignup {
  gift_card_code: string;
  first_name?: string;
  last_name?: string;
}

/** `form` carries the sign-up bot checks: ms since the form opened, and the hidden trap field (people leave it empty). */
export async function portalRequestOtp(phone: string, gift?: GiftSignup, form?: { form_ms: number; website: string }): Promise<RequestOtpResult> {
  const res = await fetch(`${API_BASE}/portal/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: phone.replace(/\D/g, ''), ...(gift ? { gift_card_code: gift.gift_card_code } : {}), ...(form || {}) }),
  });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, dev: body?.dev, devCode: body?.devCode };
}

export interface VerifyOtpResult {
  ok: boolean;
  status: number;
  token?: string;
  customer?: CustomerProfile;
  /** true when this sign-in created the account (gift card signup). */
  created?: boolean;
  gift_card?: GiftCardSaveResult;
  error?: string;
  message?: string;
}

/** `extra` carries a gift card code and/or the new account's name (asked after a correct code for a new number). */
export async function portalVerifyOtp(phone: string, code: string, extra?: Partial<GiftSignup>): Promise<VerifyOtpResult> {
  const res = await fetch(`${API_BASE}/portal/verify-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: phone.replace(/\D/g, ''), code: code.replace(/\D/g, ''), ...(extra || {}) }),
  });
  const body = await res.json().catch(() => ({}));
  return {
    ok: res.ok, status: res.status, token: body?.token, customer: body?.customer,
    created: !!body?.created, gift_card: body?.gift_card, error: body?.error, message: body?.message,
  };
}

// ── Gift cards ─────────────────────────────────────────────────────────────────

/** What the public balance page may show. Mirrors BE utils/giftCardPortal.js publicCardView. */
export interface PublicGiftCard {
  last4: string;
  /** unissued = printed but not sold at the register yet. */
  status: 'unissued' | 'active' | 'void';
  balance: number;
  saved_to_account: boolean;
}

export interface GiftCardSaveResult {
  result: 'linked' | 'already_yours' | 'linked_elsewhere' | 'not_active' | 'not_found';
  message?: string | null;
  card?: PublicGiftCard;
}

/** Public: no sign-in. notFound for an unknown or mistyped code. */
export async function getGiftCardBalance(code: string): Promise<{ ok: boolean; notFound: boolean; card: PublicGiftCard | null }> {
  const res = await fetch(`${API_BASE}/storefront/gift-cards/${encodeURIComponent(code)}`, { cache: 'no-store' });
  if (res.status === 404) return { ok: false, notFound: true, card: null };
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, notFound: false, card: body?.card || null };
}

export async function portalGetGiftCards(): Promise<{ ok: boolean; unauthorized: boolean; cards: PublicGiftCard[] }> {
  const token = getCustomerToken();
  if (!token) return { ok: false, unauthorized: true, cards: [] };
  const res = await fetch(`${API_BASE}/portal/gift-cards`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 401) return { ok: false, unauthorized: true, cards: [] };
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, unauthorized: false, cards: Array.isArray(body?.cards) ? body.cards : [] };
}

export async function portalSaveGiftCard(code: string): Promise<{ ok: boolean; unauthorized: boolean; save: GiftCardSaveResult | null; message?: string }> {
  const token = getCustomerToken();
  if (!token) return { ok: false, unauthorized: true, save: null };
  const res = await fetch(`${API_BASE}/portal/gift-cards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ code }),
  });
  if (res.status === 401) return { ok: false, unauthorized: true, save: null };
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, unauthorized: false, save: res.ok ? body : null, message: body?.message };
}

// ── Authed portal data ─────────────────────────────────────────────────────────

/** One row in the unified order history (online + in-store). Mirrors the
 *  backend /portal/orders customer-safe projection — no cost/salesperson. */
export interface OrderCard {
  invoice_number: string;
  date: string;
  status: string;
  channel: 'online' | 'in_store';
  type: string | null;
  total: number;
  amount_paid: number;
  balance_due: number;
  delivery_mode: string | null;
  delivery_date: string | null;
  delivery_time: string | null;
  item_count: number;
  items_preview: string[];
}

export interface OrdersResult {
  ok: boolean;
  /** true when the token was rejected (expired/invalid) — caller should sign out. */
  unauthorized: boolean;
  orders: OrderCard[];
}

export async function portalGetOrders(): Promise<OrdersResult> {
  const token = getCustomerToken();
  if (!token) return { ok: false, unauthorized: true, orders: [] };
  const res = await fetch(`${API_BASE}/portal/orders`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) return { ok: false, unauthorized: true, orders: [] };
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, unauthorized: false, orders: Array.isArray(body?.orders) ? body.orders : [] };
}

// ── Order detail + status (Phase 2) ─────────────────────────────────────────────

/** One step in a custom order's production timeline. */
export interface CustomStageStep {
  key: string;
  label: string;
  passed: boolean;
  current: boolean;
}

/** Customer-safe custom-order view — mirrors the backend getPublicCustomOrder. */
export interface CustomOrderView {
  invoice_number: string | null;
  stage: string;
  stage_label: string;
  stage_timeline: CustomStageStep[];
  needed_by: string | null;
  promised_by: string | null;
  cancelled: boolean;
  cancel_reason: string | null;
  payment_pct: number;
  items: { name: string; sku: string | null; qty: number; configuration: unknown }[];
  timeline: { type: string; message: string; created_at: string }[];
}

export interface OrderDetailItem {
  name: string;
  sku: string | null;
  qty: number;
  fulfillment_status: string | null;
  needs_po: boolean;
  is_custom: boolean;
}

export interface OrderDetail {
  invoice_number: string;
  date: string;
  status: string;
  channel: 'online' | 'in_store';
  type: string | null;
  total: number;
  amount_paid: number;
  balance_due: number;
  delivery: {
    mode: string | null;
    date: string | null;
    time: string | null;
    order_status: string | null;
    order_kind: string | null;
    order_date: string | null;
    order_window: string | null;
  };
  contact?: { rep_first_name: string | null; store: 'Hoover' | 'Irondale' | null } | null;
  reschedule?: {
    allowed: boolean;
    pending: { requested_at: string; preferred_dates: string[] } | null;
  };
  items: OrderDetailItem[];
  custom_orders: CustomOrderView[];
}

export interface OrderDetailResult {
  ok: boolean;
  unauthorized: boolean;
  notFound: boolean;
  order: OrderDetail | null;
}

export async function portalGetOrder(invoiceNumber: string): Promise<OrderDetailResult> {
  const token = getCustomerToken();
  if (!token) return { ok: false, unauthorized: true, notFound: false, order: null };
  const res = await fetch(`${API_BASE}/portal/orders/${encodeURIComponent(invoiceNumber)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) return { ok: false, unauthorized: true, notFound: false, order: null };
  if (res.status === 404) return { ok: false, unauthorized: false, notFound: true, order: null };
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, unauthorized: false, notFound: false, order: res.ok ? (body as OrderDetail) : null };
}

// Ask for a different delivery day. A request: the store calls to set the new day.
export async function portalRequestReschedule(invoiceNumber: string, dates: string[], note: string): Promise<{ ok: boolean; unauthorized: boolean; message?: string }> {
  const token = getCustomerToken();
  if (!token) return { ok: false, unauthorized: true };
  const res = await fetch(`${API_BASE}/portal/orders/${encodeURIComponent(invoiceNumber)}/reschedule`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ dates, note }),
  });
  if (res.status === 401) return { ok: false, unauthorized: true };
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, unauthorized: false, message: body?.detail };
}

// Start paying an open balance. Returns the secure /pay page to send the customer to.
export async function portalStartPayment(invoiceNumber: string, amount: number): Promise<{ ok: boolean; unauthorized: boolean; url?: string; message?: string }> {
  const token = getCustomerToken();
  if (!token) return { ok: false, unauthorized: true };
  const res = await fetch(`${API_BASE}/portal/orders/${encodeURIComponent(invoiceNumber)}/pay`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ amount }),
  });
  if (res.status === 401) return { ok: false, unauthorized: true };
  const body = await res.json().catch(() => ({}));
  if (res.ok && body?.url) return { ok: true, unauthorized: false, url: body.url };
  // The store already texted a link: still a safe way to pay, so offer it.
  if (body?.error === 'store_link_active' && body?.url) return { ok: false, unauthorized: false, url: body.url, message: body.detail };
  return { ok: false, unauthorized: false, message: body?.detail || 'We could not start that payment. Please call the store.' };
}

// Store credit on the account. The history carries no staff notes.
export interface StoreCreditEntry { date: string; label: string; amount: number; invoice_number: string | null }
export async function portalGetStoreCredit(): Promise<{ ok: boolean; balance: number; history: StoreCreditEntry[] }> {
  const token = getCustomerToken();
  if (!token) return { ok: false, balance: 0, history: [] };
  const res = await fetch(`${API_BASE}/portal/credit`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, balance: Number(body?.balance || 0), history: Array.isArray(body?.history) ? body.history : [] };
}

// ── Wishlist (Phase 3) ───────────────────────────────────────────────────────────

export interface WishlistItem {
  product_id: string;
  name: string;
  sku: string | null;
  collection: string | null;
  color: string | null;
  category: string | null;
  price: number;
  /** Price withheld online (lib/callForPrice.ts); price then arrives null. */
  call_for_price?: boolean;
  image_url: string | null;
  in_stock: boolean;
  available: boolean;
  added_at: string;
}

export interface WishlistResult {
  ok: boolean;
  unauthorized: boolean;
  items: WishlistItem[];
}

export async function portalGetWishlist(): Promise<WishlistResult> {
  const token = getCustomerToken();
  if (!token) return { ok: false, unauthorized: true, items: [] };
  const res = await fetch(`${API_BASE}/portal/wishlist`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) return { ok: false, unauthorized: true, items: [] };
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, unauthorized: false, items: Array.isArray(body?.items) ? body.items : [] };
}

/** Result of a wishlist mutation. `unauthorized` means "not signed in / token
 *  rejected" — the caller should route to /account/login. */
export interface WishlistMutationResult {
  ok: boolean;
  unauthorized: boolean;
}

export async function portalAddWishlist(productId: string): Promise<WishlistMutationResult> {
  const token = getCustomerToken();
  if (!token) return { ok: false, unauthorized: true };
  const res = await fetch(`${API_BASE}/portal/wishlist`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ product_id: productId }),
  });
  if (res.status === 401) return { ok: false, unauthorized: true };
  return { ok: res.ok, unauthorized: false };
}

export async function portalRemoveWishlist(productId: string): Promise<WishlistMutationResult> {
  const token = getCustomerToken();
  if (!token) return { ok: false, unauthorized: true };
  const res = await fetch(`${API_BASE}/portal/wishlist/${encodeURIComponent(productId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) return { ok: false, unauthorized: true };
  return { ok: res.ok, unauthorized: false };
}

// ── Persisted cart (Phase 3b) ────────────────────────────────────────────────────
// Cart lines are typed unknown[] here to keep this module decoupled from the
// storefront's CartItem shape — CartContext owns that type and casts.

export async function portalGetCart(): Promise<{ ok: boolean; unauthorized: boolean; cart: unknown[] }> {
  const token = getCustomerToken();
  if (!token) return { ok: false, unauthorized: true, cart: [] };
  const res = await fetch(`${API_BASE}/portal/cart`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) return { ok: false, unauthorized: true, cart: [] };
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, unauthorized: false, cart: Array.isArray(body?.cart) ? body.cart : [] };
}

export async function portalPutCart(cart: unknown[]): Promise<{ ok: boolean; unauthorized: boolean }> {
  const token = getCustomerToken();
  if (!token) return { ok: false, unauthorized: true };
  const res = await fetch(`${API_BASE}/portal/cart`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ cart }),
  });
  if (res.status === 401) return { ok: false, unauthorized: true };
  return { ok: res.ok, unauthorized: false };
}

// ── Financing (in-house contracts) ──────────────────────────────────────────────

/** A Flipsies financing contract as the buyer sees it. Mirrors the backend publicAccount() projection (cents). */
export interface LoanAccount {
  contractNumber: string;
  firstName: string;
  product: string;
  items: { description: string; qty: number }[];
  financedCents: number;
  principalCents: number;
  accruedInterestCents: number;
  payoffCents: number;
  pastDueCents: number;
  daysLate: number;
  nextDue: { n: number; due: string; amountCents: number } | null;
  maturity: string | null;
  paidOff: boolean;
  paidCents: number;
  schedule: { n: number; due: string; amountCents: number; status: string }[];
  history: { date: string; amountCents: number }[];
}

export async function portalGetLoans(): Promise<{ ok: boolean; unauthorized: boolean; loans: LoanAccount[] }> {
  const token = getCustomerToken();
  if (!token) return { ok: false, unauthorized: true, loans: [] };
  const res = await fetch(`${API_BASE}/portal/loans`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
  if (res.status === 401) return { ok: false, unauthorized: true, loans: [] };
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, unauthorized: false, loans: Array.isArray(body?.loans) ? body.loans : [] };
}

/** Starts a payment; the server bounds the amount by the live payoff. */
export async function portalStartLoanPayment(contractNumber: string, amountCents: number): Promise<{
  ok: boolean; unauthorized: boolean; clientSecret?: string; publishableKey?: string; message?: string;
}> {
  const token = getCustomerToken();
  if (!token) return { ok: false, unauthorized: true };
  const res = await fetch(`${API_BASE}/portal/loans/${encodeURIComponent(contractNumber)}/intent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ amountCents }),
  });
  if (res.status === 401) return { ok: false, unauthorized: true };
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body?.client_secret) return { ok: false, unauthorized: false, message: body?.detail || body?.message };
  return { ok: true, unauthorized: false, clientSecret: body.client_secret, publishableKey: body.publishable_key };
}

// ── Profile ─────────────────────────────────────────────────────────────────────

export interface PortalProfile {
  first_name: string; last_name: string; email: string; phone: string;
  address: string; city: string; state: string; zip: string; store: string;
  prefs: { sms_alerts: boolean; email_alerts: boolean };
}

export async function portalGetProfile(): Promise<{ ok: boolean; unauthorized: boolean; profile: PortalProfile | null; stores: string[] }> {
  const token = getCustomerToken();
  if (!token) return { ok: false, unauthorized: true, profile: null, stores: [] };
  const res = await fetch(`${API_BASE}/portal/profile`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
  if (res.status === 401) return { ok: false, unauthorized: true, profile: null, stores: [] };
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, unauthorized: false, profile: body?.profile || null, stores: Array.isArray(body?.stores) ? body.stores : [] };
}

export async function portalSaveProfile(edit: Partial<Omit<PortalProfile, 'phone'>>): Promise<{ ok: boolean; unauthorized: boolean; profile: PortalProfile | null; message?: string }> {
  const token = getCustomerToken();
  if (!token) return { ok: false, unauthorized: true, profile: null };
  const res = await fetch(`${API_BASE}/portal/profile`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(edit),
  });
  if (res.status === 401) return { ok: false, unauthorized: true, profile: null };
  const body = await res.json().catch(() => ({}));
  if (res.ok && body?.profile) {
    // Keep the header greeting in step with a name change.
    const current = getCustomer();
    if (current) saveCustomerSession(token, { ...current, first_name: body.profile.first_name, last_name: body.profile.last_name, email: body.profile.email || null });
  }
  return { ok: res.ok, unauthorized: false, profile: body?.profile || null, message: body?.detail || body?.message };
}

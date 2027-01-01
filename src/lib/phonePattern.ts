/**
 * HTML `pattern` for a US phone number, typed any way: 10 digits, optional leading 1.
 * Checkout took anything until 2027-01-01, and an order that was waiting for our call
 * came in with 8 digits (WEB-20261225-3392).
 */
export const US_PHONE_PATTERN = '[^0-9]*(1[^0-9]*)?[2-9]([^0-9]*[0-9]){9}[^0-9]*';

const RE = new RegExp(`^(?:${US_PHONE_PATTERN})$`);

/** The same rule for code that is not a native form field. */
export const isUsPhone = (v: unknown): boolean => RE.test(String(v ?? ''));

export const PHONE_ERROR = 'Please enter a 10-digit phone number, so we can reach you.';

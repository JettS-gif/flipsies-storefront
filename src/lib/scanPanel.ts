// What the scan panel remembers on the shopper's own phone: each tag they scan opens a new tab, so this is
// localStorage, and it expires. Storage off (private mode): the panel still works, it just forgets.

const SNOOZE = 'fs_scan_snooze';
const SHOPPER = 'fs_scan_shopper';
const SNOOZE_MS = 2 * 60 * 60 * 1000;
const SHOPPER_MS = 12 * 60 * 60 * 1000;

export interface Shopper { name: string; phone: string; rep: string | null }

function read<T>(key: string, maxAge: number, now: number): T | null {
  try {
    const v = JSON.parse(window.localStorage.getItem(key) || 'null');
    return v && now - v.at >= 0 && now - v.at < maxAge ? (v as T) : null;
  } catch { return null; }
}
function write(key: string, value: object, now: number) {
  try { window.localStorage.setItem(key, JSON.stringify({ ...value, at: now })); } catch { /* storage off */ }
}

/** Show it? Not after "No thanks", and not again for a scan already sent. */
export function clearedForPanel(scanId: string, now = Date.now()): boolean {
  if (read(SNOOZE, SNOOZE_MS, now)) return false;
  return read<{ sent: string }>(SHOPPER, SHOPPER_MS, now)?.sent !== scanId;
}
export const snoozePanel = (now = Date.now()) => write(SNOOZE, {}, now);
export const rememberShopper = (s: Shopper, sent: string, now = Date.now()) => write(SHOPPER, { ...s, sent }, now);
export const recallShopper = (now = Date.now()) => read<Shopper>(SHOPPER, SHOPPER_MS, now);

import type { SectionalFamily } from './sectional';

// Sectional pieces never appear in the product grid; they surface only as family
// cards. The old match asked whether the WHOLE query sat inside a family or colour
// name, so "navy sectional" and "sectional sofa" found nothing we had on the floor.

const NOUNS = new Set(['sectional', 'sofa', 'couch', 'couches', 'sofas', 'sectionals', 'set', 'sets']);

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

export function isSectionalQuery(term: string): boolean {
  return words(term).some((w) => w === 'sectional' || w === 'sectionals');
}

/** The words that say WHICH sectional: "navy sectional sofa" -> ["navy"]. */
function qualifiers(term: string): string[] {
  const grey = (w: string) => (w === 'gray' ? 'grey' : w);
  return words(term).filter((w) => !NOUNS.has(w)).map(grey);
}

/** True for "sectional" / "sectional sofa": any sectional is the answer. */
export function isBareSectionalQuery(term: string): boolean {
  return isSectionalQuery(term) && qualifiers(term).length === 0;
}

export function matchSectionalFamilies(families: SectionalFamily[], term: string): SectionalFamily[] {
  if (isBareSectionalQuery(term)) return families;
  const whole = term.trim().toLowerCase();
  const wanted = qualifiers(term);
  return families.filter((f) => {
    const text = [f.family, ...f.colors].join(' ').toLowerCase();
    if (whole && text.includes(whole)) return true;
    // Word-by-word only once they said "sectional": otherwise "grey rug" would
    // be answered with every grey sectional.
    if (!isSectionalQuery(term) || !wanted.length) return false;
    const have = new Set(words(text.replace(/\bgray\b/g, 'grey')));
    return wanted.every((w) => have.has(w));
  });
}

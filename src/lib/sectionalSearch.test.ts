import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { isBareSectionalQuery, isSectionalQuery, matchSectionalFamilies } from './sectionalSearch';
import type { SectionalFamily } from './sectional';

const fam = (family: string, colors: string[]): SectionalFamily => ({ family, colors, piece_count: 1, sample_image: null });
const ALL = [fam('Carlie', ['Jessie Navy']), fam('Santorini', ['Grey']), fam('Turner', ['Mushroom'])];
const names = (q: string) => matchSectionalFamilies(ALL, q).map((f) => f.family);

describe('matchSectionalFamilies', () => {
  it('answers a bare sectional query with every family', () => {
    for (const q of ['sectional', 'Sectional Sofa', 'sectional couches']) expect(names(q)).toHaveLength(3);
  });
  it('matches the qualifier, in either spelling of grey', () => {
    expect(names('navy sectional')).toEqual(['Carlie']);
    expect(names('gray sectional sofa')).toEqual(['Santorini']);
    expect(names('turner sectional')).toEqual(['Turner']);
  });
  it('keeps matching a plain family name', () => expect(names('turner')).toEqual(['Turner']));
  it('does not answer a non-sectional query by colour word', () => {
    expect(names('grey rug')).toEqual([]);
    expect(isSectionalQuery('grey rug')).toBe(false);
  });
  it('leaves an unknown qualifier unmatched, so the zero stays honest', () => {
    expect(names('audrey sectional')).toEqual([]);
    expect(isBareSectionalQuery('audrey sectional')).toBe(false);
  });
});

// The category page rendered 14,450px wide on a phone for want of this class.
describe('shop grid columns can shrink on a phone', () => {
  it.each(['src/app/shop/page.tsx', 'src/app/shop/[category]/page.tsx'])('%s', (f) => {
    const src = readFileSync(f, 'utf8');
    expect(src).toContain('className="flex-1 min-w-0"');
    expect(src).not.toContain('className="flex-1"');
  });
});

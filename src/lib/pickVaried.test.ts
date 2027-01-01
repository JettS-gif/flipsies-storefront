import { describe, expect, it } from 'vitest';
import { pickVaried } from './pickVaried';

const item = (id: string, collection: string, category: string) => ({ id, name: id, collection, category });

describe('pickVaried', () => {
  it('spreads a row across lines and categories', () => {
    const items = [
      item('1', 'Bayshore', 'Console'), item('2', 'Bayshore', 'Console'), item('3', 'Logan', 'Console'),
      item('4', 'Genv', 'Console'), item('5', 'Anna', 'Sofa'), item('6', 'Leo', 'Chair'),
    ];
    expect(pickVaried(items, 4).map(p => p.id)).toEqual(['1', '3', '5', '6']);
  });
  it('fills the row rather than leaving it short', () => {
    const items = [item('1', 'A', 'Lamp'), item('2', 'A', 'Lamp'), item('3', 'A', 'Lamp')];
    expect(pickVaried(items, 2).map(p => p.id)).toEqual(['1', '2']);
    expect(pickVaried(items, 9)).toHaveLength(3);
  });
});

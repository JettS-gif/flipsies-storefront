import { describe, expect, it } from 'vitest';
import { freightEstimate } from './freight';

describe('freightEstimate', () => {
  it('quotes the under-500 band just past our own trucks', () => {
    expect(freightEstimate(101)).toBe('$250–$300');
    expect(freightEstimate(499)).toBe('$250–$300');
  });
  it('quotes the 500-1,000 band', () => {
    expect(freightEstimate(500)).toBe('about $350');
    expect(freightEstimate(1000)).toBe('about $350');
  });
  it('never puts a number on what we price by hand or deliver ourselves', () => {
    for (const m of [0, 50, 100, 1001, 2600, NaN, null, undefined]) {
      expect(freightEstimate(m)).toBeNull();
    }
  });
});

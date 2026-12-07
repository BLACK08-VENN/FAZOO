import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  matrixHref,
  parseMatrixFilters,
  sharePercent,
  titleCaseRegion,
  unitsPerLearner,
} from './product-matrix';

describe('product matrix helpers', () => {
  it('renders stored uppercase regions as county names', () => {
    expect(titleCaseRegion('ELDORET')).toBe('Eldoret');
    expect(titleCaseRegion('NAIROBI')).toBe('Nairobi');
    expect(titleCaseRegion('')).toBe('');
  });

  it('computes shares rounded to one decimal place', () => {
    expect(sharePercent(50, 200)).toBe(25);
    expect(sharePercent(1, 3)).toBe(33.3);
    expect(sharePercent(10, 0)).toBe(0);
  });

  it('computes units per learner, guarding empty learner counts', () => {
    expect(unitsPerLearner(3060301, 155412)).toBe(19.7);
    expect(unitsPerLearner(100, 0)).toBe(0);
  });

  it('parses and trims filters, treating blanks as absent', () => {
    expect(
      parseMatrixFilters({ region: ' NAIROBI ', school: '', grade: 'G4', product: undefined }),
    ).toEqual({ region: 'NAIROBI', school: null, grade: 'G4', product: null });
  });

  it('rebuilds shareable filter links without empty parameters', () => {
    const filters = parseMatrixFilters({ region: 'NAIROBI', grade: 'G4' });
    expect(matrixHref(filters)).toBe('/brand/products?region=NAIROBI&grade=G4');
    expect(matrixHref(filters, { page: 2 })).toBe(
      '/brand/products?region=NAIROBI&grade=G4&page=2',
    );
    expect(matrixHref(parseMatrixFilters({}))).toBe('/brand/products');
  });
});

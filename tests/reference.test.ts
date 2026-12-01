import { describe, expect, it } from 'vitest';
import { normalizeRiksmote, riksmoteFor, today } from '../src/lib/reference.js';

describe('today', () => {
  it('uses Swedish time, so the date changes at midnight in Stockholm and not in UTC', () => {
    expect(today(new Date('2026-12-01T22:30:00Z'))).toBe('2026-12-01');
    expect(today(new Date('2026-12-01T23:30:00Z'))).toBe('2026-12-02');
    expect(today(new Date('2026-06-30T22:30:00Z'))).toBe('2026-07-01');
  });
});

describe('riksmoteFor', () => {
  it('switches riksmöte in September, Swedish time', () => {
    expect(riksmoteFor(new Date('2026-08-31T12:00:00Z'))).toBe('2025/26');
    expect(riksmoteFor(new Date('2026-08-31T22:30:00Z'))).toBe('2026/27');
    expect(riksmoteFor(new Date('2027-01-15T12:00:00Z'))).toBe('2026/27');
  });

  it('pads the second year across a century boundary', () => {
    expect(riksmoteFor(new Date('1999-11-01T12:00:00Z'))).toBe('1999/00');
    expect(riksmoteFor(new Date('2008-11-01T12:00:00Z'))).toBe('2008/09');
  });
});

describe('normalizeRiksmote', () => {
  it.each([
    ['2025/26', '2025/26'],
    ['2025/2026', '2025/26'],
    ['202526', '2025/26'],
    ['2025-26', '2025/26'],
    [' 2025 / 26 ', '2025/26'],
  ])('accepts %s', (input, expected) => {
    expect(normalizeRiksmote(input)).toBe(expected);
  });

  it('passes through values it does not recognise', () => {
    expect(normalizeRiksmote('2011')).toBe('2011');
  });
});

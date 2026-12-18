import { describe, expect, it } from 'vitest';
import { fontString, isRightToLeft } from './text-image';

describe('map text', () => {
  it('draws Urdu right to left and English left to right', () => {
    expect(isRightToLeft('لاہور')).toBe(true);
    expect(isRightToLeft('Lahore')).toBe(false);
    expect(isRightToLeft('K2 کے ٹو')).toBe(true);
  });

  it('builds a CSS font string', () => {
    expect(fontString({ size: 14, weight: 600, fill: '#fff', halo: '#000' }, 'sans-serif')).toBe(
      '600 14px sans-serif',
    );
    expect(
      fontString({ size: 12, weight: 500, italic: true, fill: '#fff', halo: '#000' }, 'serif'),
    ).toBe('italic 500 12px serif');
  });
});

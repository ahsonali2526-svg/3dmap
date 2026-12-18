import { describe, expect, it } from 'vitest';
import { isolate } from './utils';

describe('isolate', () => {
  it('wraps text in first-strong isolate marks', () => {
    expect(isolate('OpenStreetMap places')).toBe('\u2068OpenStreetMap places\u2069');
  });
});

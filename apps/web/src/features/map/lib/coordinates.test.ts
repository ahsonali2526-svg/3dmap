import { describe, expect, it } from 'vitest';
import {
  formatCoordinates,
  formatDecimalDegrees,
  formatDms,
  isCoordinateFormat,
  roundElevation,
  toDms,
} from './coordinates';

describe('formatDecimalDegrees', () => {
  it('prints five decimals and a hemisphere letter', () => {
    expect(formatDecimalDegrees(33.6844, 'lat')).toBe('33.68440° N');
    expect(formatDecimalDegrees(73.0479, 'lon')).toBe('73.04790° E');
    expect(formatDecimalDegrees(-33.8688, 'lat')).toBe('33.86880° S');
    expect(formatDecimalDegrees(-70.6693, 'lon')).toBe('70.66930° W');
  });

  it('does not call zero south or west', () => {
    expect(formatDecimalDegrees(0, 'lat')).toBe('0.00000° N');
    expect(formatDecimalDegrees(-0.000001, 'lat')).toBe('0.00000° N');
    expect(formatDecimalDegrees(-0.000001, 'lon')).toBe('0.00000° E');
    expect(formatDecimalDegrees(-0.00001, 'lon')).toBe('0.00001° W');
  });
});

describe('toDms / formatDms', () => {
  it('converts K2 (35.8825 N, 76.5133 E)', () => {
    expect(formatDms(35.8825, 'lat')).toBe(`35°52'57.0" N`);
    expect(formatDms(76.5133, 'lon')).toBe(`76°30'47.9" E`);
  });

  it('carries seconds and minutes instead of printing 60', () => {
    // 29 deg 59 min 59.96 sec rounds to 30 deg exactly at one decimal.
    expect(formatDms(29 + 59 / 60 + 59.96 / 3600, 'lat')).toBe(`30°00'00.0" N`);
    expect(toDms(10 + 59.9999 / 60, 0)).toEqual({
      degrees: 11,
      minutes: 0,
      seconds: 0,
      negative: false,
    });
  });

  it('pads minutes and seconds and handles the southern and western hemispheres', () => {
    expect(formatDms(-0.0125, 'lon')).toBe(`0°00'45.0" W`);
    expect(formatDms(-24.8607, 'lat')).toBe(`24°51'38.5" S`);
    expect(formatDms(-0.00001, 'lat')).toBe(`0°00'00.0" N`);
  });

  it('round-trips to within the printed precision', () => {
    for (const value of [0.5, 24.8607, 33.6844, 73.0479, 89.99999, 179.99999]) {
      const { degrees, minutes, seconds } = toDms(value, 1);
      expect(degrees + minutes / 60 + seconds / 3600).toBeCloseTo(value, 4);
      expect(minutes).toBeLessThan(60);
      expect(seconds).toBeLessThan(60);
    }
  });
});

describe('formatCoordinates', () => {
  const islamabad = { lon: 73.0479, lat: 33.6844 };

  it('puts latitude first in both formats', () => {
    expect(formatCoordinates(islamabad, 'dd')).toBe('33.68440° N, 73.04790° E');
    expect(formatCoordinates(islamabad, 'dms')).toBe(`33°41'03.8" N 73°02'52.4" E`);
  });

  it('prints nothing for a position that is not a number', () => {
    expect(formatCoordinates({ lon: Number.NaN, lat: 1 }, 'dd')).toBe('');
  });
});

describe('helpers', () => {
  it('recognises coordinate formats', () => {
    expect(isCoordinateFormat('dd')).toBe(true);
    expect(isCoordinateFormat('dms')).toBe(true);
    expect(isCoordinateFormat('utm')).toBe(false);
    expect(isCoordinateFormat(null)).toBe(false);
  });

  it('rounds elevation to whole metres without a negative zero', () => {
    expect(roundElevation(8544.87)).toBe(8545);
    expect(Object.is(roundElevation(-0.2), 0)).toBe(true);
    expect(roundElevation(-44.6)).toBe(-45);
  });
});

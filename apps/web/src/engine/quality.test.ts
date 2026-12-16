import { describe, expect, it } from 'vitest';
import {
  declaredTilePixels,
  effectivePixelRatio,
  initialQualityTier,
  lowerTier,
  QualityGovernor,
  wantsRetinaTiles,
} from './quality';

describe('initialQualityTier', () => {
  it('starts phones low unless they report plenty of memory and cores', () => {
    expect(initialQualityTier({ coarsePointer: true, screenShortSide: 360 })).toBe('low');
    expect(
      initialQualityTier({
        coarsePointer: true,
        screenShortSide: 412,
        deviceMemory: 4,
        cpuCores: 8,
      }),
    ).toBe('low');
    expect(
      initialQualityTier({
        coarsePointer: true,
        screenShortSide: 412,
        deviceMemory: 8,
        cpuCores: 8,
      }),
    ).toBe('medium');
  });

  it('starts tablets medium and laptops high, one step lower on weak hardware', () => {
    expect(initialQualityTier({ coarsePointer: true, screenShortSide: 820, cpuCores: 8 })).toBe(
      'medium',
    );
    expect(initialQualityTier({ coarsePointer: true, screenShortSide: 820, deviceMemory: 2 })).toBe(
      'low',
    );
    expect(initialQualityTier({ coarsePointer: false, screenShortSide: 900, cpuCores: 8 })).toBe(
      'high',
    );
    expect(initialQualityTier({ coarsePointer: false, screenShortSide: 900, cpuCores: 4 })).toBe(
      'medium',
    );
    expect(initialQualityTier({ coarsePointer: false, screenShortSide: 900 })).toBe('high');
  });

  it('respects a data-saving preference', () => {
    expect(
      initialQualityTier({
        coarsePointer: false,
        screenShortSide: 900,
        cpuCores: 16,
        saveData: true,
      }),
    ).toBe('low');
  });
});

describe('effectivePixelRatio / wantsRetinaTiles', () => {
  it('caps the device pixel ratio per tier', () => {
    expect(effectivePixelRatio('low', 3)).toBe(1.5);
    expect(effectivePixelRatio('medium', 3)).toBe(1.5);
    expect(effectivePixelRatio('high', 3)).toBe(2);
    expect(effectivePixelRatio('high', 1)).toBe(1);
    expect(effectivePixelRatio('high', Number.NaN)).toBe(1);
  });

  it('asks for retina tiles from 1.5 device pixels per CSS pixel', () => {
    expect(wantsRetinaTiles(1)).toBe(false);
    expect(wantsRetinaTiles(1.25)).toBe(false);
    expect(wantsRetinaTiles(1.5)).toBe(true);
    expect(wantsRetinaTiles(2)).toBe(true);
  });
});

describe('declaredTilePixels', () => {
  it('cancels the pixel ratio and the terrain screen-space error', () => {
    // high tier on a 2x screen, medium on 2x (drawn at 1.5), low on a phone
    expect(declaredTilePixels(256, 2, 2)).toBe(307);
    expect(declaredTilePixels(256, 1.5, 3)).toBe(154);
    expect(declaredTilePixels(256, 1, 4)).toBe(77);
    expect(declaredTilePixels(256, 1, 2)).toBe(154);
  });

  it('has a floor and survives nonsense input', () => {
    expect(declaredTilePixels(256, 1, 64)).toBe(32);
    expect(declaredTilePixels(256, Number.NaN, 0)).toBe(154);
  });
});

describe('QualityGovernor', () => {
  const options = { minimumFps: 20, sustainSeconds: 2, cooldownSeconds: 1 };

  function feed(governor: QualityGovernor, intervalMs: number, seconds: number) {
    const changes: string[] = [];
    for (let elapsed = 0; elapsed < seconds * 1000; elapsed += intervalMs) {
      const next = governor.frame(intervalMs);
      if (next !== null) changes.push(next);
    }
    return changes;
  }

  it('steps down once after sustained slow frames, then waits before judging again', () => {
    const governor = new QualityGovernor('high', options);
    expect(feed(governor, 100, 1)).toEqual([]); // cooldown
    expect(feed(governor, 100, 1.9)).toEqual([]); // slow, not yet long enough
    expect(feed(governor, 100, 0.2)).toEqual(['medium']);
    expect(governor.tier).toBe('medium');
    expect(feed(governor, 100, 1)).toEqual([]); // cooldown again
    expect(feed(governor, 100, 2.1)).toEqual(['low']);
    expect(feed(governor, 100, 10)).toEqual([]); // nowhere lower to go
    expect(governor.tier).toBe('low');
  });

  it('stays put when frames are fast', () => {
    const governor = new QualityGovernor('high', options);
    expect(feed(governor, 16, 30)).toEqual([]);
    expect(governor.tier).toBe('high');
  });

  it('forgets short stutters', () => {
    const governor = new QualityGovernor('high', options);
    feed(governor, 16, 1.1);
    for (let round = 0; round < 20; round += 1) {
      expect(feed(governor, 100, 0.5)).toEqual([]);
      expect(feed(governor, 16, 1)).toEqual([]);
    }
  });

  it('does not count the gaps of on-demand rendering as slowness', () => {
    const governor = new QualityGovernor('high', options);
    feed(governor, 16, 1.1);
    for (let frame = 0; frame < 100; frame += 1) {
      expect(governor.frame(900)).toBeNull();
    }
    expect(governor.tier).toBe('high');
  });

  it('starts over after a manual change', () => {
    const governor = new QualityGovernor('high', options);
    feed(governor, 100, 2.5);
    governor.reset('high');
    expect(feed(governor, 100, 2.5)).toEqual([]);
    expect(feed(governor, 100, 1)).toEqual(['medium']);
  });
});

describe('lowerTier', () => {
  it('walks down and stops', () => {
    expect(lowerTier('high')).toBe('medium');
    expect(lowerTier('medium')).toBe('low');
    expect(lowerTier('low')).toBeNull();
  });
});

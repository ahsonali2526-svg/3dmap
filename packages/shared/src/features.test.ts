import { describe, expect, it } from 'vitest';
import {
  FEATURE_ENV_VARS,
  FEATURE_IDS,
  featureStatusSchema,
  resolveFeatureStatus,
  resolveFeatureStatuses,
} from './features';

describe('featureStatusSchema', () => {
  it('accepts enabled with a null reason and disabled with a reason', () => {
    expect(
      featureStatusSchema.safeParse({ id: 'assistant', enabled: true, reason: null }).success,
    ).toBe(true);
    expect(
      featureStatusSchema.safeParse({ id: 'assistant', enabled: false, reason: 'missing_key' })
        .success,
    ).toBe(true);
  });

  it('rejects contradictory or unknown values', () => {
    expect(
      featureStatusSchema.safeParse({ id: 'assistant', enabled: true, reason: 'missing_key' })
        .success,
    ).toBe(false);
    expect(
      featureStatusSchema.safeParse({ id: 'assistant', enabled: false, reason: null }).success,
    ).toBe(false);
    expect(
      featureStatusSchema.safeParse({ id: 'weather', enabled: true, reason: null }).success,
    ).toBe(false);
  });
});

describe('resolveFeatureStatuses', () => {
  it('reports every feature as disabled when no key is set', () => {
    const statuses = resolveFeatureStatuses({});
    expect(statuses.map((status) => status.id)).toEqual([...FEATURE_IDS]);
    for (const status of statuses) {
      expect(status.enabled).toBe(false);
      expect(featureStatusSchema.safeParse(status).success).toBe(true);
    }
    expect(resolveFeatureStatus('satellite_imagery', {})).toEqual({
      id: 'satellite_imagery',
      enabled: false,
      reason: 'not_configured',
    });
    expect(resolveFeatureStatus('tomtom_traffic', {})).toEqual({
      id: 'tomtom_traffic',
      enabled: false,
      reason: 'missing_key',
    });
  });

  it('enables a feature when its key is present and treats blank as missing', () => {
    expect(resolveFeatureStatus('assistant', { ANTHROPIC_API_KEY: 'k' })).toEqual({
      id: 'assistant',
      enabled: true,
      reason: null,
    });
    expect(resolveFeatureStatus('assistant', { ANTHROPIC_API_KEY: '  ' }).enabled).toBe(false);
    expect(resolveFeatureStatus('mapillary', { ANTHROPIC_API_KEY: 'k' }).enabled).toBe(false);
  });

  it('satellite imagery needs a provider and that provider’s key', () => {
    expect(resolveFeatureStatus('satellite_imagery', { SATELLITE_API_KEY: 'k' }).reason).toBe(
      'not_configured',
    );
    expect(resolveFeatureStatus('satellite_imagery', { SATELLITE_PROVIDER: 'esri' }).reason).toBe(
      'missing_key',
    );
    expect(
      resolveFeatureStatus('satellite_imagery', {
        SATELLITE_PROVIDER: 'esri',
        SATELLITE_API_KEY: 'k',
      }).enabled,
    ).toBe(true);
  });

  it('google satellite imagery can reuse the Google Maps key', () => {
    expect(resolveFeatureStatus('satellite_imagery', { SATELLITE_PROVIDER: 'google' }).reason).toBe(
      'missing_key',
    );
    expect(
      resolveFeatureStatus('satellite_imagery', {
        SATELLITE_PROVIDER: 'google',
        GOOGLE_MAPS_API_KEY: 'k',
        SATELLITE_ALLOW_UNVERIFIED: true,
      }).enabled,
    ).toBe(true);
    // Another provider must not borrow the Google key.
    expect(
      resolveFeatureStatus('satellite_imagery', {
        SATELLITE_PROVIDER: 'mapbox',
        GOOGLE_MAPS_API_KEY: 'k',
      }).enabled,
    ).toBe(false);
  });

  it('a provider whose terms are not met stays off with a key, until the operator accepts that', () => {
    for (const provider of ['google', 'mapbox'] as const) {
      const keys = { SATELLITE_PROVIDER: provider, SATELLITE_API_KEY: 'k' };
      expect(resolveFeatureStatus('satellite_imagery', keys)).toEqual({
        id: 'satellite_imagery',
        enabled: false,
        reason: 'terms_not_met',
      });
      expect(
        resolveFeatureStatus('satellite_imagery', { ...keys, SATELLITE_ALLOW_UNVERIFIED: false })
          .enabled,
      ).toBe(false);
      expect(
        resolveFeatureStatus('satellite_imagery', { ...keys, SATELLITE_ALLOW_UNVERIFIED: true })
          .enabled,
      ).toBe(true);
    }
    // Without a key the answer is still "no key": that is what to fix first.
    expect(resolveFeatureStatus('satellite_imagery', { SATELLITE_PROVIDER: 'mapbox' }).reason).toBe(
      'missing_key',
    );
    for (const provider of ['esri', 'maptiler'] as const) {
      expect(
        resolveFeatureStatus('satellite_imagery', {
          SATELLITE_PROVIDER: provider,
          SATELLITE_API_KEY: 'k',
        }).enabled,
      ).toBe(true);
    }
  });

  it('names the variables to set for every feature', () => {
    for (const id of FEATURE_IDS) expect(FEATURE_ENV_VARS[id].length).toBeGreaterThan(0);
  });
});

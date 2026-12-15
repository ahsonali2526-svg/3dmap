import { describe, expect, it } from 'vitest';
import {
  API_ERROR_CODES,
  API_ERROR_STATUS,
  apiError,
  apiErrorSchema,
  featureDisabledError,
  parseApiError,
} from './errors';

describe('API error shape', () => {
  it('maps every code to a 4xx or 5xx status', () => {
    for (const code of API_ERROR_CODES) {
      expect(API_ERROR_STATUS[code]).toBeGreaterThanOrEqual(400);
      expect(API_ERROR_STATUS[code]).toBeLessThan(600);
    }
    expect(API_ERROR_STATUS.feature_disabled).toBe(503);
  });

  it('builds the feature_disabled body the UI keys on', () => {
    const body = featureDisabledError('tomtom_traffic', 'req-1');
    expect(body).toMatchObject({
      code: 'feature_disabled',
      feature: 'tomtom_traffic',
      requestId: 'req-1',
    });
    expect(apiErrorSchema.parse(body)).toEqual(body);
    expect(featureDisabledError('assistant')).not.toHaveProperty('requestId');
  });

  it('round-trips validation issues', () => {
    const body = apiError('validation_failed', 'Invalid request', {
      issues: [{ path: 'body.email', message: 'Invalid email' }],
    });
    expect(parseApiError(JSON.parse(JSON.stringify(body)))).toEqual(body);
  });

  it('parseApiError returns null for anything that is not an API error', () => {
    expect(parseApiError(null)).toBeNull();
    expect(parseApiError('Bad Gateway')).toBeNull();
    expect(parseApiError({ code: 'teapot', message: 'x' })).toBeNull();
    expect(parseApiError({ code: 'not_found' })).toBeNull();
  });
});

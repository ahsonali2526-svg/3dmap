import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { jsonResponse } from '@/test/render';
import { apiRequest, ApiRequestError } from './api-client';

const schema = z.object({ ok: z.literal(true) });

function stubFetch(respond: () => Promise<Response>) {
  const fetchMock = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(respond);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function failure(promise: Promise<unknown>): Promise<ApiRequestError> {
  const error: unknown = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  if (!(error instanceof ApiRequestError)) throw new Error('expected an ApiRequestError');
  return error;
}

describe('apiRequest', () => {
  it('returns the validated body and sends the session cookie to our own origin only', async () => {
    const fetchMock = stubFetch(() => Promise.resolve(jsonResponse({ ok: true })));
    await expect(
      apiRequest('/api/x', { schema, query: { limit: 5, cursor: undefined } }),
    ).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('/api/x?limit=5');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.method).toBe('GET');
  });

  it('sends JSON bodies', async () => {
    const fetchMock = stubFetch(() => Promise.resolve(jsonResponse({ ok: true })));
    await apiRequest('/api/x', { schema, method: 'POST', body: { a: 1 } });
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.body).toBe('{"a":1}');
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json');
  });

  it('surfaces the shared error shape', async () => {
    stubFetch(() =>
      Promise.resolve(
        jsonResponse(
          { code: 'feature_disabled', message: 'off', feature: 'assistant', requestId: 'r1' },
          503,
        ),
      ),
    );
    const error = await failure(apiRequest('/api/x', { schema }));
    expect(error.code).toBe('feature_disabled');
    expect(error.status).toBe(503);
    expect(error.body).toEqual({
      code: 'feature_disabled',
      message: 'off',
      feature: 'assistant',
      requestId: 'r1',
    });
  });

  it('maps error responses that are not in the shared shape by status', async () => {
    stubFetch(() => Promise.resolve(new Response('<html>Bad gateway</html>', { status: 502 })));
    const error = await failure(apiRequest('/api/x', { schema }));
    expect(error.code).toBe('upstream_error');
    expect(error.body).toBeNull();
  });

  it('rejects a success body that fails validation', async () => {
    stubFetch(() => Promise.resolve(jsonResponse({ ok: 'yes' })));
    expect((await failure(apiRequest('/api/x', { schema }))).code).toBe('invalid_response');
  });

  it('reports network failures and lets aborts through unchanged', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    const error = await failure(apiRequest('/api/x', { schema }));
    expect(error.code).toBe('network_error');
    expect(error.status).toBe(0);

    const abort = new DOMException('Aborted', 'AbortError');
    stubFetch(() => Promise.reject(abort));
    await expect(apiRequest('/api/x', { schema })).rejects.toBe(abort);
  });
});

export interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  meta?: { page?: number; limit?: number; total?: number };
  error?: { code: string; message: string; details?: unknown };
  requestId?: string;
}

const API_BASE = '/api/v1';

export function newIdempotencyKey(prefix = 'web'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Parallel requests that all hit 401 must share ONE refresh call. Two calls with the same refresh
 * token look like token theft to the API (reuse detection) and revoke every session of the user.
 */
const inFlightRefresh: Partial<Record<'qf_v2_user' | 'qf_v2_admin', Promise<string | null>>> = {};

function refreshTokensOnce(prefix: 'qf_v2_user' | 'qf_v2_admin'): Promise<string | null> {
  const pending = inFlightRefresh[prefix];
  if (pending) return pending;

  const run = (async () => {
    const refreshToken = localStorage.getItem(`${prefix}_refresh`);
    if (!refreshToken) return null;
    const refResp = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ refreshToken }),
    }).catch(() => null);
    if (refResp?.ok) {
      const refJson = (await refResp.json()) as ApiEnvelope<{ accessToken: string; refreshToken: string }>;
      if (refJson.data?.accessToken && refJson.data?.refreshToken) {
        localStorage.setItem(`${prefix}_access`, refJson.data.accessToken);
        localStorage.setItem(`${prefix}_refresh`, refJson.data.refreshToken);
        return refJson.data.accessToken;
      }
      return null;
    }
    if (refResp && refResp.status >= 400 && refResp.status < 500) {
      localStorage.removeItem(`${prefix}_access`);
      localStorage.removeItem(`${prefix}_refresh`);
    }
    return null;
  })().finally(() => {
    // Keep the result briefly so requests that 401 right after the refresh reuse the new token
    setTimeout(() => {
      delete inFlightRefresh[prefix];
    }, 2000);
  });

  inFlightRefresh[prefix] = run;
  return run;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    tokenKey?: 'qf_v2_user' | 'qf_v2_admin';
    idempotencyKey?: string;
  } = {}
): Promise<ApiEnvelope<T>> {
  const storagePrefix = options.tokenKey;
  const getAccess = () => (storagePrefix ? localStorage.getItem(`${storagePrefix}_access`) : null);

  const exec = async (accessToken: string | null) => {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
    };
    const resp = await fetch(`${API_BASE}${path}`, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const json = (await resp.json().catch(() => ({}))) as ApiEnvelope<T>;
    return { resp, json };
  };

  const usedAccess = getAccess();
  let { resp, json } = await exec(usedAccess);

  // Seamless refresh token rotation on 401 (single-flight, see refreshTokensOnce)
  if (resp.status === 401 && storagePrefix && usedAccess) {
    const latestAccess = getAccess();
    const nextAccess =
      latestAccess && latestAccess !== usedAccess
        ? latestAccess // another request already rotated the tokens while this one was in flight
        : await refreshTokensOnce(storagePrefix);
    if (nextAccess) {
      ({ resp, json } = await exec(nextAccess));
    }
  }

  if (!resp.ok || !json.success) {
    throw new Error(json.error?.message || `HTTP ${resp.status}`);
  }
  return json;
}

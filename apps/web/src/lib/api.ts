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
  const getRefresh = () => (storagePrefix ? localStorage.getItem(`${storagePrefix}_refresh`) : null);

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

  let { resp, json } = await exec(getAccess());

  // Seamless refresh token rotation on 401
  if (resp.status === 401 && storagePrefix) {
    const refreshToken = getRefresh();
    if (refreshToken) {
      const refResp = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (refResp.ok) {
        const refJson = (await refResp.json()) as ApiEnvelope<{ accessToken: string; refreshToken: string }>;
        if (refJson.data?.accessToken && refJson.data?.refreshToken) {
          localStorage.setItem(`${storagePrefix}_access`, refJson.data.accessToken);
          localStorage.setItem(`${storagePrefix}_refresh`, refJson.data.refreshToken);
          ({ resp, json } = await exec(refJson.data.accessToken));
        }
      } else {
        localStorage.removeItem(`${storagePrefix}_access`);
        localStorage.removeItem(`${storagePrefix}_refresh`);
      }
    }
  }

  if (!resp.ok || !json.success) {
    throw new Error(json.error?.message || `HTTP ${resp.status}`);
  }
  return json;
}

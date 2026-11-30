const SHARED_STORE_KEY = 'hismiler_gateway_state_v1';

interface KvCredentials {
  url: string;
  token: string;
  providerLabel: string;
}

export function getSharedKvCredentials(): KvCredentials | null {
  const kvUrl = process.env.KV_REST_API_URL?.trim();
  const kvToken = process.env.KV_REST_API_TOKEN?.trim();
  if (kvUrl && kvToken) {
    return { url: kvUrl.replace(/\/$/, ''), token: kvToken, providerLabel: 'Vercel KV' };
  }
  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (upstashUrl && upstashToken) {
    return { url: upstashUrl.replace(/\/$/, ''), token: upstashToken, providerLabel: 'Upstash Redis' };
  }
  return null;
}

let lastKvError: string | null = null;
let lastKvConnected = false;

export function getSharedKvRuntimeStatus(): {
  configured: boolean;
  connected: boolean;
  providerLabel: string | null;
  lastError: string | null;
} {
  const creds = getSharedKvCredentials();
  return {
    configured: Boolean(creds),
    connected: Boolean(creds) && lastKvConnected,
    providerLabel: creds?.providerLabel ?? null,
    lastError: lastKvError,
  };
}

export async function pullSharedKvJson<T>(): Promise<T | null> {
  const creds = getSharedKvCredentials();
  if (!creds) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(`${creds.url}/get/${SHARED_STORE_KEY}`, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${creds.token}`,
      },
    });
    if (!res.ok) {
      lastKvConnected = false;
      lastKvError = `HTTP ${res.status} ao ler ${creds.providerLabel}`;
      return null;
    }
    const payload = (await res.json()) as { result?: string | T | null; error?: string };
    if (payload.error) {
      lastKvConnected = false;
      lastKvError = payload.error;
      return null;
    }
    lastKvConnected = true;
    lastKvError = null;
    if (!payload.result) return null;
    if (typeof payload.result === 'string') {
      return JSON.parse(payload.result) as T;
    }
    return payload.result as T;
  } catch (err) {
    lastKvConnected = false;
    lastKvError = err instanceof Error ? err.message : 'Timeout ao conectar ao Redis/KV';
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function pushSharedKvJson(data: unknown): Promise<boolean> {
  const creds = getSharedKvCredentials();
  if (!creds) return false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const serialized = JSON.stringify(data);
    const res = await fetch(`${creds.url}/set/${SHARED_STORE_KEY}`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${creds.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(serialized),
    });
    if (!res.ok) {
      lastKvConnected = false;
      lastKvError = `HTTP ${res.status} ao gravar em ${creds.providerLabel}`;
      return false;
    }
    lastKvConnected = true;
    lastKvError = null;
    return true;
  } catch (err) {
    lastKvConnected = false;
    lastKvError = err instanceof Error ? err.message : 'Timeout ao gravar no Redis/KV';
    return false;
  } finally {
    clearTimeout(timer);
  }
}

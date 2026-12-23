import Redis from "ioredis";

let redisClient: Redis | null = null;
const memoryStore = new Map<string, { value: string; expiresAt: number }>();

export function getRedisClient(): Redis | null {
  if (redisClient) return redisClient;
  const url = process.env.REDIS_URL;
  if (!url) return null;
  try {
    redisClient = new Redis(url, {
      maxRetriesPerRequest: 1,
      connectTimeout: 3000,
      lazyConnect: true,
    });
    return redisClient;
  } catch {
    return null;
  }
}

export async function setSessionValue(key: string, value: string, ttlSeconds: number): Promise<void> {
  const client = getRedisClient();
  if (client) {
    try {
      await client.set(key, value, "EX", ttlSeconds);
      return;
    } catch {
      // Fallback to in-memory
    }
  }
  memoryStore.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
}

export async function getSessionValue(key: string): Promise<string | null> {
  const client = getRedisClient();
  if (client) {
    try {
      return await client.get(key);
    } catch {
      // Fallback to in-memory
    }
  }
  const entry = memoryStore.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memoryStore.delete(key);
    return null;
  }
  return entry.value;
}

export async function deleteSessionValue(key: string): Promise<void> {
  const client = getRedisClient();
  if (client) {
    try {
      await client.del(key);
    } catch {
      // ignore
    }
  }
  memoryStore.delete(key);
}

const counterStore = new Map<string, { count: number; expiresAt: number }>();

/** Increment a fixed-window counter; returns {count, retryAfterSeconds}. */
export async function incrementCounter(
  key: string,
  windowSeconds: number
): Promise<{ count: number; retryAfterSeconds: number }> {
  const client = getRedisClient();
  if (client) {
    try {
      const count = await client.incr(key);
      if (count === 1) await client.expire(key, windowSeconds);
      const ttl = await client.ttl(key);
      return { count, retryAfterSeconds: ttl > 0 ? ttl : windowSeconds };
    } catch {
      // fall through to in-memory
    }
  }
  const now = Date.now();
  const entry = counterStore.get(key);
  if (!entry || now > entry.expiresAt) {
    counterStore.set(key, { count: 1, expiresAt: now + windowSeconds * 1000 });
    return { count: 1, retryAfterSeconds: windowSeconds };
  }
  entry.count += 1;
  return { count: entry.count, retryAfterSeconds: Math.ceil((entry.expiresAt - now) / 1000) };
}

export async function getCounter(key: string): Promise<{ count: number; retryAfterSeconds: number }> {
  const client = getRedisClient();
  if (client) {
    try {
      const [val, ttl] = await Promise.all([client.get(key), client.ttl(key)]);
      return { count: Number(val || 0), retryAfterSeconds: ttl > 0 ? ttl : 0 };
    } catch {
      // fall through
    }
  }
  const entry = counterStore.get(key);
  if (!entry || Date.now() > entry.expiresAt) return { count: 0, retryAfterSeconds: 0 };
  return { count: entry.count, retryAfterSeconds: Math.ceil((entry.expiresAt - Date.now()) / 1000) };
}

export async function clearCounter(key: string): Promise<void> {
  const client = getRedisClient();
  if (client) {
    try { await client.del(key); } catch { /* ignore */ }
  }
  counterStore.delete(key);
}

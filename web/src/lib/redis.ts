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

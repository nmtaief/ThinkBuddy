import Redis from "ioredis";
import { Redis as UpstashRedis } from "@upstash/redis";

export interface UnifiedRedisClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode?: string, duration?: number): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
  sadd(key: string, member: string): Promise<number>;
  srem(key: string, member: string): Promise<number>;
  smembers(key: string): Promise<string[]>;
}

declare global {
  // eslint-disable-next-line no-var
  var __unifiedRedisClient: UnifiedRedisClient | undefined;
}

class UpstashAdapter implements UnifiedRedisClient {
  private client: UpstashRedis;

  constructor(url: string, token: string) {
    this.client = new UpstashRedis({ url, token });
  }

  async get(key: string): Promise<string | null> {
    const res = await this.client.get(key);
    if (res === null || res === undefined) return null;
    if (typeof res === "string") return res;
    return JSON.stringify(res);
  }

  async set(key: string, value: string, mode?: string, duration?: number): Promise<unknown> {
    if (mode?.toUpperCase() === "EX" && typeof duration === "number") {
      return this.client.set(key, value, { ex: duration });
    }
    return this.client.set(key, value);
  }

  async del(...keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    return this.client.del(...keys);
  }

  async sadd(key: string, member: string): Promise<number> {
    return this.client.sadd(key, member);
  }

  async srem(key: string, member: string): Promise<number> {
    return this.client.srem(key, member);
  }

  async smembers(key: string): Promise<string[]> {
    const members = await this.client.smembers(key);
    return members.map((m) => (typeof m === "string" ? m : String(m)));
  }
}

class IoRedisAdapter implements UnifiedRedisClient {
  private client: Redis;

  constructor(url: string) {
    this.client = new Redis(url, {
      maxRetriesPerRequest: 1,
      connectTimeout: 500,
      enableOfflineQueue: false,
      enableReadyCheck: false,
      retryStrategy(times) {
        if (times > 2) return null;
        return 100;
      },
      lazyConnect: true,
    });

    this.client.on("error", (err) => {
      console.warn("[BFF Redis] Connection notice:", err.message);
    });
  }

  async get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  async set(key: string, value: string, mode?: string, duration?: number): Promise<unknown> {
    if (mode?.toUpperCase() === "EX" && typeof duration === "number") {
      return this.client.set(key, value, "EX", duration);
    }
    return this.client.set(key, value);
  }

  async del(...keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    return this.client.del(...keys);
  }

  async sadd(key: string, member: string): Promise<number> {
    return this.client.sadd(key, member);
  }

  async srem(key: string, member: string): Promise<number> {
    return this.client.srem(key, member);
  }

  async smembers(key: string): Promise<string[]> {
    return this.client.smembers(key);
  }
}

export function getRedisClient(): UnifiedRedisClient {
  if (global.__unifiedRedisClient) {
    return global.__unifiedRedisClient;
  }

  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL;
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN;

  let client: UnifiedRedisClient;

  if (upstashUrl && upstashToken) {
    client = new UpstashAdapter(upstashUrl, upstashToken);
  } else {
    const redisUrl = process.env.REDIS_URL || "redis://127.0.0.1:6379/0";
    client = new IoRedisAdapter(redisUrl);
  }

  global.__unifiedRedisClient = client;
  return client;
}

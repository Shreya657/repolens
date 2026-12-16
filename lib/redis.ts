import Redis from "ioredis";

const redisUrl = process.env.REDIS_URL || "redis://localhost:6379";

// BullMQ requires maxRetriesPerRequest: null
export function createRedisConnection() {
  return new Redis(redisUrl, {
    maxRetriesPerRequest: null,
  });
}

// shared client for publishing progress updates
export const redisPub = new Redis(redisUrl);


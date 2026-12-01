import "server-only";

import { createClient } from "redis";
import type { BetterAuthRateLimitStorage } from "better-auth";

const globalForRedis = globalThis as typeof globalThis & {
  rateLimitRedis?: ReturnType<typeof createClient>;
  rateLimitRedisConnection?: Promise<unknown>;
};

const client = globalForRedis.rateLimitRedis ?? createClient({
  url: process.env.REDIS_URL,
  socket: { reconnectStrategy: (retries) => Math.min(retries * 100, 3000) },
});

client.on("error", (error) => console.error("Rate-limit Redis connection error", error));
globalForRedis.rateLimitRedis = client;

async function connect() {
  if (!client.isOpen) {
    globalForRedis.rateLimitRedisConnection ??= client.connect().then(() => undefined).catch((error: unknown) => {
        globalForRedis.rateLimitRedisConnection = undefined;
        throw error;
      });
    await globalForRedis.rateLimitRedisConnection;
  }
}

const consumeScript = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then
  redis.call("EXPIRE", KEYS[1], ARGV[1])
end
local ttl = redis.call("TTL", KEYS[1])
return {count, ttl}
`;

export const redisRateLimitStorage: BetterAuthRateLimitStorage = {
  async consume(key, rule) {
    await connect();
    const result = await client.eval(consumeScript, {
      keys: [key],
      arguments: [String(rule.window)],
    });
    if (!Array.isArray(result) || result.length !== 2 ||
        typeof result[0] !== "number" || typeof result[1] !== "number") {
      throw new Error("Redis returned an invalid rate-limit result.");
    }
    return {
      allowed: result[0] <= rule.max,
      retryAfter: result[0] <= rule.max ? null : Math.max(result[1], 1),
    };
  },
};

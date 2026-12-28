// Runs only when REDIS_URL is set (CI starts a Redis 6 service for it).
import Redis from 'ioredis';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {RedisCoordinator} from '../src/store/redis';

const url = process.env.REDIS_URL;

describe.skipIf(!url)('RedisCoordinator against a real Redis', () => {
  let redis: Redis;
  let c: RedisCoordinator;
  const prefix = `test:${Date.now()}:`;

  beforeAll(() => {
    redis = new Redis(url!);
    c = new RedisCoordinator(redis);
  });
  afterAll(async () => {
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(...keys);
    await redis.quit();
  });

  it('lock: second acquire fails, foreign token cannot release, owner can', async () => {
    const key = `${prefix}lock`;
    const token = await c.acquire(key, 30);
    expect(token).toBeTruthy();
    expect(await c.acquire(key, 30)).toBeNull();
    await c.release(key, 'not-the-owner');
    expect(await redis.exists(key)).toBe(1);
    await c.release(key, token!);
    expect(await redis.exists(key)).toBe(0);
  });

  it('lock expires after its TTL', async () => {
    const key = `${prefix}ttl`;
    await c.acquire(key, 30);
    const ttl = await redis.ttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(30);
  });

  it('rate counter increments and sets the window expiry once', async () => {
    const key = `${prefix}rl`;
    expect(await c.hit(key, 60)).toBe(1);
    expect(await c.hit(key, 60)).toBe(2);
    expect(await c.hit(key, 60)).toBe(3);
    const ttl = await redis.ttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);
  });
});

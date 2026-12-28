import {randomUUID} from 'node:crypto';
import type Redis from 'ioredis';
import type {Coordinator} from './types';

// Delete the lock only if we still own it, so an expired-and-retaken lock is not removed by the old holder.
const RELEASE = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`;
// INCR then set the window expiry on the first hit. Works on Redis 6 (no EXPIRE NX).
const HIT = `local n = redis.call('INCR', KEYS[1]) if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end return n`;

export class RedisCoordinator implements Coordinator {
  constructor(private redis: Redis) {}

  async acquire(key: string, ttlSeconds: number) {
    const token = randomUUID();
    return (await this.redis.set(key, token, 'EX', ttlSeconds, 'NX')) === 'OK' ? token : null;
  }

  async release(key: string, token: string) {
    await this.redis.eval(RELEASE, 1, key, token);
  }

  async hit(key: string, windowSeconds: number) {
    return Number(await this.redis.eval(HIT, 1, key, windowSeconds));
  }
}

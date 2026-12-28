import type Redis from 'ioredis';
import type {Coordinator} from './types';

export class RedisCoordinator implements Coordinator {
  constructor(private redis: Redis) {}

  async acquire(key: string, ttlSeconds: number) {
    return (await this.redis.set(key, '1', 'EX', ttlSeconds, 'NX')) === 'OK';
  }

  async release(key: string) {
    await this.redis.del(key);
  }

  async hit(key: string, windowSeconds: number) {
    const [[, count]] = (await this.redis.multi().incr(key).expire(key, windowSeconds, 'NX').exec()) as [
      [Error | null, number],
      unknown,
    ];
    return count;
  }
}

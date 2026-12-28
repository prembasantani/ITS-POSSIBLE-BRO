---
id: backend-redis
track: backend
module: Data Stores
order: 11
title: Redis in Production
summary: Choosing data structures, persistence, eviction, Sentinel vs Cluster, distributed locks and their limits, Lua, hot and big keys.
---

## Why it matters

Almost every system design answer includes "put Redis in front". Senior interviews then probe the follow-ups: what happens to your cache and locks on failover, why one key is taking 90% of CPU, why memory hit `maxmemory` and writes started failing, whether Redlock is safe. You have used Redis for caching and sessions; this lesson covers how it behaves under load and failure.

## Core concepts

**Execution model.** Redis executes commands on one main thread (I/O threads since 6.0 only help with socket reads and writes). Every command is atomic, and one slow command (`KEYS *`, `HGETALL` on a 1 M-field hash, `SMEMBERS` on a huge set, a long Lua script) blocks every client. Check `SLOWLOG GET` and latency with `redis-cli --latency`.

**Data structures and when to use them.**
- **String**: cache values, counters (`INCR`), flags, simple locks (`SET key val NX PX 30000`).
- **Hash**: an object with fields (user profile, cart); update one field without rewriting the blob. Small hashes use a compact listpack encoding.
- **List**: queues (`LPUSH` + `BRPOP`), recent-N items with `LTRIM`. No acknowledgement, so a crash after pop loses the job; use `LMOVE` to a processing list, or Streams.
- **Set**: unique members, tags, "who liked this", set operations.
- **Sorted set (ZSET)**: leaderboards, priority queues, sliding-window rate limits (score = timestamp), delayed jobs. O(log N) inserts.
- **Stream**: append-only log with consumer groups, acks (`XACK`) and pending entry lists. A small Kafka for moderate volume.
- **HyperLogLog**: approximate unique counts in 12 KB (about 0.81% error).
- **Bitmap / bitfield**: daily active flags per user id. **Geo**: nearby drivers (built on ZSET).

**Persistence.**
- **RDB**: periodic snapshot via `fork()`. Compact and fast to restart, but you lose writes since the last snapshot. Fork with a large dataset needs copy-on-write memory; heavy write load during the snapshot can nearly double memory.
- **AOF**: logs every write. `appendfsync everysec` (default) loses at most about one second. AOF rewrite compacts the log in the background. Since 7.0, multi-part AOF.
- Common production choice: AOF everysec plus RDB for backups. A pure cache can run without persistence.

**Eviction.** When `maxmemory` is reached, `maxmemory-policy` decides: `noeviction` (writes fail with OOM errors, the right default for queues and locks), `allkeys-lru` / `allkeys-lfu` (caches), `volatile-*` (only keys with a TTL), `allkeys-random`. LRU and LFU are approximations that sample keys (`maxmemory-samples`). Expired keys are removed lazily on access plus by an active background cycle, so memory can lag behind TTLs.

**Replication.** Asynchronous primary-replica replication. A write acknowledged by the primary can be lost if the primary dies before replicating. `WAIT numreplicas timeout` lets a client wait for replication but does not make Redis strongly consistent.

**Sentinel vs Cluster.**
- **Sentinel**: monitors one primary with replicas, runs a quorum-based failover, and tells clients the new primary. All data must fit on one node. Use it for high availability at modest size.
- **Cluster**: shards keys over 16,384 hash slots (`CRC16(key) mod 16384`) across several primaries, each with replicas, with failover built in. Multi-key commands and Lua scripts need all keys in one slot; use **hash tags** `{user:42}:cart` and `{user:42}:profile` to colocate. Clients must handle `MOVED` and `ASK` redirects.

**Distributed locks and their limits.** A single-instance lock is `SET lock:res <token> NX PX 30000` and a release that deletes only if the token matches (via Lua). Limits:
- If the holder pauses (GC, slow I/O) past the TTL, the lock expires and a second holder enters. Neither knows.
- With async replication, a failover can promote a replica that never saw the lock.
- **Redlock** (majority of N independent masters) narrows the failover gap but still depends on bounded clock drift and pauses; Martin Kleppmann's critique is the usual reference.
- For correctness (money, inventory), use a **fencing token**: a monotonically increasing number issued with the lock that the storage layer checks, or rely on the database's own constraints. Treat Redis locks as an efficiency tool that avoids duplicate work.

**Lua and functions.** `EVAL` runs a script atomically on the server, avoiding read-modify-write races and round trips. Keep scripts short, since they block the server. Since 7.0, `FUNCTION LOAD` stores named functions that survive restarts and replicate.

**Hot keys.** One key gets a large share of traffic (a viral product, a global config). In Cluster it overloads one shard. Fixes: a local in-process cache with a short TTL, replicating the key under N suffixes (`product:1:{0..9}`) and reading a random one, or reading from replicas. Find them with `redis-cli --hotkeys` (needs an LFU policy) or client-side metrics.

**Big keys.** A multi-MB string or a collection with millions of members. They cause latency spikes on read, slow migrations, uneven memory across shards, and long blocking deletes. Find them with `redis-cli --bigkeys` or `--memkeys`; delete with `UNLINK` (background free); split into buckets.

## Worked example

Scenario: a flash sale. Product reads hammer Redis, the cache stampedes when a key expires, and the "reserve stock" step must never oversell.

Cache-aside with stampede protection (a short lock plus jittered TTL), using ioredis:

```ts
import Redis from 'ioredis';
import {randomUUID} from 'node:crypto';

const redis = new Redis(process.env.REDIS_URL!);

const RELEASE = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0`;

export async function getProduct(id: string): Promise<unknown> {
  const key = `product:${id}`;
  for (let i = 0; i < 50; i++) {
    const cached = await redis.get(key);
    if (cached) return JSON.parse(cached);

    const lockKey = `lock:${key}`;
    const token = randomUUID();
    const got = await redis.set(lockKey, token, 'PX', 5000, 'NX');
    if (got === 'OK') {
      try {
        const fresh = await loadProductFromDb(id);
        const ttl = 300 + Math.floor(Math.random() * 60); // jitter avoids mass expiry
        await redis.set(key, JSON.stringify(fresh), 'EX', ttl);
        return fresh;
      } finally {
        await redis.eval(RELEASE, 1, lockKey, token);
      }
    }
    await new Promise(r => setTimeout(r, 50)); // someone else is loading
  }
  return loadProductFromDb(id); // give up waiting, fall back to the DB
}

declare function loadProductFromDb(id: string): Promise<unknown>;
```

Atomic stock reservation in Lua: check and decrement in one step, and record the order id so retries are idempotent. Both keys share a hash tag, so this works in Cluster.

```ts
const RESERVE = `
if redis.call('SISMEMBER', KEYS[2], ARGV[1]) == 1 then return 1 end
local left = tonumber(redis.call('GET', KEYS[1]) or '0')
if left < tonumber(ARGV[2]) then return 0 end
redis.call('DECRBY', KEYS[1], ARGV[2])
redis.call('SADD', KEYS[2], ARGV[1])
return 1`;

export async function reserve(sku: string, orderId: string, qty: number): Promise<boolean> {
  const res = await redis.eval(RESERVE, 2, `{sku:${sku}}:stock`, `{sku:${sku}}:orders`, orderId, qty);
  return res === 1;
}
```

Redis is the fast gate here. The database order row, with a unique constraint on `orderId`, stays the source of truth, and a reconciliation job fixes drift after a failover.

Operational checks:

```bash
redis-cli INFO memory | grep -E 'used_memory_human|maxmemory_human|mem_fragmentation_ratio'
redis-cli CONFIG GET maxmemory-policy
redis-cli --bigkeys
redis-cli SLOWLOG GET 10
```

## Trade-offs

- **Redis vs in-process cache**: Redis is shared and consistent across pods, but costs a network hop. A local LRU is fastest but each pod has its own stale copy. Hot keys often need both.
- **Persistence**: none is fastest; AOF everysec is a good balance; `appendfsync always` is safe but slow.
- **Sentinel vs Cluster**: Sentinel is simpler with full multi-key support; Cluster scales memory and writes but restricts multi-key operations to one slot.
- **Redis locks vs DB locks**: Redis is fast and avoids DB load, but is not safe for correctness under failover or pauses. DB row locks or unique constraints are slower but correct.
- **Streams vs Kafka**: Streams are easy if Redis is already there, but are memory-bound and have weaker durability.

## Common mistakes

- Running `KEYS *` in production instead of `SCAN`.
- No TTL on cache keys, so memory fills and `noeviction` starts rejecting writes.
- Using `allkeys-lru` on an instance that also holds queues or locks, which then get evicted.
- Releasing a lock with plain `DEL`, which can delete another client's lock after yours expired.
- Treating Redis as the only copy of important data with async replication.
- Multi-key operations across slots in Cluster (`CROSSSLOT` errors).
- Storing a 5 MB JSON blob and fetching it on every request.

## Practice

1. Hands-on: run `redis:7` in Docker with `--maxmemory 50mb --maxmemory-policy allkeys-lru`, fill it with a script, and watch `evicted_keys` in `INFO stats`. Repeat with `noeviction` and observe the error.
2. Implement a sliding-window rate limiter (100 requests per minute per user) with a sorted set and `MULTI`, then as a Lua script. Explain why the Lua version is safer.
3. Simulate a stampede: 200 concurrent requests for an expired key with and without the lock in the example. Count DB calls.
4. Write down a timeline where a Redis lock lets two workers charge the same payment, and fix it with a fencing token checked in Postgres.
5. Design keys for a shopping cart in Redis Cluster so that "add item and update total" is atomic.

## Interview talking points

- "Redis is single-threaded for commands, so one O(N) command on a big key hurts every client."
- "I pick the structure from the access pattern: ZSET for rankings and windows, Streams when I need acks, HyperLogLog for approximate uniques."
- "Cache keys get a TTL with jitter, and I protect hot keys from stampedes with a short lock or request coalescing."
- "Caches use allkeys-lfu or lru; instances holding queues or locks use noeviction."
- "Redis replication is async, so a Redis lock is an efficiency guard. Correctness comes from fencing tokens or DB constraints."
- "In Cluster I use hash tags to keep related keys in one slot for Lua and MULTI."
- "For hot keys I add a local cache or spread copies; for big keys I split and delete with UNLINK."

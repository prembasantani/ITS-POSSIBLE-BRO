---
id: sd-caching
track: system-design
module: Quick revision
order: 3
title: Caching
summary: Redis cache patterns, invalidation strategies, stampede protection and hot keys.
---

## Why it matters

Caching is the most common answer to "how does this handle 10x reads?", and the most common source of follow-up questions: how do you invalidate, what if the cache is down, what about a celebrity key, what about the stampede when a hot key expires. You already use Redis daily. The interview gap is usually naming the failure modes and choosing a pattern deliberately rather than "put Redis in front".

## Core concepts

### Where caches live

| Layer | Example | Typical hit latency |
|---|---|---|
| Client / browser | HTTP `Cache-Control`, app memory | 0 |
| CDN | CloudFront, Akamai | 5-30 ms from edge |
| In-process | `lru-cache` in Node | microseconds |
| Distributed | Redis, Memcached | 0.2-1 ms |
| Database | Buffer pool, query cache | already counted in DB latency |

A two-level setup (small in-process LRU with 1-5 s TTL in front of Redis) removes most load from hot keys, at the price of a few seconds of extra staleness per instance.

### Patterns

- **Cache-aside (lazy loading)**: app reads cache; on miss reads DB and fills cache. The app owns the logic. Most common, and the default to propose.
- **Read-through**: the cache library loads on miss. Same behaviour, cleaner code.
- **Write-through**: writes go to cache and DB synchronously. Cache is always warm for written keys; write latency increases; caches data nobody reads.
- **Write-behind (write-back)**: write to cache, flush to DB asynchronously. Very fast writes; risk of losing data if the cache dies before flush. Use only for data you can lose or rebuild (counters, view counts).
- **Refresh-ahead**: refresh popular keys before they expire. Good for a known hot set (home page config, top products).

### Invalidation

The safe default with cache-aside: **update the DB, then delete the cache key**. Do not set the new value from the writer.

Why delete and not set? Two writers race: A writes DB=1, B writes DB=2, B sets cache=2, A sets cache=1. Cache now holds 1 forever (until TTL). With delete, the next reader loads the current DB value.

A race still exists with delete: a reader misses, reads old value v1 from DB, a writer updates DB to v2 and deletes the key, then the reader writes v1 into cache. Mitigations, in order of cost:

1. **Always set a TTL**, so any staleness is bounded (e.g. 5 minutes).
2. **Delayed double delete**: delete, then delete again after ~1 s (covers most replica lag and in-flight reads).
3. **Versioned values**: store `{version, data}` and only overwrite if the version is newer (Lua compare-and-set).
4. **CDC-driven invalidation**: consume the DB change stream (Debezium on Postgres WAL, Mongo change streams) and delete keys from there. Handles writes from any service, including ones that forgot to invalidate.

Read replicas add another trap: if the miss path reads a lagging replica, you cache stale data right after the delete. Read the primary on cache miss for data where this matters.

### Eviction

Redis `maxmemory-policy`: `allkeys-lru` or `allkeys-lfu` for pure caches. `volatile-*` policies only evict keys with TTLs. `noeviction` returns errors on writes when full; correct for Redis used as a queue or lock store, wrong for a cache. Do not mix critical data and cache in the same Redis instance with an eviction policy.

### Stampede (thundering herd)

A hot key expires; 5,000 concurrent requests miss at once and all hit the DB. Fixes:

- **Single-flight / request coalescing**: within one process, concurrent misses for the same key share one promise.
- **Distributed lock**: `SET lock:key token NX PX 3000`; the winner loads and fills; losers wait briefly and re-read, or serve stale.
- **Stale-while-revalidate**: store a soft expiry inside the value, keep the Redis TTL longer. After the soft expiry, one caller refreshes while others get the stale value.
- **TTL jitter**: `ttl = base + random(0, 10%)` so keys written together don't expire together.
- **Probabilistic early expiration (XFetch)**: each reader recomputes early with a probability that rises near expiry.

### Hot keys

One key at 200k reads/s exceeds what a single Redis shard serves comfortably, because a key lives on exactly one shard. Fixes: in-process cache for that key, replicate the key under N suffixes (`product:42#0..#7`) and read a random one, or use Redis read replicas for that shard.

### Cache penetration

Requests for IDs that don't exist always miss and always hit the DB (often an attack or a bug). Cache the negative result with a short TTL (`"__nil__"`, 60 s), or put a Bloom filter in front.

### What if Redis is down?

Decide explicitly. For a cache, fall back to the DB with a circuit breaker and a concurrency limit, otherwise the DB drowns. Load shed lower-priority traffic. Never let a cache outage become a database outage.

## Worked example

Cache-aside for a product read, with in-process single-flight, negative caching, TTL jitter, and fail-open on Redis errors (ioredis):

```ts
import Redis from 'ioredis';

const redis = new Redis(process.env.REDIS_URL!);
const inflight = new Map<string, Promise<Product | null>>();
const NIL = '__nil__';

type Product = { id: string; name: string; priceMinor: number };

function ttlWithJitter(baseSec: number): number {
  return baseSec + Math.floor(Math.random() * baseSec * 0.1);
}

export async function getProduct(id: string): Promise<Product | null> {
  const key = `product:v1:${id}`;

  try {
    const cached = await redis.get(key);
    if (cached === NIL) return null;
    if (cached) return JSON.parse(cached) as Product;
  } catch {
    // Redis down: fall through to the DB. Pair this with a circuit breaker
    // and a concurrency limit in production.
  }

  // Coalesce concurrent misses for the same key in this process.
  const existing = inflight.get(key);
  if (existing) return existing;

  const load = (async () => {
    const product = await db.findProductById(id); // read primary
    try {
      if (product) {
        await redis.set(key, JSON.stringify(product), 'EX', ttlWithJitter(300));
      } else {
        await redis.set(key, NIL, 'EX', 60);
      }
    } catch {
      /* ignore cache write failures */
    }
    return product;
  })();

  inflight.set(key, load);
  try {
    return await load;
  } finally {
    inflight.delete(key);
  }
}

export async function updateProduct(p: Product): Promise<void> {
  await db.updateProduct(p);                 // 1. write source of truth
  await redis.del(`product:v1:${p.id}`);     // 2. invalidate, don't set
}

// Stand-in for your data layer.
declare const db: {
  findProductById(id: string): Promise<Product | null>;
  updateProduct(p: Product): Promise<void>;
};
```

Notes to say out loud:

- The `v1` in the key lets you change the value shape and deploy without a flush; old keys age out.
- Single-flight is per process. With 50 instances, a hot miss still makes up to 50 DB calls, which is usually fine. If not, add the Redis lock or stale-while-revalidate.
- If `redis.del` fails after the DB write, the TTL bounds staleness. For stricter needs, invalidate from CDC or the outbox.

**Sizing.** 10 M products, 2 KB each, hot set 10 %: 1 M x 2 KB = 2 GB. One Redis node with replica. At 50k reads/s with a 95 % hit rate, the DB sees 2.5k reads/s. If the hit rate drops to 80 %, the DB sees 10k/s, 4x more. Hit rate is the metric to alert on.

## Trade-offs

| Decision | Option A | Option B |
|---|---|---|
| Pattern | Cache-aside: simple, cache can fail independently | Write-through: always warm, slower writes, caches cold data |
| Invalidation | TTL only: simple, bounded staleness | Explicit delete or CDC: fresher, more moving parts |
| Local vs distributed | Local: fastest, per-instance staleness, memory per pod | Redis: shared, consistent across pods, network hop |
| Serialization | JSON: debuggable | MessagePack/protobuf: smaller and faster for big values |
| Redis down | Fail open to DB: available, risks DB overload | Fail closed: protects DB, user sees errors |

Consistency framing: a cache turns your system into an eventually consistent one for those reads. Say which data can tolerate that (catalog, profiles, feeds) and which cannot (balances, inventory decrement, permissions after revocation).

## Common mistakes

- Setting the cache on write instead of deleting, creating the race above.
- No TTL on cache keys, so one missed invalidation is stale forever.
- Caching balances or permissions without a strict invalidation plan.
- Ignoring stampede on hot keys during sales or launches.
- Using `KEYS *` to invalidate patterns in production. It blocks Redis. Use versioned namespaces or `SCAN`, or track keys in a set.
- Large values (1 MB+) in Redis, which block the single-threaded event loop on read.
- Assuming the cache absorbs load during a cold start after a flush or failover. Warm critical keys first.

## Practice

1. **Estimate.** A feed endpoint serves 80k req/s. Redis hit rate is 97 %. A deploy changes the key prefix, so hit rate drops to 0 for the first minute. What does the DB see, and how would you roll the change out safely?
2. **What breaks if** you use write-behind for wallet balances and the Redis primary fails over to a replica that is 200 ms behind?
3. Walk through the delete-based race step by step and explain how a versioned compare-and-set in Lua prevents it.
4. A single product page gets 300k req/s during a flash sale. Design the read path from CDN to DB.
5. **Out loud, 5 minutes.** Explain to an interviewer how you keep a Redis cache consistent with Mongo for a client-onboarding status that operations staff update from an admin panel.

## Interview talking points

- "Cache-aside with delete-on-write and a TTL as a safety net; I don't set from the writer because of the write-write race."
- "For hot keys I'd add a small in-process cache with a 2 s TTL, which takes 99 % of the load off that Redis shard."
- "To avoid stampedes: TTL jitter, single-flight, and stale-while-revalidate for the top keys."
- "If Redis is down we fail open to the DB behind a circuit breaker with a concurrency cap, so a cache outage doesn't become a DB outage."
- "Cache hit ratio is the metric I'd alert on, because a 97 to 80 % drop means misses go from 3 % to 20 %, nearly 7x the DB load."
- "For writes from multiple services, I'd invalidate from the change stream rather than trusting each writer."

---
id: sd-c-redis-caching
track: system-design
module: Caching
order: 502
kind: concept
title: Redis Caching in Practice
summary: How Redis works inside, and how to build a cache on it that survives stampedes, hot keys, failover and stale data.
prereqs: sd-c-caching-fundamentals
ddia:
supersedes: sd-caching
version: 1
---

## What you'll learn

You already use `redis.get` and `redis.set`. This lesson explains Redis from first principles and builds a cache that holds up when traffic spikes, keys go hot, or a node dies.

By the end you should be able to:

- Explain why a single-threaded, in-memory server answers in microseconds, and which commands break that promise.
- Pick a data structure and predict its memory cost, including the compact encodings Redis uses for small objects.
- Choose `maxmemory` and an eviction policy for a pure cache versus a mixed workload, and say what `volatile-ttl` actually evicts.
- Describe what RDB and AOF do, what survives a restart, and how much data a failover can lose.
- Compare Sentinel and Cluster, including how 16384 hash slots map keys to shards.
- Build cache-aside from a naive version up to one with a single-flight lock, stale-while-revalidate and jittered TTLs.
- Pick an invalidation strategy (delete-on-write, versioned keys, change-data-capture) and quantify the staleness each allows.
- Detect and fix hot keys, big keys, cache penetration and cache avalanche.
- Size a cluster for 10 million 1 KB values and estimate what it costs compared with scaling the database.

**Prerequisites:** the caching fundamentals lesson (`sd-c-caching-fundamentals`): hit ratio, cache layers, and read skew.

**Time:** about 27 minutes to read, plus 30 minutes for the optional laptop lab.

## The problem in plain words

Think of a busy Swiggy cloud kitchen at 8 pm. The head chef (your database) can cook anything, but each dish takes time. The counter keeps a shelf of items people order again and again: biryani, cold drinks, gulab jamun. The counter checks the shelf first. If the item is there, the customer gets it in seconds. If not, the order goes to the chef, and the counter puts an extra portion on the shelf.

That shelf is your cache. It is small, fast, and useful only because a few items account for most orders. Each thing that goes wrong in that kitchen maps to a Redis problem:

- The shelf fills up. Someone has to decide what to throw away. That is **eviction**.
- The chef changes the biryani recipe, but the shelf still holds the old portions. Customers get the old dish until someone clears the shelf. That is **invalidation** and **staleness**.
- The last biryani portion is taken at 8:00 pm sharp and 300 customers ask for biryani in the same minute. Every one of them walks to the chef. The chef collapses. That is a **cache stampede**.
- One item, say a festival special, gets 80% of all orders. The one counter person handling that item is overwhelmed while others stand idle. That is a **hot key**.
- People keep ordering dishes that are not on the menu. The counter checks the shelf, finds nothing, and asks the chef every time, only to hear "we don't make that". That is **cache penetration**.
- The shelf was restocked for everyone at 7 pm with a one-hour shelf life, so everything expires at 8 pm together. That is a **cache avalanche**.
- The counter person goes home sick and a new one starts with an empty shelf. That is a **cold cache after failover**.

Redis is a very fast counter person. It is fast because it keeps everything in memory and does one thing at a time without ever pausing to coordinate with a colleague. That same design is why one slow request blocks everyone behind it, and why one popular item can overload one machine.

## Build it from scratch

Start with a product page for an e-commerce app. MongoDB is the source of truth. A product read takes about 5 ms on a healthy primary and the page gets 2,000 requests per second.

**Version 0: no cache.** Every request hits Mongo. During a sale traffic goes to 20,000 rps, the primary's CPU pins at 100%, and latency climbs from 5 ms to 400 ms.

**Version 1: naive cache-aside.** Read Redis first. On a miss, read Mongo and write the value back with `SET key value`. No TTL.

What breaks: data never expires. A changed price stays wrong forever, and memory grows until Redis hits `maxmemory` and, with the default `noeviction` policy, rejects writes.

**Version 2: add a TTL.** `SET key value EX 600`. Now any wrong value fixes itself within 10 minutes and unused keys disappear.

What breaks: 10 minutes of a wrong price is too long for checkout. You need the cache to change when the data changes.

**Version 3: delete on write.** After updating Mongo, the writer runs `DEL product:42`. The next reader misses and loads the fresh value.

Why delete instead of writing the new value? Two writers race: A sets 100 in Mongo, B sets 120, B writes 120 to the cache, then A writes 100. The cache now disagrees with the database until the TTL. Deleting is order-independent, so that race disappears.

What breaks: a smaller race remains. A reader misses, reads the old price from Mongo, pauses (GC, slow network), the writer updates Mongo and deletes the key, and then the reader writes the old price into the cache. The window is one miss-path read, a few milliseconds: rare, but real at millions of reads per day. The TTL bounds the damage.

**Version 4: survive the hot key expiring.** A homepage key gets 5,000 rps. Its rebuild query takes 50 ms. When it expires, every request in that 50 ms window misses: 5,000 × 0.05 = 250 identical queries arrive at Mongo at once. Under load the query slows to 200 ms, so the window widens and 1,000 queries pile up. This is the stampede.

The fix comes in layers:

1. **In-process single-flight.** Inside one Node process, concurrent misses for the same key share one promise. With 20 pods, at most 20 queries reach Mongo.
2. **A distributed lock.** `SET lock:key token NX PX 3000`. Only the winner rebuilds; the others wait briefly and re-read, so one query reaches Mongo.
3. **Stale-while-revalidate.** Store a soft expiry inside the value and a longer hard TTL on the key. After the soft expiry, readers still get the old value immediately while one of them refreshes in the background. Users never wait on the rebuild.

**Version 5: spread out expiry.** You warmed 1 million product keys at deploy time, all with `EX 600`. Ten minutes later they all expire together and Mongo takes the full load. Add jitter: TTL = 600 s ± 10%, so expiries spread over two minutes.

**Version 6: handle what does not exist.** A scraper requests random product ids. Every one misses Redis and Mongo. Cache the absence: store a small `null` marker with a short TTL such as 60 s. For very large id spaces, put a Bloom filter in front so impossible ids never reach either store.

**Version 7: protect against one key being too popular.** A flash-sale product gets 200,000 rps. Redis Cluster puts each key on exactly one shard, and one shard handles roughly 100,000 simple operations per second on a typical cloud instance. Add a tiny in-process cache (L1) with a 1 s TTL in each pod. With 50 pods, Redis sees about 50 reads per second for that key instead of 200,000.

The final shape:

```text
request
  |
  v
L1 in-process LRU (1 s) --hit--> response
  | miss
  v
Redis (soft 10 min, hard 11 min) --hit--> response
  | miss                  | soft-expired: serve,
  v                       | refresh in background
single-flight + lock
  |
  v
MongoDB (source of truth)
  |
  +--> change stream worker --> UNLINK keys
```

Each layer exists because a specific failure forced it. In an interview, tell it in this order: naive version, what breaks, fix.

## Under the hood

**Why one thread is fast.** Redis executes commands on one main thread. It uses an event loop (epoll on Linux) to watch thousands of sockets, reads whatever commands have arrived, runs each one to completion, and writes the replies. A `GET` on an in-memory hash table takes well under a microsecond of CPU. The real cost is the network round trip, typically 0.2 to 0.5 ms inside one availability zone. One thread means no locks, no context switches, and every command is atomic. Since Redis 6, optional I/O threads can parse and write socket buffers in parallel, but command execution stays single-threaded. Background threads handle freeing memory for `UNLINK`, fsync for the append-only file, and closing files.

The cost of this design: one slow command blocks everyone. `KEYS *` on 10 million keys, `HGETALL` on a hash with 2 million fields, or `DEL` on a huge set can stall the loop for hundreds of milliseconds. Use `SCAN`, `HSCAN` and `UNLINK` instead, and watch `SLOWLOG GET`.

**Data structures and encodings.** Every key lives in one big hash table that maps a key to an object. The object records its type and its encoding, and you can see the encoding with `OBJECT ENCODING key`.

- Strings: integers are stored as `int`, short strings (44 bytes or less) as `embstr` in a single allocation, longer ones as `raw`.
- Hashes, sorted sets and small sets use a `listpack` (a compact byte array) while they are small, by default up to 128 entries with values up to 64 bytes. Past that they convert to a real hash table, or a skiplist plus hash table for sorted sets. The compact form can use several times less memory, at the cost of O(n) scans that are cheap at n ≤ 128.
- Sets of small integers use `intset`.
- Lists are a `quicklist`: a linked list of listpacks.

The practical lesson: per-key overhead is real, roughly 50 to 100 bytes per key for the dictionary entry, object header, key string and expiry entry. Ten million tiny keys cost more in overhead than in payload. Grouping related small values into one hash (for example `user:42` with fields) keeps them in listpack form and saves memory.

**Expiry.** Redis removes expired keys in two ways. Lazily, when a client touches an expired key. Actively, a background cycle runs about ten times per second, samples keys with TTLs and deletes expired ones. Untouched expired keys can linger, which matters for sizing.

**Eviction.** When used memory reaches `maxmemory`, Redis applies `maxmemory-policy` before each write:

- `noeviction` (the default): writes fail with an OOM error. Right for queues and locks, wrong for a cache.
- `allkeys-lru`: evict the least recently used key among all keys. The usual choice for a pure cache.
- `allkeys-lfu`: evict the least frequently used. Better when a stable popular set should survive a burst of one-time reads such as a crawler.
- `volatile-lru`, `volatile-lfu`, `volatile-random`: same, but only among keys that have a TTL.
- `volatile-ttl`: evict the keys with the shortest remaining TTL first.
- `allkeys-random`, and in Redis 8 `allkeys-lrm` and `volatile-lrm` (least recently modified).

The LRU is approximate. Redis samples `maxmemory-samples` keys (default 5) and evicts the best candidate from a small pool. LFU uses an 8-bit logarithmic counter that decays over time. A trap: with a `volatile-*` policy and no keys carrying a TTL, nothing is evictable and writes fail exactly like `noeviction`.

**Persistence.** RDB writes a point-in-time snapshot. Redis forks; the child writes the file while the parent keeps serving, and copy-on-write means pages the parent modifies get duplicated. A write-heavy instance can need close to double its memory during a snapshot. AOF logs every write command; with `appendfsync everysec` you lose about one second of writes on a crash. On restart Redis loads the AOF if enabled, else the RDB. Loading takes time proportional to data size, and the node is not serving during that time. For a pure cache, many teams run with RDB only or no persistence and accept a cold start. One trap: a primary with persistence off that auto-restarts quickly comes back empty, and its replicas resync to empty too.

**Replication.** Replicas connect, receive a full RDB snapshot, then stream every write. Replication is asynchronous: the primary acknowledges the client before replicas have the write. A replica that briefly disconnects resumes from a backlog buffer; if it has fallen too far behind, it needs a full resync.

**Sentinel versus Cluster.** Sentinel runs three or more monitor processes. When a quorum agrees the primary is down, they promote a replica and tell clients the new address. There is one primary, so all data must fit on one machine. Cluster shards data: the key space is split into 16384 hash slots, slot = CRC16(key) mod 16384, and each primary owns a range of slots. Clients cache the slot map and follow `MOVED` redirects when slots move. Multi-key commands work only if all keys share a slot, which you force with hash tags: `{user:42}:cart` and `{user:42}:profile` hash only the part in braces. Each primary has replicas, and the cluster promotes one when the primary has been unreachable for `cluster-node-timeout`.

## In your stack

The code below is a product cache for a Node/TypeScript service with MongoDB as the source of truth and ioredis as the client. It combines cache-aside, negative caching, TTL jitter, stale-while-revalidate, in-process single-flight and a distributed lock released with a Lua compare-and-delete.

```ts
import Redis, { type Result } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';
import { Counter } from 'prom-client';

type Product = { id: string; name: string; priceInPaise: number };
type Envelope = { v: Product | null; softExp: number };

const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
  enableAutoPipelining: true,
  maxRetriesPerRequest: 2,
});

// Delete the lock only if we still own it.
redis.defineCommand('releaseLock', {
  numberOfKeys: 1,
  lua: `if redis.call('GET', KEYS[1]) == ARGV[1] then
          return redis.call('DEL', KEYS[1])
        end
        return 0`,
});

declare module 'ioredis' {
  interface RedisCommander<Context> {
    releaseLock(key: string, token: string): Result<number, Context>;
  }
}

const mongo = new MongoClient(process.env.MONGO_URL ?? 'mongodb://localhost:27017');
const products = mongo.db('shop').collection('products');

const lookups = new Counter({
  name: 'cache_lookups_total',
  help: 'Cache lookups by prefix and result',
  labelNames: ['prefix', 'result'] as const,
});

const SOFT_TTL_S = 600;
const GRACE_S = 60;
const NULL_TTL_S = 60;
const key = (id: string) => `product:v1:${id}`;
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const jitter = (s: number, pct = 0.1) =>
  Math.round(s * (1 - pct + Math.random() * 2 * pct));

const inflight = new Map<string, Promise<unknown>>();
function singleFlight<T>(k: string, fn: () => Promise<T>): Promise<T> {
  const running = inflight.get(k) as Promise<T> | undefined;
  if (running) return running;
  const p = fn().finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}

async function readMongo(id: string): Promise<Product | null> {
  if (!ObjectId.isValid(id)) return null;
  const d = await products.findOne({ _id: new ObjectId(id) });
  return d ? { id, name: d.name, priceInPaise: d.priceInPaise } : null;
}

async function fill(id: string): Promise<Product | null> {
  const v = await readMongo(id);
  const soft = v ? jitter(SOFT_TTL_S) : NULL_TTL_S;
  const env: Envelope = { v, softExp: Date.now() + soft * 1000 };
  await redis.set(key(id), JSON.stringify(env), 'EX', soft + GRACE_S);
  return v;
}

// Run fn only if we win the lock; undefined means someone else is loading.
async function withLock<T>(k: string, fn: () => Promise<T>) {
  const lockKey = `lock:${k}`;
  const token = randomUUID();
  if ((await redis.set(lockKey, token, 'PX', 3000, 'NX')) !== 'OK') return undefined;
  try {
    return await fn();
  } finally {
    await redis.releaseLock(lockKey, token);
  }
}

export async function getProduct(id: string): Promise<Product | null> {
  const raw = await redis.get(key(id));
  if (raw) {
    lookups.inc({ prefix: 'product', result: 'hit' });
    const env = JSON.parse(raw) as Envelope;
    if (Date.now() > env.softExp) {
      // stale-while-revalidate: answer now, refresh once in the background
      void singleFlight(`r:${id}`, () => withLock(key(id), () => fill(id))).catch(() => {});
    }
    return env.v;
  }
  lookups.inc({ prefix: 'product', result: 'miss' });
  return singleFlight(id, async () => {
    const loaded = await withLock(key(id), () => fill(id));
    if (loaded !== undefined) return loaded;
    for (let i = 0; i < 5; i++) {         // another pod is loading
      await sleep(40);
      const again = await redis.get(key(id));
      if (again) return (JSON.parse(again) as Envelope).v;
    }
    return readMongo(id);                  // bounded fallback
  });
}

export async function updatePrice(id: string, priceInPaise: number) {
  await products.updateOne({ _id: new ObjectId(id) }, { $set: { priceInPaise } });
  await redis.unlink(key(id));             // delete, never set
}
```

- The lock token is random and released with Lua, so a slow holder whose lock already expired cannot delete a lock another pod now owns. `GET` then `DEL` as two commands would have exactly that race.
- The lock lives 3 s, longer than a normal rebuild. If the holder crashes, the lock frees itself.
- `UNLINK` frees memory on a background thread; `DEL` on a large value blocks the event loop.

**Invalidation from the change stream.** Writes from other services, scripts or a Mongo shell skip `updatePrice`. A worker on the change stream catches them all:

```ts
async function invalidationWorker() {
  const stream = products.watch(
    [{ $match: { operationType: { $in: ['update', 'replace', 'delete'] } } }],
  );
  for await (const change of stream) {
    if ('documentKey' in change) {
      await redis.unlink(key(String(change.documentKey._id)));
    }
    // persist change._id as a resume token so restarts do not miss events
  }
}
```

**Batch reads with pipelining.** A cart page needs 30 products. Thirty sequential `GET`s cost 30 round trips, around 9 ms at 0.3 ms each. A pipeline sends them in one write:

```ts
const pipe = redis.pipeline();
ids.forEach(id => pipe.get(key(id)));
const replies = (await pipe.exec()) ?? [];
const values = replies.map(([err, v]) => (err ? null : (v as string | null)));
```

With `enableAutoPipelining: true`, concurrent commands issued in the same event-loop tick are batched for you, and in cluster mode ioredis groups them per node. `MGET` across many keys fails in Cluster with `CROSSSLOT` unless the keys share a hash tag.

**Client-side caching.** Redis 6 added server-assisted invalidation: a client runs `CLIENT TRACKING ON`, and Redis sends an invalidation message when a key that client read changes. With RESP3 the message arrives on the same connection. ioredis speaks RESP2, so you use the redirect mode: one connection subscribes to `__redis__:invalidate` and the data connection runs `CLIENT TRACKING ON REDIRECT <id>`. This turns the L1 cache from "stale for up to 1 s" into "invalidated within a round trip", at the cost of memory on the server to track keys.

**Config for a pure cache node:**

```text
maxmemory 24gb
maxmemory-policy allkeys-lfu
lazyfree-lazy-eviction yes
save ""
appendonly no
```

**Metrics.** `INFO stats` gives `keyspace_hits` and `keyspace_misses` for the whole server; the per-prefix counter above tells you which cache is weak. Also track `evicted_keys`, `used_memory` against `maxmemory`, `mem_fragmentation_ratio`, `connected_clients`, and the p99 latency of Redis calls from the app side.

## Hands-on lab

### Phone thought-lab

Work these in your notes app; this is the arithmetic you will do aloud in interviews.

1. **Sizing.** You cache 10 million product records at 1 KB each. Raw payload is 10 GB. Add about 80 bytes of per-key overhead (0.8 GB), then multiply by a fragmentation ratio of 1.2: roughly 13 GB. Leave headroom for expired-but-not-yet-removed keys and for copy-on-write if you snapshot. A 16 GB `maxmemory` on a 26 GB machine is reasonable. Now double it for one replica per shard. What changes if values are compressed to 400 bytes?
2. **Hit ratio to database load.** At 50,000 rps and a 95% hit ratio, Mongo sees 2,500 rps. At 99%, it sees 500 rps: five times less. What hit ratio do you need if Mongo can handle 1,500 rps?
3. **Stampede window.** A key with 3,000 rps has an 80 ms rebuild. How many requests miss during one rebuild without protection? With single-flight across 12 pods?
4. **Bandwidth.** A hot key with a 2 KB value at 100,000 rps sends 200 MB/s, about 1.6 Gbit/s, from one shard. What breaks first, CPU or network?
5. **Failover loss.** With async replication and an average replica lag of 5 ms at 20,000 writes/s, how many acknowledged writes could disappear in a failover?

Answers: (1) payload drops to 4 GB, overhead stays the same, so overhead becomes a larger share; total about 5.8 GB. (2) 97%. (3) 240; at most 12. (4) Often the network, before the single core saturates. (5) About 100 writes, more if the replica was further behind.

### Laptop lab

Start Redis with a small memory limit so eviction is visible:

```bash
docker run -d --name redis-lab -p 6379:6379 redis:7 \
  redis-server --maxmemory 200mb --maxmemory-policy allkeys-lfu
```

Fill it with 500,000 keys of 300 bytes and watch memory and eviction:

```bash
docker exec -it redis-lab redis-benchmark -t set -n 500000 -r 500000 -d 300 -q
docker exec -it redis-lab redis-cli INFO memory | grep -E 'used_memory_human|fragmentation_ratio'
docker exec -it redis-lab redis-cli INFO stats | grep -E 'evicted_keys|keyspace_'
docker exec -it redis-lab redis-cli DBSIZE
```

Find big and hot keys (`--hotkeys` needs an LFU policy, which is why we chose one):

```bash
docker exec -it redis-lab redis-cli RPUSH biglist $(seq 1 100000)
docker exec -it redis-lab redis-cli --bigkeys
docker exec -it redis-lab redis-cli --hotkeys
docker exec -it redis-lab redis-cli MEMORY USAGE biglist
docker exec -it redis-lab redis-cli OBJECT ENCODING biglist
```

Watch live traffic in a second terminal (never on a busy production node; `MONITOR` can halve throughput):

```bash
docker exec -it redis-lab redis-cli MONITOR
```

**Stampede demo.** Run Mongo (`docker run -d -p 27017:27017 mongo:7`), wrap `getProduct` in a small HTTP server, and add a counter that increments inside `readMongo`. Then:

```bash
npx autocannon -c 300 -d 15 'http://localhost:3000/product/<id>'
docker exec -it redis-lab redis-cli DEL product:v1:<id>
```

Delete the key during the run. With single-flight and the lock removed, the Mongo counter jumps by hundreds; with them in place it moves by one. Finally run `redis-cli SLOWLOG GET 5` after an `LRANGE biglist 0 -1` to see a slow command recorded.

## How real companies use it

- **Uber, CacheFront.** [Uber's integrated cache](https://www.uber.com/in/en/blog/how-uber-serves-over-40-million-reads-per-second-using-an-integrated-cache/) sits inside the query engine of Docstore, their storage layer on MySQL, and serves over 40 million reads per second with Redis. Entries expire with a default TTL of 5 minutes, but TTL alone was too slow, so they invalidate from the MySQL binlog through their change-data-capture service and use a Lua script that only writes a row if its timestamp is newer, the versioned-key idea from this lesson. With that in place they measured the cache as 99.99% consistent, and they report serving roughly 99.9% cache hits with 3K Redis cores. One large use case runs over 6M RPS at a 99% hit rate. To keep the other region warm, they tail the Redis write stream and replay those keys as reads in the remote region, which fill from that region's database. Copying cache values directly would have created two independent replication mechanisms that could disagree.
- **Discord, request coalescing.** In [How Discord Stores Trillions of Messages](https://discord.com/blog/how-discord-stores-trillions-of-messages), Discord describes "data services" that sit between the API and the database. Their main feature is request coalescing: concurrent requests for the same channel share one database query, and consistent-hash routing sends all requests for one channel to the same instance so coalescing works. This is single-flight lifted from one process to a fleet; they show it absorbing the spike of a World Cup final.
- **Facebook, memcache leases.** The [Scaling Memcache at Facebook](https://www.usenix.org/conference/nsdi13/technical-sessions/presentation/nishtala) paper is the classic reference for look-aside caching at scale. It introduces leases, a token the cache hands to one client on a miss, which solves both stale sets (the delete race described earlier) and thundering herds. It also covers regional pools and invalidation driven by the database commit log, the same shape Uber later built.
- **Twitter, what real cache workloads look like.** [A large scale analysis of hundreds of in-memory cache clusters at Twitter](https://www.usenix.org/conference/osdi20/presentation/yang) studied traces from 153 in-memory cache clusters and over 80 TB of data. Many clusters are more write-heavy than textbooks assume, and TTL often defines the working set. In their simulations FIFO works the best for a large number of workloads, a reminder that LRU is a default, not a law.
- **Netflix, EVCache.** [EVCache](https://github.com/Netflix/EVCache) is Netflix's open-source caching layer built on memcached and the spymemcached client, made for caching frequently used data on AWS. It shows that large companies often wrap a plain cache server in their own client library, which is where routing, replication and fallback logic live.
- Generic pattern: Indian e-commerce flash sales (a phone launch at 12 noon) concentrate reads on one product key and writes on one stock counter. The usual design: an L1 cache with a 1 to 2 s TTL, the counter split into N sub-keys decremented with Lua, and a queue in front of order creation.
- Generic pattern: payment and ride-hailing apps cache config, fare rules and merchant metadata aggressively, but read balances and payment status from the database on money paths.

## When it breaks

### Scenario 1: a hot key at 200,000 ops/s on one shard

A cricket final starts and the live-score key `match:1234:score` jumps to 200,000 reads per second. It lives on one Redis Cluster shard. That shard's CPU sits at 100%, p99 latency for every key on that shard rises from 1 ms to 80 ms, and unrelated features that share the shard start timing out. Adding shards does nothing, because one key maps to one slot.

**Answer:** First detect it: `redis-cli --hotkeys` (with an LFU policy), per-key counters in the app, or the shard's ops/s compared with its peers. Then add an in-process L1 cache with a 1 s TTL in each app pod: 100 pods produce about 100 Redis reads per second for that key. If freshness must be tighter, replicate the key into N copies (`match:1234:score#0` to `#7`) on different slots and read a random copy; writers update all copies. Reading from replicas also spreads load, at the price of replica lag. Long term, push scores over WebSockets or SSE.

### Scenario 2: a stampede when a 50 ms query's key expires under 5,000 rps

The homepage "top deals" key expires at 10:00:00. The query that builds it takes 50 ms. At 5,000 rps, 250 requests miss in the first 50 ms and each runs the aggregation in Mongo. The query slows to 600 ms under contention, so about 3,000 queries pile up, Mongo CPU pins, and other endpoints fail.

**Answer:** Make sure one rebuild happens per key. In-process single-flight caps it to one per pod; a `SET NX PX` lock with a random token, released with Lua compare-and-delete, caps it to one overall. Add stale-while-revalidate (soft TTL in the value, hard TTL a little later) so readers get the previous value instantly. For a known hot set, refresh ahead of time with probabilistic early expiration: each reader refreshes early with a probability that rises as expiry approaches, so one request usually refreshes before the deadline. Add ±10% TTL jitter so keys warmed together do not expire together.

### Scenario 3: failover loses writes with async replication

You use Redis for a cache and also, against advice, for a rate-limit counter and a "payment link already used" flag. The primary dies. Sentinel promotes a replica that was 400 ms behind. At 10,000 writes per second, about 4,000 acknowledged writes are gone. Rate-limit counters reset, and two payment links can be used twice.

**Answer:** Redis replication is asynchronous, so the client gets OK before replicas have the write. For cache data this is fine: a lost cache entry is a miss. For correctness data it is not. Keep the source of truth in the database (a unique index or a conditional update in Mongo/Postgres for "link used"). `WAIT 1 100` after a write reduces the window but does not make Redis strongly consistent; `min-replicas-to-write` stops a partitioned primary from accepting writes it is likely to lose. Separate cache and correctness data into different instances with different eviction and persistence settings.

## Trade-offs and decision guide

**Which pattern?**

| Pattern | Use when | Cost |
|---|---|---|
| Cache-aside | default for reads | app owns logic, misses are slow |
| Read-through | many services share logic | library or proxy to maintain |
| Write-through | read-after-write must hit | slower writes, caches unread data |
| Write-behind | counters, view counts | data loss if cache dies |
| Refresh-ahead | small known hot set | wasted refreshes |

Write-behind deserves a warning. It means Redis takes the write and a worker flushes to Mongo later, for example `INCR views:42` with a flush of `$inc` every 10 seconds. Use it only for data you can afford to lose or rebuild.

**Which invalidation?**

- TTL only: simplest; staleness up to the TTL. Fine for catalog text, recommendations, config that changes rarely.
- Delete-on-write plus TTL: staleness usually milliseconds, with a rare race bounded by the TTL. The default for most product data.
- Versioned keys: put a version in the key (`product:v7:42`) or in the value and only accept newer versions with a Lua compare. Bumping a schema or namespace version invalidates everything at once without a mass delete.
- Change-data-capture: Mongo change streams or Debezium on a Postgres WAL delete keys for every write from any writer. Highest coverage; adds a pipeline to run and monitor, and staleness becomes CDC lag (usually under a second).

**How long a TTL?** Start from the business question: how stale may this be, and what does a miss cost? Product names: hours. Prices with delete-on-write: 10 to 30 minutes as a safety net. Stock counts shown on listings: seconds. Negative results: 30 to 60 seconds. Shorter TTLs raise database load and stampede frequency; longer ones raise the cost of a missed invalidation.

**Sentinel or Cluster?** If the dataset fits on one node with headroom (under roughly 25 GB) and one core's throughput is enough, Sentinel or a managed primary-replica setup is simpler: multi-key commands and Lua just work. Choose Cluster when you need more memory or throughput than one node, and design keys with hash tags from day one.

**Multi-region.** Keep a cache per region next to the app. Do not read a cache across regions; a 60 to 150 ms round trip removes the benefit. Invalidate in each region from that region's database change stream, so each cache tracks its local replica. Accept that a user who writes in one region and reads in another may see old data for the replication lag.

**Cost.** RAM costs far more per GB than SSD, so a cache pays off only when it removes expensive reads. Compare: a 95% hit ratio turns 50,000 database reads per second into 2,500. If that saves you from adding several large database replicas, a few cache nodes are cheap. If your hit ratio is 40% because traffic is not skewed, the cache mostly adds latency and a failure mode.

## Interview angle

**How it comes up.** Rarely as "design a cache". Usually inside a bigger problem such as a slow product page or a flash sale. The interviewer wants a cache added for a measured reason, with its failure modes handled unprompted.

**Follow-up ladder.** Expect the questions in roughly this order, each one deeper:

1. Where does the cache sit, and what is the key and value? Give a key format with a version: `product:v1:{id}`.
2. What is your hit ratio and how did you estimate it? Tie it to read skew and to database capacity.
3. How do you keep it consistent with the database? Delete-on-write, TTL as a bound, the delete race, CDC for writers you do not control.
4. What happens when a hot key expires? Single-flight, lock, stale-while-revalidate, jitter.
5. What if one key gets 200k rps? L1 cache, key replication, read replicas.
6. What if Redis goes down? Timeouts of 50 to 100 ms on Redis calls, circuit breaker, fall back to the database with load shedding, and capacity planning for a cold cache.
7. How do you size and shard it? The 10M × 1 KB math, 16384 slots, hash tags.
8. What happens on failover? Async replication, lost writes, why money data does not live only in Redis.

**Talking points that signal seniority.**

- "Redis client timeouts sit well below the database timeout, so a sick cache fails fast."
- "Delete, don't set, on write; the TTL is my safety net for the race."
- "I'd measure hit ratio per key prefix, not per server, because one bad prefix hides inside a good average."
- "The cache is an optimisation. If it disappears, the system should get slower, not wrong."

**Red flags.**

- Adding Redis without saying what problem it solves or what the hit ratio will be.
- No TTL on cache keys.
- Treating Redis as durable storage for balances, inventory or idempotency without discussing failover loss.
- Ignoring the stampede when the interviewer has already told you a key is hot.

## Check yourself

1. Why does Redis stay fast with a single thread, and name two commands that can stall it on large data.
2. Your cache-only Redis uses `volatile-lru`, and your team forgot TTLs on new keys. What happens when memory fills up?
3. Explain the race that remains with delete-on-write cache-aside, and how big its window is.
4. A key gets 5,000 rps and takes 50 ms to rebuild. How many database queries does one expiry cause with no protection, with single-flight in 10 pods, and with a distributed lock?
5. Why must the lock release use a Lua compare-and-delete instead of `DEL`?
6. You need `MGET` for a user's cart and profile on Redis Cluster. What do you do?
7. Estimate memory for 10 million keys with 1 KB values, including overhead and fragmentation.

### Answers

1. Data is in memory, commands run without locks or context switches, and an event loop multiplexes sockets. `KEYS *`, `HGETALL` or `LRANGE 0 -1` on huge collections, and `DEL` on a huge key, can each block for hundreds of milliseconds.
2. `volatile-lru` only evicts keys that have a TTL. If most keys have none, Redis cannot free enough memory and writes fail with OOM errors, like `noeviction`. Use `allkeys-lru` or `allkeys-lfu` for a pure cache, and set TTLs anyway.
3. A reader misses and reads the old value, a writer updates the database and deletes the key, then the reader writes the old value into the cache. The window is the duration of the miss-path read, a few milliseconds. The TTL bounds it; versioned writes or CDC deletes shrink it.
4. About 250 with none (5,000 × 0.05), at most 10 with per-pod single-flight, and 1 with a distributed lock.
5. The lock can expire while the holder is still working, and another pod can acquire it. A plain `DEL` from the first holder would delete the second pod's lock. Comparing the random token and deleting in one atomic script prevents that.
6. Put the user id in a hash tag, `{user:42}:cart` and `{user:42}:profile`, so both keys land in the same slot. Otherwise use a pipeline or auto-pipelining of single `GET`s.
7. 10 GB payload, plus roughly 0.5 to 1 GB of per-key overhead, times a fragmentation ratio of about 1.2: roughly 12 to 13 GB. Add headroom for copy-on-write and expired keys, and double it for replicas.

## Resources

- [Key eviction](https://redis.io/docs/latest/develop/reference/eviction/) (doc, needs network): every eviction policy, the approximate LRU and the LFU counter tuning.
- [Redis persistence](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/) (doc, needs network): RDB versus AOF, fsync options and what you lose on a crash.
- [Redis cluster specification](https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/) (doc, needs network): hash slots, hash tags, MOVED and ASK redirects, and failover.
- [Client-side caching reference](https://redis.io/docs/latest/develop/reference/client-side-caching/) (doc, needs network): CLIENT TRACKING, RESP3 push messages and the redirect mode for RESP2 clients.
- [How Uber Serves Over 40 Million Reads Per Second from Online Storage Using an Integrated Cache](https://www.uber.com/in/en/blog/how-uber-serves-over-40-million-reads-per-second-using-an-integrated-cache/) (blog, needs network): the best public write-up of CDC invalidation and measuring cache consistency.
- [How to tame the thundering herd problem](https://redis.io/blog/how-to-tame-the-thundering-herd-problem/) (blog, needs network): Redis's own guide to stampede protection techniques.
- [Optimal Probabilistic Cache Stampede Prevention](https://www.vldb.org/pvldb/vol8/p886-vattani.pdf) (paper, needs network): the XFetch paper behind probabilistic early refresh, short and readable.
- [Scaling Memcache at Facebook](https://www.usenix.org/conference/nsdi13/technical-sessions/presentation/nishtala) (paper, needs network): leases, regional pools and commit-log invalidation.
- [System Design: Why is single-threaded Redis so fast?](https://www.youtube.com/watch?v=5TRFpFBccQM) (video, needs network): a short visual explanation of the event loop and in-memory design.
- [Caching Pitfalls Every Developer Should Know](https://www.youtube.com/watch?v=wh98s0XhMmQ) (video, needs network): stampede, penetration and avalanche in a few minutes, good for revision.
- [Lecture 16: Cache Consistency: Memcached at Facebook](https://www.youtube.com/watch?v=Myp8z0ybdzM) (video, needs network): MIT 6.824 lecture that walks through the Facebook paper's consistency problems.

## Go deeper with AI

```text
Act as a senior backend interviewer at a large Indian
product company. I am a Node.js/TypeScript engineer with
MongoDB and Redis experience. Ask me to add a Redis cache
to a product page that gets 50,000 rps during a sale.
Ask one question at a time, following this ladder: key
design, hit ratio, consistency with the database,
stampede, hot key, Redis outage, sizing, failover. After
each answer, grade it 1-5, point out what a senior
candidate would add, and then ask the next question.
```

```text
Review this ioredis cache-aside code for production
readiness. Check: lock token and Lua release, timeouts,
behaviour when Redis is down, stampede protection,
negative caching, TTL jitter, metrics, and races between
readers and writers. For each problem, show the failing
sequence of events with timestamps, then the fixed code.
Here is the code:
<paste your getProduct and updatePrice functions>
```

```text
Help me size a Redis Cluster. Inputs: <number> keys,
average value <bytes>, peak <rps> reads and <rps>
writes, one replica per shard, values serialised as
JSON. Show the memory math step by step (payload,
per-key overhead, fragmentation, copy-on-write headroom),
the number of shards for both memory and throughput,
and which limit dominates. Then list three things I
should measure in a load test to confirm the estimate.
```

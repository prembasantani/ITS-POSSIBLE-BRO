---
id: sd-case-rate-limiter
track: system-design
module: Case Studies
kind: case
order: 32
title: Case Study - Distributed Rate Limiter
summary: Design a rate limiter for an API platform, comparing token bucket and sliding window, with an atomic Redis Lua implementation.
---

## Why it matters

The rate limiter is a favourite at Amazon, Google, Razorpay and Stripe-like companies because it's small enough to finish in 45 minutes and deep enough to probe algorithms, atomicity, distributed counting, failure modes and the performance cost of putting something on every request. It's also directly practical: you will use the same Redis + Lua pattern for OTP throttling, login attempt limits and protecting vendor APIs.

## Requirements

### Functional

- Limit requests per client identity (API key, user ID, IP) per rule, e.g. 100 req/s per API key with bursts up to 200, 5 OTP requests per phone per 15 min.
- Rules configurable per endpoint and per plan (free vs enterprise) without redeploy.
- Rejected requests get `429 Too Many Requests` with `Retry-After` and `RateLimit-*` headers.
- Support weighted requests (a bulk endpoint costs 10 tokens).
- Out of scope: DDoS protection at the network layer (that's the CDN/WAF's job), billing.

### Non-functional

- Added latency: p99 under 2 ms for the limiter check.
- Accuracy: limits enforced within a few percent across all API servers; strict for security limits (OTP, login), approximate is fine for traffic shaping.
- Availability: the limiter failing must not take the API down (fail open for most rules; fail closed for security-sensitive ones).
- Scales horizontally with API traffic.

### Scale estimates

- API platform at 500k req/s peak across 200 gateway instances.
- 2 M active API keys/users per hour; each limiter key stores about 50-100 bytes (token bucket) so 2 M x 100 B x (rules per client, say 3) = 600 MB in Redis. Small.
- Redis ops: one Lua script call per rule checked. 500k req/s x 1.5 rules average = 750k script calls/s. A Redis shard does roughly 100k simple script calls/s comfortably, so about 8-10 shards in a Redis Cluster, with headroom: 12-16.
- Network: each call is about 100-200 bytes round trip; 750k/s x 200 B = 150 MB/s spread across shards. Fine.

## High-level design

```
 Client
   |
   v
 +-----------------+     +------------------------------+
 | CDN / WAF       |     | Rules service + config store |
 | (IP floods)     |     | (DB, pushed to gateways)     |
 +--------+--------+     +---------------+--------------+
          |                              | rules cached in memory,
          v                              | refreshed every 10 s
 +------------------------+              |
 | API gateway / Express  |<-------------+
 | middleware:            |
 |  1. identify client    |       +-----------------------------+
 |  2. match rules        |------>| Redis Cluster               |
 |  3. EVALSHA per rule   |<------| token buckets / windows     |
 |  4. 429 or forward     |       | keys hashed by client id    |
 +-----------+------------+       +-----------------------------+
             |
             v
        Backend services

 Metrics: allowed / rejected per rule -> dashboards, alerts on spikes
```

The limiter runs as middleware in the gateway (or as an Envoy/Kong plugin calling a rate-limit service). Rules are cached in process; the per-request work is one Redis round trip per matched rule.

## Deep dives

### Algorithms: token bucket vs sliding window

| Algorithm | How it works | Memory per key | Bursts | Accuracy |
|---|---|---|---|---|
| Fixed window counter | `INCR key:{minute}`; reject over limit | 1 counter | Up to 2x limit at a window boundary (100 at 00:59, 100 at 01:00) | Low at boundaries |
| Sliding window log | Store each request timestamp in a sorted set; count those in the last window | O(limit) | None beyond limit | Exact |
| Sliding window counter | Weighted: `prev * (1 - elapsed/window) + curr` | 2 counters | Smoothed | Approximate (assumes even spread in prev window); Cloudflare measured about 0.003 % error in practice |
| Token bucket | Bucket of capacity C refills at rate R; each request takes tokens | 2 fields | Allows bursts up to C, then sustained R | Exact for the model |
| Leaky bucket | Queue drained at a fixed rate | Queue | Smooths output; adds latency | Exact |

How to choose:

- **Token bucket** for API rate limits: lets clients burst briefly (page load fires 20 calls) while capping the sustained rate. Two numbers to configure, constant memory. This is what AWS API Gateway and Stripe use.
- **Sliding window log** for low-volume, strict limits where exactness matters: 5 OTPs per 15 minutes, 10 login attempts per hour. Memory is fine because limits are small.
- **Sliding window counter** when you want window semantics ("1,000 per hour") at high volume with constant memory.
- **Fixed window** only when boundary bursts don't matter; simplest to explain.

### Atomic Redis implementation with Lua

A read-modify-write from Node (`GET`, compute, `SET`) races across 200 gateways: two requests read the same token count and both pass. A Lua script runs atomically inside Redis, so the read, compute and write can't interleave with other clients. Using Redis `TIME` inside the script avoids clock skew between gateway hosts (allowed since Redis 5 with effect replication, the only mode in Redis 7).

Token bucket:

```ts
import Redis from 'ioredis';

const TOKEN_BUCKET = `
local key      = KEYS[1]
local capacity = tonumber(ARGV[1])
local rate     = tonumber(ARGV[2])   -- tokens per second
local cost     = tonumber(ARGV[3])

local t   = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)  -- ms

local data   = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(data[1])
local ts     = tonumber(data[2])
if tokens == nil then
  tokens = capacity
  ts = now
end

local elapsed = math.max(0, now - ts)
tokens = math.min(capacity, tokens + elapsed * rate / 1000)

local allowed = 0
local retry_ms = 0
if tokens >= cost then
  tokens = tokens - cost
  allowed = 1
else
  retry_ms = math.ceil((cost - tokens) * 1000 / rate)
end

redis.call('HSET', key, 'tokens', tostring(tokens), 'ts', tostring(now))
redis.call('PEXPIRE', key, math.ceil(capacity * 1000 / rate) + 1000)
return { allowed, math.floor(tokens), retry_ms }
`;

const SLIDING_LOG = `
local key    = KEYS[1]
local window = tonumber(ARGV[1])     -- ms
local limit  = tonumber(ARGV[2])
local member = ARGV[3]               -- unique per request

local t   = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)

redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
local count = redis.call('ZCARD', key)
if count < limit then
  redis.call('ZADD', key, now, member)
  redis.call('PEXPIRE', key, window)
  return { 1, limit - count - 1, 0 }
end
local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
return { 0, 0, tonumber(oldest[2]) + window - now }
`;

type Result = { allowed: boolean; remaining: number; retryAfterMs: number };

export class RateLimiter {
  constructor(private redis: Redis) {
    redis.defineCommand('tokenBucket', { numberOfKeys: 1, lua: TOKEN_BUCKET });
    redis.defineCommand('slidingLog', { numberOfKeys: 1, lua: SLIDING_LOG });
  }

  async tokenBucket(id: string, capacity: number, ratePerSec: number, cost = 1): Promise<Result> {
    const [a, rem, retry] = (await (this.redis as any).tokenBucket(
      `rl:tb:{${id}}`, capacity, ratePerSec, cost,
    )) as [number, number, number];
    return { allowed: a === 1, remaining: rem, retryAfterMs: retry };
  }

  async slidingLog(id: string, windowMs: number, limit: number, requestId: string): Promise<Result> {
    const [a, rem, retry] = (await (this.redis as any).slidingLog(
      `rl:sl:{${id}}`, windowMs, limit, requestId,
    )) as [number, number, number];
    return { allowed: a === 1, remaining: rem, retryAfterMs: retry };
  }
}
```

Notes:

- `defineCommand` uses `EVALSHA` with automatic fallback to `EVAL`, so the script body isn't sent on every call.
- The `{id}` hash tag keeps all keys for one client on the same Redis Cluster slot (needed if a script touches multiple keys; harmless otherwise).
- Expiry equals the time to refill a full bucket, after which a missing key and a full bucket are equivalent. Memory stays proportional to active clients.
- For the sliding log, `member` must be unique (request ID), or two requests in the same millisecond collapse into one entry.

Express middleware with headers and a fail-open policy:

```ts
import type { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'node:crypto';

export function rateLimit(limiter: RateLimiter, opts: { capacity: number; ratePerSec: number; failOpen: boolean }) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const id = (req.header('x-api-key') ?? req.ip ?? 'unknown').slice(0, 128);
    try {
      const r = await withTimeout(limiter.tokenBucket(id, opts.capacity, opts.ratePerSec), 20);
      res.setHeader('RateLimit-Limit', String(opts.capacity));
      res.setHeader('RateLimit-Remaining', String(r.remaining));
      if (!r.allowed) {
        res.setHeader('Retry-After', String(Math.ceil(r.retryAfterMs / 1000)));
        return res.status(429).json({ error: { code: 'RATE_LIMITED', requestId: randomUUID() } });
      }
      return next();
    } catch {
      // Redis slow or down.
      return opts.failOpen ? next() : res.status(503).json({ error: { code: 'LIMITER_UNAVAILABLE' } });
    }
  };
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}
```

In production, use the authenticated API key from your auth middleware rather than an unverified header, so a client can't rotate fake keys to dodge limits.

### Scaling, accuracy and failure

- **Redis Cluster sharding**: keys hash by client ID, so load spreads evenly. A single abusive client is one hot key on one shard; that's fine because the limiter rejects it cheaply, but a misbehaving client sending 200k req/s can saturate its shard. Defend with a local pre-check (below) and with WAF IP limits.
- **Local + global (two-tier)**: each gateway keeps an in-memory token bucket per client with a share of the limit (limit / N gateways), and syncs to Redis every 100-500 ms or only for clients near their limit. Cuts Redis traffic by 10-100x at the cost of accuracy, especially when traffic isn't evenly balanced across gateways.
- **Multi-region**: a global limit across regions needs cross-region coordination (100+ ms). Usually split the limit per region (60 % India, 40 % SEA based on traffic) and accept small inaccuracy, or run strict security limits in a single home region.
- **Failure policy**: fail open for traffic-shaping limits (the API stays up, a few extra requests get through), fail closed for abuse-sensitive limits (OTP send, login, payout initiation). Tight timeout (10-20 ms) on the Redis call so a slow Redis doesn't add latency to every request. A circuit breaker on the limiter avoids paying the timeout on every call during an outage.
- **Replication lag**: Redis replication is async, so a failover can reset some counters. Acceptable for rate limiting; mention it.

## Trade-offs

| Decision | Choice | Trade-off |
|---|---|---|
| Algorithm for API limits | Token bucket | Allows controlled bursts; "per minute" semantics are less intuitive for customers |
| Algorithm for OTP/login | Sliding log | Exact; memory O(limit), fine for small limits |
| Where it runs | Gateway middleware | Single place, consistent; every request pays one Redis round trip |
| | Service-level | Can use business context (cost per operation); duplicated logic |
| Store | Central Redis | Accurate across instances; network hop and a dependency |
| | Local memory only | Zero latency; limit multiplies by instance count |
| On Redis failure | Fail open | Availability over protection |
| | Fail closed | Protection over availability |

## Common mistakes

- Read-modify-write from the application without atomicity (`GET` then `SET`), letting concurrent requests exceed the limit.
- Fixed window without acknowledging the 2x boundary burst.
- Using gateway local clocks for timestamps across hosts with skew.
- No TTL on limiter keys, so memory grows with every client ever seen.
- Rate limiting by IP only, which punishes users behind carrier-grade NAT (common on Indian mobile networks) and corporate proxies.
- Not returning `Retry-After`, so clients retry immediately and make it worse.
- Treating rate limiting as DDoS protection. Volumetric attacks must be stopped before they reach your gateway.
- Making the limiter a hard dependency with no timeout.

## Practice

1. **Estimate.** 1.2 M req/s peak, two rules per request, Redis shard handles 120k script calls/s at 60 % target utilisation. How many shards? (2.4 M calls/s / 72k = 34 shards. Then discuss how a local tier cuts this.)
2. **What breaks if** the token bucket script uses `Date.now()` from each gateway as `now`, and one gateway's clock is 3 s ahead?
3. Show the fixed window boundary problem with numbers for a 100 req/min limit, and compute what the sliding window counter allows at 01:15 if the previous minute had 90 requests and the current one has 30.  (90 x 0.75 + 30 = 97.5, so about 2 more requests allowed.)
4. Design OTP throttling: max 3 per phone per 10 min, 10 per phone per day, and 100 per IP per hour. Which algorithm for each, and what does the response say?
5. **Out loud, 5 minutes.** Explain to an interviewer why you chose token bucket, how the Lua script stays atomic, and what happens when Redis is down.

## Interview talking points

- "Token bucket for API limits because it allows short bursts while capping the sustained rate; sliding log for small, strict limits like OTP."
- "The check is one Lua script so read-compute-write is atomic, and it uses Redis TIME to avoid clock skew between gateways."
- "Keys expire after a full refill period, so memory is proportional to active clients, about 600 MB here."
- "750k checks/s needs about 10-16 Redis Cluster shards; a local pre-check tier can cut that 10x if we accept some inaccuracy."
- "Traffic-shaping limits fail open with a 20 ms timeout; security limits fail closed."
- "We return 429 with Retry-After and RateLimit headers, so well-behaved clients back off correctly."
- "IP-only limits are a trap behind carrier NAT, so we limit on authenticated identity first."

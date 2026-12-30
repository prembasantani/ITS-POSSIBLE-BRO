---
id: sd-scaling-basics
track: system-design
module: Quick revision
order: 2
title: Scaling Basics
summary: Load balancers, stateless services and horizontal scaling, and where each one stops helping.
---

## Why it matters

Every design answer starts with "client, load balancer, a fleet of stateless app servers". Interviewers rarely score you for drawing it; they score you for knowing what it takes to make it true. Is the service actually stateless? What does the load balancer do when an instance is slow but not dead? Where does the state go, and what becomes the bottleneck next?

You have probably run Express services behind an ALB or Nginx. This lesson makes the reasoning explicit so you can defend each step under questioning.

## Core concepts

### Vertical vs horizontal scaling

- **Vertical**: bigger machine. Zero code change, no distributed-systems problems, but a ceiling (and a single point of failure). A 64-vCPU, 512 GB Postgres instance handles more than most startups ever need. Saying "we scale vertically first" for a database at 2k writes/s is a strong, honest answer.
- **Horizontal**: more machines. Needs the work to be partitionable and the servers to be interchangeable. Gives fault tolerance as a side effect.

App servers scale horizontally almost for free if they are stateless. Databases are where horizontal scaling gets expensive (see the databases lesson).

### Stateless services

A service is stateless when any instance can handle any request. That means no request-to-request state in process memory:

| State | Where it should live |
|---|---|
| Sessions | Signed JWT, or Redis with a session ID cookie |
| Uploaded files | S3 / object storage, not local disk |
| Rate limit counters | Redis |
| In-progress jobs | Queue (SQS, BullMQ on Redis, Kafka) |
| Caches | Local cache is fine *only* as a disposable layer in front of a shared one |
| WebSocket connections | Inherently stateful; see below |

A Node-specific trap: `setInterval` jobs or in-memory queues inside the API process. With 10 replicas you get 10 copies of the cron job. Move scheduled work to a single scheduler or use a distributed lock.

### Load balancers

**L4 (transport)**: routes TCP/UDP connections by IP and port. Very fast, no knowledge of HTTP. AWS NLB.

**L7 (application)**: terminates HTTP/TLS, can route by path, header or cookie, do retries, gzip, and health checks on `/health`. AWS ALB, Nginx, Envoy.

Algorithms:

- **Round robin**: fine when requests cost about the same.
- **Least connections / least outstanding requests**: better when request cost varies (report endpoints next to cheap reads).
- **Consistent hashing**: routes the same key to the same backend. Used when backends hold per-key state or cache (sharded caches, WebSocket gateways keyed by user).
- **Power of two choices**: pick two random backends, send to the less loaded. Near-optimal with little coordination; Envoy and many service meshes use it.

Health checks: separate **liveness** (process is up; restart if not) from **readiness** (can serve traffic: DB pool connected, warm-up done). If readiness checks a dependency like the DB, a DB blip can mark every instance unready and take the whole service down. Keep readiness about the instance itself; handle dependency failure with timeouts and fallbacks.

### The LB is not a single point of failure

Managed LBs (ALB, GCP LB) run across zones. Self-hosted Nginx runs as a pair with a floating IP (keepalived) or behind DNS with multiple A records. In front of everything, DNS and anycast/CDN distribute across regions.

### Autoscaling

Scale on a signal that leads load: CPU for CPU-bound Node services, request count per target, or queue depth for workers. Node is single-threaded per process, so run one process per vCPU (cluster mode, PM2, or one container per vCPU). New instances take 30-120 s to become ready, so autoscaling does not absorb a spike that arrives in 5 seconds. For known spikes (sale at 12:00, IPL toss), pre-scale.

### Stateful connections

WebSockets and long-polling pin a client to one server. To scale:

1. A gateway tier holds connections; it keeps `userId -> gatewayId` in Redis.
2. Backend services publish messages to the right gateway (Redis pub/sub, or a per-gateway queue).
3. On gateway death, clients reconnect (with jittered backoff) to any other gateway and re-register.

Draining matters: on deploy, stop accepting new connections and give existing ones time to move.

### What scales next

Once app servers are stateless, the bottleneck moves to shared state, in roughly this order: database connections, database write throughput, cache hot keys, and external dependencies (payment gateways, SMS providers) with their own rate limits.

A detail interviewers like: connection pools. 50 Node instances x a pool of 20 = 1,000 Postgres connections, and each Postgres connection is a process using several MB. Use PgBouncer (transaction pooling) or a smaller per-instance pool. Mongo has the same issue at higher counts.

## Worked example

Scenario: an Express admin panel API serving 300 req/s on two EC2 instances, with sessions in memory (express-session default MemoryStore) and uploads to local disk. Marketing expects 3,000 req/s during a campaign.

Steps:

1. **Move sessions to Redis** (`connect-redis`) or switch to short-lived JWT plus refresh tokens. Now any instance can serve any user, and you can drop sticky sessions.
2. **Move uploads to S3** with pre-signed URLs, so the client uploads directly and the API never streams large files.
3. **Put an ALB in front**, least-outstanding-requests routing, readiness on `/health` that checks the process only.
4. **Run one Node process per vCPU.** At an observed 400 req/s per process, 3,000 req/s at 60 % target utilisation needs 3,000 / (400 x 0.6) = 12.5, so 13 processes. Spread across 3 AZs, for example 3 instances x 4 vCPU = 12 + 1 spare, or 4 instances of 4 vCPU to survive an AZ loss.
5. **Check the database.** If each request does 2 queries, that is 6,000 queries/s. Add a read replica for list/report endpoints, cache hot reads, and cap pools: 16 processes x 10 = 160 connections, fine.
6. **Pre-scale** before the campaign; autoscaling covers drift, not the first minute.

Code for a readiness endpoint that does not cascade dependency failures:

```ts
import express from 'express';

const app = express();
let ready = false;
let shuttingDown = false;

app.get('/health/live', (_req, res) => res.sendStatus(200));
app.get('/health/ready', (_req, res) =>
  res.sendStatus(ready && !shuttingDown ? 200 : 503),
);

const server = app.listen(3000, async () => {
  await warmUp(); // e.g. load config, open DB pool once
  ready = true;
});

process.on('SIGTERM', () => {
  shuttingDown = true; // LB stops sending new requests after the next failed check
  setTimeout(() => server.close(() => process.exit(0)), 10_000);
});

async function warmUp(): Promise<void> {
  /* open pools, prime caches */
}
```

The 10 s delay before `server.close` gives the load balancer time to see the failing readiness check and stop routing, so in-flight requests finish cleanly during deploys.

## Trade-offs

| Choice | Gain | Cost |
|---|---|---|
| Vertical scaling | Simple, no partitioning | Ceiling, single failure domain, expensive at the top end |
| Horizontal scaling | Fault tolerance, elastic | Needs stateless design; shared state becomes the bottleneck |
| Sticky sessions | Easy for legacy stateful apps | Uneven load; losing a node loses its sessions |
| JWT sessions | No session store lookup | Hard to revoke before expiry; keep TTL short |
| Redis sessions | Instant revoke, small cookies | Extra network hop; Redis is now on the critical path |
| L7 LB | Path routing, retries, TLS offload | More latency and CPU than L4 |
| Aggressive autoscaling | Lower cost | Cold starts, oscillation; set cooldowns |

## Common mistakes

- Calling a service stateless while it keeps sessions, caches with correctness impact, or cron jobs in process.
- LB retries on non-idempotent POSTs, causing duplicate orders. Retry only idempotent methods or requests with idempotency keys.
- Readiness checks that depend on the database, turning a DB blip into a full outage.
- Forgetting connection pool math when scaling app servers out.
- Assuming autoscaling handles sudden spikes.
- Treating the load balancer as magic: no answer for "what if the LB itself fails?"
- Running a single Node process on a 4-vCPU box and wondering why CPU is at 25 %.

## Practice

1. Your API runs 40 pods with a Mongo pool size of 100 each. What happens on the Mongo side, and how do you fix it?
2. **What breaks if** you deploy a new version and the LB health check interval is 30 s with 3 failures needed to mark unhealthy? Estimate how long bad traffic flows to a dead pod.
3. **Estimate.** Each Node process handles 500 req/s at 70 % CPU. Peak is 18k req/s and you must survive losing one of three AZs. How many processes per AZ?  (Answer: 18k / 500 = 36 processes needed with two AZs left, so 18 per AZ, 54 total.)
4. Design the scale-out of a WebSocket notification gateway for 2 M concurrent connections at 50k connections per node. Explain routing a message to a specific user.
5. **Out loud, 5 minutes.** Explain to an interviewer why you would scale Postgres vertically before sharding, and at what point you would stop.

## Interview talking points

- "The app tier is stateless: sessions in Redis or JWT, files in S3, jobs in a queue. So it scales horizontally behind an L7 LB."
- "I'd use least-outstanding-requests rather than round robin because report endpoints are 100x more expensive than reads."
- "Liveness and readiness are separate, and readiness doesn't check the database, so a DB blip doesn't drain the whole fleet."
- "Autoscaling covers gradual change; for the 12:00 sale I'd pre-scale based on last year's peak."
- "With 50 instances, pool size becomes a database problem, so I'd put PgBouncer in front."
- "The next bottleneck after the app tier is shared state, which is where caching and partitioning come in."

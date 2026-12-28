---
id: backend-networking
track: backend
module: Servers and Networking
order: 2
title: Networking for Backend Engineers
summary: TCP, TLS, HTTP versions, DNS, NAT and load balancers, explained through the latency and connection bugs they cause.
---

## Why it matters

Most "the API is slow" incidents are not slow code. They are a new TCP+TLS handshake on every request, a connection pool that is too small, DNS that is cached forever, or a load balancer timing out idle connections that Node still thinks are open. You have written `fetch` and `axios` calls for years; this lesson explains what happens underneath so you can reason about latency, failures and capacity.

Interviewers ask about this directly ("what happens when you type a URL?", "L4 vs L7 load balancer?") and indirectly, whenever a design has services calling each other.

## Core concepts

**TCP handshake.** Before any byte of HTTP, the client sends SYN, the server replies SYN-ACK, the client sends ACK. That costs one round trip (RTT). Mumbai to us-east-1 is about 200 ms RTT, so a fresh connection costs 200 ms before the request even starts.

**TLS.** On top of TCP, TLS 1.3 adds one more RTT (TLS 1.2 adds two) to agree on keys and verify the server's certificate. So a cold HTTPS request across the world is roughly 3 RTTs before the first response byte. This is why connection reuse matters so much.

**Closing and TIME_WAIT.** The side that closes first keeps the socket in TIME_WAIT for 2×MSL (60 s on Linux). That stops stray old packets from confusing a new connection on the same port pair. A service that opens and closes thousands of outbound connections per second fills TIME_WAIT and can run out of ephemeral ports (about 28,000 by default, from `net.ipv4.ip_local_port_range`) to a single destination. Symptom: `EADDRNOTAVAIL` or connect timeouts. Fix: reuse connections.

**Keep-alive and pooling.** HTTP/1.1 keeps the TCP connection open for the next request by default. A client-side **agent / pool** holds a set of open connections per host. In Node 20+, `fetch` (undici) pools by default; the classic `http.Agent` keeps connections alive by default only since Node 19. Database drivers (pg, mongodb, ioredis) all pool. Pool size is a capacity knob: too small and requests queue inside your process; too large and you exhaust the DB's connection limit.

**Idle timeouts.** Every hop (client, LB, proxy, server) has an idle timeout. The load balancer keeps a pool of connections to your app and reuses them. If Node closes an idle connection after 5 s (its default `keepAliveTimeout`) while the LB thinks it is good for 60 s, the LB will sometimes send a request on a socket Node is closing at that moment. You get random `502`s and `ECONNRESET`. Rule: the **server's keep-alive timeout must be longer than the upstream proxy's idle timeout**.

**HTTP versions.**

- **HTTP/1.1**: one request at a time per connection; browsers open about 6 connections per host. Head-of-line blocking at the HTTP level.
- **HTTP/2**: many concurrent streams multiplexed over one TCP connection, binary framing, header compression. One lost packet still stalls all streams (TCP head-of-line blocking). gRPC runs on it.
- **HTTP/3**: HTTP over QUIC over UDP. Streams are independent at the transport level, handshake combines transport and TLS (1 RTT, 0-RTT on resume), and connections survive a network change (Wi-Fi to 4G). Great for mobile clients; mostly terminated at the CDN or edge.

**DNS.** A name resolves through a recursive resolver to an A/AAAA record (or a CNAME chain). Each record has a TTL. Low TTLs allow fast failover but add lookups. Node's `dns.lookup` (used by `http`) goes through the OS resolver and the libuv threadpool (4 threads by default), so slow DNS can stall unrelated file I/O. Long-lived processes that cache an IP forever break when the target moves (classic with RDS failover or ELB IP changes).

**NAT.** Private servers reach the internet through a NAT gateway that rewrites the source IP and port. NAT has its own connection table and port limits per destination, so heavy outbound traffic to one API can hit NAT port exhaustion. Also, the NAT's idle timeout (350 s on AWS NAT Gateway) silently drops long-idle connections.

**Load balancers.**

- **L4** (TCP/UDP, e.g. AWS NLB): forwards connections by IP and port; it does not read HTTP. Very fast, preserves the client IP, works for any protocol. Balances connections, not requests, so one long-lived HTTP/2 or WebSocket connection pins to one backend.
- **L7** (HTTP, e.g. AWS ALB, nginx, Envoy): terminates the connection, reads the request, routes by host/path/header, retries, adds `X-Forwarded-For`, terminates TLS. Balances per request.

**Reverse proxy.** nginx/Caddy/Envoy in front of your app: TLS termination, compression, buffering slow clients, static files, rate limits. Your Express app must then trust `X-Forwarded-*` headers only from that proxy (`app.set('trust proxy', 1)`).

**CDN.** Edge servers close to users cache static and cacheable responses (`Cache-Control: public, max-age=...`, `s-maxage` for shared caches). Even for dynamic APIs, the CDN terminates TLS near the user and reuses a warm connection to your origin, cutting latency.

## Worked example

**Scenario:** an order service calls a payments API. p50 is 40 ms, but p99 is 900 ms, and under load you see `connect ETIMEDOUT` errors. CPU is low.

Step 1: look at socket states on the order service host.

```bash
ss -tan state time-wait | wc -l                         # 26000
ss -tan state established '( dport = :443 )' | wc -l    # 12
cat /proc/sys/net/ipv4/ip_local_port_range              # 32768  60999
```

26,000 sockets in TIME_WAIT and only 12 established: the service opens a new connection per request and closes it. It is near the ephemeral port limit, and every request pays TCP+TLS setup.

Step 2: measure where time goes for one call.

```bash
curl -s -o /dev/null -w 'dns=%{time_namelookup} tcp=%{time_connect} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total}\n' https://payments.example.com/health
# dns=0.012 tcp=0.045 tls=0.110 ttfb=0.150 total=0.151
```

110 ms of 150 ms is connection setup. The code:

```ts
import https from 'node:https';

export function charge(body: object): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      'https://payments.example.com/charge',
      {method: 'POST', agent: false, headers: {'content-type': 'application/json'}},
      res => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)); },
    );
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}
```

`agent: false` disables pooling. Fix: share one keep-alive agent with an upper bound, and set a timeout.

```ts
import https from 'node:https';

const agent = new https.Agent({keepAlive: true, maxSockets: 100, maxFreeSockets: 20, timeout: 30_000});

export function charge(body: object): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      'https://payments.example.com/charge',
      {method: 'POST', agent, timeout: 2_000, headers: {'content-type': 'application/json'}},
      res => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)); },
    );
    req.on('timeout', () => req.destroy(new Error('payments timeout')));
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}
```

After deploy: TIME_WAIT falls to a few hundred, established connections settle near the concurrency level, p99 drops to about 80 ms.

Step 3: check the inbound side too. The service sits behind an ALB with a 60 s idle timeout, and Node's default `server.keepAliveTimeout` is 5 s. The ALB reuses idle connections for up to 60 s, so now and then it sends a request on a connection Node is closing, and the user gets a 502. Set Node's timeout above the ALB's:

```ts
import express from 'express';

const app = express();
const server = app.listen(3000);
server.keepAliveTimeout = 65_000;   // longer than the ALB idle timeout (60 s)
server.headersTimeout = 66_000;     // must be larger than keepAliveTimeout
```

## Trade-offs

- **Bigger pools vs downstream limits.** 20 app instances × 50 Postgres connections = 1,000 connections, more than a typical Postgres handles well. Use a pooler (PgBouncer, RDS Proxy) or smaller pools.
- **L4 vs L7.** L4 is cheaper and faster and handles any protocol; L7 gives per-request balancing, routing, retries and observability. Use L7 for HTTP APIs, L4 for raw TCP, very high throughput, or when you need the client IP without headers.
- **Low vs high DNS TTL.** Low TTL (30-60 s) for fast failover; high TTL for fewer lookups and resilience if DNS is down.
- **HTTP/2 between services.** Fewer connections and multiplexing, but one connection per backend can unbalance an L4 load balancer.

## Common mistakes

- Creating a new HTTP client or DB client per request.
- No timeout on outbound calls. The default in Node's `http` is no timeout at all, so a hung dependency pins sockets and memory.
- Server keep-alive timeout shorter than the proxy's idle timeout, giving sporadic 502s.
- Trusting `X-Forwarded-For` from anyone, which lets clients spoof their IP and bypass IP rate limits.
- Treating "connection refused" (nothing listening, fast) and "connection timed out" (packet dropped, often a security group) as the same error.

## Practice

1. Walk through every network step from typing `https://api.example.com/orders` in a browser to the first byte of JSON, with the RTT cost of each.
2. Hands-on (laptop): run `curl -w` (the format string above) against a site twice, then with `--http2` and `--http3` if your curl supports it. Compare `time_connect` and `time_appconnect`.
3. Hands-on: start an Express server, hit it with `npx autocannon -c 50 -d 10 http://localhost:3000` and watch `ss -tan | awk '{print $1}' | sort | uniq -c`. Then repeat with a client that sends `Connection: close`.
4. A WebSocket service behind an NLB shows one backend at 90% CPU and others idle. Explain why and two fixes.
5. Your service in a private subnet gets intermittent `ECONNRESET` on a connection that was idle for 10 minutes. Name the likely culprit.

## Interview talking points

- "A cold HTTPS call costs about 3 RTTs before the first byte; connection reuse is the cheapest latency win."
- TIME_WAIT sits on the side that closes first; mass TIME_WAIT means you are not pooling.
- Pool sizes are a system-wide budget: instances × pool size must fit the database's limit.
- L4 balances connections, L7 balances requests; long-lived connections need L7 or client-side balancing.
- Set timeouts on every hop, and make server keep-alive longer than the proxy's idle timeout.

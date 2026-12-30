---
id: sd-c-load-balancers
track: system-design
module: Edge and traffic
order: 301
kind: concept
title: Load Balancers, L4 and L7
summary: How traffic is spread across servers, from DNS round robin to L4 packet forwarding and L7 HTTP proxies, and how to run Node behind them without dropped requests.
prereqs: sd-c-request-lifecycle, sd-c-tcp-udp-http
ddia: sd-ddia2-ch06
supersedes:
version: 1
---

## What you'll learn

You have shipped Node services for years, but someone else owned the box in front of them. This lesson opens that box.

Objectives:

- Explain the path from one server to DNS round robin, an L4 load balancer, an L7 load balancer, and a highly available pair or anycast fleet, and say what broke at each step.
- Describe what an L4 balancer does to packets (NAT, direct server return, connection tracking) and what an L7 balancer does to requests (TLS termination, HTTP parsing, routing, retries).
- Choose between round robin, weighted, least connections, least outstanding requests, power of two choices and consistent hashing, with reasons.
- Design health checks, slow start and connection draining so deploys drop zero requests.
- Fix the Node keep-alive timeout versus ALB idle timeout 502 bug, and the gRPC long-lived connection imbalance.
- Configure Express behind Nginx and AWS ALB, including graceful shutdown and `trust proxy`.

Prerequisites: the request lifecycle lesson and the TCP, UDP and HTTP lesson. DDIA chapter 6 (replication) is useful background for multi-region setups.

Time: about 27 minutes of reading, plus an optional 30-minute laptop lab.

## The problem in plain words

Think of a busy restaurant on a Saturday night in Bengaluru. Guests arrive at one door. Inside there are ten tables and four waiters. At the door stands a host. The host does not cook or serve. The host's only job is to look at the queue, look at the floor, and send each group to a table where a waiter can serve them soon.

A load balancer is that host. Users arrive at one address, such as `api.example.com`. Behind it are many copies of your Node service. The load balancer decides which copy handles each new connection or request.

A good host does more than rotate through tables. They send fewer guests to tonight's slow waiter, skip a table being cleaned, and let a waiter whose shift is ending finish current guests without taking new ones. Regulars may ask for their favourite waiter, but if every regular does, one waiter is swamped while others stand idle.

Each of those habits maps to a real feature:

| Restaurant host | Load balancer |
|---|---|
| Rotating tables | Round robin |
| Fewer guests to the slow waiter | Least outstanding requests |
| Skipping a table being cleaned | Health checks |
| Shift ending, finish current guests | Connection draining |
| Regulars asking for one waiter | Sticky sessions |
| A second host if the first faints | High availability pair |

Now picture a toll plaza on the Mumbai-Pune expressway instead. The toll operator never opens your car. They see a vehicle, wave it into a lane, and move on. That is an L4 load balancer: it sees packets and connections (IP addresses and ports) and forwards them fast without reading the HTTP request inside. The restaurant host who reads your booking name and seats you in the family section is an L7 load balancer: it reads the request (path, headers, cookies) and routes on what it says.

Most production systems use both. An L4 layer spreads raw connections across a fleet of L7 proxies, and the L7 proxies route requests to services. When an interviewer asks "where is the load balancer in your design?", the strong answer names which layer, why, and what happens when it fails.

## Build it from scratch

Start with the simplest thing and add pieces only when something breaks.

### Step 1: one server

```text
client ---> api.example.com (1 VM, Node)
```

One VM runs Node, and DNS points straight at it. This works until the VM's CPU is full, the VM is rebooted for a kernel patch, or a bad deploy crashes the process. Every one of those is a full outage. You also cannot deploy without downtime, because there is nowhere else for traffic to go.

### Step 2: DNS round robin

Add three VMs and publish three A records for `api.example.com`. Resolvers hand out the records in rotating order, so clients spread across the servers.

```text
           +--> 10.0.0.1
client --> DNS: 3 A records --> 10.0.0.2
           +--> 10.0.0.3
```

This is free and needs no new box, which is why it is still used for coarse spreading across regions. It breaks in three ways. First, DNS has no idea whether a server is alive, so a dead IP keeps receiving a third of the traffic. Second, removing a record does not take effect quickly: resolvers and clients cache answers for the TTL and some ignore it, so a 60 second TTL can still mean traffic for many minutes. Third, the balance is coarse. One large corporate resolver can send thousands of users to the same IP.

### Step 3: an L4 load balancer

Put one machine with a single public virtual IP (VIP) in front. Clients connect to the VIP. For each new TCP connection, the balancer picks a backend and forwards every packet of that connection to it.

```text
client --> VIP (L4 LB) --+--> node-1
                         +--> node-2
                         +--> node-3
```

Now the balancer can health-check backends and stop sending new connections to a dead one within seconds. It is fast because it never parses HTTP. But it balances connections, not requests. A browser that opens one keep-alive connection and sends 500 requests puts all 500 on one server. It also cannot route `/payments` to one service and `/search` to another, and each backend must terminate TLS itself.

### Step 4: an L7 load balancer

Replace or extend the L4 box with a reverse proxy such as Nginx, HAProxy, Envoy or AWS ALB. It accepts the client's TCP connection, terminates TLS, parses each HTTP request, and opens its own connections to the backends.

```text
client --TLS--> L7 proxy --HTTP--> payments svc
                   |  path /payments
                   +--------------> search svc
                      path /search
```

Now each request can go to a different backend, so long keep-alive connections no longer pin load. The proxy can route by path, host or header, retry a failed idempotent request on another server, add `X-Forwarded-For`, compress responses and enforce timeouts. The cost is CPU (TLS handshakes and parsing), memory for two connections per client, and a few hundred microseconds to a few milliseconds of extra latency. The big new problem is that the proxy is itself one machine. If it dies, everything dies.

### Step 5: highly available balancers

The classic fix is an active-passive pair. Two balancers share a floating VIP using VRRP (for example with keepalived). If the active one stops sending heartbeats, the passive one claims the VIP within a second or two. Connections tracked only on the dead box are lost unless state is synced.

At larger scale, teams go active-active. Routers use ECMP (equal-cost multi-path) to spread packets across many L4 balancers that all announce the same VIP. Because any balancer may receive any packet, they pick backends with consistent hashing on the connection's addresses and ports, so every balancer makes the same choice. Google's Maglev and GitHub's GLB work this way.

### Step 6: global traffic

Users in Chennai and Frankfurt should not cross the planet to reach you. GeoDNS returns a regional address based on the resolver's location. Anycast has many sites announce the same IP over BGP, so internet routing delivers each user to the nearest site. A global server load balancer (GSLB) adds health and capacity awareness, shifting users away from a sick region.

## Under the hood

### What an L4 balancer does to a packet

A TCP connection is identified by its 5-tuple: source IP, source port, destination IP, destination port, protocol. When the first packet (the SYN) of a new connection reaches the VIP, the balancer picks a backend and writes an entry in its connection tracking table: "this 5-tuple goes to node-2". Every later packet of that connection is looked up in the table and sent to the same backend. Without this table, packets of one connection would scatter across servers and the TCP stream would break.

How it forwards depends on the mode:

- **NAT mode.** The balancer rewrites the destination IP from the VIP to the backend IP (DNAT). Replies must come back through the balancer so it can rewrite the source back to the VIP. Often it also rewrites the source address (SNAT) so the backend replies to the balancer. The side effect is that your app sees the balancer's IP, not the client's. Fixes are the PROXY protocol header or a balancer that preserves client IPs, such as AWS NLB with instance targets.
- **Direct server return (DSR).** The balancer leaves the IP header alone and only changes where the packet goes, or wraps it in a tunnel such as GRE or GUE. The backend has the VIP configured on a loopback interface, so it accepts the packet and replies directly to the client, bypassing the balancer. For video and downloads, responses are often 10 to 100 times larger than requests, so the balancer handles only the small inbound half. Maglev, GLB and Katran all use this.

Tracking costs a few hundred bytes per entry, so 10 million connections need gigabytes, and a SYN flood fills the table with junk. Large L4 balancers therefore pair tracking with consistent hashing: a balancer that restarts and loses its table still sends most packets to the right backend.

### What an L7 balancer does to a request

An L7 proxy runs two independent connections. On the client side it completes the TCP and TLS handshakes, so it holds the certificate and private key. Once it has the full request line and headers, it matches a route (host `api.example.com`, path prefix `/v1/orders`), picks a backend from that route's pool, and sends the request over a pooled, already-open backend connection.

Because it sees whole requests, it can:

- Add headers: `X-Forwarded-For` (client IP chain), `X-Forwarded-Proto` (http or https), a request ID.
- Retry: if a backend resets the connection before responding, resend an idempotent request (GET, or a POST with an idempotency key) to another backend. Retries must be capped. A retry budget of about 10 to 20 percent of traffic stops a slow outage turning into a retry storm that triples load.
- Enforce timeouts per route and cap request body size.
- Balance per request, even when one client sends everything over one HTTP/2 connection.

### The algorithms

- **Round robin.** Next backend in order. Best when servers are identical and requests cost about the same.
- **Weighted round robin.** Server with weight 3 gets three times the traffic of weight 1. Use for mixed instance sizes or canaries, for example 5 percent of traffic to the new version.
- **Least connections.** Pick the backend with the fewest open connections. Wins for long-lived connections such as WebSockets where duration varies.
- **Least outstanding requests.** Pick the backend with the fewest in-flight requests. When one server slows down (garbage collection pause, noisy neighbour), its in-flight count rises and it gets fewer new requests automatically. AWS ALB offers this.
- **Power of two choices (P2C).** Pick two backends at random and send to the less loaded one. With purely random choice across many servers, the busiest server ends up far above average; checking just two random candidates shrinks that gap dramatically. It also avoids herding: if 50 proxy instances all run least-connections with slightly stale counts, they all pick the same "least loaded" server at once. Envoy uses P2C for its least-request policy.
- **Consistent hashing.** Hash a key (client IP, user ID, cache key) to a backend so the same key lands on the same backend. When one of N backends leaves, only about 1/N of keys move. Ring hash places many virtual nodes per server on a circle. Maglev hashing fills a fixed lookup table (65,537 entries in the paper) so load is nearly even and lookups are one array read. Rendezvous hashing scores every backend for each key and picks the highest. Use hashing when backends hold per-key state, such as a cache.

### Health checks, slow start, draining

Active checks send a probe (for example `GET /healthz` every 10 seconds) and mark a backend unhealthy after N failures in a row and healthy after M successes. Passive checks watch real traffic and eject a backend that returns errors or resets connections; Envoy calls this outlier detection. Use both: active checks catch a server receiving no traffic, passive checks react within a few requests.

Slow start ramps a new backend's share from near zero over 30 to 120 seconds so a cold JIT, empty cache or new connection pool is not hit with full load. Draining (AWS calls it deregistration delay) stops new requests to a backend being removed but lets in-flight ones finish, up to a deadline.

## In your stack

### Express behind Nginx

```nginx
upstream api {
  least_conn;
  server 10.0.1.11:3000 max_fails=3 fail_timeout=10s;
  server 10.0.1.12:3000 max_fails=3 fail_timeout=10s;
  server 10.0.1.13:3000 max_fails=3 fail_timeout=10s;
  keepalive 64;              # idle pooled conns per worker
  keepalive_timeout 60s;     # nginx closes idle upstream conns
}

server {
  listen 443 ssl;
  server_name api.example.com;
  ssl_certificate     /etc/ssl/api.crt;
  ssl_certificate_key /etc/ssl/api.key;

  location / {
    proxy_pass http://api;
    proxy_http_version 1.1;          # required for upstream keepalive
    proxy_set_header Connection "";  # do not forward "close"
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_connect_timeout 2s;
    proxy_read_timeout 30s;
    proxy_next_upstream error timeout http_502 http_503;
    proxy_next_upstream_tries 2;
  }
}
```

Open-source Nginx has passive health checks only (`max_fails`, `fail_timeout`). Active checks need Nginx Plus, HAProxy, Envoy or a cloud balancer. Note that `proxy_next_upstream` does not retry POST and other non-idempotent methods by default, which is what you want.

### Node server settings and graceful shutdown

The rule: Node must keep idle connections open longer than the balancer does, so the balancer is always the side that closes them. Node's default `keepAliveTimeout` is 5 seconds. ALB's default idle timeout is 60 seconds. Nginx above uses 60 seconds.

```ts
import express from 'express';
import http from 'node:http';

const app = express();
app.set('trust proxy', 1); // exactly one proxy hop in front

let draining = false;
let dbReady = false; // set true once the Mongo pool connects

app.get('/livez', (_req, res) => res.sendStatus(200));
app.get('/readyz', (_req, res) => {
  if (draining || !dbReady) return res.sendStatus(503);
  res.sendStatus(200);
});

app.use((req, res, next) => {
  if (draining) res.set('Connection', 'close');
  next();
});

app.get('/whoami', (req, res) => {
  res.json({ ip: req.ip, proto: req.protocol, pid: process.pid });
});

const server = http.createServer(app);
server.keepAliveTimeout = 65_000; // > LB idle timeout (60s)
server.headersTimeout = 66_000;   // > keepAliveTimeout
server.listen(3000);

process.on('SIGTERM', () => {
  draining = true; // readiness now fails
  // Wait for the LB to see 503s and stop routing to us.
  // 10s wait + 15s max drain = 25s, under the 30s
  // ALB deregistration delay and k8s grace period.
  setTimeout(() => {
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(1), 15_000).unref();
  }, 10_000);
});
```

### Health endpoint design

Split liveness from readiness. `/livez` answers "is the process alive?" and must not touch dependencies; a failure means restart me. `/readyz` answers "should I receive traffic?" It checks things this instance owns: its DB pool is connected, warm-up finished, not draining. Do not make readiness fail just because a shared dependency is slow. If Mongo is degraded and every instance fails readiness, the balancer has no healthy targets. ALB then fails open and sends to all of them anyway; Envoy enters panic mode when fewer than 50 percent of hosts are healthy. Either way, a deep check bought you nothing.

### trust proxy and X-Forwarded-For

Behind a proxy, `req.ip` is the proxy's address. With `trust proxy` set to the number of hops you control, Express reads `X-Forwarded-For` from the right, skipping that many trusted hops. Never set it to `true` on a public endpoint: the leftmost entry is whatever the client typed, so a rate limiter keyed on it can be bypassed with a fake header. For CloudFront then ALB, that is 2 hops.

### AWS ALB settings that matter

```text
Target group
  protocol HTTP, port 3000
  algorithm least_outstanding_requests
  health check GET /readyz
    interval 10s, timeout 5s
    healthy 2, unhealthy 2
  slow_start 30s
  deregistration_delay 30s
Load balancer
  idle_timeout 60s
```

The ALB default deregistration delay is 300 seconds, which makes deploys slow; 30 seconds suits APIs whose requests finish in under 10 seconds. Keep the SIGTERM wait in Node shorter than the delay.

## Hands-on lab

### Phone thought-lab

Work these on paper or in your head.

1. You have 3 Node instances behind round robin. Each handles 400 requests per second comfortably, at 60 percent CPU. Peak traffic is 1,500 requests per second. How many instances do you need so that losing one at peak is safe? (Even with all 3 up, each takes 500, so no. You need ceil(1500 / 400) = 4 healthy instances, plus 1 spare for N+1, so 5. Across 3 availability zones, losing a whole zone means 4 must survive in 2 zones, so 2 per zone, 6 in total.)
2. A mobile app opens one HTTP/2 connection at startup and keeps it for 30 minutes. You put an L4 balancer in front of 10 pods and scale to 20. What fraction of existing traffic moves to the new pods? (Close to zero until clients reconnect.)
3. Your ALB health check interval is 30 seconds with an unhealthy threshold of 2. A pod crashes. Roughly how long until it stops getting traffic, and what fails in between? (Up to about 60 seconds of failed requests, unless passive failure handling or retries hide them.)
4. Sketch the timeline of a rolling deploy for one instance: SIGTERM, readiness fails, balancer notices, in-flight requests finish, process exits. Where does a request get dropped if the Node wait is shorter than the time the balancer needs to notice?

### Laptop lab

Run three Node containers behind Nginx, kill one under load, and watch what happens.

```text
mkdir lb-lab && cd lb-lab
# create server.js, nginx.conf, compose.yaml
docker compose up -d
for i in $(seq 6); do
  curl -s localhost:8080/whoami; echo
done
npx autocannon -c 50 -d 30 localhost:8080/whoami
# in a second terminal, during the run:
docker compose stop app2
docker compose logs -f nginx
```

The three files:

```js
// server.js, Node built-ins only, no npm install
const http = require('node:http');
const os = require('node:os');

const server = http.createServer((req, res) => {
  if (req.url === '/healthz') return res.end('ok');
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ host: os.hostname() }));
});
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.listen(3000);

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => process.exit(1), 10_000).unref();
});
```

```yaml
# compose.yaml
services:
  app1: &app
    image: node:22-alpine
    working_dir: /app
    volumes: ["./server.js:/app/server.js:ro"]
    command: ["node", "server.js"]
  app2: *app
  app3: *app
  nginx:
    image: nginx:1.27-alpine
    ports: ["8080:80"]
    volumes: ["./nginx.conf:/etc/nginx/conf.d/default.conf:ro"]
    depends_on: [app1, app2, app3]
```

```nginx
# nginx.conf
upstream api {
  server app1:3000 max_fails=1 fail_timeout=10s;
  server app2:3000 max_fails=1 fail_timeout=10s;
  server app3:3000 max_fails=1 fail_timeout=10s;
  keepalive 16;
}
server {
  listen 80;
  location / {
    proxy_pass http://api;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_next_upstream error timeout;
  }
}
```

Things to observe: the curl loop rotates hostnames; autocannon's error and non-2xx counts when `app2` stops (`stop` sends SIGTERM, so compare with `docker compose kill app2`, which sends SIGKILL); the `upstream ... failed` lines in the Nginx log; and how `proxy_next_upstream` hides most failures by retrying on another server. Open-source Nginx only notices a dead server when a real request to it fails, which is passive health checking in action.

To reproduce the keep-alive 502, change Node to `server.keepAliveTimeout = 1000`, add `keepalive_timeout 60s;` to the upstream block, set `proxy_next_upstream off;`, restart, and send one request per second so connections sit idle for about the timeout:

```text
for i in $(seq 120); do
  curl -s -o /dev/null -w "%{http_code}\n" \
    localhost:8080/
  sleep 1
done | sort | uniq -c
```

This is a timing race, so results vary. Nginx notices most closed idle connections before reusing them, so you may see only a handful of 502s, or none until you try sleep values just around the timeout, such as 0.95 or 1.05 seconds. ALB hits the race more often, which is why the production rule matters. Put the timeout back to 65 seconds and the race cannot happen, because Nginx always closes first.

## How real companies use it

- [Google's Maglev](https://research.google/pubs/maglev-a-fast-and-reliable-software-network-load-balancer/) is a software network load balancer on ordinary Linux servers. Routers spread packets across many Maglevs with ECMP, and each Maglev uses consistent hashing plus connection tracking so any machine picks the same backend. Google reports that a single Maglev machine can saturate a 10Gbps link with small packets and that Maglev has served Google's traffic since 2008. It also powers Google Cloud's network load balancing.
- [GitHub's GLB Director](https://github.blog/engineering/infrastructure/glb-director-open-source-load-balancer/) splits balancing into a stateless director tier and a proxy tier running HAProxy. Directors use rendezvous hashing to choose a primary and a secondary proxy for each flow, and a proxy that does not hold a connection's state forwards the packet to the secondary, a "second chance" that keeps connections alive while proxies are drained or added. GitHub says it serves tens of thousands of requests every second from its edge this way.
- [Cloudflare's Unimog](https://blog.cloudflare.com/unimog-cloudflares-edge-load-balancer/) shows anycast and connection-level balancing together. Cloudflare's data centers in 200+ cities announce the same IP addresses, so routing picks the data center. Inside it, Unimog runs on every server as an XDP program in the Linux kernel and moves connections between servers based on measured load, because not all connections cost the same CPU.
- [Meta's Katran](https://engineering.fb.com/2018/05/22/open-source/open-sourcing-katran-a-scalable-network-load-balancer/) replaced an L4 balancer built on the IPVS kernel module with one built on XDP and eBPF, fast enough to run on the same machines as the backends instead of on dedicated boxes.
- [Dropbox's Bandaid proxy](https://dropbox.tech/infrastructure/enhancing-bandaid-load-balancing-at-dropbox-by-leveraging-real-time-backend-server-load-information) is an in-house L7 gateway that balances most user requests to backend services. Dropbox found that round robin and least connections left some backends fully loaded at peak, because many Bandaid instances each saw only part of the traffic. They had backends report real-time load in responses and fed it into Bandaid's random N choices method, the same idea as power of two choices.
- [JioHotstar](https://blog.hotstar.com/orchestrating-jiohotstar-traffic-the-difference-between-a-loading-spinner-and-a-winning-six-8a385b01380e) applies weighted balancing one level up, across CDNs, for live cricket. Its post says a live event requires upwards of 60–80 Tbps of bandwidth. A steering service scores each CDN per user cohort with smoothed metrics, shifts weights gradually, caps how fast a CDN's share can change, and never drops a working CDN to zero so its caches stay warm for instant failover.
- Generic pattern: a typical Indian fintech or food-delivery stack on AWS runs Route 53 for DNS, CloudFront or a WAF at the edge, an ALB per environment routing by host and path to ECS or EKS services, and an NLB where static IPs or raw TCP are needed, such as a bank partner that whitelists IP addresses.

## When it breaks

### 502s during every deploy, and randomly at night

An Express service behind ALB shows a steady trickle of 502s, around 0.1 percent of requests, worse at low traffic and during deploys. Node's `keepAliveTimeout` is the default 5 seconds; ALB's idle timeout is 60 seconds. After 5 idle seconds Node closes the socket. ALB, believing the connection is still good for 55 more seconds, sends the next request on it at the same moment and gets a reset. Deploys make it worse because the old process exits with live connections still open.

**Answer:** Make the app the last to close: set `server.keepAliveTimeout` above the balancer's idle timeout (65 seconds for a 60 second ALB) and `headersTimeout` slightly higher. Add a graceful shutdown that fails readiness, waits for the balancer to stop routing, then closes. Check ALB metrics: these errors appear as `HTTPCode_ELB_502_Count` with matching target connection errors.

### Health check green while the database is down

A Mongo primary fails over and is unreachable for 90 seconds. All 12 pods keep passing `/health`, which just returns 200. The balancer keeps sending traffic, and every request waits for the Mongo driver timeout and returns 500. Users see 90 seconds of slow errors. The team "fixes" it by making `/health` ping Mongo. Next failover, all 12 pods fail health checks at once, the balancer has nothing healthy and fails open, and Kubernetes also restarts pods because liveness used the same endpoint.

**Answer:** Liveness checks only the process. Readiness checks instance-local readiness. Handle shared dependency failure in the app: short driver timeouts, a circuit breaker, and fast 503s with `Retry-After`, so the balancer and clients get a clear, cheap answer instead of hanging.

### One gRPC pod at 95 percent CPU, nine others idle

A Node gateway calls a Go recommendation service over gRPC through a Kubernetes ClusterIP Service. After scaling from 3 to 10 pods, CPU on the original pods stays at 95 percent and the new pods are near zero. kube-proxy balances connections at L4. gRPC opens one HTTP/2 connection per channel and multiplexes all calls over it, so each gateway instance stays pinned to whichever pod it reached first.

**Answer:** Balance per request. Options: put an L7 proxy that speaks HTTP/2 in the path (Envoy, a service mesh sidecar, or ALB with gRPC target groups); use client-side balancing with a headless Service so the client sees all pod IPs and uses the `round_robin` policy; or set a server-side maximum connection age (for example 5 minutes) so clients reconnect and redistribute.

### Sticky sessions make one node melt

An admin dashboard keeps sessions in process memory, so the team enables ALB cookie stickiness. During a 9 a.m. deploy, 300 operators log in while two of three nodes restart, and most stick to the one node that was up. It runs at 4 times the load of the others all day, and when it is replaced, those sessions are lost.

**Answer:** Move session state to Redis or a signed token so any instance can serve any request, then turn stickiness off. If stickiness is unavoidable (for example for a WebSocket server holding room state), use consistent hashing on a stable key and plan for rebalancing.

## Trade-offs and decision guide

### L4 versus L7

| Need | Pick |
|---|---|
| Raw TCP/UDP, game servers, MQTT | L4 (NLB) |
| Static IPs for partner allow-lists | L4 (NLB) |
| Millions of connections, low CPU | L4 |
| Path or host routing, many services | L7 (ALB, Nginx, Envoy) |
| Per-request balancing for HTTP/2, gRPC | L7 |
| TLS termination, WAF, auth at the edge | L7 |
| End-to-end TLS the LB must not see | L4 passthrough |

L4 is cheaper per byte and adds almost no latency, but it is blind to requests. L7 sees everything and can fix many problems (retries, routing, observability), at the price of CPU, an extra connection hop and holding your TLS keys. The common answer for a large system is both: L4 at the edge to spread connections over a fleet of L7 proxies.

### Which algorithm

- Identical stateless servers, short requests: round robin. It is predictable and easy to debug.
- Variable request cost, or occasional slow instances: least outstanding requests or P2C. This is the best default for most APIs.
- Many independent balancer instances (sidecars, many proxies): P2C, because it resists herding on stale load data.
- Long-lived connections with varied lifetimes: least connections.
- Per-key state on the backend (cache shards, chat rooms): consistent hashing, with bounded load if hot keys exist.
- Canary or mixed hardware: weighted.

### Managed versus self-run

Cloud balancers (ALB, NLB, GCP's Application and Network load balancers) scale automatically, integrate with certificates and autoscaling groups, and remove an on-call burden. Their limits are fewer knobs, per-hour plus per-capacity-unit pricing, and slower config changes. Self-run Nginx, HAProxy or Envoy give full control (custom retries, Lua or filters, fine-grained timeouts) but you own their availability. Kubernetes blends both: a Service of type LoadBalancer provisions a cloud L4 balancer, an Ingress or Gateway controller runs L7 routing inside the cluster, and a ClusterIP Service gives L4 balancing between pods.

### Global options

GeoDNS is simple and works with any protocol but reacts slowly because of caching. Anycast reacts at routing speed and absorbs DDoS well but needs your own address space and BGP, which is why most teams get it from a CDN or cloud provider (Cloudflare, Google's global load balancer, AWS Global Accelerator). Active-active multi-region also needs data replication, which is the hard part. That is DDIA chapter 6's territory.

## Interview angle

### How it is asked

Load balancing rarely gets its own question. It shows up inside "design a ride-hailing backend" or "design a payment gateway" when you draw the box between clients and services. Interviewers at Amazon, Flipkart or Razorpay then probe it: "Which kind is it? What happens when it fails? How does it know a server is down?" At Uber or Google, expect deeper follow-ups on L4 internals or gRPC.

### Follow-up ladder

1. Why do you need a load balancer here? (Scale out, remove single points of failure, zero-downtime deploys.)
2. L4 or L7, and why? (L7 for HTTP APIs with routing and per-request balancing; L4 for raw TCP, static IPs, extreme throughput.)
3. Which algorithm? (Least outstanding requests or P2C for APIs, consistent hashing for stateful shards.)
4. How do you detect failures? (Active plus passive checks, thresholds, liveness versus readiness.)
5. How do you deploy without errors? (Readiness fails first, draining, keep-alive timeouts, slow start.)
6. The load balancer itself fails. Now what? (Active-passive VIP with VRRP, or active-active with ECMP and consistent hashing, or a managed balancer that is itself a distributed fleet.)
7. Users are global. (GeoDNS or anycast, GSLB with health, regional failover and its data consistency costs.)
8. Your gRPC services are imbalanced. (Long-lived HTTP/2 connections, L7 or client-side balancing, max connection age.)

### Talking points that signal seniority

- The 502 keep-alive race and the rule that the app's keep-alive timeout must exceed the balancer's idle timeout.
- Health checks that avoid shared dependencies, and why fail-open exists.
- Capacity math with N+1 headroom per availability zone.
- Client IPs via `X-Forwarded-For` and a correct `trust proxy` setting.
- Retries with budgets and idempotency.

### Red flags

- Drawing one load balancer box and never saying how it stays up.
- Using sticky sessions to work around in-memory state.
- Saying round robin is fine for WebSockets or gRPC without discussing connection lifetimes.
- Retrying POST requests at the proxy with no idempotency key.
- Claiming DNS failover is instant.

## Check yourself

1. Why does an L4 balancer need a connection tracking table, and what happens to existing connections if it loses that table with and without consistent hashing?
2. In DSR mode, why does the backend need the VIP configured on a loopback interface, and why is DSR attractive for video streaming?
3. An Express app behind ALB uses Node defaults. Explain step by step how a 502 happens and the two settings that fix it.
4. You run 40 Envoy sidecars, each balancing to the same 20 backends. Why might least connections perform worse than power of two choices here?
5. A Kubernetes deployment uses one endpoint for liveness and readiness, and that endpoint pings Redis. Describe what happens when Redis is unreachable for 2 minutes.
6. You need to route `/payments` to one service and `/catalog` to another, and a bank partner needs a fixed IP to whitelist. What do you put at the edge on AWS?

### Answers

1. Packets of one TCP connection must all reach the same backend, so the balancer records 5-tuple to backend on the first packet. If the table is lost and backends are chosen by round robin or load, later packets go to random backends, which reset the connections. With consistent hashing on the 5-tuple, the same backend is recomputed, so most connections survive as long as the backend set has not changed.
2. The balancer forwards the packet still addressed to the VIP, so the backend must accept traffic for that address without announcing it on the network (which would conflict with the balancer). It then replies directly to the client. Video responses are far larger than requests, so the balancer handles only the small inbound side and its capacity goes much further.
3. Node closes idle keep-alive sockets after 5 seconds. ALB keeps idle connections for 60 seconds and may send a request on a socket at the moment Node closes it, gets a reset and returns 502. Set `keepAliveTimeout` above 60 seconds (for example 65 seconds) and `headersTimeout` just above that.
4. Each sidecar sees only its own connections, so all 40 may agree on the same "least loaded" backend and flood it together (herding). P2C picks two random candidates per request, so choices are spread out while still avoiding overloaded backends.
5. All pods fail readiness and are removed from Service endpoints, so the service has no endpoints and every request fails. Liveness also fails, so Kubernetes restarts all pods repeatedly, adding cold starts on top. Split the endpoints and keep Redis out of liveness.
6. An NLB with Elastic IPs gives the static addresses. Behind it, an ALB as an NLB target (supported on AWS) does path routing. Alternatively, if the partner only needs one API, a dedicated NLB for that integration, with the ALB serving everything else.

## Resources

- [Supported load balancers, Envoy documentation](https://www.envoyproxy.io/docs/envoy/latest/intro/arch_overview/upstream/load_balancing/load_balancers) (doc, needs network): Clear definitions of round robin, least request with P2C, ring hash, Maglev and random, with their trade-offs.
- [Edit load balancer attributes for your Application Load Balancer](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/edit-load-balancer-attributes.html) (doc, needs network): Official source for the ALB idle timeout, its 60 second default and the advice to set the app timeout higher.
- [Edit target group attributes for your Application Load Balancer](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/edit-target-group-attributes.html) (doc, needs network): Deregistration delay, slow start, routing algorithms and sticky sessions on ALB target groups.
- [Using nginx as HTTP load balancer](https://nginx.org/en/docs/http/load_balancing.html) (doc, needs network): Short official guide to upstream methods, weights and passive health checks in open-source Nginx.
- [Express behind proxies](https://expressjs.com/en/guide/behind-proxies.html) (doc, needs network): Exactly how the trust proxy setting reads X-Forwarded-For and which values are safe.
- [Maglev: A Fast and Reliable Software Network Load Balancer](https://research.google/pubs/maglev-a-fast-and-reliable-software-network-load-balancer/) (paper, needs network): Google's paper on ECMP, consistent hashing and connection tracking in a software L4 balancer.
- [GLB, GitHub's open source load balancer](https://github.blog/engineering/infrastructure/glb-director-open-source-load-balancer/) (blog, needs network): Very readable walk through ECMP, stateless directors, rendezvous hashing and draining without broken connections.
- [Unimog, Cloudflare's edge load balancer](https://blog.cloudflare.com/unimog-cloudflares-edge-load-balancer/) (blog, needs network): Anycast plus an XDP-based L4 balancer that balances on measured server load.
- [Open-sourcing Katran, a scalable network load balancer](https://engineering.fb.com/2018/05/22/open-source/open-sourcing-katran-a-scalable-network-load-balancer/) (blog, needs network): Meta's move from IPVS to XDP and eBPF, with DSR and colocated balancers.
- [Enhancing Bandaid load balancing at Dropbox](https://dropbox.tech/infrastructure/enhancing-bandaid-load-balancing-at-dropbox-by-leveraging-real-time-backend-server-load-information) (blog, needs network): Why classic algorithms fail with many proxies and how real-time backend load fixes it.
- [gRPC Load Balancing](https://grpc.io/blog/grpc-load-balancing/) (blog, needs network): Proxy versus client-side balancing for gRPC and why L4 balancing pins HTTP/2 connections.
- [Orchestrating JioHotstar Traffic](https://blog.hotstar.com/orchestrating-jiohotstar-traffic-the-difference-between-a-loading-spinner-and-a-winning-six-8a385b01380e) (blog, needs network): Weighted, health-aware steering across CDNs for live cricket at Indian scale.
- [Load Balancing, an interactive essay by Sam Rose](https://samwho.dev/load-balancing/) (blog, needs network): Animated simulations of round robin, weighted and least connections that make the differences visible.
- [Load balancing in Layer 4 vs Layer 7 with HAPROXY Examples](https://www.youtube.com/watch?v=aKMLgFVxZYk) (video, needs network): Hussein Nasser compares L4 and L7 balancing with working HAProxy configurations.
- [What is a Load Balancer?](https://www.youtube.com/watch?v=sCR3SAVdyCc) (video, needs network): Short IBM Technology explainer, good as a first pass before this lesson.

## Go deeper with AI

```text
I am a senior Node.js engineer with little infra
experience. Act as a staff SRE. Walk me through one
HTTPS request from a phone to an Express pod behind
AWS ALB and EKS, hop by hop: DNS, TCP, TLS, ALB rule
match, target pick, kube-proxy, pod. At each hop, tell
me what state is kept, what timeout applies, and one
way it fails. Then quiz me with 5 questions.
```

```text
Interview me for SDE-2 at Flipkart. Ask me to design
the load balancing layer for a flash sale API with
10x normal traffic for 15 minutes. Ask one follow-up
at a time from the ladder: L4 vs L7, algorithm,
health checks, deploys, LB failure, multi-region,
gRPC between services. After each answer, grade it
and say what a strong candidate would add.
```

```text
Review this Node graceful shutdown and Nginx upstream
config for request drops during a rolling deploy.
List every race (keep-alive, readiness lag, in-flight
requests, retries) with the timeline in seconds, and
give corrected code. Paste config below:
```

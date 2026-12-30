---
id: sd-case-ride-matching
track: system-design
module: Case Studies
kind: case
order: 31
title: Case Study - Ride Matching (Uber-style)
summary: Design driver location ingestion, geo-indexing with geohash or H3, and a dispatch system that matches riders to drivers in seconds.
---

## Why it matters

Ride matching is a standard prompt at Uber, Ola, Rapido, Swiggy/Zomato (delivery partner assignment) and Google Maps-adjacent teams. It tests three things that most CRUD-style designs don't: a very high write rate of ephemeral data (locations), spatial indexing, and a contended assignment problem (two riders must not get the same driver; one driver must not get two offers). Interviewers expect real numbers for update rates and cell sizes, and a clear story for what lives in memory vs durable storage.

## Requirements

### Functional

- Drivers go online/offline and stream their location while online.
- Rider requests a ride from a pickup point; sees nearby cars on the map before requesting.
- System finds a suitable driver and sends an offer; driver accepts or declines within ~15 s; on decline or timeout, try the next driver.
- Trip lifecycle: requested, driver assigned, arrived, started, completed, cancelled.
- Rider sees driver's live location during pickup and trip.
- Out of scope: pricing/surge internals (mention), payments (see the payments case study), routing engine internals.

### Non-functional

- Match latency: p95 under 5 s from request to first offer sent.
- Location freshness: driver positions used for matching are under ~5-10 s old.
- No double assignment: a driver has at most one active offer and one active trip.
- Availability over consistency for locations (a slightly stale position is fine); strong consistency for trip and driver assignment state.
- Multi-city, deployable per region; one city's failure should not affect others.

### Scale estimates

- 5 M drivers registered, 1.5 M online at global peak.
- Location update every 4 s per online driver: 1.5 M / 4 = **375k updates/s**. Each update about 100 bytes: 37.5 MB/s ingest.
- Rides: 25 M/day = 290/s average; peak about 3x, roughly **1,000 ride requests/s** globally. A large city (Bengaluru, São Paulo) might see 100-200/s at peak.
- "Nearby cars" map views: riders open the app far more than they book, about 10x requests, so 10k/s reads at peak, each a radius query.
- Storage: latest location per driver is 1.5 M x 100 bytes = 150 MB, trivially in memory. Location history for trips and disputes: 375k/s x 100 B x 86,400 = 3.2 TB/day raw, stored compressed in a cheap columnar/object store, not the hot path.

The implication to say aloud: "Latest location is small but extremely write-heavy and ephemeral, so it belongs in memory, partitioned by geography. Trip state is low volume but must be consistent, so it goes in a transactional store."

## High-level design

```
 Driver app --(WebSocket / HTTP2, every 4 s)--> +-------------------+
                                                | Location Gateway  |
                                                | auth, validate,   |
                                                | drop stale/jumpy  |
                                                +---------+---------+
                                                          | key = driverId
                                                          v
                                                    +-----------+
                                                    | Kafka     |----> history sink -> S3/Parquet
                                                    | locations |
                                                    +-----+-----+
                                                          |
                                                          v
                                               +---------------------+
                                               | Location Index      |
                                               | (sharded by city /  |
                                               |  H3 cell, in-memory |
                                               |  or Redis GEO)      |
                                               +----------+----------+
                                                          ^ nearby(cell, k)
 Rider app -- POST /rides --> +--------------+            |
                              | Ride Service |---->+------+--------+     +------------------+
                              | trip state   |     | Dispatch      |---->| ETA / Routing    |
                              | (Postgres)   |<----| candidates,   |     | service          |
                              +------+-------+     | rank, offer,  |     +------------------+
                                     |             | driver lock   |
                                     |             +------+--------+
                                     |                    | offer push
                                     v                    v
                               Kafka trip events    Push / WebSocket gateway --> Driver app
```

## Deep dives

### Geo-indexing with geohash and H3

The query is "drivers within ~2-3 km of this point that are available", run 10k+ times per second while 375k updates/s move drivers around. A plain B-tree on (lat, lng) can't do 2D proximity well. Options:

**Geohash** interleaves latitude and longitude bits into a base32 string; a shared prefix means nearby (mostly). Cell sizes:

| Precision | Approximate cell size |
|---|---|
| 5 | 4.9 km x 4.9 km |
| 6 | 1.2 km x 0.6 km |
| 7 | 153 m x 153 m |

Search the rider's cell plus its 8 neighbours, because a driver 50 m away can sit in a different cell with a completely different prefix (edge problem). Redis GEO commands (`GEOADD`, `GEOSEARCH ... BYRADIUS 3 km`) use a 52-bit geohash as the sorted set score and handle the neighbour lookup for you.

**H3** (Uber's hexagonal grid) divides the earth into hexagons at 16 resolutions. Useful ones:

| Resolution | Avg edge | Avg area |
|---|---|---|
| 7 | 1.2 km | 5.2 km² |
| 8 | 0.46 km | 0.74 km² |
| 9 | 0.17 km | 0.11 km² |

Why hexagons: every neighbour is the same distance from the centre, so "k-ring" expansion (cells within k steps) approximates a circle well and is uniform. Squares have diagonal neighbours at 1.4x the distance. H3 is also good for aggregating supply/demand per cell for surge pricing.

**Quadtree / S2**: adaptive cells that split where density is high (Google S2 uses a Hilbert curve on cube faces). Good when density varies a lot (city centre vs suburbs).

A practical design: per city, an in-memory index keyed by H3 res-8 cell -> set of available driver IDs, plus a map driverId -> (lat, lng, cell, status, updatedAt). Query: compute the rider's cell, take k-ring 1 (7 cells, about 5 km²), and if fewer than N candidates, expand to k-ring 2 (19 cells). On each location update, if the cell changed, move the driver between sets.

With Redis, a simpler equivalent per city:

```ts
import Redis from 'ioredis';

const redis = new Redis(process.env.REDIS_URL!);

// On each location update for an available driver.
export async function updateDriver(city: string, driverId: string, lng: number, lat: number) {
  const now = Date.now();
  await redis
    .multi()
    .geoadd(`drivers:avail:${city}`, lng, lat, driverId)
    .zadd(`drivers:seen:${city}`, now, driverId) // last-seen, to evict stale drivers
    .exec();
}

// Candidate search: nearest 20 within 3 km.
export async function nearbyDrivers(city: string, lng: number, lat: number) {
  return (await redis.geosearch(
    `drivers:avail:${city}`,
    'FROMLONLAT', lng, lat,
    'BYRADIUS', 3, 'km',
    'ASC', 'COUNT', 20,
    'WITHDIST',
  )) as [string, string][]; // [driverId, distanceKm]
}

// Periodic sweeper: drivers silent for 30 s are removed from the available set.
export async function evictStale(city: string) {
  const cutoff = Date.now() - 30_000;
  const stale = await redis.zrangebyscore(`drivers:seen:${city}`, 0, cutoff);
  if (stale.length) {
    await redis
      .multi()
      .zrem(`drivers:avail:${city}`, ...stale)
      .zrem(`drivers:seen:${city}`, ...stale)
      .exec();
  }
}
```

A single Redis sorted set for a large city with 100k online drivers handles the read and write rate (about 25k updates/s plus a few thousand searches/s) on one shard; very large cities can split into sub-regions with overlap at the borders.

### Driver location ingestion

- Drivers send updates over a persistent connection (WebSocket or MQTT) to a **location gateway** tier. 1.5 M connections at about 50k per node is 30+ nodes.
- The gateway validates (auth, timestamp not in the future, speed between successive points under, say, 200 km/h to drop GPS jumps) and publishes to Kafka keyed by `driverId`, so updates for one driver stay ordered.
- **Index consumers** read partitions for their cities and update the in-memory/Redis index. Partitioning Kafka by city (or by city plus driver hash) lets each index shard consume only what it owns.
- **History consumers** batch updates into Parquet files on S3 every minute for trip replay, ETA model training and disputes.
- Durability for the latest location doesn't matter: if an index node dies, it rebuilds from the next 4 s of updates. This is why the latest-location store can be memory only.
- Adaptive frequency: send every 4 s while on a trip or available, every 15-30 s when idle and stationary. This cuts write volume by a large factor.
- The rider's live view of their assigned driver is a separate fan-out: the trip's subscribers get that driver's updates pushed through the WebSocket gateway, rather than polling the index.

### Dispatch and preventing double assignment

Steps for one request:

1. **Candidates**: nearby available drivers (k-ring or radius search), filter by vehicle type, rating thresholds, and not already holding an offer.
2. **Rank by ETA**, not straight-line distance. A driver 500 m away across a river or on a one-way flyover can be 12 minutes out. Call the routing/ETA service for the top 10-20 candidates in one batch request.
3. **Offer** to the best driver with a 15 s timeout. On decline/timeout, move to the next.
4. **Lock**: before sending an offer, atomically claim the driver: `SET driver:offer:{id} {rideId} NX PX 20000` in Redis. Losing the race means another dispatcher has them; pick the next candidate.
5. **Accept**: the driver's accept is a conditional update in the ride store: `UPDATE rides SET driver_id = $1, status = 'assigned' WHERE id = $2 AND status = 'searching'` plus `UPDATE drivers SET state = 'on_trip' WHERE id = $1 AND state = 'available'`, in one transaction. The Redis lock prevents duplicate offers; the database transaction is the real guard against double assignment.

**Greedy vs batched matching.** Greedy (each request takes the nearest driver now) is simple but globally poor: rider A takes the driver that rider B, 200 m further, needed most. **Batched matching** collects requests in a city for 1-2 s and solves an assignment problem (bipartite matching minimising total ETA, Hungarian algorithm or heuristics) over riders and candidate drivers. Uber and Lyft both batch. The cost is 1-2 s extra latency.

**Partitioning dispatch**: run dispatch per city (or per region within a city), so state is local and one city's surge doesn't slow others. Each city's dispatcher is a small set of instances with work partitioned by H3 cell; requests near a boundary query neighbour cells owned by another partition (read-only), and the lock + transaction resolve contention.

**Failure handling**: if dispatch crashes mid-search, the ride stays in `searching`; a watchdog re-enqueues rides with no progress for 10 s. Offers expire on their own via the lock TTL.

## Trade-offs

| Decision | Choice | Trade-off |
|---|---|---|
| Latest location store | In memory / Redis, no durability | Fast and cheap; lose up to 4 s on node failure (acceptable) |
| Index | H3 res 8 + k-ring | Uniform neighbours; coarse cells mean more candidates to filter |
| | Redis GEO | Simple, built-in radius search; one sorted set per city is a scaling limit for the largest cities |
| Ranking | ETA from routing engine | Accurate; extra 20-50 ms per batch call and a dependency to protect with a fallback to distance |
| Matching | Batched every 1-2 s | Better global efficiency; adds latency |
| Assignment guard | Redis NX lock + DB conditional update | Lock reduces conflicts cheaply; DB transaction provides correctness |
| Update frequency | 4 s | Fresher positions vs 375k/s ingest; adaptive rate cuts cost |
| Partitioning | By city | Natural isolation; cross-border trips (airport on city edge) need special handling |

## Common mistakes

- Storing every location update in a relational DB as the hot path (375k writes/s).
- Querying only the rider's geohash cell and missing drivers just across the boundary.
- Using straight-line distance as the ranking signal.
- No protection against two riders being matched to the same driver.
- Relying solely on a Redis lock for correctness (TTL expiry or failover can let two dispatchers through).
- Forgetting stale drivers: an app crash leaves a driver "available" forever unless you evict by last-seen.
- One global dispatcher instead of per-city partitioning.
- Not distinguishing the "nearby cars" map view (approximate, cacheable per cell for 2-3 s) from dispatch (exact, per request).

## Practice

1. **Estimate.** A city has 80k online drivers, updates every 4 s, and 150 ride requests/s at peak with 15 candidates per request needing ETA. Compute location writes/s and ETA computations/s. (20k writes/s; 2,250 ETA computations/s, batched into 150 calls/s.)
2. **What breaks if** the Redis node holding a city's driver index fails over and the replica is 2 s behind? What do riders and drivers experience, and how quickly does it recover?
3. Choose between geohash precision 6 and H3 resolution 8 for a city where drivers are dense in the centre and sparse in suburbs. How would you adapt the search radius?
4. Design the "driver declines" and "driver doesn't respond" paths, including how the next offer is chosen and how many attempts before telling the rider no drivers are available.
5. **Out loud, 5 minutes.** Explain to an interviewer how a ride request becomes a confirmed driver assignment, naming every component and every guard against double assignment.

## Interview talking points

- "Location updates are 375k/s globally but the latest-location dataset is only about 150 MB, so it lives in memory, partitioned by city, and is rebuilt from the stream on failure."
- "I index by H3 resolution 8 and search a k-ring, expanding to ring 2 if there are too few candidates; hexagons give uniform neighbour distances."
- "Candidates are ranked by ETA from the routing service, falling back to distance if it's slow."
- "A Redis NX lock with TTL prevents duplicate offers; the accept is a conditional transactional update, which is what prevents double assignment."
- "We batch requests for 1-2 seconds per city and solve the assignment globally, trading a little latency for better matches."
- "Raw location history goes from Kafka to S3 for replay, disputes and ETA training, off the hot path."
- "Dispatch is partitioned per city, so a surge or failure in one city doesn't affect others."

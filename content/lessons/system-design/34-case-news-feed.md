---
id: sd-case-news-feed
track: system-design
module: Case Studies
kind: case
order: 34
title: Case Study - News Feed
summary: Design a social feed with fan-out on write vs read, a hybrid approach for celebrities, ranking and cursor pagination.
---

## Why it matters

"Design the Twitter/Instagram/LinkedIn feed" is one of the most-asked prompts at Google, Meta-style companies, ShareChat, LinkedIn and also Flipkart/Amazon (activity feeds, order timelines). The core question is a classic trade-off: do work at write time (push) or at read time (pull)? The follow-ups probe the celebrity problem, ranking, cache sizing and pagination. You should come out of the requirements with numbers that make the hybrid approach obviously necessary.

## Requirements

### Functional

- Users create posts (text, images, links).
- Users follow other users (asymmetric, like Twitter/Instagram).
- Home feed shows posts from followed accounts, newest or ranked, with infinite scroll.
- Likes and comments counts shown on each post.
- Out of scope: media upload pipeline (mention CDN), search, ads insertion (mention as a feed mixer step), DMs.

### Non-functional

- Feed load p99 under 300 ms (first page).
- New post visible to followers within a few seconds to a minute (eventual consistency is fine).
- Availability over consistency: show a slightly stale feed rather than an error.
- Very read-heavy.

### Scale estimates

- 500 M MAU, 200 M DAU.
- Feed reads: 10 opens/day per DAU, so 2 B/day = 23k/s average, about 70k/s peak.
- Posts: 10 % of DAU post once a day: 20 M posts/day = 230/s average, about 1k/s peak.
- Follow graph: average 200 followers, but heavy-tailed: top accounts have 50-100 M followers.
- **Fan-out on write cost**: 20 M posts x 200 followers = 4 B feed inserts/day = 46k/s average, 150k/s+ peak. A single celebrity post with 80 M followers alone is 80 M inserts.
- Post storage: 1 KB metadata x 20 M = 20 GB/day, 7 TB/year (media in object storage separately).
- Feed cache: keep the latest 300 post IDs per active user as (postId, score): about 16 bytes per entry plus sorted-set overhead, roughly 30 bytes. 200 M x 300 x 30 B = 1.8 TB of Redis. Large but feasible on a cluster; or cache only users active in the last 7 days, and shorten to 200 entries.

## High-level design

```
 Client
   | POST /posts                      GET /feed?cursor=
   v                                     v
 +--------------+               +------------------+
 | Post Service |               | Feed Service     |
 | write post   |               | 1. read feed     |
 +------+-------+               |    cache (Redis) |
        |                       | 2. merge celeb   |
        v                       |    posts (pull)  |
 +--------------+               | 3. hydrate posts |
 | Posts DB     |               | 4. rank / filter |
 | (sharded by  |               +----+--------+----+
 |  post_id)    |                    |        |
 +------+-------+                    v        v
        | outbox / CDC         Post cache   Counters
        v                      (Redis)      (likes, comments)
 +--------------+
 | Kafka        |
 | posts.created|
 +------+-------+
        v
 +--------------------+      +-------------------+
 | Fan-out workers    |----->| Social graph svc  |
 | skip celeb authors |      | followers by page |
 | ZADD to follower   |      +-------------------+
 | feeds in batches   |
 +---------+----------+
           v
   Feed cache: Redis Cluster, feed:{userId} sorted set of postIds
```

## Deep dives

### Fan-out on write vs fan-out on read

**Fan-out on write (push)**: when a user posts, insert the post ID into every follower's feed list.

- Reads are a single cache lookup: fast and predictable.
- Writes are expensive and spiky: a celebrity post becomes 80 M inserts, taking minutes and burning cache capacity for inactive followers.

**Fan-out on read (pull)**: on feed load, fetch recent posts from each followed account and merge.

- Writes are cheap (store the post once).
- Reads are expensive: following 500 accounts means 500 lookups (or a scatter across shards) and a k-way merge on every open, at 70k/s.

**Hybrid** (what Twitter/Instagram describe):

- Normal authors (followers under a threshold like 10k-100k): push.
- Celebrity authors: don't fan out. Readers pull celebrity posts at read time and merge them with their pushed feed. Each user follows only a handful of celebrities, so the pull is a few lookups of hot, well-cached "author timeline" lists.
- Inactive users (not seen in 30 days): skip pushing to them; rebuild their feed on next login by pulling.

### Fan-out worker and feed read

```ts
import Redis from 'ioredis';

const redis = new Redis.Cluster([{ host: process.env.REDIS_HOST!, port: 6379 }]);
const FEED_LEN = 300;
const CELEB_THRESHOLD = 50_000;

type PostCreated = { postId: string; authorId: string; createdAtMs: number };

declare const graph: {
  followerCount(userId: string): Promise<number>;
  followersPage(userId: string, cursor: string | null, limit: number): Promise<{ ids: string[]; next: string | null }>;
  followedCelebrities(userId: string): Promise<string[]>;
};
declare function isActive(userId: string): Promise<boolean>;

// Kafka consumer handler, keyed by authorId. Idempotent: ZADD of the same member is a no-op.
export async function onPostCreated(evt: PostCreated): Promise<void> {
  // Every author's own timeline (used for profile pages and celebrity pulls).
  await redis
    .pipeline()
    .zadd(`timeline:{${evt.authorId}}`, evt.createdAtMs, evt.postId)
    .zremrangebyrank(`timeline:{${evt.authorId}}`, 0, -(FEED_LEN + 1))
    .exec();

  if ((await graph.followerCount(evt.authorId)) >= CELEB_THRESHOLD) return; // pulled at read time

  let cursor: string | null = null;
  do {
    const page: { ids: string[]; next: string | null } = await graph.followersPage(evt.authorId, cursor, 1000);
    const pipe = redis.pipeline();
    for (const followerId of page.ids) {
      if (!(await isActive(followerId))) continue; // check is cached in practice
      const key = `feed:{${followerId}}`;
      pipe.zadd(key, evt.createdAtMs, evt.postId);
      pipe.zremrangebyrank(key, 0, -(FEED_LEN + 1)); // keep newest FEED_LEN
    }
    await pipe.exec();
    cursor = page.next;
  } while (cursor);
}

// Read: pushed feed + celebrity timelines, newest first, before an optional cursor.
export async function readFeed(userId: string, beforeMs: number | null, limit = 20) {
  const max = beforeMs === null ? '+inf' : `(${beforeMs}`; // exclusive
  const celebs = await graph.followedCelebrities(userId);

  const sources = [`feed:{${userId}}`, ...celebs.map(c => `timeline:{${c}}`)];
  const results = await Promise.all(
    sources.map(k => redis.zrevrangebyscore(k, max, '-inf', 'WITHSCORES', 'LIMIT', 0, limit)),
  );

  const merged = new Map<string, number>();
  for (const flat of results) {
    for (let i = 0; i < flat.length; i += 2) merged.set(flat[i], Number(flat[i + 1]));
  }
  const page = [...merged.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
  const last = page[page.length - 1];
  return { postIds: page.map(([id]) => id), nextCursor: last ? last[1] : null };
}
```

Notes to say out loud:

- With Redis Cluster, a pipeline whose keys span slots is split per node by ioredis; that's fine because each command is single-key.
- The cursor here is the score (timestamp). Two posts with the same millisecond can be skipped at a page boundary; production systems use a compound cursor (timestamp, postId) or Snowflake IDs, which are time-ordered and unique, as the score.
- If the feed key is missing (cache eviction, inactive user), rebuild by pulling from followed authors' timelines, then write it back.
- Fan-out for an author with 40k followers is 40 pipelines of 1,000. Workers scale horizontally on Kafka partitions; keying by author keeps one author's posts in order.

### Hydration, counters and ranking

The feed holds IDs only. Hydration fetches post bodies (`MGET` from a post cache, misses from the Posts DB), author profiles, and the viewer's like state. Keep payloads in the post cache, not in each feed, so edits and deletes need one update.

- **Deletes/edits**: don't scrub 80 M feeds. Filter at hydration (post marked deleted, author blocked by viewer) and let entries age out.
- **Counters**: likes at high rates are a hot-key problem. Buffer increments (Redis `INCR` on sharded counters or batch in Kafka, flush to the DB every few seconds). Exact counts aren't needed in real time; "1.2M likes" is fine.
- **Ranking**: chronological is the simplest. Ranked feeds take a candidate set (the last 300-500 IDs from the merge) and score them with features (affinity to author, post age, engagement velocity, content type) using a model service, typically within a 50-100 ms budget. Cache the ranked first page for a minute so repeated opens don't re-rank.
- **Pagination**: cursor based. With ranking, the cursor encodes a ranking session ID so page 2 continues the same ranked list instead of re-ranking and duplicating.

### Storage choices

- **Posts**: sharded by `post_id` (Snowflake IDs give time order and shard spread), in Cassandra, DynamoDB or sharded MySQL/Postgres. Per-author access via an author timeline table keyed by `(author_id, post_id DESC)`.
- **Social graph**: two tables, `followers(user_id, follower_id)` and `following(user_id, followee_id)`, each partitioned by the first column, so both directions are single-partition reads. Celebrity follower lists are huge (100 M rows); page through them.
- **Feed cache**: Redis Cluster sorted sets, treated as a rebuildable cache, not the source of truth.
- **Media**: object storage with CDN; feed returns URLs.

## Trade-offs

| Decision | Choice | Trade-off |
|---|---|---|
| Fan-out | Hybrid push/pull with celebrity threshold | Best read latency and bounded write cost; two code paths |
| Celebrity threshold | 10k-100k followers | Lower threshold: cheaper writes, more pull work per read |
| Feed store | Redis sorted sets, 300 entries | Fast; 1-2 TB of memory; deep scroll falls back to pulling |
| Inactive users | Skip fan-out, rebuild on login | Saves most of the write volume; first load after absence is slower |
| Ranking | Ranked candidates from merged feed | Better engagement; model latency and harder pagination |
| Consistency | Eventual (seconds) | Cheap and available; a user may see their own post late unless the client inserts it locally |
| Counters | Buffered, approximate | Avoids hot-row contention; counts lag a few seconds |

## Common mistakes

- Pure fan-out on write without addressing celebrities.
- Pure fan-out on read at 70k feed loads/s with hundreds of follows each.
- Storing full post bodies in every follower's feed.
- Offset pagination on the feed.
- Updating every feed on post delete instead of filtering at read time.
- Treating the feed cache as the source of truth with no rebuild path.
- Exact like counters via `UPDATE posts SET likes = likes + 1` on a viral post (hot row).
- Forgetting read-your-own-post: the author should see their post immediately (client-side insert, or read their own timeline in the merge).

## Practice

1. **Estimate.** 50 M DAU, 5 % post daily, average 400 followers, 60 % of followers active. Fan-out inserts per day and per second. (2.5 M posts x 240 active followers = 600 M/day, about 7k/s average.)
2. **What breaks if** an account with 30 M followers is below your celebrity threshold because the threshold was set per region and its followers are spread across regions?
3. Choose a celebrity threshold given: a push costs 1 Redis write per follower, a pull costs 1 Redis read per celebrity per feed load, and the average user follows 8 celebrities. Show the reasoning.
4. Design "ranked feed with pagination" so page 2 never repeats posts from page 1, even if new posts arrive.
5. **Out loud, 5 minutes.** Explain push vs pull vs hybrid to an interviewer with the numbers from this lesson.

## Interview talking points

- "70k feed reads/s against 1k posts/s: it's read-heavy, so we precompute feeds, but 80 M-follower accounts make pure push impossible."
- "Hybrid: push for normal authors, pull for celebrities at read time, skip inactive users and rebuild on login."
- "Feeds store post IDs only, in Redis sorted sets capped at about 300 entries; hydration fetches bodies from a post cache."
- "Deletes and blocks are filtered at hydration rather than scrubbing millions of feeds."
- "Cursor pagination on a time-ordered unique ID; ranked feeds carry a session cursor so pages are stable."
- "Like counts are buffered and approximate to avoid hot rows."
- "The feed cache is rebuildable; the posts store and follow graph are the source of truth."

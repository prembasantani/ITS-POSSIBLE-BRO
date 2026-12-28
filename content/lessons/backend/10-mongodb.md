---
id: backend-mongodb
track: backend
module: Data Stores
order: 10
title: MongoDB Indexing and Transactions
summary: Index types, the ESR rule, explain plans, covered queries, transactions, read and write concern, schema patterns and shard keys.
---

## Why it matters

You have used MongoDB for years, which makes it the area where interviewers expect depth, not usage. They ask why a query with an index still scans 2 M documents, what `w: 'majority'` actually guarantees, when you would use a multi-document transaction, and how you would pick a shard key for an orders collection. Strong answers here turn your experience into a senior signal.

## Core concepts

**Storage and indexes.** WiredTiger stores documents and indexes as B-trees, with document-level concurrency and compression. Every collection has a unique `_id` index. Index types:
- **Single field and compound**: compound order matters; `{a: 1, b: 1}` serves queries on `a` and on `a + b`, not `b` alone (prefix rule).
- **Multikey**: created automatically when an indexed field is an array, with one key per element. A compound index can contain at most one array field.
- **Text**, **2dsphere** (geo), **hashed** (for hashed sharding), **wildcard** (`$**` for unpredictable fields).
- Options: **unique**, **partial** (`partialFilterExpression`), **sparse**, **TTL** (`expireAfterSeconds` on a date field; a background task deletes expired docs roughly every 60 s).

**ESR rule.** For compound indexes, order fields as **Equality, Sort, Range**. Equality fields first narrow to one contiguous range, the sort field next lets Mongo read keys already in order (no in-memory sort), and range filters last. Putting a range before the sort field forces a blocking `SORT` stage, which has a 100 MB memory limit unless it spills to disk.

**explain().** `explain('executionStats')` shows the winning plan and counts. Compare `nReturned`, `totalKeysExamined` and `totalDocsExamined`. Ideal: all three close to each other. `COLLSCAN` means no index used; `IXSCAN` followed by `FETCH` is normal; a `SORT` stage means the index does not provide the order. The query planner caches the winning plan per query shape, and a cached plan that is bad for some parameter values is a common source of sudden slowdowns.

**Covered queries.** If the filter and the projection use only indexed fields, and you exclude `_id` (unless it is in the index), Mongo answers from the index alone: `totalDocsExamined: 0`. Multikey indexes cannot cover queries on the array field.

**Transactions.** Single-document writes are always atomic, which is why embedding related data is the first tool. Multi-document ACID transactions (replica sets since 4.0, sharded clusters since 4.2) use snapshot isolation. Limits and costs: a default 60 s lifetime (`transactionLifetimeLimitSeconds`), write conflicts abort with `TransientTransactionError` and must be retried, commit outcome can be unknown (`UnknownTransactionCommitResult`), and cross-shard transactions use two-phase commit and are slower. The driver's `session.withTransaction()` retries both cases for you.

**Write concern.** `w: 1` acknowledges once the primary applied it. `w: 'majority'` (default since 5.0) waits until a majority of voting members have it, so it survives a failover. `j: true` waits for the journal. With `w: 1`, a primary that crashes before replicating can have its writes **rolled back** when it rejoins.

**Read concern and read preference.** `local` returns the node's latest data, which might be rolled back. `majority` returns only majority-committed data. `snapshot` is used in transactions. `linearizable` gives the strongest guarantee for single-document reads at high latency. Read preference (`primary`, `secondaryPreferred`, `nearest`) chooses the node; secondaries lag, so reading from them breaks read-your-writes unless you use **causally consistent sessions**.

**Schema design patterns.** Model by access pattern, not by entity:
- **Embed** when data is read together and bounded (order with its line items).
- **Reference** when unbounded or shared (user to millions of events).
- **Bucket**: group time-series points per hour into one doc (or use native time-series collections).
- **Computed**: store running totals updated on write instead of aggregating on every read.
- **Extended reference**: copy the few fields you display (customer name on the order).
- **Outlier**: a flag and overflow docs for the rare celebrity with 10 M followers.
- Remember the 16 MB document limit and that unbounded arrays make updates slow.

**Sharding.** Data is split into chunks by **shard key**; `mongos` routes queries. A good shard key has high cardinality, even write distribution, and appears in most queries so they target one shard. Bad keys: a monotonically increasing value like `createdAt` or ObjectId under range sharding (all inserts hit the last chunk, a hot shard), and low-cardinality keys like `status`. Hashed keys spread writes but make range queries scatter-gather. Since 5.0 you can reshard, and since 4.4 you can refine a key by adding a suffix field, but both are expensive, so choose carefully.

**Aggregation performance.** Put `$match` and `$sort` first so they can use indexes; `$project` early to shrink documents; each stage has a 100 MB memory limit and `allowDiskUse` (default true since 6.0) spills to disk. `$lookup` on an unindexed foreign field is a nested loop. In sharded clusters, stages after the first `$group` or `$sort` may run on a single merging node.

## Worked example

Scenario: an orders collection with 30 M documents. The merchant dashboard runs "a merchant's paid orders in the last 7 days, newest first, 20 per page" and takes 4 s.

```ts
import {MongoClient} from 'mongodb';

const client = new MongoClient(process.env.MONGO_URL!);
const orders = client.db('shop').collection('orders');

const since = new Date(Date.now() - 7 * 24 * 3600 * 1000);
const query = {merchantId: 'm_42', status: 'paid', createdAt: {$gte: since}};

const plan = await orders
  .find(query, {projection: {_id: 0, orderId: 1, amount: 1, createdAt: 1}})
  .sort({createdAt: -1})
  .limit(20)
  .explain('executionStats');
// before: winningPlan uses {merchantId: 1, createdAt: 1}, then a FETCH that filters status
// totalKeysExamined 180000, totalDocsExamined 180000, nReturned 20
```

Apply ESR: equality on `merchantId` and `status`, sort on `createdAt` (the range is on the same field, so it sits in the sort position), then add the projected fields so the query is covered:

```ts
await orders.createIndex(
  {merchantId: 1, status: 1, createdAt: -1, orderId: 1, amount: 1},
  {name: 'merchant_status_created_cover'},
);
// after: IXSCAN only, totalKeysExamined 20, totalDocsExamined 0, no SORT stage
```

Paginate with a cursor on `createdAt` (plus `orderId` as a tie-breaker in real code) instead of `skip`, which still walks skipped keys.

Transferring wallet balance between two users atomically with retries handled by the driver:

```ts
const wallets = client.db('shop').collection<{_id: string; balance: number}>('wallets');

export async function transfer(from: string, to: string, amount: number) {
  const session = client.startSession();
  try {
    await session.withTransaction(
      async () => {
        const r = await wallets.updateOne(
          {_id: from, balance: {$gte: amount}},
          {$inc: {balance: -amount}},
          {session},
        );
        if (r.modifiedCount !== 1) throw new Error('insufficient funds');
        await wallets.updateOne({_id: to}, {$inc: {balance: amount}}, {session});
      },
      {readConcern: {level: 'snapshot'}, writeConcern: {w: 'majority'}},
    );
  } finally {
    await session.endSession();
  }
}
```

The conditional filter `balance: {$gte: amount}` makes the debit check and the write one atomic operation. The transaction is needed only because two documents change; if both balances lived in one document, a single `updateOne` would do.

Checking slow queries from the shell:

```bash
mongosh "$MONGO_URL" --eval 'db.setProfilingLevel(1, {slowms: 100})'
mongosh "$MONGO_URL" --eval 'db.system.profile.find().sort({ts: -1}).limit(5).pretty()'
```

## Trade-offs

- **Embedding vs referencing**: embedding gives one read and atomic updates, but risks unbounded growth and duplicated data. Referencing keeps documents small but needs `$lookup` or extra round trips.
- **Transactions vs single-document design**: transactions are convenient, but add latency, conflict retries and pressure on the WiredTiger cache. Designing so that invariants live in one document is cheaper.
- **More indexes**: faster reads, slower writes, more RAM. The working set (hot data plus indexes) should fit in the WiredTiger cache.
- **`w: 'majority'` vs `w: 1`**: durability through failover versus lower write latency.
- **Hashed vs ranged shard key**: even writes versus efficient range queries.

## Common mistakes

- Compound index order that ignores ESR, causing in-memory sorts.
- Using `skip` for deep pagination.
- Unbounded arrays (comments, events) in a single document.
- Shard key on `_id` ObjectId with range sharding: a permanent hot shard.
- Reading from secondaries and expecting fresh data right after a write.
- Long transactions that touch thousands of documents, hitting the 60 s limit or cache pressure.
- Regex queries without a `^` prefix anchor, which cannot use the index efficiently.
- Forgetting `$match` on the shard key in aggregations, which makes them scatter-gather.

## Practice

1. Hands-on: run `mongo:7` in Docker, insert 1 M orders with a script, and compare `explain('executionStats')` for indexes `{merchantId, createdAt, status}` and `{merchantId, status, createdAt}` on the dashboard query.
2. Make that query covered and confirm `totalDocsExamined: 0`. Then add an array field to the index and see coverage disappear.
3. Run a 3-node replica set with Docker Compose, write with `w: 1`, kill the primary immediately, and look for a rollback directory on the old primary when it rejoins.
4. Design the schema for a chat app: conversations, members, messages. Which pattern do you use for a group with 50,000 members?
5. Pick a shard key for a ride-events collection queried by `riderId` and by time range. Justify it and name the hot-spot risk.

## Interview talking points

- "I order compound indexes by Equality, Sort, Range, and confirm with explain that keys examined is close to documents returned."
- "Covered queries need every filtered and projected field in the index and _id excluded."
- "My first choice is to keep invariants inside one document because single-document writes are atomic; transactions are for genuine cross-document changes."
- "w: majority survives failover; w: 1 can be rolled back."
- "A shard key needs high cardinality, even writes and query targeting; monotonic keys create a hot shard."
- "Aggregations start with an indexed $match and $sort, and $lookup needs an index on the foreign field."

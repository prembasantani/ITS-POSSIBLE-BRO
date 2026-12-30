---
id: sd-api-design
track: system-design
module: Quick revision
order: 7
title: API Design
summary: REST resource modelling, cursor pagination, idempotency, versioning, and when to choose gRPC or GraphQL.
---

## Why it matters

In a design round you write the API around minute 10, and the interviewer reads it for signals: are resources modelled cleanly, is pagination going to survive 100 M rows, can mobile clients retry safely, how will you change the contract without breaking old app versions. In API-focused rounds (common at Razorpay, Stripe-style companies, and Amazon's bar-raiser follow-ups) this is the whole interview. You've built Express APIs for admin panels and onboarding flows; the goal here is to state the reasons behind the choices crisply.

## Core concepts

### Resource modelling

- Nouns for resources, HTTP methods for verbs: `POST /payments`, `GET /payments/{id}`, `POST /payments/{id}/refunds`.
- Actions that don't fit CRUD become sub-resources or explicit action endpoints: `POST /payments/{id}/capture`. This is clearer than `PATCH {status: "captured"}`, because capture has side effects and its own validation.
- Nest only one level for ownership (`/merchants/{id}/payouts`); otherwise use filters (`/payouts?merchant_id=`).
- Return the created resource with `201` and a `Location` header.

### Method semantics

| Method | Safe | Idempotent | Use |
|---|---|---|---|
| GET | yes | yes | Read |
| PUT | no | yes | Replace whole resource at a known ID |
| PATCH | no | not by default | Partial update |
| DELETE | no | yes | Delete (second call returns 404 or 204; state is the same) |
| POST | no | no | Create, or trigger an action |

Idempotent means repeating the request leaves the server in the same state, not that the response is identical.

### Status codes that matter

- `400` validation, `401` unauthenticated, `403` authenticated but forbidden, `404`, `409` conflict (state transition not allowed, duplicate), `412` precondition failed (ETag mismatch), `422` semantically invalid, `429` rate limited (with `Retry-After`).
- `500` your bug, `502/503/504` dependency or overload. Clients retry 429/503/504 with backoff, and never retry 4xx other than 408/429.

Use a consistent error body: `{ "error": { "code": "INSUFFICIENT_FUNDS", "message": "...", "requestId": "..." } }`. Machine-readable codes let mobile clients branch without parsing English.

### Pagination

**Offset** (`?limit=50&offset=100000`): simple, supports "jump to page 40". The DB still reads and discards 100,000 rows, so deep pages get slow, and inserts during paging cause duplicates or skipped rows.

**Cursor / keyset** (`?limit=50&cursor=...`): the cursor encodes the last row's sort key, e.g. `(created_at, id)`. The query is `WHERE (created_at, id) < ($1, $2) ORDER BY created_at DESC, id DESC LIMIT 51`. Constant cost per page with the right index, stable under inserts. No random page jumps. Make cursors opaque (base64 JSON) so you can change the encoding later.

Always include a unique tiebreaker (`id`) in the sort, or rows with equal timestamps get skipped.

### Idempotency for unsafe requests

Mobile networks drop responses. A client that retries `POST /payments` must not charge twice. The standard pattern (Stripe, Razorpay, Adyen):

1. Client generates `Idempotency-Key: <uuid>` per logical operation and reuses it on every retry.
2. Server stores `(key, client_id) -> request hash, status, response` with a TTL of 24 h or more.
3. First request: insert key as `in_progress`, process, save response.
4. Retry with same key and same body: return the saved response. While still `in_progress`: return `409` and let the client retry later.
5. Same key with a different body: return `422`, it's a client bug.

The payments case study has a full Express middleware for this.

### Concurrency control

Optimistic locking with ETags: `GET` returns `ETag: "v7"`; the client sends `If-Match: "v7"` on `PUT/PATCH`; the server updates `WHERE id = ? AND version = 7` and returns `412` if no row matched. Prevents lost updates when two admins edit the same client onboarding record.

### Versioning

- **URL** (`/v1/...`): explicit, cache-friendly, easy to route. Most common.
- **Header** (`Accept: application/vnd.app.v2+json` or Stripe's dated `Stripe-Version: 2024-06-20`): cleaner URLs, per-client pinning.
- Rules that avoid most version bumps: only add optional fields, never change types or meanings, never remove fields without a deprecation window, clients must ignore unknown fields. Treat enums as open (clients must handle unknown values).
- Mobile reality: old app versions live for months or years. Track usage per version, send `Deprecation` and `Sunset` headers, and keep a minimum supported version enforced via a force-update endpoint.

### REST vs gRPC vs GraphQL

| | REST/JSON | gRPC | GraphQL |
|---|---|---|---|
| Best for | Public and mobile APIs | Internal service-to-service | Many client types needing different shapes |
| Contract | OpenAPI | Protobuf (strong typing, codegen) | Schema |
| Performance | Fine; JSON parsing cost | Binary, HTTP/2 multiplexing, streaming | Depends on resolvers; N+1 risk |
| Caching | HTTP caching, CDNs | Custom | Hard at HTTP level (POST), needs persisted queries |
| Pitfalls | Over/under-fetching | Browser support needs a proxy | Query cost limits, auth per field |

Reasonable default: REST for external and mobile, gRPC between internal services when latency or contracts matter, GraphQL as a BFF when web and mobile need very different views.

### Other details interviewers like

- **Request IDs**: accept or generate `X-Request-Id`, log it everywhere, return it in errors.
- **Timeouts** on every outbound call; propagate a deadline.
- **Rate limit headers**: `RateLimit-Limit`, `RateLimit-Remaining`, `Retry-After`.
- **Long-running work**: return `202 Accepted` with a job resource (`GET /reports/{id}` showing `pending|done` and a download URL), plus optional webhook.
- **Webhooks**: sign payloads (HMAC with a timestamp to prevent replay), retry with backoff, and expect receivers to be idempotent.
- **Money**: integer minor units plus currency (`{"amount": 49900, "currency": "INR"}`).

## Worked example

API for client onboarding in a B2B fintech (similar to flows you have built): create an application, upload documents, submit for review, list applications for ops.

```
POST   /v1/applications                      Idempotency-Key required -> 201
GET    /v1/applications/{id}                 -> 200, ETag
PATCH  /v1/applications/{id}                 If-Match required -> 200 | 412
POST   /v1/applications/{id}/documents       -> 201 { uploadUrl } (pre-signed S3)
POST   /v1/applications/{id}/submit          -> 200 | 409 if not in draft
GET    /v1/applications?status=in_review&limit=50&cursor=...  -> 200 { data, nextCursor }
```

The state machine (`draft -> submitted -> in_review -> approved | rejected`) is enforced server side; `submit` from any state other than `draft` returns `409 INVALID_STATE`.

Keyset pagination in Express with Mongo:

```ts
import { Router } from 'express';
import { Collection, Filter, ObjectId } from 'mongodb';

type Application = { _id: ObjectId; status: string; createdAt: Date; companyName: string };

type Cursor = { t: string; id: string };
const encode = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString('base64url');
const decode = (s: string): Cursor => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));

export function applicationsRouter(col: Collection<Application>) {
  const r = Router();

  // Index: { status: 1, createdAt: -1, _id: -1 }
  r.get('/v1/applications', async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
    const status = String(req.query.status ?? 'in_review');
    const filter: Filter<Application> = { status };

    if (typeof req.query.cursor === 'string') {
      let t: Date;
      let id: ObjectId;
      try {
        const c = decode(req.query.cursor);
        t = new Date(c.t);
        if (Number.isNaN(t.getTime()) || !ObjectId.isValid(c.id)) throw new Error('bad cursor');
        id = new ObjectId(c.id);
      } catch {
        return res.status(400).json({ error: { code: 'BAD_CURSOR', message: 'Invalid cursor' } });
      }
      filter.$or = [
        { createdAt: { $lt: t } },
        { createdAt: t, _id: { $lt: id } },
      ];
    }

    const rows = await col
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .toArray();

    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const nextCursor =
      rows.length > limit && last ? encode({ t: last.createdAt.toISOString(), id: last._id.toHexString() }) : null;

    res.json({ data: page, nextCursor });
  });

  return r;
}
```

Fetching `limit + 1` rows tells you whether there's a next page without a count query. Counting 10 M rows on every page request is a common performance bug in admin panels. If ops needs a total, show an approximate count or compute it asynchronously. A malformed cursor returns 400 rather than crashing the handler with a 500.

## Trade-offs

- **Offset vs cursor**: offset allows page jumps and is fine for small admin tables; cursor is required for feeds and large or fast-changing lists.
- **Action endpoints vs PATCH status**: actions make side effects and validation explicit; PATCH keeps the surface smaller but hides state transitions.
- **URL vs header versioning**: URL is visible and easy to route; header (dated) versioning allows finer-grained evolution but needs more tooling.
- **Strict vs lenient validation**: rejecting unknown fields catches client bugs but makes rolling deploys harder; ignoring unknown fields is more forgiving.
- **Synchronous vs 202 + polling**: sync is simpler for clients; 202 is required when work exceeds a few seconds or depends on slow third parties.

## Common mistakes

- Offset pagination on a 50 M row table, or keyset without a unique tiebreaker.
- POST endpoints that create money movements without idempotency keys.
- Returning `200` with `{ success: false }` for errors.
- Breaking changes without versioning, especially for mobile clients you can't force-update.
- Leaking internal IDs or DB errors in responses.
- `PATCH` used for state transitions with no state validation, allowing `rejected -> approved` directly.
- Total counts on every list request.
- Retrying non-idempotent calls at the load balancer or HTTP client level.

## Practice

1. Design the API for a ride-hailing trip: request, cancel, driver accept, start, end, rate. Which endpoints need idempotency keys and which state transitions return 409?
2. **What breaks if** the feed API uses `?page=N` and new posts arrive every second while the user scrolls?
3. **Estimate.** An admin list endpoint does `countDocuments` on 40 M documents with a status filter, about 800 ms each, at 30 req/s. What does that cost the database, and what would you change?
4. Write the error contract (codes and HTTP statuses) for a payout API: insufficient balance, bank account not verified, duplicate idempotency key with different body, rate limit, provider timeout.
5. **Out loud, 5 minutes.** Explain to an interviewer how you would add a required field to a public API used by mobile apps that can't be updated for six months.

## Interview talking points

- "Unsafe operations take an Idempotency-Key; we store the response per key for 24 hours so client retries are safe."
- "Pagination is keyset on (created_at, id), with an opaque cursor, so cost is constant per page and stable under inserts."
- "State transitions are explicit action endpoints that return 409 on invalid transitions."
- "Optimistic concurrency with ETag and If-Match prevents two admins overwriting each other."
- "Changes are additive; clients ignore unknown fields; breaking changes go to v2 with Deprecation and Sunset headers."
- "Long work returns 202 with a job resource and an optional signed webhook."
- "REST for mobile and partners, gRPC internally where we want typed contracts and low latency."

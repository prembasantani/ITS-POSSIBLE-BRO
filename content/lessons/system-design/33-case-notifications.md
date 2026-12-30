---
id: sd-case-notifications
track: system-design
module: Case Studies
kind: case
order: 33
title: Case Study - Notification System
summary: Design a multi-channel notification platform with priorities, user preferences, deduplication, provider failover and delivery tracking.
---

## Why it matters

Every product company has a notification platform (push, SMS, email, WhatsApp, in-app), and it's a common prompt at Flipkart, Swiggy, Paytm, Amazon and Uber. It tests fan-out, queueing with priorities, at-least-once delivery with deduplication, third-party rate limits and failover, and user preference handling. The trap is designing only the happy path: "service calls FCM". Interviewers want to hear how an OTP stays fast while a 50 M-user marketing campaign is going out, and how you avoid sending the same message twice.

## Requirements

### Functional

- Internal services send notifications via one API: recipient(s), template ID, variables, channels, priority.
- Channels: push (FCM/APNs), SMS (multiple vendors), email (SES/SendGrid), WhatsApp, in-app inbox.
- User preferences: opt-outs per channel and category (marketing vs transactional), quiet hours, language.
- Templates with localisation and versioning.
- Bulk campaigns to segments (millions of users), scheduled.
- Delivery tracking: sent, delivered, opened/clicked, failed, with per-notification status queryable.
- Out of scope: segment building/ML targeting (assume a segment service gives user ID lists).

### Non-functional

- **Priority isolation**: OTP and transaction alerts p99 under 5 s end to end even during a campaign. Marketing can take hours.
- **At-least-once with dedupe**: no lost transactional messages; duplicates suppressed within a window.
- **Respect provider limits**: SMS vendors allow, say, 500-2,000 msg/s per account; FCM has per-project quotas.
- **Compliance**: honour opt-outs, DND/TRAI rules in India (no promotional SMS 9 PM-9 AM), DLT template registration, unsubscribe links in email.
- **Availability**: 99.95 %; one vendor outage must not stop a channel.

### Scale estimates

- 100 M registered users, 30 M DAU.
- Transactional: 200 M/day (order updates, OTPs, payment alerts) = 2,300/s average, 10k/s peak.
- Marketing: campaigns of 50 M users, a few per day. If sent in 1 hour: 14k/s for that campaign alone.
- Mix: 60 % push, 25 % in-app, 10 % email, 5 % SMS. SMS at 5 % of 300 M/day = 15 M/day; at about Rs 0.15-0.25 each that's Rs 2-4 lakh/day, so dedupe and channel fallback logic have direct cost impact.
- Storage: notification log 500 bytes x 300 M/day = 150 GB/day. Keep 30-90 days hot (Cassandra/DynamoDB/Mongo TTL), archive to S3.
- Device tokens: 100 M users x 1.5 devices x 200 bytes = 30 GB.

## High-level design

```
 Producers (order, payment, auth, campaign service)
      | POST /notify  {idempotencyKey, userId|segmentId, template, vars, priority}
      v
 +---------------------+     +-------------------------+
 | Notification API    |---->| Dedupe store (Redis)    |
 | validate, enqueue   |     +-------------------------+
 +----------+----------+
            | Kafka topics by priority
            v
  notif.p0 (OTP, txn)   notif.p1 (updates)   notif.p2 (marketing)
            |                  |                     |
            v                  v                     v
 +-------------------------------------------------------------+
 | Orchestrator workers                                         |
 |  - load prefs, quiet hours, opt-outs (cached)                |
 |  - render template (locale)                                  |
 |  - choose channels and fallback order                        |
 |  - write notification log (status = queued)                  |
 +------+-------------+--------------+--------------+-----------+
        v             v              v              v
   push.q        sms.q          email.q        inapp.q   (per channel, per priority)
        |             |              |              |
   Push sender   SMS sender     Email sender   In-app writer -> inbox store + WebSocket
   (FCM/APNs)    (vendor A/B,   (SES/SendGrid)
                  rate limited,
                  failover)
        |             |              |
        +------ provider callbacks / DLRs ------> Status ingest -> notification log
                                                                -> analytics (Kafka -> OLAP)

 Campaign service: segment -> batches of 1k user IDs -> notif.p2 (throttled)
```

## Deep dives

### Priority isolation and campaign fan-out

Separate topics (or queues) per priority, each with its own consumer pool and its own rate budget at the providers. A single shared queue means a 50 M campaign sits in front of an OTP. Kafka has no per-message priority, so priority is modelled as separate topics; SQS likewise with separate queues.

- **P0** (OTP, payment alerts): small, over-provisioned consumer pool; reserved share of each vendor's throughput (e.g. 30 % of SMS capacity always kept for P0).
- **P1** (order updates): normal pool.
- **P2** (marketing): throttled producer side. The campaign service expands the segment in batches of 1,000 user IDs and publishes at a controlled rate, so you don't push 50 M messages into Kafka in two minutes and create hours of lag that P1 workers might be borrowed into.

Fan-out pattern: never create one huge message with 50 M recipients. Expand into batches, then per-user messages at the orchestrator. Store campaign progress (last batch offset) so a restart resumes rather than resending.

TTL per notification: an OTP older than 5 minutes or a "your driver is arriving" push older than 2 minutes is useless; drop it at the sender instead of delivering it late.

### Deduplication and idempotency

Duplicates come from producer retries, Kafka redelivery after a consumer crash, and campaign restarts. Layers:

1. **API idempotency**: producers send an `idempotencyKey` (e.g. `order:123:shipped`). `SET dedupe:{key} 1 NX EX 86400` in Redis; if it already exists, return the original notification ID.
2. **Per-channel send dedupe**: before calling the provider, `SET sent:{notificationId}:{channel} NX EX 3600`. Consumer crash after the provider call and before commit can still produce a duplicate within that small window; accept it for push/email, and for SMS also pass a client reference to vendors that support dedupe.
3. **Content-level throttling**: no more than N marketing messages per user per day, and collapse repeated updates (FCM `collapse_key`, so only the latest "order status" push shows).

```ts
import Redis from 'ioredis';

const redis = new Redis(process.env.REDIS_URL!);

export async function claimSend(notificationId: string, channel: string): Promise<boolean> {
  // Returns true exactly once per (notification, channel) within the TTL.
  const ok = await redis.set(`sent:{${notificationId}}:${channel}`, '1', 'EX', 3600, 'NX');
  return ok === 'OK';
}

export async function releaseSend(notificationId: string, channel: string): Promise<void> {
  // Call when the provider definitely rejected the message (e.g. 4xx before send),
  // so a retry is allowed. Don't release on timeouts: the outcome is unknown.
  await redis.del(`sent:{${notificationId}}:${channel}`);
}
```

Same reasoning as payments: a timeout from the provider is "unknown", not "failed". For OTP SMS, a rare duplicate is better than a lost OTP, so the P0 path may retry on timeout with a different vendor; for marketing, it should not.

### Provider integration, rate limits and failover

Each sender wraps a provider behind an interface (`send(message): Promise<ProviderResult>`) and handles:

- **Rate limiting** per provider account with a token bucket in Redis shared across sender instances (see the rate limiter lesson). Priority reservations are separate buckets.
- **Backoff on 429/5xx** with jitter; respect `Retry-After`.
- **Circuit breaker per vendor**. When vendor A's error rate or delivery-receipt (DLR) success rate drops (e.g. delivery under 80 % over 5 minutes), route new traffic to vendor B. Weighted routing (70/30) keeps both vendors warm and gives live comparison data.
- **Channel fallback**: transactional message with push token invalid or push not opened in 10 minutes, fall back to SMS (if allowed by preference and worth the cost).
- **Token hygiene**: FCM returns `UNREGISTERED` for dead tokens; delete them, otherwise 20-30 % of push sends become wasted calls over time.

### Delivery tracking and status

- Notification log row per (notification, channel): `queued -> sent -> delivered -> opened | failed`, with provider message ID.
- Providers report asynchronously: SMS DLRs via webhook (minutes later), SES via SNS events, FCM gives only send acceptance (delivery needs client-side ack: the app pings back when it displays the notification).
- Status ingest is idempotent (unique provider event ID) and handles out-of-order events (a `delivered` arriving before `sent` still lands correctly by only moving forward in the state order).
- Store in a wide-column or document store keyed by `notificationId`, with a secondary access path by `userId` + time for support ("did the customer get the OTP?"). Stream events to OLAP for campaign analytics (delivery and click rates per template and vendor).

### Preferences and compliance

- Preferences cached per user in Redis (read on every message; 30 M DAU x 200 bytes = 6 GB), source of truth in the DB, invalidated on change.
- Category model: `transactional` (cannot be opted out of, e.g. OTP), `service updates`, `marketing` (opt-in or opt-out per channel).
- Quiet hours and DND: marketing in the user's timezone is deferred to the next allowed window (a delay queue or scheduled re-publish), not dropped.
- India specifics worth mentioning: SMS templates must be pre-registered on DLT, and promotional SMS can't go to DND numbers or outside allowed hours.

## Trade-offs

| Decision | Choice | Trade-off |
|---|---|---|
| Queueing | Kafka topics per priority | Replay and high throughput; no native per-message priority or delay, so delays need a scheduler |
| | SQS per priority | Delay queues and DLQ built in; no replay |
| Dedupe | Redis NX with TTL | Cheap and fast; a Redis failover can lose keys, allowing rare duplicates |
| Delivery semantics | At-least-once | Rare duplicates instead of lost OTPs |
| Vendors | Two or more per channel with weighted routing | Resilience and price leverage; integration and reconciliation work |
| Status store | Cassandra/DynamoDB with TTL | Handles 300 M writes/day; limited ad-hoc queries, so analytics go to OLAP |
| Campaign speed | Throttled sends | Protects vendors and P1 traffic; campaigns take longer |

## Common mistakes

- One queue for all priorities, so OTPs wait behind marketing.
- Sending a campaign as one fan-out burst into the providers without throttling.
- Claiming exactly-once delivery to a phone. You can't; aim for at-least-once with dedupe.
- Treating provider timeouts as failures and retrying, sending duplicate SMS (cost and annoyance).
- Ignoring user preferences and quiet hours, or checking them only at campaign creation time instead of send time.
- No TTL on time-sensitive notifications.
- Never cleaning dead device tokens.
- No vendor failover for SMS, which is often the only channel for OTPs.

## Practice

1. **Estimate.** A 40 M-user campaign must finish within 2 hours, 70 % push and 30 % email. Required sustained rate per channel, and how many sender instances if each handles 500 sends/s? (Push about 3,900/s, so 8 instances; email about 1,700/s, so 4 instances, assuming the provider quotas allow it.)
2. **What breaks if** the SMS vendor accepts messages (200 OK) but silently stops delivering, so DLRs show 40 % delivery? How do you detect it, and how fast can you fail over?
3. Design the OTP path end to end with a 5 s p99 target, including vendor failover and what happens if the user taps "resend".
4. A user gets the same "order shipped" push three times. List every place in the design that could cause it and the fix for each.
5. **Out loud, 5 minutes.** Explain how your design keeps OTP latency low while a 50 M-user campaign runs.

## Interview talking points

- "Priorities are separate topics with separate consumer pools and reserved vendor capacity, so OTPs never queue behind marketing."
- "Campaigns are expanded in batches and throttled at the source, with resumable progress."
- "Delivery is at-least-once, with dedupe at the API by idempotency key and at the sender per notification and channel."
- "A provider timeout is unknown, not failed; OTPs may retry on another vendor, marketing doesn't."
- "Two SMS vendors with weighted routing, circuit breakers on error rate and on DLR delivery rate."
- "Preferences and quiet hours are checked at send time, not at enqueue time."
- "Time-sensitive messages carry a TTL and are dropped if stale."
- "Status lives in a TTL'd wide-column store keyed by notification ID, with events streamed to OLAP for campaign analytics."

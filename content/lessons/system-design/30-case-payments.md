---
id: sd-case-payments
track: system-design
module: Case Studies
kind: case
order: 30
title: Case Study - Payment System and Idempotency
summary: Design a payment service with idempotency keys, a double-entry ledger, a payment state machine, PSP webhooks and reconciliation.
---

## Why it matters

Payments is the most common design prompt at Razorpay, Paytm, PhonePe, Amazon Pay and Stripe-like companies, and a frequent one at Uber and Flipkart (checkout). It tests correctness under failure more than scale: the network drops after the bank debited the customer, the PSP webhook arrives before your API response, a retry fires twice. Your background in transaction pipelines is a strong asset here; interviewers will expect you to be precise about money.

The core guarantees to state up front: **never charge twice for one intent, never lose an acknowledged payment, and every rupee is accounted for in the ledger.**

## Requirements

### Functional

- Merchants create a payment for an order (amount, currency, method).
- Customer completes payment via a PSP / acquirer (card, UPI, netbanking). Handles redirects/3DS.
- Merchant receives a final status via API and webhook.
- Refunds (full and partial).
- Merchant balance and daily settlement (payout to the merchant's bank minus fees).
- Out of scope: card vaulting/PCI tokenisation details, fraud ML, FX.

### Non-functional

- **Correctness**: exactly-once effect per payment intent; double-entry ledger always balances.
- **Durability**: no acknowledged payment state lost (RPO = 0 for the ledger).
- **Availability**: 99.99 % for payment creation; degrade gracefully when one PSP is down by routing to another.
- **Latency**: API p99 under 300 ms excluding PSP time; PSPs take 1-10 s and sometimes minutes (UPI collect).
- **Auditability**: immutable history of every state change.

### Scale estimates

- 10 M payments/day: 115/s average. Festival sale peaks at 10x: about 1,200/s.
- Each payment produces about 5 state transitions, 2-4 ledger postings, 1-3 PSP calls, 1-2 webhooks out.
- Ledger postings: 10 M x 4 = 40 M rows/day, about 460/s average, 5k/s peak.
- Storage: payment row 1 KB, posting 200 bytes: 10 GB + 8 GB = 18 GB/day, about 6.5 TB/year before indexes. Keep 90 days hot, archive older to object storage.
- Throughput is modest. One well-tuned Postgres primary can take it; shard by merchant later. The hard part is correctness.

## High-level design

```
 Merchant server
      | POST /v1/payments  (Idempotency-Key)
      v
 +-----------+     +-------------------+     +------------------+
 | API GW    |---->| Payment Service   |---->| Postgres         |
 | auth, RL  |     | state machine     |     | payments,        |
 +-----------+     | idempotency       |     | idempotency_keys,|
                   +---------+---------+     | ledger, outbox   |
                             |               +---------+--------+
                             v                         |
                   +-------------------+               | outbox relay / CDC
                   | PSP Router        |               v
                   | (Razorpay, Juspay,|        +-------------+
                   |  bank, UPI switch)|        | Kafka       |
                   +---------+---------+        +------+------+
                             |                         |
             PSP webhooks    |                +--------+---------+-----------+
             (signed)        v                v                  v           v
                   +-------------------+  Merchant webhook   Ledger/Balance  Analytics
                   | Webhook Ingest    |  dispatcher         projections
                   | verify, dedupe    |
                   +-------------------+
                             ^
 Daily PSP settlement files  |
 -------------------> Reconciliation job -> mismatches queue -> ops dashboard
```

Flow for a card payment:

1. Merchant calls `POST /v1/payments` with an `Idempotency-Key`. We create a payment row in `created` state and return the payment ID plus a client token/redirect.
2. Customer authenticates (3DS/UPI PIN). We call the PSP's authorize/charge with **our payment ID as the PSP's idempotency key**.
3. The PSP responds synchronously, or later through a webhook, or not at all (timeout).
4. We transition the state, write ledger postings and an outbox event in one transaction.
5. Outbox events drive merchant webhooks, balance projections and analytics.
6. Nightly, reconciliation compares our ledger with PSP settlement reports.

## Deep dives

### Idempotency keys

Two layers of idempotency are needed:

- **Inbound**: merchant retries `POST /v1/payments` with the same key; we must not create two payments.
- **Outbound**: we retry the PSP call; the PSP must not charge twice. Pass a stable ID (our payment ID or attempt ID) as the PSP's idempotency key.

The inbound store is a table with a unique key on `(merchant_id, idempotency_key)`, a hash of the request body, a status, and the saved response. Keeping it in the same Postgres as the payments matters: the middleware below is the simple version, where the key and the payment are separate writes. The stricter version (Stripe's "atomic phases") passes the transaction to the handler so the key's completion and the payment row commit together, which removes the case where one exists without the other.

```sql
CREATE TABLE idempotency_keys (
  merchant_id   text        NOT NULL,
  key           text        NOT NULL,
  request_hash  text        NOT NULL,
  status        text        NOT NULL,           -- in_progress | completed
  response_code int,
  response_body jsonb,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, key)
);
```

Express middleware:

```ts
import { createHash } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { Pool } from 'pg';

export function idempotency(pool: Pool) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const key = req.header('Idempotency-Key');
    if (!key || key.length > 255) {
      return res.status(400).json({ error: { code: 'IDEMPOTENCY_KEY_REQUIRED' } });
    }
    const merchantId: string = res.locals.merchantId; // set by auth middleware
    // Assumes the body is parsed JSON from a client that sends a stable shape.
    const hash = createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');

    try {
      const ins = await pool.query(
        `INSERT INTO idempotency_keys (merchant_id, key, request_hash, status)
         VALUES ($1, $2, $3, 'in_progress')
         ON CONFLICT (merchant_id, key) DO NOTHING`,
        [merchantId, key, hash],
      );

      if (ins.rowCount === 0) {
        const { rows } = await pool.query(
          `SELECT request_hash, status, response_code, response_body
             FROM idempotency_keys WHERE merchant_id = $1 AND key = $2`,
          [merchantId, key],
        );
        const row = rows[0];
        if (!row) return res.status(409).json({ error: { code: 'RETRY' } }); // deleted concurrently
        if (row.request_hash !== hash) {
          return res.status(422).json({ error: { code: 'IDEMPOTENCY_KEY_REUSED' } });
        }
        if (row.status === 'in_progress') {
          res.setHeader('Retry-After', '1');
          return res.status(409).json({ error: { code: 'REQUEST_IN_PROGRESS' } });
        }
        res.setHeader('Idempotent-Replayed', 'true');
        return res.status(row.response_code).json(row.response_body);
      }
    } catch (err) {
      return next(err);
    }

    // First time: capture the response before sending it.
    const sendJson = res.json.bind(res);
    res.json = (body: unknown) => {
      const code = res.statusCode;
      const persist =
        code >= 500
          ? // Unknown outcome on our side: release the key so the client can retry.
            // Safe because the handler is itself idempotent (payment ID derived
            // from the key, PSP called with that ID as its idempotency key).
            pool.query('DELETE FROM idempotency_keys WHERE merchant_id = $1 AND key = $2', [
              merchantId,
              key,
            ])
          : pool.query(
              `UPDATE idempotency_keys
                  SET status = 'completed', response_code = $3, response_body = $4
                WHERE merchant_id = $1 AND key = $2`,
              [merchantId, key, code, JSON.stringify(body)],
            );
      persist.catch(() => {}).finally(() => sendJson(body));
      return res;
    };
    next();
  };
}
```

Points to make:

- **Same key, different body** is a client bug: `422`.
- **Concurrent duplicate** while the first is running: `409` with `Retry-After`. The primary key makes the race safe; only one insert wins.
- **Stuck `in_progress`** (process crashed mid-request): don't blindly let a retry re-run it. The payment row tells you what actually happened; a sweeper job finalises stale keys from the payment's state after, say, 60 s.
- **TTL**: delete keys after 24-72 h with a scheduled job (or monthly partitions).
- Derive the payment ID deterministically from `(merchant_id, key)` or insert the payment with a unique constraint on the key, so even a re-run creates no duplicate.

### Payment state machine

```
created -> authorizing -> authorized -> capturing -> captured -> settled
    |           |              |            |
    v           v              v            v
  expired     failed        voided       failed
                |
                v
         unknown (timeout) --(status poll / webhook)--> authorized | failed

captured -> refund_pending -> refunded (partial refunds tracked as child refund rows)
```

Enforce transitions in the database, not just in code:

```sql
UPDATE payments
   SET status = 'captured', version = version + 1, updated_at = now()
 WHERE id = $1 AND status = 'capturing'
RETURNING version;
```

Zero rows updated means another actor (webhook vs API response vs poller) already moved it; reload and decide. Every transition is appended to `payment_events` and an outbox row in the same transaction.

The **unknown** state is the important one. If the PSP call times out, you do not know if the customer was charged. Never mark it failed. Mark it `unknown`, then resolve it by polling the PSP's status API with backoff (5 s, 30 s, 2 min, 10 min) and by accepting the webhook. Only the PSP or the settlement file can tell you the truth.

### Double-entry ledger

Every money movement is a **journal entry** with two or more **postings** that sum to zero. Balances are derived from postings, never stored as a single mutable number with no history.

```sql
CREATE TABLE ledger_accounts (id text PRIMARY KEY, type text NOT NULL, currency char(3) NOT NULL);
CREATE TABLE journal_entries (id uuid PRIMARY KEY, payment_id uuid, kind text, created_at timestamptz DEFAULT now());
CREATE TABLE postings (
  id           bigserial PRIMARY KEY,
  journal_id   uuid   NOT NULL REFERENCES journal_entries(id),
  account_id   text   NOT NULL REFERENCES ledger_accounts(id),
  amount_minor bigint NOT NULL,   -- +debit / -credit convention
  UNIQUE (journal_id, account_id)
);
```

A Rs 1,000 card payment captured, with a 2 % fee:

| Account | Amount (paise) |
|---|---|
| psp_receivable (asset: PSP owes us) | +100000 |
| merchant_payable:M42 (liability: we owe merchant) | -98000 |
| fee_revenue | -2000 |
| **Sum** | **0** |

On settlement from PSP: debit `bank_cash`, credit `psp_receivable`. On payout to merchant: debit `merchant_payable:M42`, credit `bank_cash`. Refund: reverse entries, never delete.

```ts
import type { PoolClient } from 'pg';

type Posting = { accountId: string; amountMinor: bigint };

export async function postJournal(
  client: PoolClient, // caller holds an open transaction
  journalId: string,
  paymentId: string,
  kind: string,
  postings: Posting[],
): Promise<void> {
  const sum = postings.reduce((s, p) => s + p.amountMinor, 0n);
  if (sum !== 0n || postings.length < 2) throw new Error('UNBALANCED_JOURNAL');

  await client.query(
    'INSERT INTO journal_entries (id, payment_id, kind) VALUES ($1, $2, $3)',
    [journalId, paymentId, kind],
  ); // primary key on journal id makes a replayed posting fail instead of double-booking
  for (const p of postings) {
    await client.query(
      'INSERT INTO postings (journal_id, account_id, amount_minor) VALUES ($1, $2, $3)',
      [journalId, p.accountId, p.amountMinor.toString()],
    );
  }
}
```

Use a deterministic `journalId` (e.g. UUIDv5 of `paymentId + 'capture'`) so a retried capture hits the primary key and fails safely. Merchant balance = sum of postings on their payable account; for speed, maintain a balance projection updated in the same transaction or from the outbox, and verify it against postings nightly.

Hot account problem: every payment posts to `fee_revenue` and `psp_receivable`. Row-level contention is avoided because postings are inserts, not updates. If you maintain a balance row for these, shard it into N sub-accounts or compute it asynchronously.

### PSP webhooks and reconciliation

Webhook ingest:

1. Verify the HMAC signature over the raw body and check the timestamp is within 5 minutes (replay protection).
2. Insert `(psp, event_id)` into `webhook_events` with a unique constraint. Duplicate means already handled: return 200.
3. Return 200 quickly; process asynchronously from a queue. PSPs retry on non-2xx and some disable endpoints that time out repeatedly.
4. Apply the state transition with the conditional `UPDATE`. Webhooks arrive out of order (captured before authorized); a transition that is behind the current state is ignored, and one that skips ahead is allowed only if it's a valid path.

Outgoing merchant webhooks: from the outbox, signed with the merchant's secret, retried with exponential backoff for up to 24-72 h, with a dashboard to replay. Merchants must dedupe by event ID.

Reconciliation (daily, and for UPI often intra-day):

- Ingest PSP/bank settlement files (CSV/SFTP or API).
- Match each line to our payment by PSP reference and amount.
- Buckets: matched; in PSP but not ours (missed webhook, or our state stuck at `unknown`); ours but not PSP (we think captured, PSP doesn't); amount mismatch; fee mismatch.
- Auto-resolve the common cases (move `unknown` to `captured` from the file), and queue the rest for ops with SLAs.
- Post settlement journal entries from the file so `psp_receivable` trends to zero for settled days. A non-zero residual on a settled day is the alarm.

## Trade-offs

| Decision | Choice | Alternative and why not (or when) |
|---|---|---|
| Ledger store | Postgres, ACID, single region primary with sync replica | Distributed SQL (Spanner/Cockroach) when multi-region writes are needed; higher latency |
| Idempotency store | Same Postgres as payments, same transaction | Redis: faster, but a separate failure domain and no atomicity with the payment row |
| Balance | Derived from postings + projection | Mutable balance column alone: simpler, but no audit trail and drift is undetectable |
| PSP outcome on timeout | `unknown` + poll + reconcile | Mark failed: customer charged with no order, the worst outcome |
| Event publishing | Outbox | Direct Kafka publish: dual-write risk |
| Multi-PSP routing | Route by success rate and cost per method | Single PSP: simpler, single point of failure |
| Sync vs async capture | Auto-capture for digital goods | Auth then capture on shipment for physical goods; auth expiry to handle |

## Common mistakes

- Floats for money. Use integer minor units and an explicit currency.
- Marking timed-out PSP calls as failed, then the customer is charged and the order is cancelled.
- No idempotency on the outbound PSP call, so your own retries double-charge.
- Storing only a mutable balance with no ledger.
- Processing webhooks synchronously in the HTTP handler and timing out.
- Trusting webhook order or assuming exactly one delivery.
- Using a distributed lock in Redis as the only protection against double processing. Locks expire; the database constraint is the real guard.
- Forgetting reconciliation entirely. Interviewers at payment companies treat this as a must-have.

## Practice

1. **Estimate.** During a 2-hour sale, 30 M payments happen. Average and peak (assume peak minute is 3x average) payments/s and ledger posting inserts/s with 4 postings each. (About 4,200/s average, 12,500/s peak payments; 50k postings/s peak, which forces you to discuss sharding the ledger by merchant or batching.)
2. **What breaks if** the merchant retries with the same Idempotency-Key but the amount changed from 1000 to 1100?
3. Walk through: the PSP charges the card, your server crashes before writing `captured`, and the webhook is delayed by 20 minutes. What does every component do, and what does the customer see?
4. Write the journal entries for: payment Rs 2,000 with Rs 40 fee, partial refund Rs 500 (fee not returned), and settlement of the remaining amount to the merchant.
5. **Out loud, 5 minutes.** Explain your design to an interviewer, starting from the three guarantees and ending with reconciliation.

## Interview talking points

- "Three guarantees: no double charge per intent, no lost acknowledged payment, ledger always balances."
- "Idempotency at both edges: merchant keys inbound, our payment ID as the PSP's key outbound."
- "Idempotency keys live in the same Postgres as payments, so the key's completion and the payment row can commit in one transaction."
- "A PSP timeout puts the payment in `unknown`; we resolve it by polling, webhooks, and finally the settlement file. We never assume failure."
- "State transitions are conditional updates, so the API response, webhook and poller can race safely."
- "Double-entry ledger with immutable postings; balances are projections we can rebuild and verify."
- "Reconciliation is a first-class component, and a non-zero receivable on a settled day pages someone."
- "Throughput is modest, about 1,200/s peak; one primary works, and we'd shard by merchant when needed. Correctness is the hard part."

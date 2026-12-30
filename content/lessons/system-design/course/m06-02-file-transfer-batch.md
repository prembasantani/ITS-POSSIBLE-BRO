---
id: sd-c-file-transfer-batch
track: system-design
module: Files, storage and batch
order: 702
kind: concept
title: File Transfer and Batch Ingestion
summary: How partners exchange batch files over SFTP or S3, how the receiver proves a file is complete and untampered, and how to load it exactly once.
prereqs: sd-c-object-storage, sd-c-idempotency
ddia: sd-ddia2-ch11
supersedes:
version: 1
---

## What you'll learn

By the end of this lesson you should be able to design, build and defend a batch file pipeline between two companies, such as a bank sending a daily settlement file to a payment aggregator.

Objectives:

1. Explain how SFTP, FTPS and HTTPS uploads to S3 differ, and why banks still pick SFTP.
2. Answer the question every new engineer on a payments team eventually asks: if the network dies halfway through a 2 GB upload, how does the receiver know the file it sees is incomplete?
3. Use the standard completeness signals together: write to a temporary name and rename, trigger or manifest files, sizes and SHA-256 checksums, and header and trailer records with counts and totals.
4. Make ingestion idempotent with a file ledger keyed by hash and a staging table, so a re-sent or re-processed file never doubles a payout.
5. Reconcile what you loaded against the source, and handle late, duplicate and out-of-order files.
6. Write the Node.js code for all of this with ssh2-sftp-client, the crypto module and Postgres or MongoDB.

Prerequisites: object storage basics (sd-c-object-storage) and idempotency keys (sd-c-idempotency). The DDIA chapter on batch processing (sd-ddia2-ch11) is the theory behind the second half of this lesson.

Time: about 25 minutes of reading, plus an optional 30 minute laptop lab.

## The problem in plain words

Imagine your society's office sends the monthly maintenance register to the accountant by courier. The register has 400 pages. The courier van breaks down, and only the first 220 pages reach the accountant's desk in a loose bundle. The pages are real and correctly printed. Nothing on page 220 says "I am not the last page". If the accountant starts totalling immediately, the books will be wrong and nobody will notice until a flat owner complains.

Sensible offices solved this long ago. The register goes inside a sealed envelope, so a half-delivered bundle looks different from a delivered one. A cover letter says "400 pages, total collected Rs 18,40,000". The last page carries a signature and a summary line. The accountant checks the seal, counts the pages, adds the amounts, and only then posts entries. If the same register arrives twice, the accountant notices the matching reference number and files the copy instead of posting it again.

Batch file transfer between companies is the same problem with bytes. Every day, banks, NPCI-connected systems, card networks, lenders and logistics partners exchange files: settlement files, refund files, mandate files, KYC batches, payout instructions. A payment aggregator in Bengaluru might receive a settlement file from each of six partner banks after every settlement cycle, match millions of rows against its own transaction table, and release merchant payouts based on the result.

The receiving server sees only what a file system shows: a name, a size and a modification time. A file that is still being written, a file whose upload died at 55 percent, and a finished file all look like ordinary files. SFTP itself has no "upload finished successfully" flag that the receiving application can query later. If the receiver's job picks up a file too early, it loads half the data. If it picks up the same file twice, it pays merchants twice. If a file arrives a day late, the reconciliation for that day shows a gap.

So the real question has three parts:

1. **Completeness**: is this the whole file the sender meant to send?
2. **Integrity and authenticity**: are these the exact bytes, and did they really come from the partner?
3. **Exactly-once effect**: will loading this file change our database once, no matter how many times we see it?

The rest of this lesson builds the answer step by step. The short version: the sender never lets a partial file appear under its final name, it publishes a size and checksum the receiver can verify, the file body carries its own row count and amount total, and the receiver records every file in a ledger with a unique hash before it touches business tables.

## Build it from scratch

**Version 0: cron and a shared folder.** The sender runs a cron job at 01:00 that uploads `settlement_20261228.csv` straight into `/inbox` on the partner's SFTP server. The receiver runs a cron job at 01:30 that loads every file in `/inbox`.

What breaks: on a slow day the upload takes 40 minutes, so at 01:30 the receiver reads a file that is 70 percent written. On a bad day the connection drops at 1.1 GB of a 2 GB file. The sender's retry starts from zero, but the receiver already loaded the 1.1 GB version. Merchants get partial payouts and the finance team spends a week untangling it.

**Version 1: write to a temporary name, then rename.** The sender uploads to `settlement_20261228.csv.part` and, only after the upload returns success, renames it to `settlement_20261228.csv`. The receiver ignores anything ending in `.part`.

This works because a rename inside one file system is atomic on POSIX servers. Readers see the old name or the new name, never a half-renamed file. The final name now means "the sender finished writing". A broken upload leaves a `.part` file that nobody loads and that the sender overwrites on retry.

What still breaks: some partner servers do not let you rename (upload-only folders are common). Some senders copy files in from another system that writes them in place. And "the sender finished writing" does not prove the bytes are correct, only that the sender stopped.

**Version 2: a trigger or manifest file.** After the data file is in place, the sender uploads a small second file: `settlement_20261228.csv.done`, `.ok`, or a manifest such as `settlement_20261228.manifest.json`. The receiver only processes a data file when its trigger exists. Because the trigger is written after the data, its presence means the data upload completed.

A manifest is a trigger with content. It lists the file name, size in bytes, SHA-256 checksum, record count and business date. The receiver recomputes size and hash and compares. A mismatch means corruption or truncation, so the file is rejected and the partner is asked to resend.

What still breaks: the sender's own export can be incomplete. If their database job crashed after writing 600,000 of 1,000,000 rows, it might still produce a perfectly valid file, a matching checksum and a cheerful `.done` file. The checksum proves the bytes match what the sender hashed, not that the sender hashed the right thing.

**Version 3: header and trailer records.** The file carries its own summary. The first line is a header with the file type, partner code, business date and sequence number. The last line is a trailer with the number of detail records and the sum of the amount column. The receiver counts and sums while it reads. If the trailer is missing, the file was cut. If the count or total disagrees, the export was wrong. This style is standard in bank and card-network settlement files, because it survives every transport, including email and USB drives.

**Version 4: an ingestion ledger.** Even a perfect file can be delivered twice: the sender retries after a timeout that happened after success, or an operator re-drops yesterday's file. The receiver now writes a row in an `ingest_files` table keyed by the file's SHA-256 before loading anything. A second copy hits the unique key and is skipped. Loading happens through a staging table inside one database transaction, so a crash halfway leaves no partial business data.

**Version 5: reconciliation and alerting.** Finally, the receiver compares what it loaded with what it expected: counts and amounts per partner per day, against its own transaction records. Missing files raise an alert at a deadline, not when a merchant calls.

```text
sender                       receiver
------                       --------
export + trailer
hash, size
put file.part  -----SFTP---> /inbox/file.part
rename -> file               /inbox/file
put manifest   -----SFTP---> /inbox/file.manifest
                             poll or event
                             verify size+hash
                             ledger insert (unique)
                             COPY -> staging
                             check trailer
                             merge -> final
                             reconcile, alert
```

## Under the hood

**How an SFTP session works.** SFTP is not FTP with encryption. It is a separate protocol that runs inside an SSH connection, normally on TCP port 22. The steps are:

1. TCP connect to port 22.
2. SSH transport: both sides agree on algorithms, run a key exchange, and derive session keys. The client checks the server's host key against a known fingerprint. This is what stops a man-in-the-middle.
3. Authentication: usually a public key for machine-to-machine jobs, sometimes a password.
4. The client opens a channel and asks for the `sftp` subsystem. One SSH connection can carry many channels.
5. Inside that channel, the client sends numbered binary requests and the server answers each one.

The SFTP version almost everyone uses (version 3, the one OpenSSH implements) has requests like OPEN, WRITE, READ, CLOSE, STAT, RENAME and REMOVE. A WRITE carries a file handle, a byte offset and a chunk of data. Clients pipeline many WRITEs at once for speed, which is why `fastPut` in Node or `sftp` on the command line can fill a link.

**Why the server cannot tell you a file is complete.** The server writes bytes to disk as WRITE requests arrive. If the TCP connection dies, the server's SSH process exits and the file on disk keeps whatever arrived. The protocol has no "commit" step. A clean CLOSE only means the client stopped writing. Any application that lists the folder later sees a normal file with a normal size. Some managed servers, such as AWS Transfer Family, do notice when a session disconnects in the middle of an upload and can run a separate "partial upload" workflow, but that is a feature of the server product, not of SFTP.

**Rename semantics.** In SFTP version 3, RENAME fails if the target name already exists. OpenSSH adds an extension, `posix-rename@openssh.com`, that atomically replaces the target, like the POSIX `rename()` call. Atomicity only holds within one file system. If the server maps folders to object storage, as Transfer Family does with S3, a rename is a copy plus delete underneath, so check the provider's documentation.

**Resuming.** OpenSSH's `sftp` has `reput` and `reget` (or `put -a`, `get -a`). They look at how many bytes already exist at the destination and send only the rest. The manual warns that resuming assumes the partial copy matches the source. If the source file changed in between, you get a corrupt mix. So after any resume, verify the full checksum.

**Checksums.** MD5 produces 128 bits and is fast, but collisions can be manufactured, so use it only to catch accidents. SHA-256 produces 256 bits and is the default choice now. Hashing is a streaming operation: you feed chunks and get a digest at the end, so a 2 GB file needs only a few kilobytes of memory and a few seconds of CPU. SFTP version 3 has no command to hash a remote file, so the receiver hashes after the bytes land.

**PGP for bank files.** Many banks require files to be encrypted and signed with OpenPGP even though SFTP already encrypts the wire. SFTP protects the file in transit. PGP protects the file at rest on both servers and in every folder it passes through. The sender encrypts with the receiver's public key and signs with its own private key. The receiver decrypts with its private key and verifies the signature with the sender's public key. A truncated PGP file fails to decrypt, which gives you a second completeness check for free.

**FTPS and HTTPS.** FTPS is classic FTP over TLS. It uses a control connection on port 21 (or 990) and opens separate data connections on negotiated ports, which makes firewall rules painful. It has the same "no commit" problem as SFTP. HTTPS uploads to object storage are different: an S3 object becomes visible only after the PUT, or the final CompleteMultipartUpload call, succeeds. Readers never see half an object. You can also ask S3 to verify a SHA-256 checksum on upload.

**Polling versus events.** On a plain SFTP server the receiver polls: list the folder every few minutes, pick files whose trigger exists. On S3, an ObjectCreated event can push work to a queue. AWS documents that these notifications are delivered at least once, so the consumer must still be idempotent.

## In your stack

Here is the sender side in TypeScript. It hashes the file while streaming it, uploads to a temporary name, checks the remote size, renames atomically, and then publishes a manifest the same way.

```ts
import Client from 'ssh2-sftp-client';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';

export async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest('hex');
}

export async function sendFile(local: string, dir: string, name: string,
                               records: number) {
  const { size } = await stat(local);
  const sha256 = await sha256File(local);
  const sftp = new Client();
  const tmp = `${dir}/${name}.part`;
  const final = `${dir}/${name}`;
  try {
    await sftp.connect({
      host: process.env.SFTP_HOST!,
      port: 22,
      username: process.env.SFTP_USER!,
      privateKey: await readFile(process.env.SFTP_KEY_PATH!),
      readyTimeout: 20_000,
    });
    await sftp.fastPut(local, tmp);
    const remote = await sftp.stat(tmp);
    if (remote.size !== size) {
      throw new Error(`size mismatch: ${remote.size} vs ${size}`);
    }
    await sftp.posixRename(tmp, final);
    const manifest = JSON.stringify({ file: name, size, sha256, records });
    await sftp.put(Buffer.from(manifest), `${final}.manifest.part`);
    await sftp.posixRename(`${final}.manifest.part`, `${final}.manifest`);
  } finally {
    await sftp.end();
  }
}
```

If the partner server lacks the OpenSSH extension, `posixRename` fails. Fall back to `delete(final, true)` followed by `rename(tmp, final)`, and accept a tiny window where the final name does not exist.

The receiver keeps a ledger. The unique hash is the idempotency key for the whole file.

```sql
CREATE TABLE ingest_files (
  id          bigserial PRIMARY KEY,
  partner     text NOT NULL,
  file_name   text NOT NULL,
  sha256      char(64) NOT NULL UNIQUE,
  size_bytes  bigint NOT NULL,
  status      text NOT NULL DEFAULT 'RECEIVED',
  rows_loaded int,
  amount_paise bigint,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE settlement_staging (
  file_id bigint NOT NULL, txn_id text NOT NULL,
  amount_paise bigint NOT NULL
);
CREATE TABLE settlements (
  txn_id text PRIMARY KEY, file_id bigint NOT NULL,
  amount_paise bigint NOT NULL
);
```

The loader claims the file, streams detail rows into staging with COPY, checks the trailer, and merges into the final table, all in one transaction. A crash anywhere rolls everything back, and the retry starts clean.

```ts
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { finished } from 'node:stream/promises';
import type { Pool } from 'pg';
import { from as copyFrom } from 'pg-copy-streams';

export async function loadFile(pool: Pool, partner: string, name: string,
                               path: string, sha256: string, size: number) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const { rows } = await db.query(
      `INSERT INTO ingest_files (partner, file_name, sha256, size_bytes)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (sha256) DO UPDATE SET sha256 = EXCLUDED.sha256
       RETURNING id, status`, [partner, name, sha256, size]);
    const { id, status } = rows[0];
    if (status === 'LOADED') { await db.query('COMMIT'); return 'duplicate'; }
    await db.query('DELETE FROM settlement_staging WHERE file_id = $1', [id]);

    const copy = db.query(copyFrom(
      'COPY settlement_staging (file_id, txn_id, amount_paise) ' +
      'FROM STDIN WITH (FORMAT csv)'));
    const done = finished(copy);
    let count = 0;
    let total = 0n;
    let trailer: string[] | null = null;
    const lines = createInterface({ input: createReadStream(path),
                                    crlfDelay: Infinity });
    for await (const line of lines) {
      const cols = line.split(',');
      if (cols[0] === 'H') continue;
      if (cols[0] === 'T') { trailer = cols; continue; }
      count += 1;
      total += BigInt(cols[2]);
      if (!copy.write(`${id},${cols[1]},${cols[2]}\n`)) {
        await once(copy, 'drain');
      }
    }
    copy.end();
    await done;
    if (!trailer) throw new Error('no trailer: file is truncated');
    if (Number(trailer[1]) !== count || BigInt(trailer[2]) !== total) {
      throw new Error(`trailer mismatch: ${count}/${total}`);
    }
    await db.query(
      `INSERT INTO settlements (txn_id, file_id, amount_paise)
       SELECT txn_id, file_id, amount_paise FROM settlement_staging
       WHERE file_id = $1 ON CONFLICT (txn_id) DO NOTHING`, [id]);
    await db.query(
      `UPDATE ingest_files SET status = 'LOADED', rows_loaded = $2,
       amount_paise = $3 WHERE id = $1`, [id, count, total.toString()]);
    await db.query('COMMIT');
    return 'loaded';
  } catch (err) {
    await db.query('ROLLBACK');
    throw err;
  } finally {
    db.release();
  }
}
```

The `INSERT ... ON CONFLICT DO UPDATE` takes a row lock, so two workers that grab the same file wait for each other instead of loading twice. Amounts are integers in paise, held in `BigInt`, so totals never drift by floating point error. For very large files, split this into a staging transaction and a merge transaction, and keep the `STAGED` status between them.

In MongoDB, the same ledger is a collection with `createIndex({ sha256: 1 }, { unique: true })`. Insert the ledger document first and treat error code 11000 as "already seen". Load detail rows with `bulkWrite` using `updateOne` with `upsert: true` keyed on `txn_id`, so replays overwrite instead of duplicating.

If you control both ends, skip SFTP and upload to S3. Objects appear atomically, and S3 checks the checksum for you:

```ts
import { S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { createReadStream } from 'node:fs';

export async function sendToS3(local: string, key: string) {
  const upload = new Upload({
    client: new S3Client({ region: 'ap-south-1' }),
    params: { Bucket: 'partner-inbox', Key: key,
              Body: createReadStream(local), ChecksumAlgorithm: 'SHA256' },
    partSize: 16 * 1024 * 1024,
    queueSize: 4,
  });
  await upload.done();
}
```

Add a bucket lifecycle rule that aborts incomplete multipart uploads after a day, or orphaned parts keep costing money.

## Hands-on lab

### Phone thought-lab

You run ingestion for a lending startup. The partner bank uploads `disb_20261228_01.csv` to your SFTP server between 02:00 and 03:00. The file is about 900 MB with roughly 3 million rows. The trailer line is `T,3012448,48213377500` (count, total in paise). Work through these on paper:

1. At 02:40 your poller sees `disb_20261228_01.csv` at 610 MB and no `.done` file. What does it do? (Nothing. Wait for the trigger, and track how long the file has been sitting without one.)
2. At 03:05 the `.done` file exists, but your SHA-256 differs from the manifest. Which team do you call, and do you load anything? (Load nothing. Record the file as REJECTED in the ledger, in its own small write outside the load transaction that rolled back, and ask the bank to resend.)
3. The resent file has a new hash, the correct trailer, and the same name. Does your ledger accept it? (Yes, because the key is the hash, not the name. Make sure the old REJECTED row stays for audit.)
4. At 04:00 the bank, by mistake, drops the good file again. What happens? (The hash already exists with status LOADED, so the loader returns "duplicate".)
5. Your daily reconciliation shows 3,012,448 rows loaded but your own system recorded 3,012,450 disbursements. Name two causes. (Two transactions after the bank's cutoff, which belong in tomorrow's file, or two failed disbursements the bank never processed.)

### Laptop lab

You need Docker and the OpenSSH client. This runs a throwaway SFTP server, cuts an upload halfway, resumes it, and proves the result with a checksum.

```text
docker run -d --name sftp -p 2222:22 \
  atmoz/sftp demo:pass:1001::upload
head -c 300M /dev/urandom > big.bin
sha256sum big.bin
sftp -P 2222 -l 20000 demo@localhost
sftp> put big.bin upload/big.bin.part
```

The `-l 20000` limits the speed to about 2.5 MB per second, so the upload takes about two minutes. After 30 seconds, kill the client from a second terminal and inspect the partial file:

```text
pkill -f "sftp -P 2222"
docker exec sftp ls -l /home/demo/upload
docker exec sftp sha256sum \
  /home/demo/upload/big.bin.part
```

The size is well under 300 MB and the hash differs. Nothing about the file says it is partial except the `.part` name you chose. Now resume and finish:

```text
sftp -P 2222 demo@localhost
sftp> reput big.bin upload/big.bin.part
sftp> rename upload/big.bin.part upload/big.bin
sftp> bye
docker exec sftp sha256sum /home/demo/upload/big.bin
```

The hash now matches your local one. As an extra step, run the `sendFile` function from "In your stack" against port 2222 and watch the `.manifest` file appear last. Clean up with `docker rm -f sftp`.

## How real companies use it

- AWS Transfer Family treats partial uploads as a first-class case. Its managed workflows can run one set of steps for completed files and a separate workflow for files cut short by a premature session disconnect, so teams can alert on incomplete uploads instead of processing them ([AWS workflows docs](https://docs.aws.amazon.com/transfer/latest/userguide/transfer-workflows.html), [AWS Storage Blog](https://aws.amazon.com/blogs/storage/customize-file-delivery-notifications-using-aws-transfer-family-managed-workflows/)).
- FICO replaced a self-managed file transfer setup with Transfer Family SFTP endpoints backed by S3. Uploads to Amazon S3 generate events that go to regional SQS queues, and Step Functions looks up which ETL workflow to run based on the S3 prefix where the file landed ([AWS Storage Blog](https://aws.amazon.com/blogs/storage/how-fico-modernizes-file-transfers-with-etl-automation-using-aws-transfer-family/)).
- AWS publishes a reference design for outbound partner transfers where files are PGP encrypted before an SFTP connector sends them to the remote partner server, which matches how banks expect to receive files ([AWS Storage Blog](https://aws.amazon.com/blogs/storage/architecting-secure-and-compliant-managed-file-transfers-with-aws-transfer-family-sftp-connectors-and-pgp-encryption/)).
- Juspay's Hyperswitch reconciliation engine ingests settlement data through SFTP for scheduled delivery from PSPs and banks, alongside APIs and manual upload. Its write-up notes that Adyen delivers ISO 20022 XML or CSV files via SFTP, while other providers use different formats and schedules ([Hyperswitch blog](https://hyperswitch.io/blog/reconciliation-architecture-for-us-merchants-how-transaction-data-flows-across-erp-psp-and-bank)).
- Razorpay sells reconciliation as a product. It says Razorpay Recon can process over a million records in 40 minutes, which shows why recon jobs are built as streaming batch loads rather than row-by-row API calls ([Razorpay blog](https://razorpay.com/blog/3-signs-your-business-needs-smarter-reconciliation/)).
- Generic pattern: Indian banks and payment aggregators exchange settlement and refund files per settlement cycle over SFTP, often PGP encrypted, with a fixed naming scheme that includes the business date and a cycle or sequence number. The receiver matches each row by UTR or RRN against its own ledger, moves unmatched rows to an exceptions queue for the operations team, and holds merchant payouts for amounts that do not reconcile.
- Generic pattern: lenders and NBFCs send disbursement and repayment batches to partner banks, and the bank replies with a response file listing success or failure per row. The lender correlates the response file with the request file by file sequence number and keeps the request open until a response arrives, alerting when one is late.

## When it breaks

### The 2 GB file dropped at 1.1 GB

A partner uploads a 2 GB settlement file straight to its final name over a link that runs at about 20 Mbps, so the transfer needs roughly 13 minutes. At minute 7 the VPN flaps and the session dies with 1.1 GB on your disk. Your poller runs at minute 10, sees a 1.1 GB file that has not changed size for 3 minutes, and loads 1.6 million of the 3 million rows. Payouts go out short.

**Answer:** Never trust a file by its name or a stable size alone. Require the partner to upload to a temporary name and rename, or to send a trigger or manifest file last. Verify the manifest size and SHA-256, and require a trailer record whose count and total match what you read. Here, no trailer exists at 1.1 GB, so the load fails safely even if the other checks were skipped. Load in one transaction so a failure leaves nothing behind.

### The retry that doubled payouts

Your job loads a 400,000 row refund file, commits, and then crashes before it moves the file to `/processed`. The scheduler retries 5 minutes later and loads it again. Customers receive refunds twice, about Rs 2.3 crore in total.

**Answer:** Record the file's hash in a ledger with a unique constraint in the same transaction as the business rows. Also make the business rows idempotent with a unique key such as the refund ID. Moving files between folders is a hint for humans, never the source of truth.

### Out-of-order cycle files

A bank sends cycle files 1, 2 and 3 for the day. File 3 arrives at 11:00, file 2 at 11:20 after a retry on their side. File 3 contains a reversal of a transaction that only exists in file 2. Your loader rejects the reversal as "unknown transaction".

**Answer:** Track the expected sequence per partner per business date. Either hold file 3 until file 2 is loaded, or load both into staging and resolve references when the set is complete. Alert when a gap is older than an agreed limit, for example 30 minutes.

### The checksum that matched a bad export

The partner's export crashed after 600,000 of 1,000,000 rows, but their script still wrote a manifest and a `.done` file. Size and SHA-256 both match.

**Answer:** Checksums prove the bytes were transferred faithfully, not that the content is complete. The trailer count and amount, plus your own reconciliation against expected volumes, catch this. Alert when a daily file is more than, say, 20 percent below its 30 day average.

## Trade-offs and decision guide

**Which transport?**

| Option | Pick it when | Watch out for |
|---|---|---|
| SFTP | A bank or legacy partner requires it | No atomic commit, key rotation, IP allowlists |
| FTPS | The partner only speaks FTP | Firewall pain from extra data ports |
| HTTPS to S3 | You control both ends | Partners need cloud credentials |
| API per record | Low volume, needs real time | Bulk history is slow and expensive |

**Which completeness signal?** Use more than one, because they catch different failures:

- Temporary name plus rename: catches transfer cuts. Free when the server allows renames.
- Trigger or manifest file: catches transfer cuts and works on upload-only folders. A manifest also carries size and hash.
- Size and SHA-256: catch truncation and corruption in transit or at rest.
- Header and trailer: catch bad exports and truncation, and survive any transport.
- PGP signature: proves who created the file, and a truncated file fails to decrypt.
- "Size stable for N minutes": a last resort when the partner will change nothing. It fails on slow or stalled transfers. Treat it as a hint and combine it with the trailer.

**Polling or events?** Polling a folder every 5 minutes is simple, easy to reason about and works on any SFTP server, but adds up to 5 minutes of delay and costs list calls. Events from S3 or a managed SFTP service react in seconds, but they arrive at least once and not always in order, so you still need the ledger. Many teams use events for speed and a slow poll as a safety net that catches anything the events missed.

**Cron or a workflow tool?** Cron is fine for one or two jobs. Once you have dependencies (wait for all six bank files, then reconcile, then release payouts), retries, backfills and SLAs, use a scheduler such as Airflow, which has sensors that wait for a file or an S3 key and records every run.

**Retries.** Retry transfers with exponential backoff and jitter, for example 1, 2, 4, 8 minutes, capped at a deadline. Retrying is safe only because the receiver is idempotent. Past the deadline, page a human, because finance cut-offs do not wait.

**PII.** Settlement and KYC files contain names, account numbers and phone numbers. Encrypt at rest, restrict the inbox to the transfer service, avoid logging row contents, mask fields in staging tables that analysts can query, and delete raw files after the retention period your compliance team sets.

## Interview angle

**How it is asked.** Rarely as "design SFTP". More often it is hidden inside a bigger question: "Design merchant settlement for a payment gateway", "Design a daily report export for 10,000 enterprise clients", "We receive files from 40 partner banks, design the ingestion", or a behavioural question like "Tell me about a pipeline that failed in production."

**Follow-up ladder.** Expect the interviewer to push in roughly this order:

1. How do you know the file is complete? (Rename or trigger, manifest with size and hash, trailer.)
2. What if the same file arrives twice? (Ledger with unique hash, idempotent row keys.)
3. What if your job crashes halfway through loading? (Staging table and one transaction, or resumable stages with status.)
4. What if a file never arrives? (Expected-file calendar, deadline alerts, escalation to the partner.)
5. How do you know the numbers are right? (Reconciliation by count and amount against the source.)
6. How does it scale to 100 partners and 50 GB a day? (Per-partner prefixes, a queue of file events, parallel loaders, chunked COPY, partitioned tables by business date.)
7. Security? (Key-based SFTP auth, IP allowlists, PGP, encryption at rest, PII masking, audit trail.)

**Talking points that sound senior.**

- "The transfer protocol cannot tell me a file is complete, so completeness has to be a contract with the partner."
- "A checksum proves transport integrity. A trailer proves export completeness. I want both."
- "The ledger insert and the business rows commit together, so a retry can never double count."
- "Reconciliation is the real safety net. Every other check reduces how often it finds something."
- If you have built client onboarding imports or report exports in your current job, describe the dedupe and validation you added. Concrete stories beat theory.

**Red flags.**

- Saying "SFTP is reliable, it uses TCP." TCP guarantees order within a connection, not that the connection finishes.
- Loading directly into the final table with no staging or transaction.
- Using the file name as the dedupe key, which breaks on corrected resends with the same name.
- Using floating point for money totals.
- No plan for late or missing files.

## Check yourself

1. Why can an SFTP server not tell your application, an hour later, whether an upload finished?
2. A sender uploads to `file.part` and renames to `file`. Why is the rename safe on a normal POSIX file system, and when might it not be atomic?
3. What does a SHA-256 in a manifest prove, and what does it fail to prove?
4. Why should the ingestion ledger key on the file hash rather than on the file name?
5. Your loader commits business rows and then crashes before updating the ledger to LOADED. What happens on retry if the two writes are in separate transactions, and how do you fix it?
6. When would you choose S3 multipart upload over SFTP, and what does S3 give you that SFTP does not?
7. S3 event notifications are delivered at least once. What does that force you to build?

### Answers

1. SFTP has no commit step. The server writes bytes as WRITE requests arrive, and a dropped connection leaves a normal-looking file with whatever arrived. Only managed services that watch sessions, or signals agreed with the sender, can tell you.
2. POSIX rename within one file system swaps the directory entry in one step, so readers see the old name or the new one. It may not be atomic across file systems, or on servers backed by object storage where rename is a copy plus delete.
3. It proves the bytes you have equal the bytes the sender hashed, so it catches truncation and corruption. It does not prove the sender's export was complete or correct. The trailer and reconciliation cover that.
4. A corrected resend often has the same name with different content, and a duplicate drop can arrive under a different name. The hash identifies the content itself.
5. The retry sees a ledger row that is not LOADED and loads the rows again, creating duplicates unless rows have unique keys. Fix it by writing the ledger update and business rows in one transaction, and keep a unique key per business row as a second guard.
6. Choose S3 when you control both ends or the partner can use cloud credentials. Objects appear only after the upload completes, parts retry independently, S3 can verify a SHA-256 checksum, and object-created events remove the need to poll.
7. An idempotent consumer: a ledger keyed by hash or object version, and loaders that can safely see the same event twice.

## Resources

- [sftp(1) manual page, OpenBSD](https://man.openbsd.org/sftp) (doc, needs network): The reference for reput, reget, rename and the -a resume flag with its warning.
- [SSH File Transfer Protocol, draft-ietf-secsh-filexfer-02](https://datatracker.ietf.org/doc/html/draft-ietf-secsh-filexfer-02) (doc, needs network): Version 3 of the protocol, including WRITE offsets and RENAME rules.
- [ssh2-sftp-client](https://github.com/theophilusx/ssh2-sftp-client) (doc, needs network): README for the Node.js client used in this lesson, including fastPut and posixRename.
- [atmoz/sftp](https://github.com/atmoz/sftp) (doc, needs network): The Docker image used in the laptop lab, with user and folder syntax.
- [Uploading and copying objects using multipart upload in Amazon S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html) (doc, needs network): Part numbers, limits and why large files should use multipart.
- [Amazon S3 Event Notifications](https://docs.aws.amazon.com/AmazonS3/latest/userguide/EventNotifications.html) (doc, needs network): Event types and the at-least-once delivery note.
- [Checking object integrity in Amazon S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/checking-object-integrity.html) (doc, needs network): Supported checksum algorithms and how S3 verifies them on upload.
- [Airflow sensors](https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/sensors.html) (doc, needs network): How a scheduler waits for a file or key before running downstream tasks.
- [Building a cloud-native file transfer platform using AWS Transfer Family workflows](https://aws.amazon.com/blogs/architecture/building-a-cloud-native-file-transfer-platform-using-aws-transfer-family-workflows/) (blog, needs network): An end-to-end managed file transfer design with post-upload processing steps.
- [How Secure Shell Works (SSH) - Computerphile](https://www.youtube.com/watch?v=ORcvSkgdA58) (video, needs network): A clear explanation of the SSH layer that SFTP runs inside.
- [AWS Transfer Family Managed Workflows Demo | Amazon Web Services](https://www.youtube.com/watch?v=t-iNqCRospw) (video, needs network): Shows post-upload workflows, including steps that run after a file lands.
- [Batch Processing System Design Architecture](https://www.youtube.com/watch?v=_acvJC3Smx4) (video, needs network): The wider batch pipeline picture that file ingestion feeds into.

## Go deeper with AI

```text
I am a backend engineer (Node.js, TypeScript, Postgres,
MongoDB). Act as a payments interviewer. Ask me to design
ingestion of daily settlement files from 20 partner banks
over SFTP. Ask one follow-up at a time: completeness,
duplicates, crashes mid-load, late files, reconciliation,
scale to 50 GB a day, security. After each answer, grade
it 1-5, name what a senior engineer would add, then ask
the next question.
```

```text
Review this TypeScript batch loader for correctness under
retries, crashes, duplicate files and partial files. List
each failure scenario, whether the code handles it, and a
minimal fix. Then suggest tests that would prove each fix.
Code:
<paste your loader here>
```

```text
Explain, step by step, what happens on the wire and on the
server disk when an OpenSSH sftp upload is interrupted at
55 percent and then resumed with reput. Include the SSH
layers, the SFTP requests involved, what the file looks
like on disk, and why a checksum is still needed after the
resume. Keep each step to two or three sentences.
```

---
id: backend-aws
track: backend
module: Deployment and Cloud
order: 5
title: AWS Core Services for Backend Engineers
summary: IAM, VPCs, compute choices, managed databases, queues and caches on AWS, and the cost traps that surprise teams.
---

## Why it matters

Amazon expects AWS fluency, and many Indian product companies (Razorpay and Paytm among them) run largely on AWS. Even at companies with their own data centres or GCP, the same building blocks (IAM, private networks, managed queues and databases) exist under other names. In system design rounds you will say "put it in SQS" or "use DynamoDB"; a senior candidate can then explain the limits, the failure modes and the bill. You do not need to memorise 200 services. You need about a dozen, well.

## Core concepts

**IAM.** Every API call is signed by a **principal** (user, role, service) and checked against **policies**: JSON documents of `Effect`, `Action`, `Resource` and optional `Condition`. An explicit Deny always wins; anything not allowed is denied. Rules for backend services:

- Workloads use **roles**, never access keys: an EC2 instance profile, an ECS task role, a Lambda execution role. The SDK picks up temporary credentials automatically.
- Least privilege: `s3:GetObject` on `arn:aws:s3:::invoices-prod/*`, not `s3:*` on `*`.
- Humans use SSO with short-lived sessions; CI uses OIDC role assumption.

**VPC and networking.** A VPC is your private network (e.g. `10.0.0.0/16`) in one region. You split it into **subnets**, each in one Availability Zone (AZ):

- **Public subnets** have a route to an Internet Gateway. Put load balancers and NAT gateways here.
- **Private subnets** have no inbound route from the internet; outbound goes through a NAT gateway. Put app servers, databases and caches here.

**Security groups** are stateful firewalls attached to network interfaces: allow-lists only, and return traffic is allowed automatically. The idiomatic pattern is to reference other groups: "the DB group allows 5432 from the app group". **NACLs** are stateless, subnet-level, and rarely needed. A connection that **times out** usually means a security group or route problem; **connection refused** means you reached the host and nothing is listening.

Spread across at least two AZs. An AZ is one or more data centres; a region-wide outage is rare, an AZ problem is not.

**Compute.**

| Option | You manage | Good for | Watch out |
|---|---|---|---|
| EC2 | OS, patching, scaling, deploys | Full control, long-running, GPUs, steady load | Most operational work |
| ECS on Fargate | Container image and task size | Containerised APIs and workers | Pricier per vCPU than EC2, no host access |
| ECS/EKS on EC2 | Cluster capacity plus containers | Large fleets, cost tuning | Two layers to scale |
| Lambda | Code only | Spiky or event-driven work, glue | 15 min max, cold starts, per-request concurrency, DB connection storms |

**Databases.**

- **RDS** (Postgres/MySQL managed): automated backups, Multi-AZ standby with automatic failover (DNS flips, about 60-120 s), read replicas (asynchronous).
- **Aurora**: AWS's storage layer for Postgres/MySQL. Six copies across three AZs, faster failover (often under 30 s), up to 15 low-lag replicas, a reader endpoint, storage that grows by itself. Costs more, and I/O is billed unless you pick I/O-Optimized.
- **DynamoDB**: key-value/document store with single-digit-ms reads at any scale. You design around access patterns: partition key (+ sort key), GSIs for other lookups. On-demand or provisioned capacity. Hot partitions throttle. Conditional writes and transactions exist; there are no joins.

**S3.** Object storage with 11 nines of durability. Strongly consistent reads after writes. Use **presigned URLs** so clients upload and download directly instead of streaming through your API. Block public access by default; lifecycle rules move old objects to cheaper classes.

**SQS and SNS.**

- **SQS** is a queue. Standard queues are at-least-once with best-effort ordering; FIFO queues give ordering per message group and deduplication, at lower throughput. A consumer receives a message, which hides it for the **visibility timeout**; if it does not delete it in time, the message comes back. After `maxReceiveCount` failures it moves to a **dead-letter queue**. Consumers must be idempotent.
- **SNS** is pub/sub fan-out: one publish, many subscribers (SQS queues, Lambdas, HTTP). SNS -> several SQS queues is the standard fan-out pattern. EventBridge adds content-based routing.

**ElastiCache.** Managed Redis/Valkey or Memcached. Use cluster mode for sharding and Multi-AZ replicas for failover. It lives in private subnets; reach it from your app's security group only.

**CloudWatch.** Metrics (every service publishes some), Logs (where ECS/Lambda stdout goes), alarms, and dashboards. X-Ray or an OpenTelemetry collector adds tracing.

**Cost traps.**

- **NAT Gateway data processing** (about $0.045/GB plus hourly). Pulling images or talking to S3/DynamoDB through NAT is expensive; add VPC **gateway endpoints** for S3 and DynamoDB (free) and interface endpoints for ECR where volume justifies it.
- **Cross-AZ traffic** ($0.01/GB each way): chatty services across AZs, or Kafka replication.
- **Data transfer out** to the internet; put CloudFront in front.
- **CloudWatch Logs ingestion** (about $0.50/GB): debug logging in production can cost more than the servers.
- Idle resources: unattached EBS volumes, old snapshots, forgotten dev RDS instances, unused Elastic IPs (all public IPv4 addresses are now billed).
- DynamoDB on-demand under steady heavy load, or provisioned with large unused headroom.

## Worked example

**Scenario:** design the AWS setup for an invoice service: an Express API, Postgres, a PDF-generation worker, and files uploaded by users. Then fix a reported problem: the worker cannot reach S3 and the monthly bill shows $900 of NAT charges.

Layout:

- VPC `10.0.0.0/16`, two AZs. Public subnets: ALB, NAT gateway. Private subnets: ECS Fargate tasks (API and worker), RDS Postgres Multi-AZ, ElastiCache Redis.
- Security groups: `alb-sg` allows 443 from anywhere; `api-sg` allows 3000 from `alb-sg`; `db-sg` allows 5432 from `api-sg` and `worker-sg`.
- The API writes a job to SQS `invoice-jobs` (with a DLQ, `maxReceiveCount` 5). The worker polls, renders the PDF, writes it to S3 and marks the row done.
- Users get presigned S3 URLs for upload and download.

The worker's task role policy, least privilege:

```ts
// Rendered as JSON in the task role (shown as a TS object for readability)
const workerPolicy = {
  Version: '2012-10-17',
  Statement: [
    {Effect: 'Allow', Action: ['sqs:ReceiveMessage', 'sqs:DeleteMessage', 'sqs:ChangeMessageVisibility'],
     Resource: 'arn:aws:sqs:ap-south-1:123456789012:invoice-jobs'},
    {Effect: 'Allow', Action: ['s3:PutObject'], Resource: 'arn:aws:s3:::invoices-prod/pdf/*'},
  ],
};
```

The worker loop with the AWS SDK v3:

```ts
import {SQSClient, ReceiveMessageCommand, DeleteMessageCommand} from '@aws-sdk/client-sqs';
import {S3Client, PutObjectCommand} from '@aws-sdk/client-s3';

const sqs = new SQSClient({});
const s3 = new S3Client({});
const QueueUrl = process.env.QUEUE_URL!;

declare function renderPdf(invoiceId: string): Promise<Buffer>;
declare function markDone(invoiceId: string, key: string): Promise<void>; // UPDATE ... WHERE status <> 'done'

export async function pollForever(): Promise<void> {
  for (;;) {
    const {Messages = []} = await sqs.send(
      new ReceiveMessageCommand({QueueUrl, MaxNumberOfMessages: 10, WaitTimeSeconds: 20, VisibilityTimeout: 120}),
    );
    for (const m of Messages) {
      const {invoiceId} = JSON.parse(m.Body!) as {invoiceId: string};
      const Key = `pdf/${invoiceId}.pdf`;            // deterministic key, so a retry overwrites, not duplicates
      await s3.send(new PutObjectCommand({Bucket: 'invoices-prod', Key, Body: await renderPdf(invoiceId), ContentType: 'application/pdf'}));
      await markDone(invoiceId, Key);
      await sqs.send(new DeleteMessageCommand({QueueUrl, ReceiptHandle: m.ReceiptHandle!}));
    }
  }
}
```

`WaitTimeSeconds: 20` is long polling (fewer empty, billed receives). The visibility timeout is longer than the slowest render. Deleting only after success means a crash makes the message reappear, and the deterministic S3 key plus a conditional update keep the retry harmless.

Debugging "cannot reach S3": the error is a timeout, not AccessDenied, so it is networking, not IAM.

```bash
aws ec2 describe-route-tables --filters Name=association.subnet-id,Values=subnet-0abc --query 'RouteTables[].Routes'
# no 0.0.0.0/0 route to a NAT gateway and no S3 endpoint: traffic has nowhere to go
aws ec2 create-vpc-endpoint --vpc-id vpc-0123 --service-name com.amazonaws.ap-south-1.s3 \
  --vpc-endpoint-type Gateway --route-table-ids rtb-0abc rtb-0def
```

The gateway endpoint fixes reachability and moves all S3 traffic off the NAT gateway, which was the bulk of the $900 (PDFs plus ECR image pulls). Check the next bill with Cost Explorer grouped by usage type.

## Trade-offs

- **Fargate vs EC2 vs Lambda.** Fargate removes host management for a modest premium. EC2 is cheapest at steady high utilisation (with Savings Plans). Lambda is cheapest for spiky, low-average load but needs RDS Proxy or DynamoDB to avoid connection storms and has cold starts.
- **RDS vs Aurora vs DynamoDB.** RDS Postgres is the default for relational data. Aurora when you need fast failover, many replicas or large storage. DynamoDB when access patterns are known, scale is high, and you can live without joins and ad-hoc queries.
- **SQS vs Kafka (MSK).** SQS is zero-ops and scales by itself, but has no replay or long retention. Kafka gives ordered, replayable logs at the cost of running and sizing a cluster.
- **Managed vs self-hosted.** Managed costs more per hour and saves on-call time. For a small team that trade is almost always worth it.

## Common mistakes

- Access keys in `.env` files or code instead of roles.
- Databases in public subnets "for easier access"; use a bastion, SSM Session Manager or a VPN.
- Single-AZ everything, then an AZ event takes the service down.
- SQS visibility timeout shorter than processing time, so messages get processed twice in parallel.
- DynamoDB partition key with low cardinality (for example `status`), creating a hot partition.
- No budgets or billing alarms; the first warning is the invoice.

## Practice

1. Draw the VPC for a public API with a private Postgres and Redis across two AZs. Label every subnet, route table and security group rule.
2. Hands-on (laptop): with the AWS free tier or LocalStack, create an SQS queue with a DLQ, send 5 messages with the CLI, consume them without deleting, and watch them reappear and finally move to the DLQ.
3. Write a least-privilege IAM policy for a Lambda that reads one DynamoDB table and publishes to one SNS topic.
4. A service gets `AccessDenied` from S3 and another gets a timeout. What does each tell you, and where do you look first?
5. Your bill doubled. List the five line items you would check first and the fix for each.

## Interview talking points

- "Workloads use IAM roles with temporary credentials and least-privilege policies; no static keys anywhere."
- Public subnets hold only load balancers and NAT; everything stateful lives in private subnets across two AZs.
- SQS is at-least-once: idempotent consumers, a visibility timeout above processing time, and a DLQ.
- Pick DynamoDB by access pattern and partition key design; pick Postgres when queries are relational or unknown.
- Know the cost traps by name: NAT data processing, cross-AZ transfer, CloudWatch Logs ingestion, egress.

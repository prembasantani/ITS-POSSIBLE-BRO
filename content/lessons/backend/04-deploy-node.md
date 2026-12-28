---
id: backend-deploy-node
track: backend
module: Deployment and Cloud
order: 4
title: Deploying Node.js in Production
summary: Reverse proxies and TLS, graceful shutdown, zero-downtime deploys, secrets, CI/CD with GitHub Actions and fast rollbacks.
---

## Why it matters

Writing the service is half the job. The other half is getting a new version live many times a day without dropping requests, leaking secrets or getting stuck on a bad release. Many production incidents are deploy incidents: a migration that locks a table, a config typo, a release that drops in-flight requests during every rollout.

In interviews this appears as "how do you deploy without downtime?", "how would you roll back?", or as a follow-up in system design ("how does this get to production?"). A senior answer covers the request path, the shutdown sequence, and the release process.

## Core concepts

**The request path.** A typical setup: client -> DNS -> load balancer or reverse proxy (TLS terminates here) -> one of N Node processes -> databases. Each layer has a job:

- **Reverse proxy (nginx, Caddy, or a cloud LB):** TLS termination, HTTP/2 to clients, gzip/brotli, request size limits, buffering slow clients so a slow phone upload does not tie up a Node process, health-checked routing to several upstreams.
- **Node process:** one event loop, so one CPU core. Use several processes per machine (or several containers) to use all cores.

**TLS.** Certificates come from Let's Encrypt via the ACME protocol. Caddy obtains and renews them automatically; with nginx you use certbot. On AWS, ACM issues free certificates for the ALB or CloudFront. Redirect HTTP to HTTPS and send `Strict-Transport-Security`.

**Process managers vs containers.**

- **PM2 / systemd on a VM:** PM2's cluster mode forks N workers sharing one port and can do `pm2 reload` (restart workers one at a time). systemd is simpler and already present: run N instances with a template unit (`api@1`, `api@2`) behind nginx.
- **Containers on an orchestrator (ECS, Kubernetes):** one Node process per container; the orchestrator handles restarts, scaling and rolling deploys. Do not run PM2 inside a container; the orchestrator is your process manager.

**Graceful shutdown.** On SIGTERM a well-behaved service:

1. Fails its readiness check so the LB stops sending new requests.
2. Waits a few seconds for the LB to notice (deregistration delay).
3. Stops accepting connections and finishes in-flight requests (`server.close()`).
4. Closes idle keep-alive connections, then DB/Redis/queue clients.
5. Exits 0, with a hard timeout shorter than the orchestrator's grace period.

**Zero-downtime strategies.**

- **Rolling:** replace instances a few at a time. Old and new run side by side, so changes must be backward compatible.
- **Blue/green:** bring up a full new set, switch traffic at the LB, keep the old set for instant rollback. Costs double capacity during the switch.
- **Canary:** send 1-5% of traffic to the new version, watch error rate and latency, then promote or abort.

**Backward-compatible migrations (expand/contract).** Because old and new code run at the same time, never rename or drop a column in one step. Expand: add the new column, write to both. Migrate data in batches. Contract: remove the old column in a later release. Run migrations as a separate step before the deploy, not on app start in every replica.

**Config and secrets.** Follow 12-factor: config in environment variables, the same image in every environment. Secrets come from a secret store (AWS Secrets Manager / SSM Parameter Store, GitHub Actions secrets, Vault) injected at runtime. Validate config at startup and crash early if anything is missing.

**CI/CD.** CI on every push: install, lint, type-check, test, build an image tagged with the git SHA, push it to a registry. CD on main: deploy that exact image to staging, run smoke tests, then production (with an approval or automatically). Deploy by immutable tag so **rollback is "deploy the previous SHA"**, which takes seconds and needs no rebuild.

## Worked example

**Scenario:** a Node API runs as 4 containers behind an ALB. Every deploy produces a burst of 502s and a few failed payments. You need zero-downtime deploys and a one-command rollback.

Step 1: graceful shutdown with readiness. The ALB checks `/ready`; on SIGTERM we fail it, wait for deregistration, then drain.

```ts
import express from 'express';
import {MongoClient} from 'mongodb';
import {z} from 'zod';

const env = z
  .object({PORT: z.coerce.number().default(3000), MONGO_URL: z.string().url(), SHUTDOWN_DELAY_MS: z.coerce.number().default(10_000)})
  .parse(process.env);

const mongo = new MongoClient(env.MONGO_URL);
await mongo.connect();

let shuttingDown = false;
const app = express();
app.get('/live', (_req, res) => res.send('ok'));
app.get('/ready', (_req, res) => res.status(shuttingDown ? 503 : 200).send(shuttingDown ? 'draining' : 'ok'));
// ... routes

const server = app.listen(env.PORT, '0.0.0.0');
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({msg: 'shutdown start', signal}));
  setTimeout(() => process.exit(1), 25_000).unref(); // below a 30 s grace period
  await sleep(env.SHUTDOWN_DELAY_MS);                 // let the LB deregister us
  await new Promise<void>(resolve => {
    server.close(() => resolve());                    // waits for in-flight requests
    server.closeIdleConnections();                    // Node 18.2+
  });
  await mongo.close();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
```

Match the infrastructure: ALB deregistration delay around 15 s, ECS `stopTimeout` (or Kubernetes `terminationGracePeriodSeconds`) at 30 s, rolling deploy with minimum healthy 100% and maximum 200%, so new tasks pass health checks before old ones stop.

Step 2: the same service on a single VM with Caddy instead of an ALB. Caddy gets the certificate automatically and only routes to healthy upstreams.

```text
# /etc/caddy/Caddyfile
api.example.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:3001 127.0.0.1:3002 {
        health_uri /ready
        health_interval 2s
        lb_try_duration 5s
    }
}
```

Here `api@1` and `api@2` are instances of a systemd template unit that listen on ports 3001 and 3002. Deploy by restarting one instance at a time, waiting for health before moving on:

```bash
for i in 1 2; do
  sudo systemctl restart "api@$i"
  until curl -fs "http://127.0.0.1:300$i/ready" > /dev/null; do sleep 1; done
done
```

Step 3: CI/CD with GitHub Actions. Build once, tag with the SHA, deploy that tag.

```yaml
# .github/workflows/deploy.yml
name: deploy
on:
  push:
    branches: [main]
permissions:
  contents: read
  id-token: write          # for OIDC login to AWS, no long-lived keys
jobs:
  build-deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: {node-version: 22, cache: npm}
      - run: npm ci && npm run lint && npm test
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: arn:aws:iam::123456789012:role/gh-deploy
          aws-region: ap-south-1
      - uses: aws-actions/amazon-ecr-login@v2
        id: ecr
      - run: |
          IMAGE=${{ steps.ecr.outputs.registry }}/orders-api:${{ github.sha }}
          docker build -t "$IMAGE" .
          docker push "$IMAGE"
          echo "IMAGE=$IMAGE" >> "$GITHUB_ENV"
      - run: ./scripts/deploy.sh "$IMAGE"   # registers a task definition and updates the ECS service
```

Rollback: re-run `./scripts/deploy.sh` with the previous SHA's image, or enable the ECS deployment circuit breaker with rollback so a release that fails health checks reverts on its own.

## Trade-offs

- **VM + PM2/systemd vs containers + orchestrator.** A VM is cheap and easy to understand for one service; you own patching, scaling and deploy scripts. An orchestrator handles those but has a learning curve and a base cost.
- **Rolling vs blue/green vs canary.** Rolling is cheapest; blue/green gives the fastest rollback; canary limits blast radius and needs good metrics to judge the release.
- **Migrations in the deploy pipeline vs on app start.** On app start, every replica races to migrate and a slow migration blocks boot. A separate pipeline step runs once and can be gated.
- **Env vars vs fetching secrets at runtime.** Env vars are simple; fetching from Secrets Manager at boot supports rotation and auditing but adds a startup dependency.

## Common mistakes

- No SIGTERM handler, so every deploy cuts in-flight requests (the 502 burst).
- Calling `server.close()` with no deregistration delay; the LB keeps routing to a closing instance for several seconds.
- Hard shutdown timeout longer than the orchestrator's grace period, so SIGKILL arrives mid-drain.
- Building a new image per environment instead of promoting the same image.
- Long-lived AWS access keys stored in CI secrets instead of OIDC role assumption.
- A destructive migration shipped with the code that depends on it, which makes rollback impossible.

## Practice

1. Write the exact sequence of events, with timings, from "ECS starts a deploy" to "the last old task exits" for the setup in the worked example.
2. Hands-on (laptop): add the shutdown handler to an Express app, run `npx autocannon -c 20 -d 20 http://localhost:3000/slow` (an endpoint that waits 2 s), send `kill -TERM` mid-run and confirm zero non-2xx responses. Then remove the handler and compare.
3. Hands-on: put Caddy in front of two local instances with the Caddyfile above (use `localhost` instead of a domain) and do a rolling restart while load is running.
4. You must rename `users.phone` to `users.phone_e164` with zero downtime across a rolling deploy. List the releases and what each one does.
5. A release went out and error rate jumped from 0.1% to 4%. Describe your rollback in under 2 minutes, and what must be true of your pipeline for that to work.

## Interview talking points

- "Zero downtime needs three things: readiness that flips on SIGTERM, a drain that finishes in-flight requests, and backward-compatible changes because old and new run together."
- Build once, tag by git SHA, promote the same artifact; rollback is redeploying the previous SHA.
- Expand/contract for schema changes; migrations run once, separately from app boot.
- Terminate TLS at the proxy or LB with automated certificates; keep the app on plain HTTP inside the private network.
- Use OIDC from CI to the cloud instead of long-lived keys.

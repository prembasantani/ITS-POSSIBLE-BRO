# Install and host the AI server

This guide gets the server running so the app's AI chat and AI sync work. Lessons, progress tracking and the problem list work without it.

## How the AI part works

```
Phone app ──HTTPS + Bearer APP_TOKEN──> Your server ──API key──> Gemini (free) or Anthropic
 (lessons bundled,                       (Express, MongoDB,
  SQLite queue)                           Redis, lesson catalog)
```

- **The phone never holds the AI API key.** The app only knows your server URL and a shared secret, `APP_TOKEN`. The server holds the API key and calls the AI provider on the app's behalf (a proxy).
- **Lessons work offline.** The lesson catalog (`content/dist/catalog.json`) is bundled into the APK. The server has its own copy, so the app sends only a `lessonId` and the server adds the lesson text to the prompt.
- **Chat and AI sync need the server.** Questions asked offline wait in a queue on the phone and are sent when the network returns. Each queued message carries an id, so a retry never pays for a second AI call.
- **MongoDB** stores chat history, the progress backup and AI-generated lessons. **Redis** holds short locks and the per-minute rate limit (a cost guard).

## Before you start

### 1. Get a free Gemini API key (default, no billing)

1. Open <https://aistudio.google.com/api-keys> and sign in with a Google account.
2. Create an API key and copy it. Do **not** set up billing: without it the project stays on the
   free tier, so it can never charge you. When you hit a free-tier limit, requests fail with 429
   until the quota resets (the app keeps the question queued and retries).
3. The default model is `gemini-3.5-flash-lite`, which is free of charge on the free tier. Check
   your project's current limits at <https://aistudio.google.com/rate-limit>; they are per project
   and Google changes them over time.
4. On the free tier Google may use your prompts to improve its products. That is fine for study
   questions; don't paste anything private or from your employer.

**Paid alternative (stronger answers):** set `AI_PROVIDER=anthropic` and use an Anthropic key.
Sign up at <https://console.anthropic.com>, add prepaid credit, set a monthly spend limit under
**Settings > Limits** (for example $10-20), then create a key under **API keys**.

### 2. Generate APP_TOKEN

On any machine with Node:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Keep the output. It goes into `server/.env` and into the app's **Settings > App token**. It must be at least 16 characters.

### 3. The server settings

All options use `server/.env`, based on [`server/.env.example`](../server/.env.example):

| Variable | Value |
|---|---|
| `APP_TOKEN` | the token from step 2 |
| `AI_PROVIDER` | `gemini` (free, default) or `anthropic` (paid) |
| `GEMINI_API_KEY` | the key from step 1 |
| `GEMINI_MODEL` | default `gemini-3.5-flash-lite` (free tier) |
| `GEMINI_THINKING_LEVEL` | `minimal`, `low` (default), `medium` or `high` |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | only with `AI_PROVIDER=anthropic` |
| `AI_MAX_TOKENS` | max tokens per reply, default 8000 |
| `CHAT_RATE_LIMIT_PER_MIN` | default 10; keep it at or below your provider's per-minute limit |
| `MONGODB_URI`, `REDIS_URL` | set per option below |
| `PORT` | default 4000 |

## Option 1 (recommended): a small VPS with docker compose and Caddy

One cheap Linux server runs four containers: the AI server, MongoDB, Redis, and Caddy. Caddy gets a free HTTPS certificate for your domain automatically. Port 4000 is not exposed to the internet; only Caddy on 80/443 is.

You need:

- A VPS with Ubuntu 22.04 or 24.04 and 1-2 GB RAM (Hetzner, DigitalOcean, AWS Lightsail, Linode and others all work).
- A domain name with an **A record** pointing at the VPS's public IP, e.g. `api.yourdomain.com`. No domain? Create a free subdomain at <https://www.duckdns.org> (e.g. `my-prep.duckdns.org`) and point it at the VPS IP.

### Step by step

SSH in as a user with sudo:

```bash
ssh root@<vps-ip>
```

Basic firewall (allow SSH, HTTP, HTTPS):

```bash
apt update && apt -y upgrade
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443
ufw --force enable
```

Install Docker and the compose plugin (official script):

```bash
curl -fsSL https://get.docker.com | sh
docker --version && docker compose version
```

Clone the repo (use your own repo URL):

```bash
git clone https://github.com/<you>/<repo>.git its-possible
cd its-possible
```

Create the two env files:

```bash
cp server/.env.example server/.env
nano server/.env        # set APP_TOKEN and GEMINI_API_KEY
cp .env.example .env
nano .env               # set DOMAIN=api.yourdomain.com
```

`MONGODB_URI` and `REDIS_URL` in `server/.env` do not matter here. `docker-compose.yml` overrides them to point at the `mongo` and `redis` containers.

Start everything:

```bash
docker compose up -d --build
docker compose ps
```

All four services should be `running`; `server`, `mongo` and `redis` should show `healthy` after about 30 seconds.

Check health from the VPS and from your laptop:

```bash
curl https://api.yourdomain.com/health
# {"ok":true,"mongo":true,"redis":true}
```

The first HTTPS request can take a few seconds while Caddy gets the certificate. If it fails, check that DNS points at this server and that ports 80 and 443 are open (`docker compose logs caddy`).

### Set up the app

In the app, open **Settings**:

- **Server URL:** `https://api.yourdomain.com`
- **App token:** the `APP_TOKEN` value
- Tap **Test connection**. It should succeed. Then open any lesson and tap **Discuss with AI**.

### Update to a new version

```bash
cd its-possible
git pull
docker compose up -d --build
docker image prune -f
```

The server image includes `content/dist/catalog.json`, so pulling new lessons and rebuilding keeps the server's catalog in step with the app.

### Logs

```bash
docker compose logs -f server       # AI errors, startup line with lesson count
docker compose logs --tail 100 caddy
```

### Back up MongoDB

MongoDB holds chat history, the progress backup and AI-generated lessons. Redis holds only short-lived locks and counters, so it does not need backups.

```bash
mkdir -p ~/backups
docker compose exec -T mongo mongodump --db its-possible --archive --gzip > ~/backups/mongo-$(date +%F).gz
```

Restore:

```bash
docker compose exec -T mongo mongorestore --archive --gzip --drop < ~/backups/mongo-2026-01-01.gz
```

Daily backups with cron (`crontab -e`), keeping 14 days:

```
0 3 * * * cd ~/its-possible && docker compose exec -T mongo mongodump --db its-possible --archive --gzip > ~/backups/mongo-$(date +\%F).gz && find ~/backups -name 'mongo-*.gz' -mtime +14 -delete
```

Copy backups off the VPS now and then (`scp` to your laptop). A backup that lives only on the same server is lost with it.

## Option 2 (no server admin): Render + MongoDB Atlas + Upstash

Three managed services, all with free tiers. No SSH, no OS updates.

### MongoDB Atlas

1. Create a free **M0** cluster at <https://www.mongodb.com/cloud/atlas>.
2. **Database Access:** add a user with a strong password.
3. **Network Access:** add `0.0.0.0/0`. Render's free tier has no fixed outbound IP. The database password protects access.
4. **Connect > Drivers:** copy the connection string and add the database name `its-possible`:
   `mongodb+srv://<user>:<password>@<cluster>.mongodb.net/its-possible?retryWrites=true&w=majority`

### Upstash Redis

1. Create a Redis database at <https://upstash.com> (pick the region closest to your Render region).
2. Copy the **TLS** connection URL, which starts with `rediss://` (two s): `rediss://default:<password>@<host>.upstash.io:6379`.

The server uses Lua scripts (`EVAL`) for the lock release and the rate-limit counter. Upstash supports `EVAL`, so this works.

### Render

1. Push the repo to GitHub and sign in to <https://render.com> with GitHub.
2. **New > Web Service**, pick the repo.
3. **Runtime / Language:** Docker.
4. **Dockerfile path:** `server/Dockerfile`. **Docker build context directory:** `.` (repo root). The image needs `content/dist/catalog.json` from the root.
5. **Health check path:** `/health`.
6. **Environment variables:**

| Key | Value |
|---|---|
| `APP_TOKEN` | your token |
| `AI_PROVIDER` | `gemini` |
| `GEMINI_API_KEY` | your free key |
| `MONGODB_URI` | the Atlas string |
| `REDIS_URL` | the Upstash `rediss://` URL |
| `PORT` | `4000` |
| `AI_MAX_TOKENS` | `8000` (optional) |
| `CHAT_RATE_LIMIT_PER_MIN` | `30` (optional) |

7. Create the service. When the deploy finishes, open `https://<service>.onrender.com/health`, then put that URL and your token into the app's Settings.

Render redeploys automatically on every push to the chosen branch.

**Free-tier cold start:** a free Render service sleeps after about 15 minutes without traffic, and the next request can take up to a minute while it wakes up. **Test connection** may time out on the first try. Wait and tap it again. Queued chat messages just retry, so nothing is lost. A paid instance (a few dollars a month) stays awake.

## Option 3: a laptop on the same Wi-Fi (testing)

Good for trying the app before paying for hosting. Needs Node 22 plus local MongoDB and Redis (Docker makes that easy if you have it):

```bash
docker run -d --name mongo -p 27017:27017 mongo:7
docker run -d --name redis -p 6379:6379 redis:7-alpine
cd server
cp .env.example .env      # set APP_TOKEN and GEMINI_API_KEY
npm ci
npm run dev
```

Find the laptop's Wi-Fi IP (`ip addr` on Linux, `ipconfig getifaddr en0` on macOS, `ipconfig` on Windows). In the app, set the server URL to `http://<laptop-ip>:4000`. Phone and laptop must be on the same network, and the laptop firewall must allow port 4000.

This is plain HTTP (the app allows cleartext for exactly this case), so the token is visible to anyone on the same network. Use it only on a network you trust, and use Option 1 or 2 for anything else.

## Cost notes

Rough monthly ranges. Prices change, so check the providers' current pages.

| Item | Rough cost |
|---|---|
| VPS 1-2 GB (Option 1) | about $4-12 / month |
| Domain | about $10-15 / year, or free with DuckDNS |
| Render (Option 2) | free (with cold starts) or about $7 / month for an always-on instance |
| MongoDB Atlas M0, Upstash free tier | free at this app's usage |
| Gemini API, free tier (default) | free; limited requests per minute and per day |
| Anthropic API (optional) | pay per token; see below |

**Fully free setup:** Render free + MongoDB Atlas M0 + Upstash free + a Gemini free-tier key costs
nothing. The trade-offs are Render cold starts (the first request after idle takes about a minute)
and the free-tier rate limits. One AI sync uses up to 7 requests, so run it at most a few times a
day on the free tier.

**AI cost per chat with Anthropic** depends on tokens. Each request sends the system prompt with the full lesson text (often a few thousand tokens), up to 20 earlier messages from the thread, and your question. The reply is capped by `AI_MAX_TOKENS`. A typical exchange is several thousand input tokens and a few hundred to about two thousand output tokens. Multiply by the per-million-token prices of your model on <https://www.anthropic.com/pricing>. For a Sonnet-class model this usually comes to a few cents per chat, so heavy daily use typically lands in the low tens of dollars per month. Long threads cost more because history is resent each time.

**AI sync** makes a few calls per run: one analysis call, plus one call per new or refreshed lesson (at most 5). Each lesson call produces a long output, so one sync costs more than a chat, roughly the cost of several chats. Running it weekly is cheap.

With Anthropic, the spend limit in its console is the hard cap. With Gemini and no billing set up, there is nothing to charge.

## Security notes

- **Always use HTTPS** outside your home network. The token travels in a header on every request.
- **Never commit `.env` or `server/.env`.** Both are in `.gitignore`. Keep the API key only on the server.
- **Rotate APP_TOKEN** if your phone is lost or the token leaks: generate a new one, update `server/.env` (or Render env vars), restart (`docker compose up -d`), and enter it in the app.
- **Rotate the AI key** (AI Studio or the Anthropic console) if you suspect it leaked, then update the server.
- The server compares the token in constant time and rate-limits chat (default 30 requests per minute) so a leaked token cannot run up an unlimited bill.
- Keep the VPS updated (`apt upgrade`) and do not publish MongoDB or Redis ports. The compose file does not.

## Troubleshooting

| What you see | Meaning | Fix |
|---|---|---|
| Test connection: timeout / network error | Phone cannot reach the server | Check the URL (https, no trailing path), DNS, firewall; on Render free tier, wait for the cold start and retry |
| **401** / "Wrong app token" | Token in the app differs from `APP_TOKEN` | Re-enter the token in Settings; check for spaces; restart the server after editing `.env` |
| **503** from `/health`, "MongoDB unreachable" or "Redis unreachable" | Server is up but cannot talk to the database or Redis | Option 1: `docker compose ps` and `docker compose logs mongo redis`. Option 2: check the Atlas network access list and URI, and that the Upstash URL uses `rediss://` |
| **502** on chat | The AI provider call failed: bad or revoked API key, wrong model name, no credit, or provider outage | `docker compose logs server` (or Render logs) shows the real error. Fix the key or the model name (`GEMINI_MODEL` / `ANTHROPIC_MODEL`), check billing, restart. A `Gemini API 429` in the logs means the free-tier quota is used up; it resets on its own. Queued messages retry on their own |
| **429** | Rate limit (`CHAT_RATE_LIMIT_PER_MIN`) reached | Wait a minute; raise the limit only if you need to |
| **409** | The same message is already being answered | Nothing to do; the app retries |
| Server container keeps restarting | Invalid config, e.g. `APP_TOKEN` shorter than 16 characters or missing API key | `docker compose logs server` shows "Invalid server configuration" with the field |
| Caddy has no certificate | DNS not pointing at the VPS, or port 80/443 blocked | Check the A record (`dig +short api.yourdomain.com`) and `ufw status` |
| Chat says unknown lessonId | Server catalog is older than the app's | `git pull` and rebuild the server |

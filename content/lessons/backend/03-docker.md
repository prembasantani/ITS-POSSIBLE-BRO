---
id: backend-docker
track: backend
module: Deployment and Cloud
order: 3
title: Docker and Containers
summary: What a container really is, how images and layers work, and how to ship a small, safe, fast-building Node image.
---

## Why it matters

Almost every company on your target list deploys services as containers: ECS, Kubernetes, or a PaaS that builds an image from your repo. If you only know `docker run`, you will hit slow CI builds, 1.5 GB images, containers that will not stop, and secrets baked into layers. Interviewers ask "what is the difference between a container and a VM?" and expect cgroups and namespaces in the answer, not "it is lighter".

## Core concepts

**A container is a process.** There is no little VM. A container is a normal Linux process that the kernel isolates with two features:

- **Namespaces** change what the process can see: its own PID tree (it sees itself as PID 1), network stack (own interfaces, ports, routing), mount table (own root filesystem), hostname (UTS), users and IPC.
- **cgroups** limit what it can use: CPU shares and quotas, memory limit, PIDs, block I/O. When memory use passes the cgroup limit, the kernel OOM-kills a process inside it, and Docker reports `OOMKilled: true`, exit 137.

All containers on a host share one kernel. That is why they start in milliseconds and why a kernel exploit is a container escape. A VM runs its own kernel on a hypervisor: stronger isolation, slower start, more overhead.

**Images and layers.** An image is a stack of read-only filesystem layers plus metadata (entrypoint, env, user). Each `RUN`, `COPY` and `ADD` in a Dockerfile creates a layer. At run time Docker adds a thin writable layer on top (copy-on-write). Layers are content-addressed and cached: if a step's inputs have not changed, Docker reuses the cached layer, and so do all steps above it only until the first changed step. **Order your Dockerfile from least to most frequently changed.**

Deleting a file in a later layer does not shrink the image; the bytes are still in the earlier layer. The same is true for secrets: `COPY .env` then `RUN rm .env` leaves the secret in the image history.

**Multi-stage builds.** Use one stage with compilers and dev dependencies to build, then copy only the output into a small runtime stage. The final image never contains TypeScript, test tools or the build cache.

**Base images.** `node:22` (Debian, ~1 GB, has build tools), `node:22-slim` (Debian minimal, ~200 MB), `node:22-alpine` (musl libc, ~150 MB; some native modules behave differently), distroless (`gcr.io/distroless/nodejs22-debian12`, no shell or package manager, smallest attack surface, harder to debug). Pin a version, ideally by digest, so builds are reproducible.

**Networking.** By default containers join a bridge network with private IPs, and `-p 8080:3000` maps host port 8080 to container port 3000 through NAT. On a user-defined network (compose creates one), containers reach each other by service name through Docker's embedded DNS. Inside a container, `localhost` is the container itself, not the host. Your app must listen on `0.0.0.0`, not `127.0.0.1`, or the port mapping will reach nothing.

**Volumes.** The writable layer disappears with the container. Use a **named volume** (`pgdata:/var/lib/postgresql/data`) for data Docker manages, or a **bind mount** (`./src:/app/src`) for local development. Stateless app containers should not need volumes at all.

**Compose.** `compose.yaml` describes several services, their networks, volumes and env for local development or a single-host deployment. `depends_on` with `condition: service_healthy` waits for a healthcheck, not just for the container to start.

**Security.** Run as a non-root user, drop capabilities, use a read-only root filesystem where possible, scan images (`docker scout cves`, Trivy), and never put secrets in build args or layers (use BuildKit secret mounts or runtime env from a secret store).

## Worked example

**Scenario:** an Express + TypeScript API has this Dockerfile. The image is 1.3 GB, every code change reinstalls all dependencies (4 minutes in CI), and every `docker stop` takes 10 s.

Before:

```dockerfile
FROM node:22
WORKDIR /app
COPY . .
RUN npm install
RUN npm run build
CMD npm start
```

Problems: `COPY . .` before `npm install` breaks the cache on every change; dev dependencies and sources ship to production; it runs as root; shell-form `CMD npm start` runs `/bin/sh -c "npm start"`, so a shell (then npm) sits at PID 1 instead of node and SIGTERM never reaches your code. Docker waits 10 s and then sends SIGKILL.

A better version. The `# syntax` line must be the first line of the file:

```dockerfile
# syntax=docker/dockerfile:1
FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

FROM deps AS build
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s CMD node -e "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]
```

And a `.dockerignore` so the build context stays small and secrets never enter it:

```text
node_modules
dist
.git
.env*
coverage
```

What changed:

- Dependency install is cached until `package-lock.json` changes; a code-only change rebuilds in seconds.
- The runtime stage has only production `node_modules`, compiled JS and `package.json`: typically 200-250 MB instead of 1.3 GB.
- `USER node` (the official image ships this user) means a compromised process is not root in the container.
- Exec-form `CMD [...]` makes `node` PID 1 directly, so it receives SIGTERM.

Because node is PID 1, it must handle SIGTERM itself:

```ts
import express from 'express';

const app = express();
app.get('/health', (_req, res) => res.send('ok'));
const server = app.listen(3000, '0.0.0.0');

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
});
```

Build, inspect and run:

```bash
docker build -t orders-api:1.4.0 .
docker image ls orders-api                     # check the size
docker history orders-api:1.4.0                # size of each layer
docker run -d --name orders -p 8080:3000 --memory=512m --cpus=1 \
  -e NODE_OPTIONS=--max-old-space-size=384 orders-api:1.4.0
docker stats orders                            # live CPU and memory vs limit
time docker stop orders                        # should be about 1 s, not 10 s
docker inspect orders --format '{{.State.ExitCode}} {{.State.OOMKilled}}'
```

For local development with dependencies, a compose file:

```yaml
# compose.yaml
services:
  api:
    build: .
    ports: ["8080:3000"]
    environment:
      MONGO_URL: mongodb://mongo:27017/orders
      REDIS_URL: redis://redis:6379
    depends_on:
      mongo: {condition: service_healthy}
      redis: {condition: service_started}
  mongo:
    image: mongo:7
    volumes: [mongodata:/data/db]
    healthcheck:
      test: ["CMD", "mongosh", "--quiet", "--eval", "db.adminCommand('ping')"]
      interval: 5s
  redis:
    image: redis:7-alpine
volumes:
  mongodata:
```

Note the hostnames `mongo` and `redis`: service names resolved by compose's DNS.

## Trade-offs

- **Alpine vs slim vs distroless.** Alpine is small but uses musl, which can break native modules (bcrypt, sharp) or change DNS behaviour. Slim is the safe default. Distroless is the most secure but has no shell, so you debug with `docker debug` or an ephemeral debug container.
- **Containers vs VMs.** Containers pack more services per host and start fast; VMs isolate better. Managed platforms (Fargate, gVisor, Firecracker in Lambda) give each workload a micro-VM to get both.
- **Image tag strategy.** `latest` is convenient and makes rollbacks guesswork. Tag with the git SHA (and optionally a semver), and deploy by immutable tag or digest.
- **Compose in production.** Fine for a single VM and a side project; no multi-host scheduling, rolling deploys or self-healing across nodes.

## Common mistakes

- Running as root and with `--privileged` "to make it work".
- `npm install` instead of `npm ci` in builds, so the lockfile is not enforced.
- Shell-form `CMD`/`ENTRYPOINT` or `npm start` as PID 1, swallowing SIGTERM.
- App listening on `127.0.0.1` inside the container, so the mapped port gets connection resets.
- No memory limit, or a V8 heap larger than the cgroup limit, so the kernel kills Node without a useful error.
- Writing uploads or logs to the container filesystem and losing them on redeploy.

## Practice

1. Explain to a junior, in five sentences, why a container is a process and what namespaces and cgroups each provide.
2. Hands-on (laptop): containerize one of your Express apps with the multi-stage Dockerfile above. Record image size and rebuild time after a one-line code change, before and after.
3. Hands-on: run the image with `--memory=128m` and an endpoint that allocates a big array. Check `docker inspect` for `OOMKilled`, then set `--max-old-space-size=96` and compare the error you get.
4. A teammate wrote `COPY .npmrc .` (with a registry token), `RUN npm ci`, `RUN rm .npmrc`. Why is the token still exposed, and how do you fix it with a BuildKit secret mount?
5. Why does `docker stop` take exactly 10 seconds for some images? Give two fixes.

## Interview talking points

- "A container is a process with namespaces for isolation and cgroups for limits, sharing the host kernel."
- Layer caching drives build speed: copy the lockfile, install, then copy sources.
- Multi-stage builds keep compilers, dev dependencies and secrets out of the shipped image.
- Exec-form CMD plus a SIGTERM handler (or `--init`) is what makes rolling deploys graceful.
- Tag images with the git SHA so every deploy and rollback points at an exact build.

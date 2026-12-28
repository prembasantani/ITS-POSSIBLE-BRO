---
id: backend-kubernetes
track: backend
module: Deployment and Cloud
order: 12
title: Kubernetes Basics for Backend Engineers
summary: Pods, Deployments, Services, Ingress, config and secrets, probes, resource limits, autoscaling and rolling updates.
---

## Why it matters

Most product companies on your list deploy services to Kubernetes (EKS, GKE, or in-house platforms). You will not be asked to run a cluster, but senior backend interviews expect you to explain how your service is deployed, why it restarted, why a rollout dropped requests, and how it scales. Knowing the core objects and the failure modes lets you talk about production ownership with confidence.

## Core concepts

**Cluster model.** The **control plane** (API server, etcd, scheduler, controller manager) stores the desired state. **Nodes** run the kubelet, a container runtime (containerd), and kube-proxy or an eBPF data plane such as Cilium. You declare objects in YAML; controllers continuously reconcile actual state toward desired state.

**Pod.** The smallest deployable unit: one or more containers sharing a network namespace (same IP, talk over `localhost`) and volumes. Pods are disposable. They get a new IP when recreated, so never address a pod directly. Sidecars (log shippers, service-mesh proxies) run as extra containers; init containers run to completion first (for example waiting for a migration).

**Deployment and ReplicaSet.** A Deployment manages ReplicaSets, which keep N identical pods running. Changing the pod template (new image tag, env var) creates a new ReplicaSet and triggers a **rolling update**, controlled by `maxSurge` (extra pods allowed above N) and `maxUnavailable` (pods allowed below N). `kubectl rollout undo` goes back to the previous ReplicaSet. StatefulSets give stable names and volumes for databases; DaemonSets run one pod per node; Jobs and CronJobs run to completion.

**Service.** A stable virtual IP and DNS name (`orders.default.svc.cluster.local`) that load-balances to pods matching a label selector. Only pods that are **Ready** are in its endpoints. Types: `ClusterIP` (internal, default), `NodePort`, `LoadBalancer` (cloud load balancer), and headless (`clusterIP: None`) for direct pod DNS. kube-proxy balances per connection, so long-lived HTTP/2 or gRPC connections can pin to one pod; you need client-side or mesh load balancing for even spread.

**Ingress and Gateway.** An Ingress routes external HTTP(S) by host and path to Services, implemented by an Ingress controller (NGINX, AWS Load Balancer Controller). It usually terminates TLS, often with cert-manager issuing Let's Encrypt certificates. The Gateway API is the newer, more expressive successor.

**ConfigMap and Secret.** ConfigMaps hold non-secret config; Secrets hold credentials. Both are injected as env vars or mounted files. Secrets are only base64-encoded by default. Enable encryption at rest in etcd, restrict access with RBAC, or sync from a vault (External Secrets Operator, AWS Secrets Manager). Env vars do not update in a running pod; mounted files do, after a delay, but the app must reload them.

**Probes.**
- **startupProbe**: gives slow-starting apps time; other probes wait until it passes.
- **readinessProbe**: failing removes the pod from Service endpoints, with no restart. Use it for "not ready to serve yet" or "overloaded".
- **livenessProbe**: failing restarts the container. Use it only for "stuck and cannot recover". Never make liveness depend on the database: a DB blip would restart every pod at once.

**Resources.** `requests` are what the scheduler reserves and what determines placement. `limits` cap usage. Exceeding the **memory limit** kills the container (`OOMKilled`, exit code 137). Exceeding the **CPU limit** throttles it (CFS quota), which shows up as latency spikes, not crashes. QoS classes: Guaranteed (requests equal limits), Burstable, BestEffort (evicted first under node pressure). For Node, set `--max-old-space-size` below the memory limit (roughly 75%) so V8 collects garbage before the kernel kills the process.

**HPA.** The Horizontal Pod Autoscaler adjusts replicas from metrics: CPU or memory utilisation relative to **requests**, or custom metrics (requests per second, queue lag via KEDA). The formula is `desired = ceil(current * currentMetric / targetMetric)`. It needs metrics-server, sensible requests, and a scale-down stabilisation window (default 5 minutes) to avoid flapping.

**Graceful shutdown.** On pod deletion Kubernetes sends `SIGTERM`, removes the pod from endpoints in parallel, and sends `SIGKILL` after `terminationGracePeriodSeconds` (default 30). Because endpoint removal propagates asynchronously, a pod may still receive traffic for a few seconds after `SIGTERM`. The fix: a short `preStop` sleep, then stop accepting connections, finish in-flight requests, and close DB pools.

**PodDisruptionBudget.** Limits how many pods voluntary disruptions (node drains, upgrades) can take down at once.

## Worked example

Scenario: you deploy the Express orders API. Rollouts drop a few requests, and under load some pods get OOMKilled. Here is a production-ready manifest.

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: orders-api
spec:
  replicas: 3
  revisionHistoryLimit: 5
  selector:
    matchLabels: {app: orders-api}
  strategy:
    type: RollingUpdate
    rollingUpdate: {maxSurge: 1, maxUnavailable: 0}
  template:
    metadata:
      labels: {app: orders-api}
    spec:
      terminationGracePeriodSeconds: 40
      containers:
        - name: api
          image: registry.example.com/orders-api:1.14.2
          ports: [{containerPort: 3000}]
          env:
            - {name: NODE_OPTIONS, value: "--max-old-space-size=384"}
            - name: MONGO_URL
              valueFrom: {secretKeyRef: {name: orders-secrets, key: mongoUrl}}
          envFrom:
            - configMapRef: {name: orders-config}
          resources:
            requests: {cpu: 250m, memory: 512Mi}
            limits: {memory: 512Mi}
          startupProbe:
            httpGet: {path: /healthz, port: 3000}
            failureThreshold: 30
            periodSeconds: 2
          readinessProbe:
            httpGet: {path: /ready, port: 3000}
            periodSeconds: 5
          livenessProbe:
            httpGet: {path: /healthz, port: 3000}
            periodSeconds: 10
            failureThreshold: 3
          lifecycle:
            preStop:
              exec: {command: ["sh", "-c", "sleep 10"]}
---
apiVersion: v1
kind: Service
metadata:
  name: orders-api
spec:
  selector: {app: orders-api}
  ports: [{port: 80, targetPort: 3000}]
---
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: orders-api
spec:
  scaleTargetRef: {apiVersion: apps/v1, kind: Deployment, name: orders-api}
  minReplicas: 3
  maxReplicas: 20
  metrics:
    - type: Resource
      resource: {name: cpu, target: {type: Utilization, averageUtilization: 70}}
---
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: orders-api
spec:
  minAvailable: 2
  selector:
    matchLabels: {app: orders-api}
```

Choices to explain: `maxUnavailable: 0` keeps full capacity during rollouts; there is no CPU limit (to avoid throttling) but a memory limit equal to the request; the heap cap of 384 MB leaves room for buffers and native memory inside 512 Mi; `/healthz` checks only the process, while `/ready` can check that dependencies are connected.

The app side of graceful shutdown:

```ts
import express from 'express';

const app = express();
let shuttingDown = false;

app.get('/healthz', (_req, res) => res.send('ok'));
app.get('/ready', (_req, res) => res.status(shuttingDown ? 503 : 200).send());

const server = app.listen(3000);

process.on('SIGTERM', () => {
  shuttingDown = true; // readiness fails, endpoints drop us
  server.close(async () => {
    await closeDbPools();
    process.exit(0);
  });
  server.closeIdleConnections(); // Node 18.2+: drop idle keep-alive sockets
  setTimeout(() => process.exit(1), 25_000).unref(); // safety net before SIGKILL
});

declare function closeDbPools(): Promise<void>;
```

Debugging from the shell:

```bash
kubectl rollout status deploy/orders-api
kubectl get pods -l app=orders-api -o wide
kubectl describe pod orders-api-7c9f8-abcde   # Events: probe failures, OOMKilled, scheduling
kubectl logs orders-api-7c9f8-abcde --previous # logs of the crashed container
kubectl top pods -l app=orders-api
kubectl rollout undo deploy/orders-api
```

## Trade-offs

- **CPU limits**: they prevent noisy neighbours but cause throttling at bursty moments. Many teams set CPU requests only and memory requests equal to limits.
- **Aggressive liveness probes** catch hung processes, but cause restart storms during slow GC or dependency outages. Be conservative.
- **HPA on CPU** is simple, but I/O-bound Node services may need RPS or queue-lag metrics.
- **Kubernetes vs managed PaaS** (ECS, Cloud Run, Render): Kubernetes gives portability and control at the price of complexity. A small team with a few services is often better served by a PaaS.
- **Rolling vs blue/green vs canary**: rolling is the default; canary (Argo Rollouts, a mesh) limits the blast radius of bad releases at the cost of tooling.

## Common mistakes

- Liveness probe calling the database, so a DB outage restarts the whole fleet.
- No readiness probe, so traffic hits pods before they connect to dependencies.
- Using the `latest` image tag: no reproducible rollbacks.
- No requests set, so the scheduler overpacks nodes and HPA percentages are meaningless.
- V8 heap larger than the memory limit, giving OOMKilled instead of GC.
- Ignoring `SIGTERM` (for example `npm start` as PID 1 not forwarding signals). Run `node` directly or use `tini`.
- Committing Secret YAML with base64 values to git, believing it is encrypted.

## Practice

1. Hands-on: install `kind` or `minikube`, deploy the manifest above with a simple Express image, and run `kubectl rollout restart` while `hey` or `autocannon` sends traffic. Count errors with and without the `preStop` sleep.
2. Set the memory limit to 128Mi and allocate a large array in a route. Observe `OOMKilled` in `kubectl describe` and exit code 137.
3. Install metrics-server, load the service, and watch the HPA scale with `kubectl get hpa -w`. Compute the expected replica count with the formula.
4. Explain which probe you would fail, and why, when the service is overloaded versus deadlocked.
5. Design how a schema migration runs on deploy: init container, a Kubernetes Job, or a CI step? Discuss failure handling.

## Interview talking points

- "Pods are cattle; Services give a stable name and route only to Ready pods."
- "Readiness gates traffic, liveness restarts; liveness never depends on downstream systems."
- "Requests drive scheduling and HPA; memory over the limit is OOMKilled, CPU over the limit is throttled."
- "For Node I cap the V8 heap below the container limit."
- "Zero-downtime rollouts need maxUnavailable 0, readiness, a preStop delay and SIGTERM handling that drains connections."
- "I scale on CPU by default and on RPS or queue lag when the service is I/O bound."
- "PodDisruptionBudgets keep capacity during node upgrades."

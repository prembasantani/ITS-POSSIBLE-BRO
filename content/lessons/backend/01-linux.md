---
id: backend-linux
track: backend
module: Servers and Networking
order: 1
title: Linux for Backend Engineers
summary: Processes, signals, file descriptors, systemd, logs and the handful of tools you need to debug a Node service on a real box.
---

## Why it matters

Your Node service runs as a Linux process, inside a container on a Linux kernel. When it falls over in production, the symptoms are Linux symptoms: `EMFILE: too many open files`, a container that exits with code 137, a disk that fills up with logs, a process that ignores Ctrl+C. If you can only read application logs, you are blind at the moment you most need to see.

Senior interviews probe this through debugging questions: "the API is slow but CPU is low, what do you check?" or "the pod keeps restarting, walk me through it". The interviewer wants a method and the right tools, not trivia.

## Core concepts

**Processes.** Every process has a PID, a parent (PPID), a user, an environment, a working directory and a set of open file descriptors. `node server.js` started from a shell is a child of that shell. In a container, whatever you start first is PID 1, which has special signal rules (below).

**Signals.** Signals are how the kernel and other processes talk to yours.

- `SIGTERM` (15): "please stop". Docker, Kubernetes and systemd send this first. Your code can catch it and shut down cleanly.
- `SIGINT` (2): Ctrl+C. Also catchable.
- `SIGKILL` (9): cannot be caught. The kernel removes the process. Sent after a grace period, or by the OOM killer.
- `SIGHUP` (1): terminal closed; many daemons treat it as "reload config".

A process killed by signal N exits with code 128+N. So **137 = SIGKILL** (often OOM) and **143 = SIGTERM**.

PID 1 gotcha: the kernel does not apply default signal actions to PID 1. If PID 1 is `node` and you never registered a `SIGTERM` handler, `SIGTERM` does nothing, and the orchestrator waits its full grace period and then SIGKILLs you. Use `docker run --init` (tini) or handle signals yourself.

**File descriptors (FDs).** Every open file, socket, pipe and listening port is an FD, a small integer in the process's table. A busy API with 2,000 keep-alive clients and a pool of 50 DB connections holds 2,000+ FDs. The limit is set per process:

```bash
PID=$(pgrep -f 'node server.js' | head -1)
ulimit -n                      # soft limit for this shell, often 1024
grep 'open files' /proc/$PID/limits
ls /proc/$PID/fd | wc -l       # how many FDs the process holds right now
```

Hit the limit and `accept()` or `open()` fails with `EMFILE`. Raise it with `LimitNOFILE=65536` in a systemd unit, `--ulimit nofile=65536:65536` in Docker, or in `/etc/security/limits.conf` for login sessions.

**systemd.** On a VM, systemd starts and supervises services. A unit file says how to run it, restart it and what limits to apply. `systemctl status`, `start`, `stop`, `restart`, `enable` (start on boot) are the daily commands.

**Logs.** systemd captures stdout/stderr into the journal. `journalctl -u myapi -f` tails it; `--since "10 min ago"` filters it. Kernel messages (including OOM kills) go to `dmesg` / `journalctl -k`.

**Memory.** `free -h` shows memory; read the `available` column, not `free`, because Linux uses spare RAM for page cache. When the machine (or a container's cgroup) runs out, the **OOM killer** picks a process and SIGKILLs it. Node adds its own ceiling: the V8 heap limit (`--max-old-space-size`), which gives `FATAL ERROR: Reached heap limit` instead of a kernel kill.

**Disk.** `df -h` shows free space per filesystem; `df -i` shows free inodes (millions of tiny files can exhaust inodes while bytes remain). `du -sh /var/log/* | sort -h` finds the hog. A deleted file that a process still holds open keeps using space until the process closes it; `lsof +L1` lists those.

**The toolbox.**

| Tool | Answers |
|---|---|
| `top` / `htop` | Which process uses CPU/memory? Load average? |
| `ss -tlnp` | What is listening on which port, owned by which PID? |
| `ss -tan state time-wait \| wc -l` | How many sockets are in TIME_WAIT? |
| `lsof -p <pid>` | What files and sockets does this process hold? |
| `strace -p <pid> -f -e trace=network` | Which syscalls is it making right now? |
| `vmstat 1` | Is the box swapping or waiting on I/O (`wa`)? |
| `iostat -x 1` | Is a disk saturated (`%util`)? |

## Worked example

**Scenario:** a Node API on a VM starts returning 500s after a few hours. Logs show `Error: EMFILE: too many open files, open '/app/templates/invoice.html'`. Restarting fixes it for a while.

Step 1: find the process and count its FDs.

```bash
systemctl status invoice-api          # Main PID: 4182
ls /proc/4182/fd | wc -l              # 1019
grep 'open files' /proc/4182/limits   # Max open files 1024 1024 files
```

It is at the limit. Is it a leak or real load? Check what the FDs are.

```bash
lsof -p 4182 | awk '{print $5}' | sort | uniq -c | sort -rn
#  870 REG     <- regular files
#  120 IPv4    <- sockets
lsof -p 4182 | grep invoice.html | wc -l   # 860
```

860 handles to the same template file is a leak, not load. Sample again in a minute; if the number only grows, you have confirmed it. The code:

```ts
import {open} from 'node:fs/promises';

export async function renderInvoice(data: Record<string, string>): Promise<string> {
  const fh = await open('/app/templates/invoice.html', 'r');
  const tpl = await fh.readFile('utf8');
  if (!data.customer) throw new Error('missing customer'); // leaks fh
  return tpl.replace('{{customer}}', data.customer);
}
```

Every validation error skips the close. The fix is `try/finally`, or simply `readFile`, which opens and closes for you. Better still, cache the template:

```ts
import {readFile} from 'node:fs/promises';

let template: Promise<string> | undefined;

export async function renderInvoice(data: Record<string, string>): Promise<string> {
  template ??= readFile('/app/templates/invoice.html', 'utf8');
  const tpl = await template;
  if (!data.customer) throw new Error('missing customer');
  return tpl.replace('{{customer}}', data.customer);
}
```

Step 2: raise the limit anyway, because 1024 is too low for a network service. In the unit file:

```bash
sudo systemctl edit invoice-api
# add:
# [Service]
# LimitNOFILE=65536
sudo systemctl daemon-reload
sudo systemctl restart invoice-api
grep 'open files' /proc/$(systemctl show -p MainPID --value invoice-api)/limits
```

Step 3: add a guard so you see the next leak before users do. Export the FD count as a metric:

```ts
import {readdirSync} from 'node:fs';

export function openFdCount(): number {
  return readdirSync('/proc/self/fd').length;
}
```

Alert when it passes 80% of the limit. (`prom-client`'s default metrics already expose `process_open_fds` and `process_max_fds`.)

A related check when the process looks stuck: `strace -p 4182 -f -tt -e trace=network,read,write` shows whether it is blocked on a socket read (waiting on a slow dependency) or busy-looping.

## Trade-offs

- **systemd vs a process manager (PM2) vs containers.** systemd is already on the box, restarts on crash, sets limits and captures logs. PM2 adds cluster mode and a dashboard but is another layer to learn and secure. Containers give the same supervision plus packaging, at the cost of an extra abstraction (cgroups, PID 1 rules).
- **Raising limits vs fixing leaks.** A high `nofile` buys time; it does not fix a leak. Raise it to a sensible value for your connection count and also alert on growth.
- **Swap.** Swap avoids OOM kills but turns a memory problem into a latency problem. Most production servers run with little or no swap and rely on fast, visible OOM kills plus restarts.
- **strace in production.** It is very useful but slows the traced process a lot. Use it briefly, with filters.

## Common mistakes

- Reading `free` instead of `available` and concluding the box is out of memory.
- Running `node` as PID 1 with no signal handler, so every deploy waits 30 s and then kills in-flight requests.
- Using `kill -9` as the first move, which skips cleanup and loses buffered logs.
- Logging to a file with no rotation until `/` fills, then the DB on the same disk stops too.
- Deleting a huge log file while the process holds it open; `df` shows no space freed. Truncate it (`: > file`) or restart the writer.
- Confusing the V8 heap limit with the container memory limit. Set `--max-old-space-size` to about 75% of the container limit so Node fails with a clear error before the kernel kills it.

## Practice

1. Without running anything, explain what exit codes 1, 137 and 143 tell you about a container that died.
2. Hands-on (laptop): write a tiny Node script that opens a file in a loop without closing it. Run it with `ulimit -n 256` set in the shell. Watch `ls /proc/<pid>/fd | wc -l` grow and catch the `EMFILE`.
3. Hands-on: write a systemd unit for an Express app with `Restart=on-failure`, `User=` a non-root user and `LimitNOFILE=65536`. Kill the process with `kill -9` and confirm systemd restarts it via `journalctl -u`.
4. A box has 40% free disk in `df -h` but writes fail with `No space left on device`. Give two causes and how you would check each.
5. CPU is 5%, load average is 12 on a 4-core machine. What does that suggest and which tool do you open next?

## Interview talking points

- "My first three commands on a sick box are `top`, `df -h` and `journalctl -u <service> --since -15m`; then `ss`/`lsof` if it is network or FD related."
- Exit 137 means SIGKILL, usually OOM; confirm with `dmesg | grep -i oom` or the container's `OOMKilled` flag.
- High load with low CPU means processes waiting on I/O: check `vmstat` `wa` and `iostat`.
- Every socket is a file descriptor, so connection count is bounded by `nofile`; size it from expected concurrent connections.
- Graceful shutdown starts with SIGTERM; PID 1 in a container needs an init or explicit handlers.

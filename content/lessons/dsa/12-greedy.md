---
id: dsa-greedy
track: dsa
module: Greedy and Backtracking
order: 12
title: Greedy
summary: Make the locally best choice, prove it never hurts, and get O(n) or O(n log n) where DP would be O(n^2).
---

## Why it matters

Greedy problems are short to code and easy to get wrong. Interviewers use them to check whether you can justify a choice instead of just guessing one. A greedy solution that passes the examples but has no argument behind it reads as a lucky guess. One that comes with a two-sentence proof reads as senior.

Greedy also shows up in real systems: schedulers that pick the job with the earliest deadline, load balancers that pick the least-loaded node, rate limiters that admit requests while tokens remain. Knowing when the local choice is safe is the same skill in both places.

## Core idea

A greedy algorithm builds the answer one step at a time and never revisits a step. At each step it takes the option that looks best right now (largest reach, earliest end, smallest cost).

It is correct only when the problem has two properties:

- **Greedy choice property**: some optimal solution starts with the greedy choice.
- **Optimal substructure**: after making that choice, what remains is a smaller instance of the same problem.

How to argue it in an interview:

1. **Exchange argument.** Take any optimal solution. If it differs from yours at the first step, swap its choice for your greedy choice and show the result is no worse. Repeat.
2. **Stays-ahead argument.** Show that after every step, your greedy partial solution is at least as good as any other (for example, it reaches at least as far).
3. **Counterexample hunt.** Before coding, try to break your rule on a 3-4 element input. Coin change with coins `[1, 3, 4]` and amount 6 breaks "take the largest coin" (greedy gives 4+1+1, optimal is 3+3). When you find a break, switch to DP.

Common greedy shapes:

| Shape | Signal | Example |
|---|---|---|
| Max reach scan | "can you reach the end", "min jumps" | Jump Game, Jump Game II |
| Running balance reset | "circular route", "start index" | Gas Station |
| Last occurrence | "split into parts so each letter is in one part" | Partition Labels |
| Sort then match | "assign", "pair", "satisfy max number" | Assign Cookies |
| Two passes (left, right) | "each child must have more than neighbours" | Candy |
| Range of possible states | wildcard counts, "*" can be anything | Valid Parenthesis String |

## Worked example

**Jump Game II.** `nums[i]` is the max jump length from index `i`. Return the minimum number of jumps to reach the last index (always reachable).

Think of it as BFS over indexes without a queue. All indexes reachable with `j` jumps form a contiguous window `[start, end]`. The next window ends at the farthest index reachable from anywhere in the current window. Each window boundary you cross costs one jump.

Variables: `end` is the right edge of the current window, `farthest` is the best reach seen so far, `jumps` is the count.

Dry run on `[2, 3, 1, 1, 4]`:

| i | nums[i] | farthest | i == end? | jumps | end |
|---|---|---|---|---|---|
| start | | 0 | | 0 | 0 |
| 0 | 2 | 2 | yes | 1 | 2 |
| 1 | 3 | 4 | no | 1 | 2 |
| 2 | 1 | 4 | yes | 2 | 4 |
| 3 | 1 | 4 | no | 2 | 4 |

The loop stops at `n - 2` (index 3), because standing on the last index needs no more jumps. Answer: 2 (0 -> 1 -> 4).

Why it is correct (stays ahead): after `j` jumps, `end` is the farthest index any sequence of `j` jumps can reach. Any index beyond `end` needs at least `j + 1` jumps.

```ts
// Jump Game II: minimum jumps, O(n) time, O(1) space
function jump(nums: number[]): number {
  let jumps = 0;
  let end = 0; // right edge of indexes reachable with `jumps` jumps
  let farthest = 0; // best reach from any index seen so far
  for (let i = 0; i < nums.length - 1; i++) {
    farthest = Math.max(farthest, i + nums[i]);
    if (i === end) {
      jumps++;
      end = farthest;
    }
  }
  return jumps;
}

// Jump Game I: can we reach the end at all?
function canJump(nums: number[]): boolean {
  let reach = 0;
  for (let i = 0; i < nums.length; i++) {
    if (i > reach) return false; // stuck before i
    reach = Math.max(reach, i + nums[i]);
  }
  return true;
}

// Gas Station: if total gas >= total cost, a start exists.
// Reset the start whenever the running tank goes negative.
function canCompleteCircuit(gas: number[], cost: number[]): number {
  let total = 0;
  let tank = 0;
  let start = 0;
  for (let i = 0; i < gas.length; i++) {
    const diff = gas[i] - cost[i];
    total += diff;
    tank += diff;
    if (tank < 0) {
      start = i + 1; // no index in [start, i] can be a valid start
      tank = 0;
    }
  }
  return total >= 0 ? start : -1;
}
```

Reusable template for "sort then scan" greedy:

```ts
function greedyTemplate<T>(items: T[], key: (x: T) => number, take: (x: T) => boolean): number {
  items.sort((a, b) => key(a) - key(b)); // 1. order so the safe choice comes first
  let count = 0;
  for (const it of items) {
    if (take(it)) count++; // 2. commit if feasible, never undo
  }
  return count;
}
```

The Gas Station reset is worth explaining out loud: if the tank goes negative at `i` when starting from `start`, then starting from any `k` in `(start, i]` is also doomed, because you arrive at `k` from `start` with a tank of at least 0, so starting at `k` with an empty tank can only be worse.

## Complexity

- Max reach and running balance scans: O(n) time, O(1) space.
- Sort then scan: O(n log n) time, O(1) to O(n) extra space depending on the sort.
- Partition Labels: O(n) time, O(1) space (26 last-index slots).
- Candy: O(n) time, O(n) space for the two passes (O(1) with the slope-counting trick, rarely expected).

Compare with the DP alternative. Jump Game II as DP is O(n^2) (`dp[i] = min(dp[j] + 1)` over all `j` that reach `i`). Mentioning that you saw the DP first and then reduced it to greedy is a good signal.

## Common mistakes

- **No proof.** "It works on the examples" is not enough. Always give the exchange or stays-ahead argument, even in one sentence.
- **Off-by-one in Jump Game II.** Looping to `n - 1` instead of `n - 2` adds an extra jump when `end` lands exactly on the last index.
- **Greedy where DP is needed.** Coin change with arbitrary denominations, 0/1 knapsack, and longest increasing subsequence are not greedy. Test a small counterexample before committing.
- **Wrong sort key.** In activity selection, sort by end time, not start time or length.
- **Candy with one pass.** One left-to-right pass misses decreasing runs. You need a right-to-left pass taking `max(left[i], right[i] + 1)`.
- **Valid Parenthesis String with a single counter.** Track a range `[lo, hi]` of possible open counts. `*` makes `lo--` and `hi++`. Clamp `lo` at 0, fail if `hi < 0`, succeed if `lo === 0` at the end.

## Practice

1. **Recognition.** For each, say greedy or DP and why: Jump Game, Coin Change, Partition Labels, Hand of Straights, Longest Increasing Subsequence. (Greedy, DP, greedy, greedy, DP.)
2. **Edge case.** Gas Station with `gas = [2]`, `cost = [2]`. What does your code return, and why is a tank of exactly 0 allowed?
3. **Explain out loud: Partition Labels.** Record the last index of each letter. Scan, extending the current part's end to `max(end, last[ch])`. When `i === end`, close the part. Say why closing at the first possible point maximises the number of parts.
4. **Explain out loud: Hand of Straights.** Sort the cards, count with a Map, and always start a group at the smallest remaining card. Explain why the smallest card must be the start of some group.
5. **Edge case: Candy.** Ratings `[1, 2, 2]`. Equal neighbours do not need more candy. Expected answer: 4 (`[1, 2, 1]`).

## Interview talking points

- "I first thought of DP, `dp[i]` = min jumps to reach `i`, which is O(n^2). The reachable set after `k` jumps is a contiguous range, so I can track only its right edge, which gives O(n)."
- "My greedy choice is X. Exchange argument: take any optimal solution and replace its first choice with X. It stays valid and no worse, so an optimal solution starting with X exists."
- "Before committing, I tried to break the rule with a tiny input." Show the coin `[1, 3, 4]` counterexample if the interviewer asks why coin change is not greedy.
- Real-world link: earliest-deadline-first scheduling, least-connections load balancing, and Huffman coding are all greedy with known proofs.

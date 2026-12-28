---
id: dsa-prefix-sums
track: dsa
module: Arrays and Strings
order: 4
title: Prefix Sums
summary: Precompute running totals so any range sum is one subtraction, and pair them with a hash map to count subarrays.
---

## Why it matters

Prefix sums answer "sum of a range" in O(1) after O(n) setup, and combined with
a hash map they solve "count subarrays with sum k" in O(n) even when numbers are
negative, which is exactly where sliding window fails. Subarray Sum Equals K is
a frequent Amazon and Google question, and its follow-ups (divisible by k,
equal 0s and 1s, 2D matrix) all use the same identity.

In backend terms, this is how you serve "sum of events between t1 and t2" from
cumulative counters, and how time-series databases answer range queries quickly.

## Core idea

Define `pre[i]` = sum of the first `i` elements, so `pre[0] = 0` and
`pre[n]` = total. Then:

```
sum(a[l..r]) = pre[r + 1] - pre[l]
```

Using length `n + 1` with a leading 0 removes every special case for ranges that
start at index 0.

```ts
function buildPrefix(a: number[]): number[] {
  const pre = new Array<number>(a.length + 1).fill(0);
  for (let i = 0; i < a.length; i++) pre[i + 1] = pre[i] + a[i];
  return pre;
}
const rangeSum = (pre: number[], l: number, r: number) => pre[r + 1] - pre[l];
```

The counting trick: a subarray ending at `i` sums to `k` exactly when some
earlier prefix equals `pre[i + 1] - k`. So scan once, keep a map from
prefix value to how many times you've seen it, and look up `current - k`.

The same shape works for any operation with an inverse:

- Sum with subtraction (the usual case).
- XOR: `xor(l..r) = px[r + 1] ^ px[l]`.
- Counts of a property: map `1/0` (or `+1/-1`) and sum.
- Products work only without zeros, which is why Product of Array Except Self
  uses prefix and suffix products instead of division.

## Worked example

**Subarray Sum Equals K.** Count contiguous subarrays whose sum is `k`.

Dry run on `nums = [1, 2, 3], k = 3`. Start with `seen = {0: 1}` (the empty
prefix, so subarrays starting at index 0 are counted).

| i | x | sum | look up sum - k | count | seen after |
|---|---|---|---|---|---|
| 0 | 1 | 1 | -2: 0 | 0 | {0:1, 1:1} |
| 1 | 2 | 3 | 0: 1 | 1 | {0:1, 1:1, 3:1} |
| 2 | 3 | 6 | 3: 1 | 2 | {0:1, 1:1, 3:1, 6:1} |

Answer 2: `[1, 2]` and `[3]`.

```ts
function subarraySum(nums: number[], k: number): number {
  const seen = new Map<number, number>([[0, 1]]); // prefix value -> occurrences
  let sum = 0, count = 0;
  for (const x of nums) {
    sum += x;
    count += seen.get(sum - k) ?? 0;   // look up before inserting current prefix
    seen.set(sum, (seen.get(sum) ?? 0) + 1);
  }
  return count;
}
```

Reusable template for "subarray whose prefix relation holds":

```ts
const seen = new Map<Key, Info>([[identity, initialInfo]]);
let acc = identity;
for (let i = 0; i < a.length; i++) {
  acc = step(acc, a[i]);
  use(seen.get(partnerOf(acc)), i);  // count, or index for longest length
  record(seen, acc, i);              // count++, or keep FIRST index for longest
}
```

- Count of subarrays: store counts.
- Longest subarray: store the **first** index of each prefix and never
  overwrite it. Contiguous Array (equal 0s and 1s) maps `0 -> -1`, then looks for
  the earliest equal prefix, with `seen = {0: -1}`.
- Divisible by k: key is `((sum % k) + k) % k`. The `+ k` matters because
  `-1 % 5` is `-1` in JavaScript.

**Variant: Product of Array Except Self** (no division, O(1) extra space
besides output). `out[i]` = product of everything left of `i` times everything
right of `i`.

```ts
function productExceptSelf(nums: number[]): number[] {
  const n = nums.length;
  const out = new Array<number>(n).fill(1);
  let left = 1;
  for (let i = 0; i < n; i++) {        // out[i] = product of nums[0..i-1]
    out[i] = left;
    left *= nums[i];
  }
  let right = 1;
  for (let i = n - 1; i >= 0; i--) {   // multiply in product of nums[i+1..n-1]
    out[i] *= right;
    right *= nums[i];
  }
  return out;
}
```

Dry run `[1, 2, 3, 4]`: after the left pass `out = [1, 1, 2, 6]`. The right
pass multiplies index `i` by the product of everything to its right,
`[24, 12, 4, 1]`, giving `[24, 12, 8, 6]`.

**2D prefix sums.** `P[r + 1][c + 1] = M[r][c] + P[r][c + 1] + P[r + 1][c] - P[r][c]`.
Rectangle sum uses inclusion-exclusion:
`P[r2+1][c2+1] - P[r1][c2+1] - P[r2+1][c1] + P[r1][c1]`.

**Difference arrays** are the inverse trick: to add `v` to a range `[l, r]`
many times, do `d[l] += v; d[r + 1] -= v`, then prefix-sum `d` once at the end.
Useful for "car pooling" and "how many bookings overlap each day".

## Complexity

- Build: O(n) time, O(n) space. Each range query: O(1).
- Subarray Sum Equals K: O(n) time, O(n) space for the map. Brute force is
  O(n^2) with running sums.
- 2D: O(R * C) build, O(1) per rectangle.
- Prefix sums are for static arrays. With updates interleaved with queries, use
  a Fenwick tree or segment tree (O(log n) both). Mention this if asked.

## Common mistakes

- **Missing the `{0: 1}` seed**, which drops subarrays that start at index 0.
- **Inserting the current prefix before looking up**, which counts the empty
  subarray when `k = 0`.
- **Overwriting the first index** in "longest" problems.
- **JavaScript `%` with negatives.** Normalize with `((x % k) + k) % k`.
- **Reaching for sliding window when values can be negative.** Shrinking the
  window is not safe there.
- **Overflow.** In JS, sums beyond 2^53 lose precision silently. Mention BigInt
  or modulo if inputs are large.

## Practice

1. **Recognition.** Find Pivot Index: what is the condition in terms of the
   running left sum and the total? Can you do it without a prefix array?
2. **Recognition.** Range Sum Query - Immutable vs a version with updates.
   Which needs a Fenwick tree and why?
3. **Edge case.** Continuous Subarray Sum asks for length at least 2 and a
   multiple of k. Why do you seed `{0: -1}` and store the first index, and what
   happens on `[0, 0]` with `k = 1`?
4. **Explain out loud.** Subarray Sums Divisible by K. Explain why two prefixes
   with the same remainder bound a valid subarray.
5. **Explain out loud.** Contiguous Array: turn it into "longest subarray with
   sum 0" and walk through `[0, 1, 0]`.

## Interview talking points

- Lead with the identity `sum(l..r) = pre[r+1] - pre[l]` and the n+1 array.
- When the interviewer says "numbers can be negative", that is the cue to move
  from sliding window to prefix sum plus hash map. Say so.
- Know the "static vs dynamic" boundary: prefix sums for read-only data, Fenwick
  or segment trees for updates.
- System link: precomputed cumulative counters (daily totals, rollups) let
  analytics dashboards answer range queries without scanning raw events.

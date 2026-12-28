---
id: dsa-arrays-hashing
track: dsa
module: Arrays and Strings
order: 1
title: Arrays and Hashing
summary: Trade O(n) memory for O(1) lookups to turn nested loops into a single pass.
---

## Why it matters

Most "easy" and many "medium" array questions are really one question: *can you
replace an inner loop with a hash lookup?* Two Sum, Group Anagrams, Longest
Consecutive Sequence and Top K Frequent all reduce to building the right map or
set in one pass. Interviewers use these as warm-ups, and they judge how fast you
see the O(n) solution and how cleanly you state the time/space trade-off.

You already do this at work: deduping events by id, caching by key, counting
by status. The interview version adds a precise complexity argument and a few
JavaScript-specific traps.

## Core idea

Ask: **what would I need to know about the elements I've already seen to answer
the question for the current element in O(1)?** Then store exactly that.

| Need | Structure |
|---|---|
| "Have I seen x?" | `Set<number>` |
| "Where did I see x?" | `Map<value, index>` |
| "How many times?" | `Map<value, count>` |
| "Which items share a property?" | `Map<canonicalKey, item[]>` |

Canonical keys are the main trick. Anagrams share a sorted string or a 26-letter
count signature. Rows of a Sudoku share `r`, columns share `c`, boxes share
`Math.floor(r / 3) * 3 + Math.floor(c / 3)`.

The "seen map" skeleton covers a large share of these problems:

```ts
function onePass(nums: number[], target: number): [number, number] | null {
  const seen = new Map<number, number>(); // value -> index
  for (let i = 0; i < nums.length; i++) {
    const want = target - nums[i];        // what would complete the answer?
    const j = seen.get(want);
    if (j !== undefined) return [j, i];   // check BEFORE inserting current
    seen.set(nums[i], i);
  }
  return null;
}
```

Checking before inserting is what stops `nums[i]` from pairing with itself.

## Worked example

**Longest Consecutive Sequence.** Given an unsorted array, return the length of
the longest run of consecutive integers. Must be O(n), so sorting (O(n log n))
is out.

Insight: a number `n` *starts* a run only if `n - 1` is absent. Only from run
starts do we walk forward with `n + 1, n + 2, ...`. Every number is visited by at
most one forward walk, so total work is O(n).

Dry run on `[100, 4, 200, 1, 3, 2]`:

1. `set = {100, 4, 200, 1, 3, 2}`.
2. `100`: is `99` in the set? No, so it is a start. Walk: `101` missing. Length 1.
3. `4`: `3` is present, not a start. Skip.
4. `200`: start. Length 1.
5. `1`: `0` missing, start. Walk `2` yes, `3` yes, `4` yes, `5` no. Length 4.
6. `3`, `2`: both have a predecessor. Skip.
7. Answer: 4.

```ts
function longestConsecutive(nums: number[]): number {
  const set = new Set(nums);
  let best = 0;
  for (const n of set) {            // iterate the set, not nums: skips duplicates
    if (set.has(n - 1)) continue;   // not the start of a run
    let len = 1;
    while (set.has(n + len)) len++;
    best = Math.max(best, len);
  }
  return best;
}
```

Why iterate `set` and not `nums`: with input like `[1, 1, 1, ..., 2, 3, ...]`
you would restart the same forward walk once per duplicate, which can degrade
to O(n^2).

**Variant: frequency then bucket (Top K Frequent Elements).** Counting is
O(n). Instead of sorting the counts (O(n log n)) or using a heap
(O(n log k)), note that a frequency is at most `n`, so bucket by frequency:

```ts
function topKFrequent(nums: number[], k: number): number[] {
  const freq = new Map<number, number>();
  for (const n of nums) freq.set(n, (freq.get(n) ?? 0) + 1);

  const buckets: number[][] = Array.from({length: nums.length + 1}, () => []);
  for (const [n, c] of freq) buckets[c].push(n);

  const out: number[] = [];
  for (let c = nums.length; c > 0 && out.length < k; c--) {
    for (const n of buckets[c]) {
      out.push(n);
      if (out.length === k) break;
    }
  }
  return out;
}
```

Dry run `[1,1,1,2,2,3], k = 2`: `freq = {1:3, 2:2, 3:1}`, buckets
`[ [], [3], [2], [1], [], [], [] ]`. Walk from 6 down: bucket 3 gives `1`,
bucket 2 gives `2`. Output `[1, 2]`.

**Variant: grouping by canonical key (Group Anagrams).**

```ts
function groupAnagrams(strs: string[]): string[][] {
  const groups = new Map<string, string[]>();
  for (const s of strs) {
    const count = new Array<number>(26).fill(0);
    for (let i = 0; i < s.length; i++) count[s.charCodeAt(i) - 97]++;
    const key = count.join(',');            // O(26) key instead of O(k log k) sort
    const g = groups.get(key);
    if (g) g.push(s); else groups.set(key, [s]);
  }
  return [...groups.values()];
}
```

The `','` separator matters: without it, counts `[1, 11]` and `[11, 1]` both
become `"111"`.

## Complexity

- Hash set/map operations: O(1) average, O(n) worst case under adversarial
  collisions. Say "average" out loud.
- Longest Consecutive: O(n) time, O(n) space.
- Top K Frequent (bucket): O(n) time, O(n) space. Heap version: O(n log k).
- Group Anagrams: O(n * k) with count keys, O(n * k log k) with sorted keys,
  where `k` is the max string length.
- The usual trade-off: the brute force is O(n^2) time and O(1) space. Sorting
  is O(n log n) time and O(1) to O(n) space. Hashing is O(n) time and O(n) space.

## Common mistakes

- **`nums.sort()` without a comparator.** JavaScript sorts lexicographically:
  `[10, 9, 1].sort()` gives `[1, 10, 9]`. Always `sort((a, b) => a - b)`.
- **Using arrays or objects as Map keys.** `new Set([[1, 2]]).has([1, 2])` is
  `false` because keys compare by reference. Serialize to a string key.
- **Plain objects as maps.** Keys are coerced to strings, `__proto__` and
  `constructor` collide with the prototype, and iteration order puts integer-like
  keys first. Prefer `Map`.
- **Inserting before checking** in Two Sum, which pairs an element with itself.
- **Iterating the input instead of the set** in Longest Consecutive.
- **Forgetting the empty input.** `Math.max(...[])` is `-Infinity`.

## Practice

1. **Recognition.** "Return true if any value appears at least twice." Which
   structure, and what is the one-line answer? (Hint: compare `new Set(nums).size`
   with `nums.length`, but say why the early-exit loop can be faster in practice.)
2. **Recognition.** Valid Sudoku: what are the three canonical keys, and can
   you do it with a single `Set<string>`? (Encode as `r3:5`, `c4:5`, `b2:5`.)
3. **Edge case.** Valid Anagram with Unicode input such as emoji. Why does a
   26-slot array break, and why does `s.length` lie? (Use `Map` and iterate with
   `for...of`, which walks code points.)
4. **Explain out loud.** Product of Array Except Self is in the prefix-sums
   lesson, but first try to say why a hash map does *not* help there.
5. **Explain out loud.** Walk through Longest Consecutive Sequence in 60 seconds,
   including why the solution is O(n) even though it contains a `while` loop
   inside a `for` loop.

## Interview talking points

- Open with the brute force and its cost, then name the trade: "I'll spend O(n)
  memory to make each lookup O(1)."
- Mention that hash operations are O(1) *average*. If asked about worst case,
  talk about collisions and hash-flooding attacks, and note that Java 8+ HashMap
  converts long buckets to red-black trees.
- If memory is constrained, offer the sort-based alternative and its cost.
- For Top K, list all three options (sort, heap, bucket) with complexities, then
  pick one. This shows breadth quickly.
- Real-system link: idempotency keys, dedup in stream consumers, and Redis
  `SADD`/`HINCRBY` are this same pattern at scale.

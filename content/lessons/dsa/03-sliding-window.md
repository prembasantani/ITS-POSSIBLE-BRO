---
id: dsa-sliding-window
track: dsa
module: Arrays and Strings
order: 3
title: Sliding Window
summary: Grow a contiguous window on the right and shrink it on the left to scan all valid subarrays in O(n).
---

## Why it matters

"Longest / shortest / count of contiguous subarray or substring such that..."
is one of the most common medium-level prompts. Sliding window is the O(n)
answer, and the brute force is O(n^2) or O(n^3). Uber, Amazon and Flipkart ask
Longest Substring Without Repeating Characters and Minimum Window Substring
often. It is also a direct link to backend work: sliding-window rate limiters
and rolling metrics use the same idea.

## Core idea

Keep a window `[left, right]`. Move `right` forward one step at a time and add
the new element to some window state (a count map, a sum). If the window
becomes invalid, move `left` forward and remove elements until it is valid
again. Each index enters once and leaves once, so the whole scan is O(n).

This only works when validity is **monotonic**: if a window is invalid, every
larger window containing it is also invalid (or, for "shortest" problems, if a
window is valid, every larger one is too). Positive sums and "at most k distinct
characters" have this property. Sums with negative numbers do not, so use
prefix sums instead.

**Longest valid window** (shrink while invalid, record after):

```ts
let left = 0, best = 0;
for (let right = 0; right < n; right++) {
  add(a[right]);
  while (invalid()) remove(a[left++]);
  best = Math.max(best, right - left + 1);
}
```

**Shortest valid window** (shrink while valid, record inside):

```ts
let left = 0, best = Infinity;
for (let right = 0; right < n; right++) {
  add(a[right]);
  while (valid()) {
    best = Math.min(best, right - left + 1);
    remove(a[left++]);
  }
}
```

**Fixed size k**: add `a[right]`, and once `right >= k`, remove `a[right - k]`.
Permutation in String is this shape with a 26-letter count.

## Worked example

**Longest Substring Without Repeating Characters.** Window state is a count map.
The window is invalid when the character just added has count 2.

Dry run on `"pwwkew"`:

| right | char | action | window | best |
|---|---|---|---|---|
| 0 | p | add | `p` | 1 |
| 1 | w | add | `pw` | 2 |
| 2 | w | w=2, drop p, drop w | `w` | 2 |
| 3 | k | add | `wk` | 2 |
| 4 | e | add | `wke` | 3 |
| 5 | w | w=2, drop w | `kew` | 3 |

Answer: 3.

```ts
function lengthOfLongestSubstring(s: string): number {
  const count = new Map<string, number>();
  let left = 0, best = 0;
  for (let right = 0; right < s.length; right++) {
    const c = s[right];
    count.set(c, (count.get(c) ?? 0) + 1);
    while (count.get(c)! > 1) {
      const d = s[left++];
      count.set(d, count.get(d)! - 1);
    }
    best = Math.max(best, right - left + 1);
  }
  return best;
}
```

A common optimization stores the last index of each character and jumps
`left = Math.max(left, last.get(c)! + 1)`. The `Math.max` is essential: on
`"abba"`, when the second `a` arrives, its last index (0) is behind `left` (2),
and without `max` the window would grow backwards.

**Variant: Minimum Window Substring** (shortest valid window). Track how many
required characters are still `missing`. `need` can go negative for surplus
characters, which keeps the bookkeeping to one map.

```ts
function minWindow(s: string, t: string): string {
  const need = new Map<string, number>();
  for (const c of t) need.set(c, (need.get(c) ?? 0) + 1);
  let missing = t.length, left = 0, bestStart = 0, bestLen = Infinity;

  for (let right = 0; right < s.length; right++) {
    const c = s[right];
    if ((need.get(c) ?? 0) > 0) missing--;
    need.set(c, (need.get(c) ?? 0) - 1);

    while (missing === 0) {                 // window is valid: try to shrink
      if (right - left + 1 < bestLen) {
        bestLen = right - left + 1;
        bestStart = left;
      }
      const d = s[left++];
      need.set(d, need.get(d)! + 1);
      if (need.get(d)! > 0) missing++;      // we just dropped a required char
    }
  }
  return bestLen === Infinity ? '' : s.slice(bestStart, bestStart + bestLen);
}
```

Quick trace on `s = "ADOBECODEBANC", t = "ABC"`: the first valid window ends at
`C` (index 5), `"ADOBEC"`, length 6. Later windows shrink to `"BANC"`, length 4.

**Variant: Sliding Window Maximum** needs the max of each fixed window. A count
map can't give a max in O(1), so keep a deque of indices with decreasing values.
This is the monotonic-stack idea from lesson 5 applied to a window.

## Complexity

- Time O(n): `left` and `right` each move at most n times. The inner `while`
  does not make it O(n^2), because total `left` moves across the whole run are
  bounded by n.
- Space O(k) for the window state, where k is the alphabet or distinct-value
  count (O(1) for a fixed 26 or 128 alphabet).
- Minimum Window: O(|s| + |t|).

## Common mistakes

- **Applying it to sums with negative numbers.** Shrinking no longer helps, so
  "subarray sum equals k" needs prefix sums plus a hash map.
- **Recording the answer in the wrong place.** For longest, record after the
  shrink loop. For shortest, record inside it.
- **Forgetting `Math.max` in the last-index jump** (`"abba"` bug).
- **Comparing two count maps on every step**, which adds O(alphabet) per step.
  Track a single `matches` or `missing` counter instead.
- **Treating "at most k" and "exactly k" the same.** "Exactly k distinct" is
  `atMost(k) - atMost(k - 1)`.

## Practice

1. **Recognition.** Best Time to Buy and Sell Stock: why is this a degenerate
   sliding window (or a running minimum)? What is the window state?
2. **Recognition.** Minimum Size Subarray Sum with all positive numbers: longest
   or shortest template? What changes if numbers can be negative?
3. **Edge case.** Longest Repeating Character Replacement: the window is valid
   while `windowLen - maxCount <= k`. Why is it fine to never decrease `maxCount`
   when shrinking?
4. **Explain out loud.** Permutation in String with a fixed window of size
   `s1.length` and a `matches` counter over 26 letters.
5. **Explain out loud.** Sliding Window Maximum with a deque. Say what the deque
   holds, when you pop from the back, and when you pop from the front.

## Interview talking points

- State the monotonic property that makes shrinking correct. That one sentence
  answers "why does this work?"
- Give the amortized argument for O(n) before the interviewer asks.
- Name the window state explicitly: "a count map of characters in the window and
  a counter of how many requirements are unmet."
- Backend link: a sliding-window log rate limiter keeps timestamps in a window
  and evicts from the left. The sliding-window counter approximates it with two
  fixed buckets to save memory, which is a good trade-off to mention in a rate
  limiter design round.

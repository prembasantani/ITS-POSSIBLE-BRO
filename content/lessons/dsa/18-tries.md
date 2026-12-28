---
id: dsa-tries
track: dsa
module: Tries
order: 18
title: Tries
summary: A prefix tree gives O(L) insert and prefix lookup, and turns multi-word grid search into one pruned DFS.
---

## Why it matters

A trie stores strings by sharing prefixes. Use it when a problem asks about many words and their prefixes at once: autocomplete, "does any word start with this", wildcard search, or finding every dictionary word in a grid. Hash sets answer "is this exact word present" but cannot say "is this a prefix of something" without scanning.

Google and Amazon ask Implement Trie as a warm-up and Word Search II as the real question. Backend engineers also see tries in routers (URL path matching in Express-like frameworks and HTTP routers), IP prefix tables, and search-as-you-type services.

## Core idea

Each node has up to 26 children (or a Map for general characters) and an `end` flag (or the stored word). The path from the root to a node spells a prefix.

- `insert(word)`: walk character by character, creating missing nodes, mark the last node as a word end.
- `search(word)`: walk; fail on a missing child; succeed only if the last node is a word end.
- `startsWith(prefix)`: walk; succeed if you never hit a missing child.

Design choices to mention:

| Choice | Pros | Cons |
|---|---|---|
| `children` as an array of 26 nullable nodes | Fast, no hashing | 26 slots per node, lowercase only |
| `children: Map<string, Node>` | Any alphabet, memory proportional to real children | Hashing overhead |
| Store `word` at the end node instead of a boolean | Word Search II can emit it without rebuilding the path | Slightly more memory |

**Bitwise trie** (Maximum XOR of Two Numbers): insert each number as 31 or 32 bits from the most significant bit. For a query, at each bit prefer the child with the opposite bit, which maximises XOR greedily from the top.

**Wildcard search** (Add and Search Words): `.` matches any child, so recurse into every child at that position. Worst case is exponential in the number of dots, but bounded by the trie size.

## Worked example

First the base trie, then **Word Search II**: given an `m x n` board and a list of words, return all words that can be formed by adjacent (up/down/left/right) cells, each cell used once per word.

Naive approach: run Word Search once per word. That is O(W * m * n * 3^L). With a trie, a single DFS from each cell follows only paths that are prefixes of some word, and stops immediately otherwise.

Dry run of insertion for `["app", "apple", "bat"]`:

```
root
 ├─ a ─ p ─ p (word "app") ─ l ─ e (word "apple")
 └─ b ─ a ─ t (word "bat")
```

- `search("app")`: walk a, p, p; node has word "app", true.
- `search("ap")`: walk a, p; node has no word, false.
- `startsWith("ap")`: walk a, p; exists, true.
- `startsWith("c")`: no child `c` at root, false.

Word Search II dry run on a small board, words `["oa", "oat", "eat"]`:

```
o a
e t
```

- Start at (0,0) `o`: root has `o`. Move to (0,1) `a`: node `o-a` has word "oa", record it. From `a`, move to (1,1) `t`: node `o-a-t` has "oat", record it. 
- Start at (1,0) `e`: root has `e`. Neighbours (0,0) `o` and (1,1) `t`. `e` has only child `a`, so both fail. "eat" is not formed because `a` is not adjacent to `e`.

Result: `["oa", "oat"]`.

```ts
class TrieNode {
  next = new Map<string, TrieNode>();
  word: string | null = null; // set at the end node of an inserted word
}

class Trie {
  private root = new TrieNode();

  insert(word: string): void {
    let node = this.root;
    for (const ch of word) {
      let child = node.next.get(ch);
      if (!child) {
        child = new TrieNode();
        node.next.set(ch, child);
      }
      node = child;
    }
    node.word = word;
  }

  private walk(s: string): TrieNode | null {
    let node = this.root;
    for (const ch of s) {
      const child = node.next.get(ch);
      if (!child) return null;
      node = child;
    }
    return node;
  }

  search(word: string): boolean {
    return this.walk(word)?.word != null;
  }

  startsWith(prefix: string): boolean {
    return this.walk(prefix) !== null;
  }
}

function findWords(board: string[][], words: string[]): string[] {
  const root = new TrieNode();
  for (const w of words) {
    let node = root;
    for (const ch of w) {
      let child = node.next.get(ch);
      if (!child) {
        child = new TrieNode();
        node.next.set(ch, child);
      }
      node = child;
    }
    node.word = w;
  }

  const m = board.length, n = board[0].length;
  const res: string[] = [];
  const dfs = (r: number, c: number, parent: TrieNode): void => {
    const ch = board[r][c];
    const node = parent.next.get(ch); // '#' is never a key, so visited cells stop here
    if (!node) return;
    if (node.word !== null) {
      res.push(node.word);
      node.word = null; // report each word once
    }
    board[r][c] = '#';
    if (r > 0) dfs(r - 1, c, node);
    if (r < m - 1) dfs(r + 1, c, node);
    if (c > 0) dfs(r, c - 1, node);
    if (c < n - 1) dfs(r, c + 1, node);
    board[r][c] = ch;
    // prune: a leaf with no remaining word is useless for later searches
    if (node.next.size === 0 && node.word === null) parent.next.delete(ch);
  };

  for (let r = 0; r < m; r++) for (let c = 0; c < n; c++) dfs(r, c, root);
  return res;
}
```

Wildcard search for Add and Search Words, using the same node type:

```ts
function searchWithDots(node: TrieNode, word: string, i: number): boolean {
  if (i === word.length) return node.word !== null;
  const ch = word[i];
  if (ch === '.') {
    for (const child of node.next.values()) {
      if (searchWithDots(child, word, i + 1)) return true;
    }
    return false;
  }
  const child = node.next.get(ch);
  return child !== undefined && searchWithDots(child, word, i + 1);
}
```

## Complexity

Let L be the word length, N the number of words, S the total characters inserted.

- Insert, search, startsWith: O(L) time each.
- Space: O(S) nodes in the worst case (no shared prefixes). With 26-slot arrays that is 26 * S pointers.
- Wildcard search: O(L) without dots, up to O(26^d * L) with d dots, capped by the number of trie nodes.
- Word Search II: O(m * n * 3^L) worst case, but pruning removes finished branches, so in practice it is much faster than per-word search. Building the trie is O(S).
- Maximum XOR: O(32 * N) time and space.

## Common mistakes

- **Confusing `search` and `startsWith`.** `search` needs the end flag. `startsWith` does not.
- **Reporting duplicates in Word Search II.** The same word can be found from several starting cells. Clear `node.word` after recording, or use a Set.
- **Not restoring the board** after DFS. Every overwrite with `#` needs a restore before returning.
- **No pruning.** Without deleting exhausted leaves, boards full of the same letter (`"aaaa..."`) time out.
- **Search Suggestions System without sorting.** If you store up to 3 suggestions per node, insert words in sorted order so the first 3 seen at each node are the lexicographically smallest. Alternatively sort the products and binary search the prefix range.
- **Bitwise trie on negative numbers in JS.** `>>` keeps the sign bit. LeetCode inputs are non-negative, but say so, and use 31 bits for numbers below 2^31.

## Practice

1. **Recognition.** For each, trie or hash set: check if a word exists in a dictionary; return all products that start with what the user typed; replace each word in a sentence by its shortest dictionary root. (Hash set, trie, trie.)
2. **Explain out loud: Replace Words.** Insert all roots. For each sentence word, walk the trie and stop at the first node marked as a word end. Why does this find the shortest root in O(L)?
3. **Explain out loud: Longest Word in Dictionary.** Insert all words, then BFS or DFS only through nodes that are word ends. Explain how you break ties by lexicographic order.
4. **Edge case: Word Search II.** Words `["a", "aa"]` on a 1x1 board `[["a"]]`. Expected `["a"]`. Which line prevents reusing the cell for `"aa"`?
5. **Explain out loud: Maximum XOR of Two Numbers.** Walk through inserting `[3, 10, 5]` as bits and querying 5. Why is choosing the opposite bit greedily from the top correct?

## Interview talking points

- "I need prefix queries over many words, so a trie. Insert and lookup are O(L), independent of how many words are stored."
- "For Word Search II I build one trie from all words and DFS the board once per cell, walking the trie in lockstep. I stop as soon as the current path is not a prefix, and I delete exhausted leaves so later searches skip them."
- "I store the full word at the end node so I don't rebuild it from the path."
- Real-world link: HTTP routers use radix trees (compressed tries) for path matching. Autocomplete services usually keep top-k suggestions per trie node so each keystroke is O(prefix length).

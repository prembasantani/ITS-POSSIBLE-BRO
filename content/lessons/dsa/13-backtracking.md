---
id: dsa-backtracking
track: dsa
module: Greedy and Backtracking
order: 13
title: Backtracking
summary: Choose, explore, un-choose. One skeleton covers subsets, combinations, permutations, grids and N-Queens.
---

## Why it matters

Backtracking is how you enumerate every valid configuration: all subsets, all permutations, all ways to place queens, every path in a grid that spells a word. Interviewers like it because the code is short and the bugs are subtle. The usual ones are duplicates, missed pruning, and forgetting to undo state. A clean, reusable skeleton that you can adapt in two minutes is the goal.

It is also the base of every "brute force first" answer. When you can write the backtracking version quickly, you can then add memoization (DP) or pruning and explain the speedup.

## Core idea

Model the search as a decision tree. Each node is a partial solution (the `path`). Each edge is one choice. Leaves are complete candidates.

At each node:

1. **Check the goal.** If `path` is a full answer, record a copy.
2. **Loop over choices.** For each valid choice: apply it (push to path, mark used), recurse, then undo it (pop, unmark).
3. **Prune.** Skip choices that cannot lead to an answer (sum already too big, cell already used, column attacked).

Three variants cover most problems:

| Variant | Loop starts at | Reuse allowed? | Dedup rule |
|---|---|---|---|
| Subsets / combinations | `start` | no: recurse with `i + 1` | sort, skip `i > start && a[i] === a[i-1]` |
| Combination Sum (unbounded) | `start` | yes: recurse with `i` | sort, break when `a[i] > remain` |
| Permutations | 0 | no: `used[]` array | sort, skip if `a[i] === a[i-1] && !used[i-1]` |

Grid problems (Word Search) use the same idea with "choices" = 4 neighbours, and "mark used" = overwrite the cell temporarily.

The skeleton:

```ts
function backtrack<T>(choices: T[], isGoal: (path: T[]) => boolean): T[][] {
  const res: T[][] = [];
  const path: T[] = [];
  const dfs = (start: number) => {
    if (isGoal(path)) {
      res.push([...path]); // copy, path keeps changing
      // return here if answers are only at leaves
    }
    for (let i = start; i < choices.length; i++) {
      // if (prune(i)) continue or break;
      path.push(choices[i]); // choose
      dfs(i + 1); // explore (i for reuse, 0 + used[] for permutations)
      path.pop(); // un-choose
    }
  };
  dfs(0);
  return res;
}
```

## Worked example

**Combination Sum.** Given distinct positive `candidates` and a `target`, return all unique combinations that sum to `target`. Each number can be used any number of times.

Decisions: at each step pick a candidate at index `>= start`. Passing `i` (not `i + 1`) allows reuse. Passing `start` at all prevents `[2, 3]` and `[3, 2]` from both appearing. Sorting lets us `break` as soon as a candidate exceeds the remaining sum.

Dry run: `candidates = [2, 3, 6, 7]`, `target = 7`.

```
dfs(0, 7)
  pick 2 -> dfs(0, 5)
    pick 2 -> dfs(0, 3)
      pick 2 -> dfs(0, 1): 2 > 1, break
      pick 3 -> dfs(1, 0): record [2, 2, 3]
      6 > 3, break
    pick 3 -> dfs(1, 2): 3 > 2, break
    6 > 5, break
  pick 3 -> dfs(1, 4)
    pick 3 -> dfs(1, 1): 3 > 1, break
    6 > 4, break
  pick 6 -> dfs(2, 1): 6 > 1, break
  pick 7 -> dfs(3, 0): record [7]
```

Result: `[[2, 2, 3], [7]]`.

```ts
function combinationSum(candidates: number[], target: number): number[][] {
  const nums = [...candidates].sort((a, b) => a - b);
  const res: number[][] = [];
  const path: number[] = [];
  const dfs = (start: number, remain: number) => {
    if (remain === 0) {
      res.push([...path]);
      return;
    }
    for (let i = start; i < nums.length; i++) {
      if (nums[i] > remain) break; // sorted, so all later ones are too big
      path.push(nums[i]);
      dfs(i, remain - nums[i]); // i, not i + 1: reuse allowed
      path.pop();
    }
  };
  dfs(0, target);
  return res;
}

// Subsets II: input may contain duplicates, output must not.
function subsetsWithDup(input: number[]): number[][] {
  const nums = [...input].sort((a, b) => a - b);
  const res: number[][] = [];
  const path: number[] = [];
  const dfs = (start: number) => {
    res.push([...path]); // every node is an answer
    for (let i = start; i < nums.length; i++) {
      if (i > start && nums[i] === nums[i - 1]) continue; // same value at same depth
      path.push(nums[i]);
      dfs(i + 1);
      path.pop();
    }
  };
  dfs(0);
  return res;
}

// Permutations: order matters, so loop from 0 and track used.
function permute(nums: number[]): number[][] {
  const res: number[][] = [];
  const path: number[] = [];
  const used = new Array<boolean>(nums.length).fill(false);
  const dfs = () => {
    if (path.length === nums.length) {
      res.push([...path]);
      return;
    }
    for (let i = 0; i < nums.length; i++) {
      if (used[i]) continue;
      used[i] = true;
      path.push(nums[i]);
      dfs();
      path.pop();
      used[i] = false;
    }
  };
  dfs();
  return res;
}
```

Word Search (grid backtracking) in the same style:

```ts
function exist(board: string[][], word: string): boolean {
  const m = board.length, n = board[0].length;
  const dfs = (r: number, c: number, k: number): boolean => {
    if (k === word.length) return true;
    if (r < 0 || c < 0 || r >= m || c >= n || board[r][c] !== word[k]) return false;
    const saved = board[r][c];
    board[r][c] = '#'; // mark used on this path
    const found =
      dfs(r + 1, c, k + 1) || dfs(r - 1, c, k + 1) ||
      dfs(r, c + 1, k + 1) || dfs(r, c - 1, k + 1);
    board[r][c] = saved; // undo
    return found;
  };
  for (let r = 0; r < m; r++)
    for (let c = 0; c < n; c++) if (dfs(r, c, 0)) return true;
  return false;
}
```

## Complexity

Backtracking is exponential by nature. State the bound as (number of nodes) x (work per node):

- Subsets: 2^n subsets, O(n) to copy each, so O(n * 2^n) time.
- Permutations: n! leaves, O(n) copy, so O(n * n!).
- Combination Sum: bounded by O(n^(T/m + 1)) where T is the target and m the smallest candidate. Say "exponential in target / min candidate" and that sorting + break prunes heavily in practice.
- Word Search: O(m * n * 3^L), where L is the word length. After the first step each cell has at most 3 unvisited neighbours.
- N-Queens: O(n!) with column and diagonal sets.

Space: O(depth) for the recursion and path, plus the output size.

## Common mistakes

- **Pushing `path` instead of a copy.** `res.push(path)` stores one array that you keep mutating. Every answer ends up empty. Always `[...path]`.
- **Forgetting to undo.** Every `push` needs a `pop`, every `used[i] = true` needs `false`, every grid mark needs a restore. That includes the early-return path.
- **Wrong dedup condition.** Subsets II skips when `i > start`, not `i > 0`. With `i > 0` you also skip the first use of a value at a deeper level and lose `[1, 2, 2]`.
- **Not sorting before dedup or break.** Both tricks rely on equal values being adjacent and on values increasing.
- **Using `i + 1` vs `i` wrongly.** Combination Sum (reuse) recurses with `i`. Combination Sum II (each used once) recurses with `i + 1` and adds the duplicate skip.
- **N-Queens diagonals.** One diagonal is `r - c` (offset by `n - 1` if you use an array), the other is `r + c`.

## Practice

1. **Recognition.** "Return all", "list every", "generate all valid" plus n <= 15-20 means backtracking. Which of these are backtracking: Subsets, Word Search, Coin Change, Palindrome Partitioning? (All except Coin Change, which only asks for a count/min, so DP.)
2. **Edge case.** Subsets II with `[2, 2, 2]`. List the expected output (`[]`, `[2]`, `[2,2]`, `[2,2,2]`) and trace which branches the `i > start` check skips.
3. **Explain out loud: Palindrome Partitioning.** Choice at each step = the end index of the next palindromic piece starting at `start`. Explain how precomputing an `isPal[i][j]` table turns each check into O(1).
4. **Explain out loud: N-Queens.** One queen per row. Track `cols`, `diag1 (r - c)`, `diag2 (r + c)` as sets. Explain why you never need to check rows.
5. **Edge case: Word Search.** Board `[["a"]]`, word `"a"`. Make sure your base case order returns true.

## Interview talking points

- "This is a decision tree. At each level I choose the next element starting at `start` so each combination is generated once, in sorted order."
- "I sort so I can break early on the sum and skip duplicates at the same depth."
- "Complexity is exponential, O(n * 2^n) for subsets. That is optimal because the output itself has 2^n entries."
- "If the question only asks for a count or the best value, I would switch to DP, since backtracking recomputes overlapping subproblems."
- Mention that you mutate the grid in place for Word Search and restore it, which avoids an O(m*n) visited set per call.

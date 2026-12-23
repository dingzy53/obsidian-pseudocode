# PLAN: inline code read as an opening fence (plain-pseudocode)

> Branch: `fix/inline-code-fences` (from `main`) · Date: 2026-12-23 · Status: Implemented. All local checks and the full `test:e2e` pass (Linux).
>
> Not run on a real phone.
>
> The finished QA audit plan is preserved in git history.

## Summary

| # | Problem | Severity | Evidence |
|---|---|---|---|
| 1 | A line such as ` ```code``` ` makes the next `algo` block invisible to the plugin's tools | Low | Reproduced (`blockLink`) |
| 2 | A failed E2E run is not retried | Low: CI only | Run history |

Rendering is not affected: Obsidian itself finds the blocks it hands to the plugin.

## Findings

### 1. `findFences` accepts backticks in the info string (`src/link.ts:5`, `:20-32`)

**Exists:** yes. With such a line above an `algo` block, `blockLink` returns `null`; without the line it returns the link.

**Cause:** `FENCE` is `/^\s*(`{3,}|~{3,})(.*)$/`, which matches the inline-code line and opens a block. In CommonMark the info string of a backtick fence cannot contain a backtick, so this line is a paragraph with inline code, and Obsidian renders it that way. Tilde fences have no such rule. Native TikZ already handles this in `src/shared/scan.ts`.

**What happens next:** the scanner is inside a block that does not exist. The real ` ```algo ` line has text after its backticks, so it cannot close that block. The closing fence of the `algo` block does. The scanner is then back in step, so only the first block after the line is lost. With four or more backticks on the inline-code line, a normal closing fence is too short to close it, so every later block is lost until a fence at least that long.

**Effect:**

- **Copy link to pseudocode block** does not work in that block.
- In the editor (`blockAt` in `src/editor.ts:19-26`), smart Enter and the in-block snippets do nothing there.
- Snippets with the `n` option, which should run in note text, do not fire between the inline-code line and that closing fence.

### 2. A failed E2E run is not retried (`.github/workflows/check-new-obsidian.yml:23-39`)

**Exists:** yes, seen in run history. QMD's dispatched E2E run failed on 2026-12-03 and the next dispatch was on 2026-12-10, for a later version update. The workflow file is byte-identical in all seven plugin repos.

**Cause:** the daily job asks for the last successful run of `GITHUB_WORKFLOW_REF`, which is the check workflow itself. That run succeeds as soon as it dispatches E2E, whatever E2E then does. The next day it looks as if the new Obsidian version was already tested.

**Current state:** in the 2026-12-22 run only the macOS desktop job did not pass. GitHub cancelled it because no hosted macOS runner was available. That is not evidence of a macOS bug, but macOS is untested for that Obsidian update.

**Fix:** compare against E2E itself.

1. Fetch recent `e2e.yml` runs with `branch: 'main'`, and keep those created after `lastObsidianUpdateTime` (with the existing 15-minute margin).
2. Any run succeeded: log and stop.
3. Any run is queued or in progress: log and stop.
4. Three or more runs failed: log and stop, so a real incompatibility does not send a failure email every day forever.
5. Otherwise dispatch `e2e.yml` on `main`.

Keep `permissions: actions: write`; it already covers reading runs. Keep the timestamp validation.

**Not changed:** the `check` job in `e2e.yml` crashes with `KeyError: 'abandoned'` on such a run, inside the third-party `alls-green` action. The run is red either way, which is correct.

**Verify:** after merging, start the check by hand (it now has a `workflow_dispatch` trigger) and read its log. The workflow only runs from `main`, so it cannot be fully checked on this branch. Apply the same file to all seven repos so they stay identical.

## Fix design

Change the one definition of a fence, which both the link code and the editor use:

```ts
const FENCE = /^\s*(`{3,}(?!.*`)|~{3,})(.*)$/;
```

- The lookahead rejects a backtick run when another backtick follows on the line. Closing fences have nothing after them, so they still match.
- The capture groups keep their numbers, so `findFences` needs no other change.
- `BLOCK_TEMPLATE` and `insertAlgoBlock` do not change.

## Out of scope

- `FENCE` allows any indentation, on purpose, for blocks inside lists.
- Fences inside block quotes are not recognized. That is existing behavior.

## Order of work

1. `[x]` Change `FENCE`, with tests.
2. `[x]` CI workflow. Its decisions were tested against simulated runs; check its log after merging.

## Tests to add

- `test/link.test.ts`: `findFences` ignores ` ```code``` ` and still finds the next block; a tilde fence may contain backticks in its info string; an inline-code line inside a longer fence does not close it; `blockLink` works below such a line.
- `test/editor.test.ts`: smart Enter works in an `algo` block below such a line, and an `n` snippet fires in the text between them.

## Verification

- `[x]` `npm run lint && npm test && npm run build` and `npm run check:mobile` (lint must report nothing)
- `[x]` `npm run test:e2e:fast` and `npm run test:e2e:mobile`

## Risks

- Very low: one regular expression, already covered by tests for closed, open, nested and tilde fences.

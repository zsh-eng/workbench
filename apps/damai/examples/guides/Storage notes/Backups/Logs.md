---
title: Mutation logs
created: 2026-12-03
order: 2
---

A snapshot tells us what the accounts looked like at lunch. A log tells us what happened next.

## Start at the boundary

Say we took a [snapshot](Snapshots.md) at version 41. The next change is a transfer at version 42. Recording the resulting balances makes the change easy to replay.

```text
42   set   alice    60
42   set   ben     140
```

## Replay together

Apply both writes before exposing version 42 to a reader. If the restore process stops halfway through, it can start from the last completed version and replay the pair.

## Watch for gaps

A quiet minute and a missing log segment might both contain zero visible writes. A manifest covering the time interval lets us tell those cases apart.

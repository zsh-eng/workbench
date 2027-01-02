---
title: Storage notes
---

When a database promises to keep a write safe, what has to happen between the first keystroke and the last copy on disk?

## Backups

Start with [a consistent snapshot](Backups/Snapshots.md). Three accounts, a single transfer and a surprisingly difficult question. What time does a backup describe?

[Mutation logs](Backups/Logs.md) pick up where a snapshot leaves off. [Restore drills](Backups/Restore.md) test whether the pieces fit back together.

## On disk

Look inside a [sorted run](On%20disk/Runs.md), then follow a read through [a sparse index](On%20disk/Indexing.md).

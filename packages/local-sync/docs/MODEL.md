# One highlight, two state machines

## Local durability

[Write interception](../src/dexie/middleware.ts) stores the domain row and
its versioned outbox entry in the same IndexedDB transaction. Either both
commit or neither does. A second edit replaces the pending version.
Closing a tab loses an in-flight request, but leaves committed edits intact.
[Reconciliation](../src/dexie/storage.ts) checks the current outbox entry
inside the transaction that accepts a reply.

## Synchronisation

Track each key separately from the stream cursor. A clean key may be absent.
A deletion is a versioned row and follows the same rules as a highlight.

```text
Clean ──── local edit ────► Pending ──── another edit ────► Pending
  ▲                           │
  └──── winning version ──────┘
```

| Event                                                         | Key                                            | Pull cursor                              |
| ------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------- |
| Edit offline                                                  | Replace the pending value with the new version | Unchanged                                |
| Send, lose the reply or receive a reply for a superseded edit | Keep the current pending value                 | Unchanged                                |
| Receive the winner for the current edit                       | Store the winner and clear pending             | Unchanged                                |
| Pull a priority page                                          | Reconcile each key                             | Unchanged                                |
| Pull an unfiltered page                                       | Reconcile each key                             | Resume after each committed partial page |
| Finish a successful pass                                      | Keep any newer pending edits                   | Checkpoint the head, even zero           |

If the reader edits yellow to blue while the yellow push is in flight,
the reply for yellow must leave blue pending. A retry sends blue. A delayed
pull can only replace a pending change if its version wins. Replay of a
committed pull is safe if the browser stops before saving the cursor.

Run the [seeded tests](../test/simulation.test.ts) with
`SYNC_RUNS=128 SYNC_STEPS=80 bun run heavy bun run --cwd packages/local-sync test test/simulation.test.ts`.

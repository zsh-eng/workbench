---
title: A consistent snapshot
created: 2026-11-19
updated: 2026-12-14
order: 1
---

A backup can contain a perfectly good copy of every row and still be wrong. The trouble starts when those rows come from _different moments in time_.

## A moving target

Imagine three accounts with $100 each. Partway through a scan, Alice sends $40 to Ben. The scanner has already read Alice’s balance. By the time it reaches Ben, the transfer has gone through.[^one]

![A scan across two versions](snapshot.svg)

The backup now holds $340. Every number was real when we read it, but there was never a moment when all three numbers were true together.

## Pick a version

Give the scanner a single read version before it looks up the first account. Each lookup asks for the newest value **at or before that version**. Even if the scan takes a minute, all three reads now agree on when it happened.

| Account   |   Before |    After | Mixed scan | Snapshot |
| :-------- | -------: | -------: | ---------: | -------: |
| Alice     |     $100 |      $60 |       $100 |     $100 |
| Ben       |     $100 |     $140 |       $140 |     $100 |
| Carmen    |     $100 |     $100 |       $100 |     $100 |
| **Total** | **$300** | **$300** |   **$340** | **$300** |

## When the scan takes hours

There’s a catch. Holding on to old values forever would turn every update into a permanent storage cost. What happens when the database discards a version before the scanner finishes?

One way out is to copy ranges at different versions, then use a [mutation log](Logs.md) to bring each range forward to the same point. The log has to cover every change since the earliest range was copied.

## Checking the result

Restoring the backup gives us a way to test it. In this example we know exactly how much money should exist, so we can add up the balances. A real restore needs more than a single total. Two missing transfers could cancel each other out.

[^one]: The transfer itself is atomic. It’s the scanner, reading at two different versions, that splits it in half.

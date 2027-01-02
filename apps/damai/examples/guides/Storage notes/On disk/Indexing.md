---
title: Sparse indexes
order: 5
---

An index can be useful even if it leaves out almost every key.

## Finding a page

Suppose the first words on three successive pages are _alder_, _cherry_ and _willow_. To look up _maple_, open the second page.

| First key | Page | Possible match |
| --------- | ---: | -------------- |
| alder     |    1 | Too early      |
| cherry    |    2 | Yes            |
| willow    |    3 | Too late       |

## Choosing a size

Larger pages mean fewer index entries. Smaller pages mean less data to read on a miss.

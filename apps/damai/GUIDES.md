# Order a Damai guide

Right-click a folder in Damai and choose **Pin as guide**.

- Root pages come first, then immediate subfolders by name (e.g. 2 before 10).
  Damai reads .md and .markdown files and skips deeper folders.
- In each folder, index.md comes first. Other pages sort by numeric order,
  lowest first. Unnumbered pages come last. Ties sort by title, then path.
- The title defaults to the opening H1, then the filename. Dates are optional
  and never change the order.

Put YAML at the very top of a page. Use 10, 20, 30 to leave room for inserts.

```yaml
---
title: Snapshots
order: 20
created: 2026-12-01
updated: 2026-12-15
---
```

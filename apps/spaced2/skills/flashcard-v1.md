---
name: flashcard-creator
description: Turn notes, code or other source material into Markdown flashcards for Spaced.
---

# Write cards for Spaced

Use the supplied material and the learner's goal to decide what is worth
recalling. Default to one `flashcards.md` file. Keep the source note separate.

- Ask for one decision, fact or explanation per card. Include enough context
  to answer it when it appears alone months later.
- Give a short, checkable answer. For code, show the smallest input or snippet
  that exposes the behavior. Explain why the result follows.
- Use reverse cards when each side uniquely identifies the other. Use cloze
  cards when the surrounding sentence helps the learner place a missing term.
  Check that visible text does not give the answer away.

## Example

```md
Q: A direct-mapped cache is empty. Why can the first read of a memory block miss?
A: The cache has no valid copy yet. This is a compulsory miss.
===

@reverse
Q: LRU
A: Least recently used
===

Q: A {{c1::write-through}} cache writes to the next level on each store. A {{c2::write-back::policy}} cache can defer that write until eviction.
A: A write-back cache tracks which lines have changed with a dirty bit.
===
```

Start `Q:` and `A:` at the left margin. Both sides need content and may span
multiple lines. End each block with `===` alone on a line. Escape a literal
marker at the start of a line with a backslash, as in `\A:`.

Put `@reverse` directly above `Q:`. In a cloze question, repeat an index to
hide several parts together. Use distinct indices for separate cards. Include
the explanation in `A:`.

## Check the result

[Compile with `--strict`](../docs/FLASHCARD_IMPORT_SPEC.md#compile) and
inspect the generated questions and answers. The three blocks above produce
five cards. Check both directions of the abbreviation and both hidden terms
before delivering the file.

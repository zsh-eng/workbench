# Import flashcards into Spaced

The [authoring guide](../skills/flashcard-v1.md) shows how to write basic,
reverse and cloze cards. The compiler turns Markdown into a ZIP file. Spaced
previews the generated cards before it writes them to your collection.

## Compile

From the Workbench root, try the sample note first.

```sh
bun run --cwd apps/spaced2 spaced-compile --strict --out /tmp/spaced-sample.zip tests/fixtures/vault-basic/notes/tl2.md
```

Replace the last argument with paths or quoted globs for your notes. Relative
paths start in `apps/spaced2`. Use one vault per bundle. The compiler looks
for the nearest ancestor with an `.obsidian` directory and otherwise uses the
note's parent. It scans that directory for attachments.

Compilation stops on errors. With `--strict`, warnings also stop the build.
Check the reported file and line before retrying. Keep bundles private.
They include the vault path, note names, study material and local images.

## How a block becomes cards

The [parser](../src/lib/import/compiler-core.ts) reads each question through
its closing delimiter. It trims the ends of both sides and unescapes literal
markers. Cards from the same block share a new `noteId` for that compilation.

| Source                                                | Generated cards                                                                        |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------- |
| A question and answer                                 | One basic card.                                                                        |
| `@reverse` immediately before the question            | A forward card and a second card with the sides swapped.                               |
| `{{c1::term}}` or `{{c1::term::cue}}` in the question | One card per distinct index, in numeric order. Cloze takes precedence over `@reverse`. |

For each cloze card, the front shows `[...]` or `[hint: cue]` at every
occurrence of the active index. Other terms stay visible. The back shows
the complete question with the recalled terms in bold, followed by the
answer. The importer receives these expanded sides.

## Images and bundle contents

The [compiler](../scripts/spaced-compile.ts) accepts `![[diagram.png]]` and
`![label](images/diagram.png)`. Prefer a path relative to the note. A leading
slash in a Markdown image path starts at the vault root. The compiler also
checks the configured attachment folder and the vault root. A basename alone
can match a unique file anywhere in the vault, ignoring case. Use an explicit
path if the compiler reports an ambiguous or missing image.

External URLs stay in the text. Each local file is stored once under `assets/`.
The card's asset list maps placeholders such as `asset://img_1` to ZIP entries.

The [manifest schema](../src/lib/import/bundle.ts) defines `manifest.json`.
It records the version (`spaced-bundle-v1`), generation time, source vault,
inputs, warnings and cards. Each card has a front, back, asset list and source
file with line numbers. Optional origin metadata identifies the note type,
note ID and variant.

## Import and repeat runs

Open [Import](../src/routes/ImportRoute.tsx) at `/import`, select the ZIP and
check the preview. Choose decks or leave the cards unassigned. The default
creates every card. To avoid repeats, select the option to skip probable
duplicates.

The [duplicate check](../src/lib/import/fingerprint.ts) compares both sides
with existing cards and earlier cards in the batch. It normalizes line endings
and surrounding whitespace and ignores image targets while retaining alt text.
Two cards with different images can therefore match. Recompiling a note creates
a new note ID. Importing an edited note does not update the previous card.

The [import session](../src/lib/import/session.ts) tracks successes and
failures separately. Retry failed cards after correcting the problem. Undo
soft-deletes cards created by the last batch.

# Reader and Arctic search study

The two independent entry points use the same search worker and interaction code. Reader uses the covers and public-domain excerpts from its Design library plus additional public-domain passages. Arctic uses its existing shelf, fonts, palette and artwork with fictional authors and original sample text. The studies do not connect to accounts, sync or production data. These are searchable excerpts, not full editions.

## Run locally

From the repository root on the pinned Node version, run the following commands. The build writes into a dedicated directory.

```sh
bun install --offline --frozen-lockfile
bun run heavy bun scripts/search-study.ts .local/search-study
python3 -m http.server 49770 --bind 127.0.0.1 --directory .local/search-study
```

Open [Reader](http://127.0.0.1:49770/reader/?q=time) or [Arctic](http://127.0.0.1:49770/arctic/?q=light). In another terminal, replay the two main paths. Switch the viewport flags for the other pair.

```sh
E2E_PORT=49770 bun run heavy bun run kit clip /reader/ --steps packages/agent-kit/search-study.ts --size 390x844 --out /tmp/reader-search.mp4
E2E_PORT=49770 bun run heavy bun run kit clip /arctic/ --steps packages/agent-kit/search-study.ts --desktop --out /tmp/arctic-search.mp4
```

## Interaction

- Type words in any order, put phrases in double quotes, or use Aa for case. Words must occur together in one passage. At three or more characters, unquoted queries with no matches try substring search and label it Partial.
- Use / or Command/Control + F, arrows, Enter and Escape. Desktop previews follow selection. A short pointer pause avoids changing the preview while crossing rows. Tap a row on a phone.
- Opening a hit finds its passage and source offset in reading order. Match counts in the library include title and author. Find inside a document excludes those fields. Editing the query there turns on substring matching. Enter and Shift + Enter step in either direction.
- To try another local corpus, pass a new array of StudyDocument objects from the app entry point. Each stable passage ID maps to a text string with offsets starting at zero. The shared UI owns worker lifetime, pending input and selection. The app owns document composition and art. An integrated reader would use the selected passage ID and start/end offsets to jump to its own renderer. This study shows up to 50 groups, eight representative hits per group and 1,000 occurrences inside a document.

## Interaction references

[Readwise Reader](https://docs.readwise.io/reader/docs/faqs/searching) informed searching titles, authors and full text from one field. [Linear](https://linear.app/docs/search) informed quoted phrases and keyboard access. [Raycast Quick Look](https://www.raycast.com/changelog/windows/0-50) informed following selection in a preview. [Apple Books](https://support.apple.com/en-lamr/guide/books/ibks5f526382/mac) informed finding text within the open book.

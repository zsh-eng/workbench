# Reader and Arctic search study

The two independent entry points use the same search worker and interaction code. Reader uses the covers and public-domain excerpts from its Design library plus additional public-domain passages. Arctic uses its existing shelf, fonts, palette and artwork with fictional authors and original sample text. The studies do not connect to accounts, sync or production data. These are searchable excerpts, not full editions.

## Run locally

From the repository root on the pinned Node version, run the following commands. The build writes into a dedicated directory.

```sh
bun install --offline --frozen-lockfile
bun run heavy bun scripts/search-study.ts .local/search-study
python3 -m http.server 49770 --bind 127.0.0.1 --directory .local/search-study
```

Open [Reader](http://127.0.0.1:49770/reader/?home) or [Arctic](http://127.0.0.1:49770/arctic/?home). In another terminal, replay the two main paths. Switch the viewport flags for the other pair.

```sh
E2E_PORT=49770 bun run heavy bun run kit clip '/reader/?home' --steps packages/agent-kit/find-place.ts --size 390x844 --out /tmp/reader-scope.mp4
E2E_PORT=49770 bun run heavy bun run kit clip '/arctic/?home' --steps packages/agent-kit/find-place.ts --desktop --out /tmp/arctic-scope.mp4
E2E_PORT=49770 bun run heavy bun run kit clip /reader/ --steps packages/agent-kit/search-study.ts --size 390x844 --out /tmp/reader-search.mp4
E2E_PORT=49770 bun run heavy bun run kit clip /arctic/ --steps packages/agent-kit/search-study.ts --desktop --out /tmp/arctic-search.mp4
```

## Interaction

- Type words in any order, put phrases in double quotes, or use Aa for case. Words must occur together in one passage. Unquoted queries with no whole-word hits try substring search and label it Partial.
- On the shelf, a single typed letter keeps the last list and preview in place. Enter searches that letter explicitly. Typing another letter searches immediately. A single CJK character or an in-document query can search immediately. No search timer runs.
- Use / or Command/Control + F, arrows, Enter and Escape. Desktop previews follow selection. A short pointer pause avoids changing the preview while crossing rows. Tap a row on a phone.
- Opening a hit finds its passage and source offset in reading order. Match counts in the library include title and author. Find inside a document excludes those fields. Editing the query there turns on substring matching. In the list, Enter opens the selected passage. In the text, Enter and Shift + Enter step in either direction.
- To try another local corpus, pass a new array of StudyDocument objects from the app entry point. Each stable passage ID maps to a text string with offsets starting at zero. The shared UI owns worker lifetime, pending input and selection. The app owns document composition and art. An integrated reader would use the selected passage ID and start/end offsets to jump to its own renderer. This study shows up to 50 groups, eight representative hits per group and 1,000 occurrences inside a document.

## Interaction references

[Readwise Reader](https://docs.readwise.io/reader/docs/faqs/searching) informed searching titles, authors and full text from one field. [Linear](https://linear.app/docs/search) informed quoted phrases and keyboard access. [Raycast Quick Look](https://www.raycast.com/changelog/windows/0-50) informed following selection in a preview. [Apple Books](https://support.apple.com/en-lamr/guide/books/ibks5f526382/mac) informed finding text within the open book.

## Looking back while reading

The magnifier opens Find in the current book or article. Close returns to the scroll position captured on entry. Results use the same case toggle and stepping controls in both studies. The book adds two independent controls.

- **This chapter** uses the section containing the first visible text, or the selected library hit. A stable section ID distinguishes repeated headings.
- **Avoid spoilers** clips the worker input and the reading preview to the last visible complete line when search opened. Stepping through hits never advances this point. When entering from library results, the boundary uses sample saved progress (through the resume paragraph in Walden, before the first paragraph for unopened samples). A chapter entirely beyond that point produces zero hits. This setting only covers in-book Find. Library results search all text.

The bounds are fixed for a Find session. A production reader should take the same coordinates from its canonical page layout and saved progress. The study measures rendered sample paragraphs and never writes reading progress.

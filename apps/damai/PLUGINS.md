# Damai plugin loading

A plain Markdown folder needs the editor, file adapter, draft protection and
index. It can open, search, edit and reconcile files without loading the
managed database, Loro bindings, hosted sync, Journal or formatter.

[Plugin declarations](src/plugins.ts) name the trigger for each bundled
feature. Each caller defines a loader once at module scope, close to the
interaction that needs it. Concurrent consumers share its promise. The
browser may remember a failed import until reload. The managed vault requires
the Loro JavaScript module before accepting edits and offers a reload on
failure. WASM loads separately on first use.

| Action                      | What runs                                                                                                               |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Open a folder               | Folder provider, with native files as the source of truth                                                               |
| Open a managed vault        | IndexedDB provider and Loro bindings in parallel                                                                        |
| Select Workbench sync       | Local provider and sign-in code. A connection still requires an explicit action                                         |
| Format a note or fence      | Start the Oxfmt worker, reuse one idle worker after completion                                                          |
| Open a PDF                  | PDF viewer and rendering resources                                                                                      |
| Open a guide                | Load the article reader and folder outline on demand. Read Markdown and attachments from the current vault.             |
| Open a note with properties | Share the YAML editor between the note and inspector                                                                    |
| Render math or a diagram    | Existing on-demand KaTeX and Pele imports in the shared Markdown renderer                                               |
| Export ZIP                  | ZIP writer and pass-through entries                                                                                     |
| Open Journal                | Mount the private [Journal vault](JOURNAL.md#browse-journal-files) and keep draft writers alive when returning to Notes |

## Adding a feature

1. Add a trigger in [plugins.ts](src/plugins.ts) and a typed loader such as
   `const loadPdf = plugin("pdf", () => import("./Pdf"))`. Keep command names,
   file recognition and cheap eligibility checks outside the import. Select
   only the required exports directly at the import site for large libraries.
2. Call the loader at the interaction. Capture the intended document and
   selection before awaiting it and validate them again before applying edits.
   The caller owns workers, subscriptions, teardown, and failure UI. A
   `damai.plugin.<id>` performance measure records the first successful module
   load. It excludes work done afterwards, such as rendering a PDF.
3. Add the feature to the [production graph check](scripts/plugin-boundaries.ts)
   and exercise both idle and first-use paths. The check follows static imports
   through shared chunks from the app and folder entries. The
   [folder browser test](scripts/check-folder-browser.ts) also checks requests
   during editing, external file changes and search.

All code ships with Damai. Open **Settings → Plugins** to search, filter
and configure built-in tools. Select a row to see what loads the plugin.
Choices apply immediately to this window and persist for future windows on
this origin. Other open windows retain their settings until reloaded. The
switches control access to features and do not evict cached code or erase
data. Existing sync connections are managed under **Sync and agents**.
Required storage modules have no off switch. There is no third-party script API.
The managed web app schedules Workbox installation after
page load, using idle time when available. It caches the entire build from
the app origin so the first use of a feature can work offline. Caching alone
does not start a plugin. Native apps bundle their resources. The loopback
folder app skips service worker registration.

## Measurements

From the Workbench root, run these commands with the pinned Node version.

```sh
bun run heavy bun run build:damai
bun run heavy bun apps/damai/scripts/check-folder-browser.ts
bun run heavy bun apps/damai/scripts/bench-plugins.ts apps/damai/dist 3
```

[Before](benchmarks/plugins-before.json) and [after](benchmarks/plugins-after.json)
include asset lists, heap samples and timings from Chromium 147 on an M1 Pro.
Each action used three fresh contexts against a local server. Service workers
were blocked to isolate demand loading. Bytes count distinct uncompressed
static assets, including workers, after 500 ms idle. Heap is main-thread JS
after GC, excluding worker and WASM memory. The two builds ran at different
times alongside other jobs. Timings are indicative and show no startup speedup.

| Median                                      |    Before |     After |
| ------------------------------------------- | --------: | --------: |
| Folder static bytes                         | 5,675,141 | 1,469,954 |
| Folder heap bytes                           | 5,661,052 | 5,550,264 |
| Folder editor visible, 21 samples per build |    107 ms |    113 ms |
| Managed static bytes                        | 5,669,153 | 1,573,010 |
| Managed heap bytes                          | 6,200,036 | 6,223,562 |
| Managed editor visible, 6 samples per build |  118.5 ms |    140 ms |
| First format                                |     17 ms |     46 ms |
| First PDF                                   |    395 ms |    394 ms |
| First managed save                          |     16 ms |     15 ms |

Most of the savings come from moving 4,087,984 bytes to the first format
command. The initial HTML-referenced JS and CSS alone dropped from 1,431,559
to 1,308,288 bytes, or 447,910 to 424,323 bytes using gzip level 9 per file.
These figures exclude the subsequent offline installation. The
[browser suite](e2e/private-vault.spec.ts) checks that installation separately.

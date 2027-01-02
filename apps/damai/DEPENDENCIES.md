# Damai dependency audit

Reviewed 2 January 2027 on macOS arm64 with Bun 1.3.5 and Node 24.24.0. This covers the merged editor, frontmatter and vault changes, including the declaration cleanup in [package.json](package.json) and the shared [Bun lock](../../bun.lock).

**Release priority** — Review the optional hosted service's authentication and routing upgrades before exposing it. The web build showed no evidence of loading the affected code from the six remaining production advisories. The critical tooling advisory concerns Windows builds.

## What the application uses

| Owner                        | Resolved packages and role                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Editor                       | CodeMirror autocomplete 6.20.4, commands 6.11.1, language 6.12.4, search 6.7.2, state 6.7.6 and view 6.43.13 own editing, input, history and syntax. @lezer/markdown 1.8.3 supports links, rename and formatting. Keep state and view singletons across the app and shared packages.                                                                                                |
| Properties and previews      | yaml 2.9.1 parses the first 32,768 UTF-16 units at most in [frontmatter.ts](src/editor/frontmatter.ts). The editor walks scalar nodes without expanding aliases. KaTeX 0.19.4 and Pele 1.6.0 load on demand through Markdown Live. Both remain direct dependencies because [iOS packaging](native/prepare.py) copies standalone JS, licenses and math resources.                    |
| UI                           | React and React DOM 19.3.0, StyleX 0.19.1, lucide-react 0.546.0, Fontsource Inter 5.2.8 and EB Garamond 5.2.7 power the shell, controls and local fonts.                                                                                                                                                                                                                            |
| Data                         | loro-crdt 1.21.3 handles managed document history and merging. idb 7.1.1 wraps IndexedDB for notes, journals and folder drafts. diff 9.0.0 maps formatting edits and compares competing Markdown changes. zod 4.6.7 validates persisted records and wire formats via zod/mini. fflate 0.8.3 handles ZIP. The full .damai backup has its own [framing](src/vault/archive-format.ts). |
| Documents and offline launch | pdfjs-dist 6.5.438 supplies PDF code, workers, character maps, fonts and decoders. Workbox Window 7.4.0 registers the generated service worker for managed web vaults. Check lazy assets and update prompts during upgrades.                                                                                                                                                        |
| Companions                   | [Hub](HUB.md) uses Bun HTTP, bun:sqlite, filesystem and crypto APIs. Git is optional for local mirror commits. [Folder mode](FOLDER.md) uses bun:ffi with Darwin filesystem calls. The packaged hub retains Loro's separate Node loader and WASM. Hosted sync uses browser fetch, session cookies and Web Crypto.                                                                   |

### Shared workspace packages

- [Markdown Editor](../../packages/markdown-editor/package.json) supplies Vim, selections, syntax, tables and reconciliation. Its @replit/codemirror-vim 6.4.0 uses a [local patch](../../patches/replit-codemirror-vim-core@0.1.0.patch) to vim-core 0.1.0 for search preview. Recheck search, cancellation and repeat commands when upgrading.
- [Markdown Live](../../packages/markdown-live/package.json) adds rich blocks, math, diagrams and language grammars. Its [renderer](../../packages/markdown-live/rich/render.ts) imports Markdown Reader's [marks CSS](../../packages/markdown-reader/marks.css) and lazily calls [localTable, localBlocks and localExcerpt](../../packages/markdown-reader/local.ts). Those use [Marked 18.4.5 for tokens](../../packages/markdown-reader/document.ts) and [Markdown Words' inline tag allowlist](../../packages/markdown-words/marks.ts). This path skips the separate [Pierre Words WASM](../../packages/markdown-words/upstream/PIERRE-WORDS.md) and [HTML block parser](../../packages/markdown-words/format.ts).
- [PDF Runtime](../../packages/pdf-runtime/build.ts) serves and copies the matching PDF.js resources and licenses. [Workspace Icons](../../packages/workspace-icons/package.json) supplies shared glyphs and shortcut hints.

### What changed

Damai went from 31 runtime and 13 development declarations to 27 and 15. No undeclared external imports surfaced in the scan of tracked app source, scripts, test files and build configuration.

- Removed the unused direct DOMPurify 3.4.15 dependency. The local reader builds permitted DOM elements and inserts text. It does not use the shared raw HTML renderer. Revisit sanitization before introducing any HTML insertion path. [DOMPurify advisory](https://github.com/advisories/GHSA-hrxw-jjj6-2g2j)
- Removed the direct Markdown Reader declaration. Markdown Live owns the import. Moved @codemirror/lang-markdown 6.5.3 and @lezer/common 1.5.3 into development dependencies because Damai imports the former in a test and the latter as a type. Shared editor packages still need both at runtime.
- One shared cleanup candidate remains. Markdown Editor declares @codemirror/commands 6.11.1 and shows it in a README example. No source import surfaced there. Damai and Markdown Live use it directly.

## Registry results

Counts use distinct GitHub advisory IDs per row. Rows overlap. A match identifies an installed version within an advisory range. Exploitability also depends on which code runs and what inputs reach it.

| Installed scope                                               | Public name/version pairs | Critical | High | Moderate | Low | IDs |
| ------------------------------------------------------------- | ------------------------: | -------: | ---: | -------: | --: | --: |
| Damai production before cleanup                               |                        73 |        0 |    3 |        5 |   5 |  13 |
| Damai production after cleanup                                |                        72 |        0 |    2 |        4 |   0 |   6 |
| Damai with tooling before cleanup                             |                       591 |        1 |   40 |       24 |  11 |  76 |
| Damai with tooling after cleanup                              |                       590 |        1 |   39 |       23 |   6 |  69 |
| Optional server production without optional peer edges        |                        31 |        2 |   14 |       29 |   5 |  50 |
| Optional server production including installed optional peers |                       204 |        2 |   21 |       33 |   6 |  62 |

### Web and local runtime

All six remaining production matches come from Markdown Words → htmlparser2 10.1.0 → domutils 3.2.2. They cover [subset removal](https://github.com/advisories/GHSA-42h4-gpjh-8xhf), [feed parsing](https://github.com/advisories/GHSA-67qx-9g9r-35qr), [tree search](https://github.com/advisories/GHSA-qx47-vpjg-465w), [text extraction](https://github.com/advisories/GHSA-f3vc-4w2g-4762), [single-node lookup](https://github.com/advisories/GHSA-5pwf-qwq7-cwxj) and [node comparison](https://github.com/advisories/GHSA-pvqx-4ghw-x6gp). Linkedom tests also resolve domutils 4.0.2 via css-select.

The source walk from [main.tsx](src/main.tsx) through lazy imports, workers and workspace modules found only the four reader-related files linked above. The merged build's local preview chunk exports the three expected functions. None of 100 JavaScript files in dist, including workers, contained DOMPurify, htmlparser2, domutils, getFeed or removeSubsets markers. Minification can change names, so the import trace is the stronger evidence.

No Damai-only override is indicated. htmlparser2 10 requires domutils ^3.2.2, and 3.2.2 was the last 3.x release queried. Test [htmlparser2 12](https://registry.npmjs.org/htmlparser2/12.0.0) with [domutils 4.2.0](https://registry.npmjs.org/domutils/4.2.0) in Markdown Words, including other apps' embedded HTML fixtures. Recheck the Linkedom test tree separately.

### Build and test tools

[TypeScript](tsconfig.json) 7.0.2 uses @types/bun 1.3.9, @types/node 26.6.2 and React/React DOM types 19.3.0. The [root catalog](../../package.json) maps Vite to @voidzero-dev/vite-plus-core 8.4.5000 and pins Vite Plus 1.12.0. [Vite configuration](vite.config.ts) uses plugin-react 6.1.1, StyleX unplugin 0.19.1 and vite-plugin-pwa 1.2.0. Vitest 5.1.2 runs in Node with fake-indexeddb 6.2.5 and linkedom 0.18.13. Browser tests use @playwright/test 1.59.1. A second Playwright 1.63.0 resolves through Vitest browser peers.

1. **Windows builds**. vite-plugin-pwa → workbox-build 7.4.0 → glob → foreground-child pulls cross-spawn 7.0.6. Refresh to [7.1.2](https://registry.npmjs.org/cross-spawn/7.1.2) within the parent range and retest Windows jobs before accepting external build inputs. The [critical batch-file](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) and [two](https://github.com/advisories/GHSA-m6qr-m48x-3xhh) [related](https://github.com/advisories/GHSA-w3gc-668g-rf8f) advisories concern Windows process launching.
2. **Service worker build**. The installed PWA plugin declares Vite through 7. Evaluate [vite-plugin-pwa 2.0.0](https://registry.npmjs.org/vite-plugin-pwa/2.0.0), which declares Vite 8 support, with Workbox 7.4.1. Inspect the generated service worker, precache coverage and offline updates. Reaudit [Rollup](https://github.com/advisories/GHSA-mw96-cpmx-2vgc), [serialize-javascript](https://github.com/advisories/GHSA-5c6j-r48x-rmvq), Babel, browserslist, ajv, fast-uri, lodash and glob matching packages. The optional assets generator pulls [sharp 0.33.5](https://github.com/advisories/GHSA-wq5f-xc86-pv6w) and defu.
3. **Test and optional peers**. Refresh [Happy DOM](https://github.com/advisories/GHSA-834v-8h66-3h79), [ws](https://github.com/advisories/GHSA-25qv-j4h4-x525), css-what, esbuild, semver and terser through their parents. The installed optional babel-plugin-react-compiler 19.1.0-rc.3 falls outside plugin-react's ^1.0.0 range. Damai does not enable this compiler.

## Optional hosted server

The [shared Worker](../sync-server/package.json) is a separate deployment. [Damai routes](../sync-server/src/damai.ts) use Cloudflare Durable Objects and the shared Hono server. [Authentication](../sync-server/src/auth.ts) uses Better Auth, the Drizzle adapter and D1. [Browser checks](scripts/hosted-smoke.ts) invoke the server's Wrangler 4.177.0. The server totals include shared application code beyond Damai. Following optional peers also reaches packages such as Vitest through Better Auth.

Before public use, prioritize these changes in the server workspace and run its login, origin, session, account isolation and sync tests across all clients.

- **Better Auth 1.6.9** has 13 matches. The two critical advisories cover [OIDC/MCP](https://github.com/advisories/GHSA-pw9m-5jxm-xr6h) and [Magic Link](https://github.com/advisories/GHSA-965c-763c-88jm). The reviewed configuration enables neither plugin. It does support Google and GitHub login when configured. Review [OAuth linking](https://github.com/advisories/GHSA-g38m-r43w-p2q7) and existing accounts even though password signup is disabled outside local development. Evaluate [1.7.32](https://registry.npmjs.org/better-auth/1.7.32) with its adapter and migration requirements.
- **Hono 4.12.15** has 32 matches. [Origin checks](../sync-server/src/index.ts) explicitly set an allowlist and allowed headers, reducing exposure to the [wildcard CORS](https://github.com/advisories/GHSA-88fw-hqm2-52qc) and [header parsing](https://github.com/advisories/GHSA-8j4g-w8fx-2239) issues. Recheck [wildcard middleware routing](https://github.com/advisories/GHSA-h7mg-cq63-vhpq) and [body limits](https://github.com/advisories/GHSA-9vqf-7f2p-gf9v) with [4.13.28](https://registry.npmjs.org/hono/4.13.28).
- Review [ua-parser-js](https://github.com/advisories/GHSA-xmcr-vgrj-vxj8) 2.0.9 → 2.0.11 and Better Auth's transitive [defu](https://github.com/advisories/GHSA-737v-mqg7-c878) 6.1.4 → 6.1.7, [Kysely](https://github.com/advisories/GHSA-pv5w-4p9q-p3v2) 0.28.16 → 0.28.21 and [Zod](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) 4.6.5 → 4.6.7. Damai already pins Zod 4.6.7.

These are candidate releases checked against the reported ranges. No compatibility or migration tests were performed for new versions.

## Native and bundled components

| Component                  | Source and upgrade checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mac and Android            | [Native packaging](native/README.md) uses Python 3 and Bun. Mac uses WebKit and a loopback server. Android uses system WebView, Java 11, SDK 36, Build Tools 36.0.0, minimum API 30 and librsvg for icons. Its [build script](native/android/build.sh) uses SDK tools directly. Recheck offline launch and bridge routing on devices.                                                                                                                                                           |
| Apple                      | Xcode 26+, macOS 14 and iOS 17 deployment targets. iOS uses UIKit, TextKit, SQLite, CryptoKit, PDFKit, JavaScriptCore and system media frameworks. [SwiftPM](native/apple/Damai.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved) pins loro-swift 1.19.1 at aad027ed8562. Exercise snapshot compatibility with JavaScript Loro 1.21.3 in both directions. Check the private KaTeX rendering API and font metrics in [MathLayout.js](native/apple/MathLayout.js) on upgrades. |
| Optional iOS transcription | [TinyASR](native/tinyasr/README.md) pins source c2e03f26442a and model hashes in [source.lock.json](native/tinyasr/source.lock.json). Rust 1.85.1, no external Cargo crates. Keep model and runtime notices with the approximately 40 MB model.                                                                                                                                                                                                                                                 |
| Web formatting             | The [Oxfmt worker](oxfmt/README.md) uses a checked-in WASM binary built from Oxfmt 0.85.0 at 986827e17eb0 with Rust 1.101.0. The [Cargo lock](oxfmt/Cargo.lock) lists 79 packages including the bridge. Rebuild with its allocator patch, run formatting parity tests and regenerate the [notices](public/oxfmt-LICENSE.txt) together.                                                                                                                                                          |
| Artwork and fonts          | [Material Symbols paths](src/design/material/paths.ts) pin upstream commit 10ecc1479061. Preserve [Material](public/material-symbols-LICENSE.txt), [Inter](public/inter-LICENSE.txt), [EB Garamond](public/eb-garamond-LICENSE.txt) and packaged PDF.js licenses.                                                                                                                                                                                                                               |

## Measurement and limits

The merged web artifact with entry index-CyineR8Q.js had these sizes in bytes. Gzip used Python's level 9 on each file. Initial files are the script, module preloads and stylesheet referenced by index.html. Service worker precaching can separately download lazy resources.

| Artifact                       | Built bytes |      Gzip |
| ------------------------------ | ----------: | --------: |
| Initial JS and CSS, 11 files   |   1,431,559 |   447,910 |
| Local preview including Marked |      75,865 |    24,677 |
| KaTeX JS                       |     261,386 |    76,074 |
| PDF worker                     |   1,232,241 |   379,861 |
| Loro WASM                      |   2,496,066 | 1,035,481 |
| Oxfmt WASM                     |   4,022,111 | 1,277,822 |

To repeat the scoped audit, start from the pinned Bun install and the app manifest. Traverse dependencies, installed optional dependencies and resolved peers by real path. Include only the starting app's devDependencies for the tooling pass. Resolve workspace links locally and normalize aliases to their public package identities. Check each registry name and version against a public integrity-bearing entry in bun.lock, exclude private packages, and send only the deduplicated name-to-versions map to the [npm bulk advisory endpoint](https://docs.npmjs.com/cli/v11/commands/npm-audit/#bulk-advisory-endpoint). Match returned ranges to installed versions and deduplicate by advisory URL. Compare the results to source imports and current build artifacts.

The production graph after cleanup spanned 71 public names and 159,243,767 bytes of package files. With tools it spanned 535 names and 498,665,075 bytes. Removing DOMPurify saved 1,819,949 bytes in this logical inventory. Sizes count each public name/version once, excluding nested node_modules, links and workspace sources. The Bun cache can share these files with other apps.

A separate [OSV batch query](https://google.github.io/osv.dev/api/post-v1-querybatch/) returned no matches for the 56 crates.io name and version pairs with checksums in the Oxfmt lockfile, the pinned loro-swift commit and the upstream Oxfmt commit. The other 23 entries in the lockfile have no registry source. Commit lookups depend on upstream coverage and cannot establish whether a binary contains a vulnerable component.

The npm scan excludes uninstalled platform variants and other workspaces' dev tools. Neither query audited browser or OS components, the compiled Swift or WASM binaries, model files or local patches. Check those separately at release time. Advisory counts can change without a lockfile change. Static reachability checks do not certify safety.

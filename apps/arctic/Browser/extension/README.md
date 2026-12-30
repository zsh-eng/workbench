# Arctic on the page

This unpacked Chrome extension saves the article already loaded in your tab. You can highlight it on the publisher’s page or switch to Arctic view in place. The extension and the local Arctic web app sync through a real local API with separate IndexedDB stores.

**Upgrading the earlier prototype** — Its device-only `arctic:extension-local` database stays separate, with no automatic import or upload. Removing the extension deletes its local profiles, including unsynced changes.

## Disposable preview

After building packages and the default extension, run
`bun run heavy node apps/arctic/Browser/extension/try.mjs` from the root.
It starts a temporary local API and a fresh Chromium profile, signs in with
a test account and opens a Guardian article. Use the toolbar action or
⌘⇧Y to save. Select a passage, highlight it, then search in the first tab.
Closing Chromium discards the temporary profile and account. Pass
`--smoke` to check the connection without opening a browser window.

## Try it locally

From the Workbench root with the pinned Node version and Bun dependencies installed, run

```sh
bun run heavy bun run build:packages
bun run heavy bun run --cwd apps/arctic/Browser build:extension
node apps/arctic/Browser/extension/local.mjs
```

The last command starts the local web app on 49172, API on 49176 and inspector on 49175. It computes the unpacked ID from this folder on macOS and Linux and passes the exact Chrome origin as `ARCTIC_EXTENSION_ORIGIN`. Check the displayed ID against Chrome’s Extensions page. Keep this opt-in binding separate from `APP_ORIGINS`. This default build connects to localhost only.

To isolate worktrees, set `SHARED_APP_PORT`, `SHARED_API_PORT` and `SHARED_INSPECTOR_PORT` before both the build and local commands. Use a separate browser profile for each stack because localhost cookies are shared across ports.

In Chrome 116 or newer, open `chrome://extensions`, enable Developer mode, choose **Load unpacked** and select `apps/arctic/Browser/dist-extension`. Pin Arctic.

1. Open [local Arctic](http://localhost:49172/shelf) and sign in with a synthetic local account. Click Arctic in the Chrome toolbar. Wait for **Connected to Arctic**. Starting on a publisher instead offers **Connect to Arctic** and opens the shelf. If asked to sign in, do so there and click the toolbar icon. Return to the article and click Arctic to save.
2. Visit [Go Slices](https://go.dev/blog/slices-intro) or another public article. Click Arctic to save, or press ⌘⇧Y on Mac, Ctrl+Shift+Y elsewhere. Chrome may already have assigned the shortcut to another extension. The extension icon gains a check when the copy is stored. A new save offers **Undo**. Opening an existing save never offers to undo it. A failed save shows an exclamation point. Press again on the saved page to open Arctic view. For one-step reading, assign **Save and open Arctic view** a shortcut at `chrome://extensions/shortcuts`.
3. Select text and choose an ink colour or press H. Click a highlight to change its colour or remove it. Write notes in Arctic view, where the publisher cannot listen to typing in the editor.
4. Click the small horizon mark in the page’s upper right. **Highlights** lists your passages and jumps to the one you choose. **Arctic view** opens the clean copy in place. Choose **Original** or press Escape to return with the site’s scroll position intact.
5. Finish at the bottom of Arctic view or open **Article actions** at any point to favourite, queue, archive or mark a reading outcome. The horizon mark on the original page also offers Archive, Didn’t finish and Mark as finished. Undo restores the previous decision and queue position. A decision leaves the article open.
6. Choose **Remove from library** at the bottom of either menu to remove the article, its tags and saved copy. The publisher page stays open with **Undo**. Highlights and reading history are stored separately.
7. On a fresh page load, activate Arctic again to resume. Removing the unpacked extension removes its local data.

## How it works

After a toolbar action, temporary active-tab access lets the isolated content script send a detached copy of the loaded DOM to the extension’s offscreen document. It removes input fields, editable subtrees and textbox widgets first. It strips button values but leaves inline definitions for Defuddle. Use only public articles. Publishers can mirror draft text into ordinary prose that Arctic cannot distinguish from the article. Defuddle and Arctic’s sanitizer make the copy without fetching the publisher page again. Only the cleaned HTML and the usual Arctic records sync. PassageLayer and the shared pen live inside a closed shadow root. The reading clock runs on saved text only.

The local build requests the localhost host permission. Its content script runs only on the exact local Arctic site, and its extension CSP limits connections to the local API. The API uses the existing HttpOnly session cookie. No cookie or bearer token goes to the publisher. The server’s optional extension origin can check the Arctic account and use the four Arctic sync namespaces and scoped HTML files. It has no grant for Better Auth callbacks, previews, Reader or Spaced.

The offscreen document owns one shared Arctic `Session` at a time. It validates the active account on opening, returning and waking. Each account has its own outbox and file cache. The toolbar check means the copy is stored locally. Pending records sync in the background. The file uploads before its content record, even following an offline save and browser restart. The shared client checks the owner and the server verifies the namespace and epoch. Only the client device label says **Chrome extension**.

Signing out through Arctic web closes active overlays and revokes their connection. An expired session also locks on a refused sync or an account check. Recovery requires connecting again. A confirmed account can keep working offline, and its queued edits remain scoped to that account even when another user connects.

The button and action icon use the same horizon as the reading shelf. The bundled Geist and Paper Mono fonts are installed under extension-specific names. The menu uses the shelf’s two-tone drawings, menu styles and shared highlight list.

Only the empty Reader frame shell is web-accessible. Opening the saved text requires a one-use grant bound to the same tab. The Reader uses the extension origin and leaves the site’s text alone. If the frame fails to open, Arctic attempts a separate extension tab. After a reload that grant expires. Reopen the view from the publisher.

Publisher tabs share a reading position. The first valid checkpoint at a given millisecond wins. A strictly newer checkpoint can move the reader forward or backward. Arctic uses the captured time, including the existing five-minute allowance for clock drift, so delayed messages never acquire a later timestamp on arrival. A new scroll in a tab or Arctic view that has seen a slightly fast clock advances past that observed timestamp.

The key keeps document query fields intact and removes five common UTM fields and fragments. Moved URLs and hash-routed sites need a separate identity policy. A selection has to map into the extracted text and back to the same source offset. The matcher ignores whitespace and soft hyphens and scores neighbours for repeated text. When Arctic cannot match a selection uniquely, the toolbar offers Copy and leaves the native selection intact. Pressing H checks the live selection again. No unmatched passage is added. Reading positions outside the saved text retain progress without syncing the publisher paragraph. If an existing passage no longer matches the publisher, it stays in the saved copy.

This prototype targets ordinary public articles in the main document with window scrolling. It does not fetch embedded media in the saved view. Closed shadow DOM articles, frames, dynamic replacement of prose, subscriber pages and short previews can fail extraction or matching. Changes from other tabs refresh on focus.

## Release build

Run `bun run heavy bun run --cwd apps/arctic/Browser build:extension --release`
to generate `dist-extension-release`. It requests persistent access only to
`arctic.zsheng.app` and `api.zsheng.app`. The release manifest's public
key pins its Chrome ID to `bfhofogkolapehilkaleklhlgbfnmejg`. The production API allows
that exact origin only for Arctic data routes. Development builds omit the
key and use a local, path-specific ID. Never add the extension to the list of
web login origins.

For a personal install, copy the contents of `dist-extension-release` into
a permanent folder. In Chrome, open `chrome://extensions`, enable Developer
mode and choose **Load unpacked**. Select the folder containing
`manifest.json`. On [Arctic](https://arctic.zsheng.app/shelf), sign in if
needed, then click Arctic in the toolbar to connect. For updates, replace
the files in that folder and click **Reload** on the extension. Uninstalling
clears the local profile, including pending changes.

This ID is for the unpacked build. Before distributing through a store,
verify the store-assigned ID and update the public key and API allowlist
together.

## Verify

Stop the manual local stack first. Run the following from the root after building.

```sh
bun test apps/arctic/Browser/extension/match.test.ts
bun run heavy bun run test:sync-server
bun run heavy node apps/arctic/Browser/extension/sync.mjs
```

The browser test starts a disposable local stack and Chromium profile. It grants access to the synthetic news site only in a temporary extension copy. It verifies the loaded DOM, mark and file in web Study, checks one save across retries, restarts with an offline outbox, signs out with an open Reader, switches accounts and fills in a missing copy for an archived link. The server tests also reject stale scopes and unapproved origins and routes.

For a shorter video of the connected workflow, set `ARCTIC_CAPTURE` to an output directory for the last command. The optional `bun run heavy node apps/arctic/Browser/extension/live.mjs` uses the same isolated local API and reads the public Go Slices article instead of the local article.

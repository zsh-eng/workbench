# Read and edit Markdown

Press `⌘⇧K` to find a file, or use `⌘K` → **Open note** for a vault.
The rendered page is the editor. Start typing in place with Vim's `i`,
press Escape to return to Normal mode and use `⌘F` to find text.
On a touchscreen, tap to edit directly. Choose **Comments** on a vault
note to leave inline feedback and **Edit note** to return.

Med saves after a short pause. Use `⌘S` or `:w` to save now and `:wq` to
save and close. If another writer changed the file, Med stops saving.
Copy your draft before discarding it. Compare your copy with the latest
file and reapply the changes you need. A draft stays in the current tab
when browser storage is available. Commits, dropped previews, truncated
files and files over 1 MiB are read-only.

## Live blocks

- Toggle a task by clicking its checkbox. Move the cursor into a block
  or choose **Edit Markdown** to edit the underlying syntax in place.
- Use a relative image path such as `![Map](maps/coast.png)`. In a vault
  you can also use `![[coast.png]]`. External resources stay unloaded.
- Use a complete `<details>` block with a `<summary>` on its own or
  following line. Add `open` to expand it initially. The body displays
  Markdown without executing HTML. Keep images and diagrams outside
  disclosures for interactive previews.
- Fenced code shows its language and a copy action. Pipe tables, math
  and links share Damai's live formatting.

## Copy

- In a thread, note, or file, a Mermaid diagram becomes interactive when
  its fence is complete. Touchscreens show the controls without hovering.
  If the diagram cannot render, **Copy source** keeps the original text
  available. A blocked clipboard leaves the diagram open.
- **Copy**, **Turn**, and **Full screen** sit at a diagram's corner while the
  pointer or the focus is on it. **Full screen** shows the diagram over the
  page in a lightbox with zoom and drag. Escape closes a menu first, then
  the lightbox and returns focus to the diagram's button.
- **Turn** draws a diagram top to bottom when it runs left to right, and back.
  A diagram runs the way its source says (`flowchart LR` or `TD`), except that
  a left-to-right one that a pane narrower than 640 pixels cannot fit runs
  downward; Turn shows it the other way from how it shows now, and it stays
  so at any width, in Full screen too, until you turn it back or reload Med.
  Flowcharts, state, class, entity and requirement diagrams, and Git graphs
  turn; a diagram with no direction, such as a sequence or a pie, has no
  Turn. Its copies are of the diagram as it shows.
- Right-click a diagram, or open its **Copy** menu, for **Copy as image**: a
  PNG at twice its size, on its background. **Copy as SVG** keeps its colors
  and fonts, so it draws the same elsewhere; **Copy text** copies its Mermaid
  code. In the **Copy** menu, `I`, `S`, or `T` chooses one. Full screen has
  the same menu in its header and on right-click.
- The tables and diagrams in an agent's replies, the Guide, Notes, and a pull
  request's description copy the same way.
- Text keeps the browser's own right-click menu.

Try [the reading queue design note](../examples/reading-queue.md).

## Charts

A `chart` fence draws a chart in Med's colors: a line chart over time, or a
bar a row. Its first lines are keys, `key: value`; its data comes from one of
four places.

- `grafana:` a Grafana panel's link, as Grafana's **View** gives it. Med's
  server reads the panel with the token in [Settings → Grafana](settings.md#grafana),
  once the chart nears the view; the chart shows a waiting line until then.
  Med runs the panel's queries with the link's variables, or the dashboard's
  own, and takes the panel's unit, log axis, threshold line, and the
  dashboard's annotations as marks. It does not apply the panel's
  transformations, and says so under the chart. A Grafana link that a
  [chart source](settings.md#chart-sources) covers reads through the source.
- `link:` a link whose data a [chart source](settings.md#chart-sources) in
  the settings file prints: a command of yours that reads it, such as a
  Grafana behind a sign-in or a metrics service. The command reads the
  link's range itself, and any other key in the chart, such as `panel: 4`,
  reaches it as it is written.
- `file:` a CSV or JSON file in the checkout, such as one a script wrote. In
  a reply the path starts where the agent worked; in a Markdown file, at the
  file's folder.
- CSV rows after the keys and a blank line. A first column of times (dates,
  date-times, or seconds or milliseconds since 1970) draws a line for each
  other column; a label and a number in each row draw bars.

```chart
grafana: https://grafana.example.com/d/abc/checkout?viewPanel=4&from=now-3h&to=now
title: p99 went past 2 s after the deploy, and recovered after the rollback
mark: 10:42 Deploy v412
threshold: 500 SLO
```

Other keys: `title` (the finding, in a sentence) and `subtitle`; `unit`
(`ms`, `s`, `%`, `B`, or a word such as `req/s`); `scale: log`; `type: bars`
or `line`; `mark:` a time, as `10:42` or `2026-11-16 10:42`, and a label,
once for each mark; `threshold:` a value and a label; `highlight:` the bar
the chart is about. A Grafana link's range relative to now, such as
`now-3h`, counts from when the reply was written, so the chart keeps showing
what the agent looked at; `live: yes` keeps it moving, and reads Grafana
again each minute while it shows. `from:` and `to:` replace the link's range,
and any other key sets a variable of the panel's dashboard, over the link's
`var-` value: `env: staging`.

Med keeps what it read from Grafana or a source, so a chart draws the same
each time.
At rest a chart shows its data and where it came from. Hover it to read each
line at a time; the time sits on the axis. Drag across to zoom, and
double-click or **Reset zoom** to zoom out. The key picks lines: click a
name to show only that line, click more names to add theirs, and click a
picked name to drop it; with none picked, every line shows again.
While the pointer or the focus is on the chart, two buttons show at its
corner, as on a diagram. **Full screen** shows the chart over the page.
**Chart options** (`⋯`) holds the rest: **Log scale**, **Refresh**, **Open
in Grafana**, and **Copy as image** (with its title, key, and source), **as
CSV**, or the **link**. The menu also says when Med read the data.

## Images and videos

Image diffs show **Before** and **After** in compact cards that load near the
visible area. Click a card's header to fold it, or its filename to open the
viewer. The viewer fits images to the pane; **1:1** shows actual size. The
browser decodes the images: SVG, PNG, JPEG, WebP, AVIF, GIF, APNG, BMP, and
ICO, and TIFF, HEIC/HEIF, and JPEG XL where the browser supports them.

Videos use the browser's controls. MP4/M4V, WebM, MOV, OGV, and MKV play when
the browser has the codec; Med does not transcode. Images are limited to 32
MiB and videos to 4 GiB. Saved reviews keep image bytes within each target's 24
MiB capture budget, and do not capture videos.

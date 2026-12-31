import { readFrame } from "./imageFrames";
import { newAsset, newNote, sha } from "./records";
import type { Vault } from "./store";

// This small fictional collection is a separate workspace. No sample file
// should ever be interleaved with an imported folder or an existing hub.
export function soundings() {
  // A field sketch of two coves, drawn from nested bathymetric contours.
  const lines: string[] = [];
  for (let line = 0; line < 68; line++) {
    const t = line / 67;
    let path = "";
    for (let x = -20; x <= 1260; x += 4) {
      const v = x / 1240;
      const hump = (center: number, width: number) => Math.exp(-Math.pow((v - center) / width, 2));
      const y =
        196 +
        263 * t -
        116 * hump(0.83 + t * 0.27, 0.18) -
        75 * hump(0.15 + t * 0.13, 0.21) +
        46 * hump(0.47 + t * 0.15, 0.2) +
        11 * Math.sin(v * 16 + t * 3) +
        4 * Math.sin(v * 43 + t * 8) +
        1.8 * Math.sin(v * 81 - t * 4) +
        28 * t * Math.sin(v * 13 + 5 * t);
      path += (x === -20 ? "M" : "L") + x + " " + Math.round(y * 10) / 10;
    }
    lines.push(
      '<path d="' +
        path +
        '" fill="none" stroke="#385850" stroke-width="1.5" opacity="' +
        (0.65 + 0.32 * t) +
        '"/>',
    );
  }
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1240 396" width="1240" height="396">' +
    '<rect width="1240" height="396" fill="#efece1"/><circle cx="749" cy="105" r="44" fill="#ea582e"/>' +
    '<g fill="#40514b" font-family="Menlo,monospace" font-size="12" letter-spacing="1.45"><text x="36" y="39">05°32′ N     073°09′ E</text><text x="1123" y="39">06.12 AM</text></g>' +
    lines.join("") +
    "</svg>"
  );
}
export const examples = [
  [
    "Coast/The shape of silence.md",
    String.raw`# The shape of silence

The first thing I heard on the island was the refrigerator. Then the fan. It took most of the morning to notice what was happening outside.

![[Soundings.svg]]

## Listening at low tide

At six, the reef was still under water. By half past seven it had become a small city, every crevice occupied by something busy. I set the recorder down beside a pool and walked away.

The recording starts with three minutes of footsteps. If you listen past them, there’s a faint clicking sound. It travels from one side of the pool to the other, as if someone were slowly unzipping the sea.

> A quiet place is somewhere you can hear a small sound travel.

I left the original take in [[Field recordings]]. The clicks are easier to hear at half speed, especially in the stretch just before the first boat leaves.

## On the next visit

- [x] Mark the waterline on the sketch
- [ ] Bring a second microphone
- [ ] Compare the north cove with [[Notes from the jetty|the old jetty]] at dusk
`,
  ],
  [
    "Coast/Field recordings.md",
    String.raw`# Field recordings

The hydrophone picks up the engine a full minute before we can see the boat.

| Take | Location | Length | Condition |
| :--- | :--- | ---: | :--- |
| 01 | North cove | 08:40 | Still |
| 02 | Old jetty | 04:12 | Crosswind |
| 03 | Tidal pool | 12:05 | Falling tide |

## Listening notes

- **North cove** — A single, close knock. Two more, further out.
- **Old jetty** — The boards amplify the sound of every footstep.
- **Tidal pool** — Start at 03:14. The clicks move west to east.

> [!note] Equipment
> Try the long cable next time. Keep the recorder in the shade.

The listening log belongs with [[The shape of silence]].

## Signal path

~~~mermaid
flowchart LR
  A[Hydrophone] --> B[Preamp]
  B --> C[Recorder]
  C --> D[Headphones]
~~~

For two microphones a distance $d$ apart, the delay is $\Delta t = d \cos(\theta) / c$. The speed of sound in seawater is roughly $1{,}500 \, \mathrm{m/s}$.
`,
  ],
  [
    "Coast/Notes from the jetty.md",
    `# Notes from the jetty

A broken handrail near the end, a coil of heavy rope, and a patch of boards that never quite dries.

I went back at dusk. From out here I can see all three places on the [[Field recordings|recording map]].

## Things to draw

- The line of rust beneath the hinges
- The places where the paint has worn through
- The shadow of the steps on the sand
`,
  ],
  [
    "Coast/Weather log.md",
    `# Weather log

| Day | Wind | Visibility |
|---|---|---:|
| Monday | North | 12 km |
| Tuesday | West | 4 km |
| Wednesday | Still | 17 km |

Tuesday's fog is audible in [[Field recordings]]. #weather
`,
  ],
  [
    "Ideas/Listening walks.md",
    `# Listening walks

What would a map look like if it only showed the sounds you could hear from here?

## A small exercise

Go outside without headphones. Walk for five minutes, stop, and name the most distant sound you can hear. Walk towards it.

- [[The shape of silence]]
- [[Notes from the jetty]]
`,
  ],
  [
    "Ideas/A pocket atlas.md",
    `# A pocket atlas

One spread per place. An illustration on the left, a field note on the right.

- [ ] Find a paper that takes ink on both sides
- [ ] Choose three short passages
- [x] Make a test print of [[Soundings.svg|the soundings]]
`,
  ],
  [
    "Journal/First light.md",
    `# First light

An osprey crossed the bay this morning. For a moment its shadow and the bird were the same size.

[[The shape of silence#Listening at low tide|Back to the reef]]
`,
  ],
  [
    "Reading/An index of small sounds.md",
    `# An index of small sounds

1. A halyard tapping a mast
2. A thumb on the edge of a page
3. Rain inside a rolled-up sail

See [[Listening walks]].
`,
  ],
  [
    "Using Damai.md",
    `# Using Damai

This is a sample vault. You can edit any page here. Open the vault menu at the top of the sidebar and choose **New vault** for a blank space of your own.

## Moving around

- Open **Quick open** to go straight to a note. Hold Command or Ctrl and press Enter to open a result beside the current page.
- Drag a tab onto the edge of another pane to split it. Double-click the divider to balance the panes.
- Open **Commands** to find an action or see its keyboard shortcut.

## Writing

Try a *little emphasis*, a list, or a link to [[Field recordings]]. Click into a formatted passage to edit the Markdown. Hold Alt while clicking a link to reveal its source.

Turn on Vim in Settings. In normal mode, press Space then the vertical bar to split right, or Space then minus to split down.

## Following links

Try a [guide to Markdown](https://commonmark.org/help/), or tap a web address you paste into a note.

## Bringing your notes

Choose **Import folder** to copy a vault, including local attachments. Damai leaves the original folder alone. Hidden folders and plugins stay out. Use **Export vault** for a ZIP of your current files.
`,
  ],
] as const;
export const sampleInterval = 10_000;
export async function seedSample(vault: Vault) {
  const now = Date.now(),
    notes = examples.map(([path, text], i) =>
      newNote(path, text, vault.actor, now - i * sampleInterval),
    );
  const blob = new Blob([soundings()], { type: "image/svg+xml" }),
    digest = await sha(await blob.arrayBuffer());
  const asset = newAsset(
    "Media/Soundings.svg",
    { type: blob.type, digest, size: blob.size },
    vault.actor,
    now - 200_000,
  );
  await vault.commit([...notes, asset], { files: new Map([[digest, blob]]) });
  vault.images.remember(digest, blob);
  return notes;
}

// Older previews predate the optional image geometry on IndexedDB rows.
// Warm just the illustration on the first page of the sample workspace.
export async function prepareSample(vault: Vault) {
  const image = vault.byPath("Media/Soundings.svg");
  if (!image?.asset || image.asset.size > 512 * 1024 || vault.images.recent(image.asset.digest))
    return;
  try {
    const blob = await vault.object(image.asset.digest);
    if (!blob || blob.size !== image.asset.size) return;
    vault.images.remember(image.asset.digest, blob);
    if (!vault.images.size(image.id)) vault.images.track(image, await readFrame(image.path, blob));
  } catch {
    // Asset errors are presented by the embed, never during startup.
  }
}

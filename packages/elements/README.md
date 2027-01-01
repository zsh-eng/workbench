# @workbench/elements

Headless parts for Elements pages and demos. See
[Elements pages and demos](../../docs/ELEMENTS.md) for the page shape and the
demo contract.

- `@workbench/elements`: `createDemoPlayer`, `driveAnimations`,
  `handleDemoKey`, `demoOptionsFromUrl`. No framework.
- `@workbench/elements/react`: `useDemoPlayer` with prop getters for the
  stage, Play, Replay or Reset, and the scrubber; `useActiveSection`.
- `@workbench/elements/frames`: `DEVICES`, `FrameMessage`, `FrameTimeMessage`,
  `FrameReadyMessage`, `isFrameReady`, `useDeviceRowScale`, `useNearView`,
  `useFrameSelection`, `useFrameTime`.
- `@workbench/elements/lightbox` exports `Lightbox` and `useImageLightbox`.
  Mount `<Lightbox src={url} alt={description} onClose={close} />` while open.
  The app owns the original URL and any object URL cleanup. Pass `gallery`
  for a sequence with a zero-based `index`, `count`, `onStep`, and the
  `previous` and `next` URLs. Pass `null` for a missing or pending image.
  Set `loop` for a circular gallery. Pass `origin` or `resolveOrigin` to
  morph back to a thumbnail on close. By default the dialog takes focus
  quietly, Tab highlights Close, and dismissal returns focus to the source
  image when possible. A custom viewer passed to
  `useImageLightbox` can resolve its gallery from the selected element.
  For images in reading surfaces, spread the hook's `events` on the container
  and render its `viewer` beside it. Give each eligible image `data-lightbox`,
  a button role, keyboard focus and an accessible name. Leave links alone.
- `@workbench/elements/toast`: `Toast` and `UndoCountdown`, a toast that
  offers Undo with a ring and a number counting down, after Telegram's undo
  bar. Import `@workbench/elements/toast.css` once and colour it with its
  `--wb-toast-*` properties; the app places it and moves it in and out. Arctic
  for the web and Reader use it.
- `@workbench/elements/spring`: `SPRINGS`, the springs the apps share
  (UIKit's sheet, Telegram's, a release, a pop, a morph), and
  `springDisplacement`, `settleTime`, `springCurve` (a CSS `linear()`
  easing) and `springTransition` (for `motion`).
- `@workbench/elements/detent-sheet` supports `presentation="tray"` for a
  short task over the current screen. Keep one tray mounted, use its title
  row and let the content set the height. It stays at the bottom even on a
  tablet. Supply `onBack` for a child step to change Close into Back.
  With no snap points the existing sheet spring follows changes in height.
- `@workbench/elements/sheet-motion`: `springSheetScroller`, which moves a
  React Aria `Sheet` on a spring instead of a smooth scroll, `springSheetTo`
  (one move on another spring, as the keyboard's), `holdRestOnResize`
  (a resting sheet keeps its detent when the window turns), and
  `sheetSnaps` and `snapPosition`, where a sheet can rest.
- `@workbench/elements/sheet-fit`: `fitSheetHeight`, which keeps a sheet's
  height in step with its content without chasing the content's own
  animations, and `trackSheetShape`, which tells `sheet.css` where the sheet
  floats and where it meets the screen's edges. Import
  `@workbench/elements/sheet.css` once and colour the surface with its
  `--wb-sheet-*` properties.
- `@workbench/elements/sheet-body`: `useSheetBody`, the behaviour of a React
  Aria sheet's body (its spring and shape, the scroll out on close, and the
  keyboard kept clear of its detents), `SheetFitHeight`, which holds the
  height for the content, `isTextField`, and `useSheetForm` and
  `sheetPlacement`, which give a sheet an iPad's form layout on a tablet.
- `@workbench/elements/size-class`: the one rule for phone, tablet and
  desktop layouts. `useWidthClass` (Android's compact, medium and expanded
  widths), `useCompactHeight`, `isTabletScreen` (a touch screen whose
  shortest side is 600 px or more), `deviceClass` (phone, tablet or desktop,
  by the device and not the window) and `useTabletSheets`. See
  [docs/SIZE_CLASSES.md](docs/SIZE_CLASSES.md).

- `@workbench/elements/type.css`: Workbench's type, taken from Med. It
  declares Geist and Paper Mono (self-hosted variable WOFF2 files under SIL
  OFL 1.1, in `src/fonts` with their licences; sources as in
  `apps/med/upstream/GEIST.md` and `PAPER-MONO.md`) and the `--type-*`
  tokens: the two families, Med's weights (450 for interface text, 550 for a
  firm label) and its tracking (-0.035em for display type, -0.02em for
  headings). Arctic for the web reads in it.

Arctic for the web and Reader use the sheet parts. See
[docs/MOTION.md](docs/MOTION.md) for the measurements behind them and the
rules they follow ("Sheet behaviour", "iPad").

The package exports TypeScript source. It works with React 18 and 19; the
toast needs 19. The toast uses no hooks, so an app whose React is another copy
can render it.

## In a self-contained page

The player has no imports, so a page outside the workspace, such as a blog
figure, can carry its own copy (about 3 KB):

```sh
bun build packages/elements/src/player.ts --format esm --minify --outfile assets/demo-player.js
```

Draw from the state and wire the controls by hand:

```js
import { createDemoPlayer, demoOptionsFromUrl, handleDemoKey } from "./demo-player.js";

const player = createDemoPlayer({ duration: 2, ...demoOptionsFromUrl() });
const render = () => {
  const { progress, playing, ended } = player.getState();
  draw(progress);
  play.textContent = playing ? "Pause" : ended ? "Replay" : "Play";
  scrub.style.setProperty("--demo-progress", String(progress));
};
player.subscribe(render);
render();
player.observe(stage); // Starts when most of the stage is in view.
play.addEventListener("click", () => player.toggle());
scrub.addEventListener("keydown", (event) => {
  if (handleDemoKey(player, event)) event.preventDefault();
});
// Pointer: beginScrub() on down, seek(time) on move, endScrub() on up.
```

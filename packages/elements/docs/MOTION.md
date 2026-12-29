# Motion

How sheets and feedback move in Reader and Arctic for the web, and the
measurements behind the springs in `src/spring.ts`.

## Motion principles

Motion is for connecting things. Each movement answers one question: where
did this come from, where did it go, which way are we going, or is this
still the same thing? A movement that answers none of them is left out.

**1. Connect, or stay still.**

- Do: a swiped page follows the finger the way you turn it. A sheet rises
  from the edge it goes back to. A saved note's words fly into the notice that confirms them.
  The spill tab unrolls from the cut in the selection.
- Don't: fade a list out and in after a sort, float a decoration on a loop,
  or nudge a button that did not change.

**2. One subject, one element.** A toast, notice or button keeps its
element for its whole life. A change to it changes its content in place.

- Do: delete, and "Highlight deleted · Undo" appears. Tap Undo, and the
  same toast draws a check, says "Restored" and leaves. Delete three
  highlights in a row and one toast says "3 highlights deleted". Each
  deletion that joins it starts the countdown again, and its Undo brings
  back all three. The keyboard's Undo takes back one at a time, and the toast
  counts down what is left.
- Don't: dismiss the Undo toast and show a new "Restored" toast, or stack a
  toast per deletion. A second "Link copied" is the same toast staying, not
  a new one arriving.
- In code: `Toast` takes `undo.round` and `done`. In Reader,
  `showUndoToast` returns `update` and `done`, which change the toast on
  screen in place, and a toast shown again with its `id` does the same. In
  Arctic, `showToast(message, action, { key })` keeps the element for the
  same key.

**3. Icons morph, cross-fade or swap.**

- Morph when a control changes state because you used it, and the two
  shapes belong together. Copy becomes a check that draws itself, and the
  Undo countdown's ring becomes a check. A play/pause toggle would morph too.
  This is SF Symbols' replace transition.
- Cross-fade (150 ms, no movement) when the meaning changes in the same
  place while you watch, such as a status icon on a control you're looking at.
- Swap at once when the context changed the control and you didn't. The
  composer shows Send for a new note and a check for an edit. The swipe
  action shows Edit or Delete by direction. Jot becomes Draft while the
  composer closes over it.
- Never: morph shapes that have nothing in common, spin an icon to celebrate,
  or loop an icon. A spinner while waiting is the one exception.

**4. Floating buttons** (the notes bubble, the Notebook entry, the spill
tab, the history pill, the island):

- Arrive with their parent. The notes bubble is docked on the footer and
  slides with it, without an entrance of its own. The history pill belongs
  to the footer's strip and grows in place there.
- Change in place. A count or a label changes without the button moving.
- Become what they open. A toast opens out of a pill, the island changes
  shape for each layer, and the spill tab unrolls from the cut. One floating
  surface per place: while the island is open, the bubble steps aside.
- Leave the way they came, faster: surfaces enter in 0.18 s and leave in
  0.14 s.

**5. Restraint.**

- Durations: feedback takes 150–250 ms and surfaces 0.14–0.18 s. Shape
  changes and sheets run on springs that rest in 0.3–0.5 s. Nothing takes
  longer, except the countdown, which is a clock.
- Never animate: page text while you read (chrome never moves it), a scroll
  you didn't ask for, a layout change that a count causes, anything on load
  that you didn't cause, or a loop that isn't a wait.
- Interruptible: a new action starts from where things are. A spring takes
  the current position and speed, and a toast takes the new words. Nothing
  waits for an animation to finish before taking a tap.
- Reduced motion: no movement, no change of shape, no drawing. Things
  cross-fade, and state changes happen at once.
- Often: the more often a person sees a movement, the less of it there
  should be. A page turn is the extreme case (see "Page turns").

**6. References.** On iOS: SF Symbols' replace transitions, and the Dynamic
Island, one surface that changes shape and content for each activity and
never stacks. In Telegram: the undo bar, which counts down and changes in
place, and the message ticks, which change from one to two in place.

A spring here is a **response** (seconds for one undamped swing, UIKit's
`perceptualDuration`) and a **damping ratio** (1 settles without overshoot).
In stiffness terms, with mass 1: `stiffness = (2π / response)²` and
`damping = 2 · ratio · √stiffness`.

## Press and release

Choose by the width of the **visible face**. Keep the button, focus ring and
hit area still. A 10% squeeze takes 4.8 px off a 48 px icon but 32 px off a
320 px row. Aim for about 3–5 px of total travel across the width. Use a
colour change alone where moving text makes a list harder to scan.

These are Reader's starting points, available as
[`PRESS`](../../../apps/reader/src/lib/motion.ts). Each tuple is a CSS
`cubic-bezier(x1, y1, x2, y2)`. The durations are in milliseconds.

| Face                    | Held scale | Down                       | Return                   |
| ----------------------- | ---------: | -------------------------- | ------------------------ |
| `compact` · 24 px mark  |       0.86 | 70 · (0.2, 0.7, 0.3, 1)    | 140 · (0.16, 1, 0.3, 1)  |
| `icon` · 48 px star     |       0.90 | 80 · (0.2, 0.6, 0.3, 1)    | 160 · (0.23, 1, 0.32, 1) |
| `button` · 120 px label |       0.97 | 100 · (0.2, 0.5, 0.3, 1)   | 150 · (0.23, 1, 0.32, 1) |
| `row` · 320 px action   |      0.985 | 110 · (0.25, 0.4, 0.35, 1) | 180 · (0.25, 1, 0.5, 1)  |

Start on contact and stay compressed while held. On release, commit
immediately. A quick tap can finish the dip visually while the action runs.
For a longer hold, start the return from the current frame. Cancellation
restores the resting face without a success effect. With reduced motion,
change colour or state immediately.

For an ordinary button, transition directly back to rest. For a rating,
[the selected star](../../../apps/reader/src/components/BookRating.tsx)
first rises 2 px to 1.10× in 90 ms with `cubic-bezier(0.2, 0, 0.25, 1)`,
then uses the return curve. The gold sweep can begin on contact. The two
sparks leave the moving tip during the lift. Try a tap, a long hold and a
drag across the stars at `/design/frame/sheets?state=rating` on the local Reader server.

The size contrast comes from Family's [favourite star](https://60fps.design/shots/filter/quick-actions)
and [backup card](https://60fps.design/shots/family-backup-card-scale-on-button-click-transition).
Those examples show the motion without specifying curves. The label baseline
follows [Emil Kowalski's 0.97 scale and 150 ms ease-out](https://animations.dev/learn/animation-theory/the-easing-blueprint).

## Native iOS sheets

Measured on the iOS 27 simulator (iPhone 17e, 390 × 844 pt) with a small
UIKit app: `UISheetPresentationController` sheets presented, changed with
`animateChanges` and dismissed, the sheet's top edge read from its
presentation layer on every display-link frame, and the Core Animation
animations UIKit installs read back.

**What UIKit installs.** Presenting and dismissing add a `CASpringAnimation`
of mass 3, stiffness 1000, damping 500 with overdamping off, so it runs
critically damped at ω = √(1000 / 3) = 18.26 rad/s: response 0.344 s,
duration 0.5 s. A detent change adds mass 1, stiffness 333.33, damping
36.515: the same ω and damping ratio 1, duration 0.506 s. One spring for
everything.

**Fitted to the frames** (damped spring, start offset free):

| Move                     | Distance | Response      | Damping   | First frame | Still (0.5 pt) |
| ------------------------ | -------- | ------------- | --------- | ----------- | -------------- |
| Open at a 200 pt detent  | 232 pt   | 0.342–0.344 s | 1.00      | +14 ms      | 445–456 ms     |
| Open at a third          | 281 pt   | 0.341–0.342 s | 1.00      | +21–28 ms   | 460–470 ms     |
| Open at medium           | 450 pt   | 0.344 s       | 1.00      | +21–41 ms   | 490–495 ms     |
| Open at large            | 798 pt   | 0.344–0.345 s | 1.00      | +19–20 ms   | 492–493 ms     |
| Third to medium          | 168 pt   | 0.342–0.343 s | 1.00      | +8 ms       | 432 ms         |
| Medium to large and back | 347 pt   | 0.334–0.354 s | 0.98–1.01 | +7–26 ms    | 466–529 ms     |
| Close from medium        | 450 pt   | 0.341–0.344 s | 1.00      | +10 ms      | 497–498 ms     |
| Close from large         | 796 pt   | 0.345–0.348 s | 0.99–1.00 | +12 ms      | 498 ms         |

Residuals are about 0.1 pt. Medium rests at 393.6 pt, large at 47 pt.

- **Settle time hardly depends on distance.** It grows with the logarithm of
  the distance: 432 ms for 168 pt, 498 ms for 798 pt. The model says 537 ms
  for the longest moves; UIKit cuts the animation at 0.5 s, by when the
  sheet is under a point from rest.
- **Latency is one or two frames.** The first moving frame comes 5–41 ms
  after the call.
- **Closing** uses the same spring and stops just below the screen.

**Released by a finger** (XCUITest drags and flicks):

- A slow release (up to about 600 pt/s here) settles critically: response
  0.335–0.345 s, ratio 1.0. A 130 pt drag up from medium returns to medium.
- A thrown release keeps the finger's speed and has give: response
  0.35–0.37 s, ratio about 0.80, overshooting the detent by 4–7 pt.
- A flick down past medium dismisses on that thrown spring (response
  0.345 s, ratio 0.80) to about 11 pt below the screen, gone from view about
  0.2 s after release.
- At large the top edge does not rubber-band upward. A drag has about 25 pt
  of slop before the sheet follows.

## iPad

**What Apple says.** In regular width and height, an iPad app's sheet is a
page or form sheet, centred over a dimmed page; detents are "designed for
iPhone".

- [HIG: Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets):
  prefer the page or form sheet styles on iPad; each centres its content
  over a dimmed background. People expect to swipe a sheet down to dismiss
  it. Medium is about half of the fully expanded height.
- [`formSheet`](https://developer.apple.com/documentation/uikit/uimodalpresentationstyle/formsheet):
  centred in regular width and height, smaller than a page sheet, sized by
  `preferredContentSize`, with part of the page always in view. In compact
  width it is a phone's sheet; in compact height, full screen.
- [`pageSheet`](https://developer.apple.com/documentation/uikit/uimodalpresentationstyle/pagesheet):
  roughly a page, taller than wide, centred over a dimming layer; the same
  fallbacks.
- [`prefersPageSizing`](https://developer.apple.com/documentation/uikit/uisheetpresentationcontroller/prefersPageSizing)
  (iOS 17): a sheet follows the readable width (page) by default, or
  `preferredContentSize` (form).
- SwiftUI's [`presentationSizing`](https://developer.apple.com/documentation/swiftui/presentationsizing):
  [`.automatic`](https://developer.apple.com/documentation/swiftui/presentationsizing/automatic)
  resolves to [`.form`](https://developer.apple.com/documentation/swiftui/presentationsizing/form),
  "slightly less wide than `.page`", on iOS and iPadOS.
- [`medium()`](<https://developer.apple.com/documentation/uikit/uisheetpresentationcontroller/detent/medium()>)
  is about half the screen and inactive in compact height;
  [`largestUndimmedDetentIdentifier`](https://developer.apple.com/documentation/uikit/uisheetpresentationcontroller/largestundimmeddetentidentifier)
  is `nil` by default, so every detent dims.
- [WWDC21 "Customize and resize sheets in UIKit"](https://developer.apple.com/videos/play/wwdc2021/10063/):
  on iPad a popover that adapts to a sheet in compact width is often wanted
  instead of a sheet with detents. Reader and Arctic do this from 600 px
  ([SIZE_CLASSES.md](SIZE_CLASSES.md)): their tools are a sidebar, popovers
  and menus.

**What it does.** Measured on the iPadOS 27 simulator, iPad Air 11-inch
(820 × 1180 pt) and iPad Pro 13-inch (1032 × 1376 pt), portrait, with the
probe app:

| Sheet               | 820 pt wide                               | 1032 pt wide             |
| ------------------- | ----------------------------------------- | ------------------------ |
| Form sheet          | 580 × 660, centred, every corner round    | the same                 |
| Page sheet          | full width, top 32 pt down                | 928 wide, floating       |
| Form sheet, detents | 580 wide on the bottom edge, lifted 20 pt | the same                 |
| Page sheet, detents | full width, 8 pt from the edges           | page width, lifted 20 pt |

The page under every one is dimmed, about 20%. A form sheet with a field
in focus moves to the centre of the space above the keyboard; a sheet with
detents goes to large.

**What the web sheets do.** On a tablet (a touch screen whose shortest
side is 600 px or more) in a window at least 600 × 480 (`tabletSheets` in
`src/size-class.ts`, `sheetPlacement` in `src/sheet-body.tsx`;
[SIZE_CLASSES.md](SIZE_CLASSES.md)):

- A sheet without detents is a form sheet: centred, 580 px wide at most,
  every corner round, over the dimmed page. It moves to the middle of the
  space above the keyboard, by React Aria's measure of it
  (`--sheet-scroll-padding-y`).
- A sheet with detents stays on the bottom edge at 580 px, lifted 20 px,
  floating at every height; at full height its top is 32 px down. It keeps
  its detents, so the page above stays in view.
- Every sheet leaves by a swipe down, as on a phone.
- A phone in either orientation, a window narrower than 600 px beside
  another app, and a desktop without touch keep the phone sheet. A laptop
  with a touch screen takes the form layout. A tablet in landscape keeps
  it while its window, less the browser's bars, is 480 px or taller. The
  layout follows the window as it turns or is resized, and an open sheet
  keeps its detent or full view (`holdRestOnResize`): WebKit otherwise
  snaps it to whichever is nearest its old offset.

`sheet-ipad.spec.ts` (Reader, WebKit with touch) covers 820 × 1180,
1180 × 820, 1024 × 1366, 1366 × 1024, a phone, a desktop, turning, and
widths of 500 and 678 px; `sheet-android.spec.ts` (Chromium with touch) the
OPPO Pad Mini at three densities; Arctic's `ipad.spec.ts` its own sheets.

**Not confirmed.**

- The 600 px line. A page cannot read UIKit's size classes, and
  [Layout](https://developer.apple.com/design/human-interface-guidelines/layout)
  no longer lists them per device or Split View width: it says the system
  sets them by device, window and multitasking, and to lay out by them, not
  by device or orientation. The simulator would not turn or split here, so
  landscape, Split View and Stage Manager widths were not measured. The
  line is Android's (SIZE_CLASSES.md). It keeps every phone (up to 440 pt
  wide) and a third of an iPad below it, and half of a 13-inch iPad in
  landscape (678 pt) above it.
- The dimming on the web stays the app's own; only its strength was read
  from the simulator.
- A real iPad: the tests run Playwright's WebKit with touch, which replays
  no touch drag (a trackpad's scroll stands in for the swipe) and reports
  no touch points (the tests report five, as iPadOS Safari does). The
  keyboard check sets React Aria's measure by hand; iPadOS may also pan the
  page to show a field.
- The swipe on a real iPad or Android tablet; see "A swipe that left a
  sheet open" for the fix that the tests confirm.

**A swipe that left a sheet open (fixed).** React Aria closes a sheet once
its IntersectionObserver has reported some of the sheet on screen and then
none of it. The observer reports only when the sheet crosses one of its
thresholds, 0 and 1, or starts or stops touching the screen. A sheet that
rests at a partial detent, part of it below the screen, arrives touching
the bottom edge, which counts as in view with nothing showing (ratio 0). As
it rises to its detent it crosses no threshold, so it never counts as
entered, and a fast swipe left it open below the screen: Reader's Contents
over Reader tools in Chromium with touch (3 of 5 runs), and Arctic's Text
and theme in 3 of 3. A patch (`patches/react-aria-components@1.22.1.patch`):

- adds a threshold at 0.01, so the observer reports the sheet once some of
  it shows;
- acts on the newest entry of a batch, and counts the sheet as entered if
  any entry showed some of it. The observer can deliver several entries in
  one call, oldest first, and React Aria read only the first.

With it, Reader's Chromium spec passed six times over (42 runs), its
WebKit swipe test (a centred and a docked form sheet) 4 of 4, and Arctic's
Chromium spec 5 of 5. `sheet-android.spec.ts` and `sheet-ipad.spec.ts` in
Reader and `android.spec.ts` in Arctic swipe each sheet away. Remove the
patch when React Aria reports a partial detent.

## Telegram for iOS

From the source (`TelegramUI` and `Display`, revision `fb0e62ba`):

- **iOS 26 `.spring`**: mass 1, stiffness 555.027, damping 47.118, critical,
  response 0.267 s, still at 0.383 s. Older systems use mass 3, stiffness
  1000, damping 500 for 0.5 s, the curve UIKit sheets use (measured critical,
  response 0.34 s). `.spring` at another duration is
  `cubic-bezier(0.38, 0.7, 0.125, 1)`.
- **SheetComponent**: in with UIKit's curve 7 over 0.4 s, dimming 0.3 s; out
  programmatically over 0.25 s ease-in-out; a flick out on mass 5, stiffness
  900, damping 124 scaled to 0.35 s (response about 0.25 s, ratio 0.93).
- **AttachmentContainer** detent switch: the same spring scaled to 0.45 s
  (response 0.32 s, ratio 0.92), with thresholds of 300 pt/s, 60 and 180 pt,
  and 1800 pt/s.
- **NavigationModalContainer**: dismisses past 500 pt/s or half the height,
  over `min(0.3, 0.4 / |v in pt/ms|)` s ease-in-out; snaps back on a 0.5 s
  spring; programmatic in and out over 0.25 s.
- **ResizableSheet**: dismisses past `min(180 pt, 25%)` or 1000 pt/s, appears
  on a 0.5 s spring. Dragging up at the top is clamped.

The long press and its toast, from `ContextUI`, `Display` and `UndoUI`
(revision `24638bc`), checked against a 60 fps screen recording:

- **ContextGesture**: nothing for 0.12 s, then 0.2 s in which the pressed
  item shrinks at an even rate to `max(0.7, (width − 15) / width)`. The menu
  opens at 0.32 s, with an impact haptic. A touch within 8 pt of the left
  edge is the swipe back. A finger that lifts early lets the item grow back
  in 0.2 s, ease-out.
- **Open**: the item and the menu ride one spring, mass 5, stiffness 900,
  damping 104, run so that it settles in 0.42 s: response 0.296 s, ratio
  0.775, 2% past the target at 0.23 s (`SPRINGS.lift`). The menu grows from
  1% of its size out of the item's lower edge and is opaque after 0.05 s.
  The blur and the dimming fade in over 0.2 s; the dimming is
  `rgba(0, 10, 38, 0.2)` by day and black at 0.6 by night.
- **Close**: 0.2 s ease-in-out for all of it; the menu shrinks back into the
  item's edge and the item goes back to its place.
- **Layout**: 7 pt between item and menu, 12 pt from the screen's sides,
  8 pt under the status bar, 10 pt above the bottom. The menu is 220–240 pt
  wide with a 30 pt corner radius and 10 pt of padding; a row is 42 pt (11 pt
  above and below 17 pt text), its icon is centred 36 pt in and its text
  starts at 60 pt; a separator is 20 pt with a hairline inset 18 pt. One
  highlight (10% of the text colour, 10 pt in from the sides, 20 pt radius)
  follows the finger from row to row in 0.16 s.
- **Undo toast**: 12 pt from the sides and the bottom, at least 50 pt tall,
  25 pt radius, a dark blur with white 14 pt text on every theme, the icon in
  a 50 pt slot. In: opacity over 0.3 s and scale from 0.96 on the `.spring`
  above, the icon's own animation 0.2 s later. Out: opacity over 0.25 s
  ease-out, scale back to 0.96 on the spring. A toast that replaces one on
  screen rises from under the screen in 0.35 s on
  `cubic-bezier(0.38, 0.7, 0.125, 1)` while the old one shrinks to a tenth
  and fades in 0.3 s. A plain notice stays for 3 s. With a title, the first
  line is semibold and the text sits 1 pt under it; the pill grows to its
  words plus 20 pt. The action is 17 pt words in a lightened accent (a soft
  red when it destroys), 16 pt from the pill's end; its target runs 8 pt left
  of the words, to the pill's edge and over its height, and it dims to 40%
  while pressed. Undo's countdown is a 30 pt ring in the icon's slot with the
  seconds in it; each second the old number drops 10 pt and fades as the new
  one comes down, in 0.12 s. A tap on the pill sends it away.

On the web this is Reader's lift menu
(`apps/reader/src/components/ui/lift-menu.tsx`) and its toast
(`lift-toast.tsx`): the same numbers, with the Web Animations API on opacity
and transform only. The toast's countdown is Workbench's own (`UndoCountdown`
in `toast.tsx`, 8 s, held while a pointer is on it), and Undo changes the
toast in place to say what was restored. Every toast in Reader is this one
(`toast` in `lib/toast.ts`, `showUndoToast`, or `showLiftToast` itself).
One shows at a time: a new toast takes the place of the one on screen, which
ends an Undo still on offer. The page is blurred once,
by one backdrop filter that fades in; the lifted item is a still copy above
it, and the original hides until the copy is back. An action's toast is
drawn by the same host, so it starts in the frame in which the menu starts
to close. Timers, not animation events, drive the logic, so a page that
draws no frames still answers. Measured in Chrome at 390 × 844: the item
passes its place by 2.1% at 233 ms, the page is blurred at 200 ms, the menu
is gone 200 ms after a tap, and the toast is opaque at 300 ms.

The message field and its keyboard, read frame by frame from a 60 fps
screen recording of a chat (1290 × 2796 at 3×); no source was read for
these:

- **Layout**: nothing is drawn behind the field. The attach button, the
  field and the microphone are glass capsules on the chat: 8 pt from the
  screen's sides, 40 pt tall, 6 pt apart, and 8 pt above the keyboard or
  the sticker panel. The field is fully round, its 17 pt text about 13 pt
  in, and the button that swaps the keyboard for the stickers is inside
  its right end. The panel is the full width, with top corners of about
  30 pt.
- **Keyboard up**: the field and the keyboard move as one, 382 pt, with no
  ease-in: 41% of the way in the first frame that moves, 95% by 175 ms,
  still by 350 ms. An exponential ease-out with a time constant near 58 ms.
- **Keyboard to stickers**: the keyboard is gone within two frames, the
  chat is bare for about 115 ms, then the panel rises from the bottom edge
  in about 200 ms, slowing. The field drifts 17 pt down.
- **Stickers to keyboard**: the panel drops in about 65 ms while the
  keyboard rises.
- **Away**: both fall in 110–180 ms, speeding up.

On the web this is Reader's keyboard dock
(`apps/reader/src/components/ui/keyboard-dock.tsx` and `.css`), with the
notebook's entries where the stickers are. Three things differ, each for a
reason:

- The field only fades in, over 160 ms. A field that moves as it takes
  focus makes Safari pan the page under it, so it is in its place before
  the focus; the system brings the keyboard on its own curve.
- Safari, and a web app on the Home Screen, put the form bar (previous,
  next, done; about 50 pt) between a web field and the keys. The tray is as
  tall as the keys and that bar together, so the field does not move when
  one takes the other's place.
- The tray waits 110 ms when it follows the keyboard, rises in 340 ms on a
  `linear()` curve fitted to the keyboard's ease-out, and falls in 170 ms,
  speeding up.

Measured on the iOS 27 simulator in Safari (60 fps recording): the keyboard
is out about 110 ms after the tap and the tray starts as it goes, at rest
330 ms later; back the other way the tray is gone in under 100 ms while the
keyboard rises for 300 ms. The field is in the same place in every frame.

## The detent sheet

Reader, Arctic and Spaced share one sheet, `DetentSheet`
(`src/detent-sheet.tsx`, `src/detent-sheet.css`, exported as
`@workbench/elements/detent-sheet`). Opening, closing, detent changes and a
finger's release run on transforms, through WAAPI `linear()` curves sampled
from UIKit's springs (`src/spring.ts`), so they stay smooth on the
compositor. One touch coordinator owns every gesture: a drag that reaches
full height carries on into the sheet's list, and a pull at the list's top
takes the sheet down, without lifting the finger. A trackpad's swipe moves
it the same way. An app themes it with `--detent-sheet-background`,
`--detent-sheet-foreground` and `--detent-sheet-border` on
`.detent-sheet-overlay`, and gives its title the app's type with
`titleClassName`.

How it keeps to the rules in [Sheet behaviour](#sheet-behaviour):

- Every sheet has z-index 50, and the page's order stacks them. A menu or
  toast opened from the top sheet portals after it, so it sits above it and
  takes taps. A sheet that reopens while closing moves back to the end of
  the page.
- Closing a sheet that another sheet opened gives focus back to the
  control that opened it, in the lower sheet. The page under every sheet
  stays inert until the last one closes.
- In full view (at full height, or at a detent taller than its content) a
  sheet with detents keeps its height when its content shrinks, as UIKit's
  detents do: a removed note leaves room at the bottom, and the top stays
  put. Content that grows still lifts it, and at a partial detent it fits
  its content again.
- A trackpad swipe latches to the sheet: once it has moved the sheet, the
  rest of the swipe moves it too, though the sheet slides out from under
  the pointer.
- On iPad a centred form sheet is centred in the space above the keyboard,
  at least 32 px from both edges. A sheet with detents runs to the screen's
  bottom edge and the stage's clip lifts it 20 px, so a detent's height and
  full height (32 px down) are measured from that edge.

The sections below describe the sheet it replaced, React Aria's `Sheet` on
native scrolling (`src/sheet-body.tsx`, `src/sheet-motion.ts`,
`src/sheet-fit.ts`, `src/sheet.css`). No app uses it now; what was learned
about UIKit still holds.

## The web sheets (before the detent sheet)

React Aria's `Sheet` is a 200 dvh scroll container that snaps to its
detents. Opening, closing and changing detent are smooth scrolls, and the
dimming, the lower sheet's step back and the close on leaving the view all
follow the scroll offset.

**Before**, in iOS Safari (simulator, the same script as the native app):
smooth scrolls started 45–227 ms after the call, ran for 134–258 ms on
WebKit's curve, accelerating, and stopped hard at about 600 px/s. It is not
a spring (residuals of 6–20 pt against the best one).

**Now** `springSheetScroller` (`src/sheet-motion.ts`) takes over the
scroller's smooth scrolls and runs `SPRINGS.sheet` on `scrollTop` frame by
frame:

- Snapping is off while the spring runs and comes back after it.
- The spring covers only the visible travel. An entering sheet starts at
  the bottom of the screen (100 lvh, so under Safari's toolbar too). A
  leaving one stops a pixel past it, where React Aria's
  IntersectionObserver sees none of it, and snapping stays off until React
  Aria closes it; snapping back on would pull it up to its detent.
- The target is the nearest snap position, as the browser's own smooth
  scroll does, never the end of the range as such: in a Safari tab the two
  were once 40 px apart. The spring heads for the snap marker, so a detent
  that moves during the move (the sheet's height changed) still gets the
  sheet.
- The browser's own `scrollend` events are held back while the spring runs,
  and one is sent when it ends, since React Aria waits for it.
- A finger or a wheel stops the spring where it is and the browser's
  scrolling carries on; a tap does not. A new move starts from the current
  place and speed.
- With reduced motion React Aria scrolls instantly and nothing runs.

Measured in iOS Safari the same way: opening to the menu, opening to medium,
to full height and back fit response 0.342–0.346 s and ratio 1.00 (residuals
0.5–2 pt), still after 453–486 ms, first frame +18–80 ms. Telegram's spring
(`SPRINGS.snappy`) fits 0.266–0.279 s.

**Two scrollers, one touch.** A sheet with a list in it is two scrollers:
the sheet's own, which moves it, and the list. On iOS a touch belongs to
one scroller from the moment the finger moves until it lifts, and never
passes to another on the way. Which one is settled at the start: the
innermost scroller under the finger that can move the way the finger goes.
And a scroller that is still moving (momentum, a snap, a bounce back)
takes the next touch whatever is under the finger, without touch events
reaching the page. So each scroller has to be at rest, at its edge, at the
moment the other should take over:

- **The list scrolls only at full height.** Below it the list is
  `overflow: hidden`, and the sheet's scroller is the only one that can
  move. The overlay's `data-sheet-full` says when, from the scroll offset
  (`trackSheetFull`). React Aria's `data-expanded` is an
  IntersectionObserver's view of it: on up to 58 px early, and off once
  the sheet's top edge is off the screen.
- **Full height is the end of the sheet's travel, and the sheet does not
  stretch there**: `overscroll-behavior-y: none` on the scroller, and an
  overscroll pad of 100 dvh where React Aria has 100 vh, which in a Safari
  tab left 40 px of travel past full height. UIKit's sheet does not
  stretch at large either.
- **The list hands a pull down to the sheet from rest at its top.** There
  it overscrolls (`auto`), and iOS gives a pull down to the sheet when the
  gesture starts. Scrolled away from its top it does not overscroll
  (`none`, `holdContentAtTop`): a flick back stops at the top without a
  bounce. It overscrolls again once that scroll has ended there
  (`scrollend`, so never under a finger). Within 240 px of its end a list
  is left alone and bounces as usual.

The bug these fix (November 2026, Contents on a phone): a drag from medium
carried the sheet past full height, where it stretched and sprang back for
half a second. Each swipe in that time moved the sheet again, and the list
stayed locked, since the sheet's top edge was off the screen. In the other
direction a list flicked back to its top bounced, a pull down during the
bounce stretched the list again, and the sheet stayed up.

Measured on the iOS 27 simulator in Safari, the offsets of both scrollers
read each frame. Before: dragged up from medium, the sheet ran to 857 of
a range of 852 with full height at 812, and three pulls down in a row on a
scrolled list left the list at −169 px and the sheet at full height. Now:
the sheet stops at 812, the end of its range, with the finger still down;
a swipe that starts 18 ms after the finger lifts scrolls the list; a list
flicked back comes to its top at 0 and no lower; and a pull that starts
37–62 ms after that scroll ends lowers the sheet to medium.

One gap is left. For some tens of milliseconds after a scroll ends, iOS
still treats the list as moving: a touch then catches it, sends no touch
events, and stretches it, since by then it overscrolls again. In five runs
of four pulls 20 ms apart that happened once. A list that goes past its
top under a finger the page knows of is held again at once
(`holdContentAtTop`), which covers the touches that are reported.

**Why scroll, not transforms.** Animating the sheet with a transform (FLIP
on the compositor) would run at 120 Hz on ProMotion, but React Aria's
dimming, the step back and its close-on-leave read the scroll position, so
they would fall out of step and the sheet would close early. Driving the
scroll keeps them together and keeps the drag native. The cost: the spring
runs on the main thread at Safari's requestAnimationFrame rate (60 Hz), and
a busy main thread drops frames.

**Still open.**

- In a Safari tab, React Aria unmounts a closing sheet once it is out of
  `innerHeight`, about 250 ms into the close, so the last of the close is
  cut. A home-screen app is not affected.
- A thrown sheet settles with the browser's snap, not UIKit's 0.8-ratio
  release spring.
- 60 Hz on a 120 Hz phone, and an opening that lags in Chrome on Android
  ("Chrome on Android").
- One gesture does not cross from the sheet to its list or back. A drag
  that brings the sheet to full height stops there, and one that brings a
  list to its top stops there; the next touch carries on, at once. UIKit
  crosses within the gesture. On the web that takes one scroller for both,
  and then a list cannot keep a place of its own below full height, as
  Contents opens at the current chapter; or moving one of the two from
  touch events, which do not arrive for a touch that catches a moving
  scroller.

## Chrome on Android

Opening a sheet looks less smooth than dragging it in Chrome on a 120 Hz
Android phone and on the OPPO Pad Mini (144 Hz). No Android device was at
hand: what follows is Chrome's source, Android's documentation and desktop
Chrome traces of a phone and a tablet viewport with the CPU slowed, not a
measurement on a device.

**What runs.** An opening is `springSheetScroller`'s spring: each frame,
`requestAnimationFrame` sets the scroller's offset on the main thread, and
the dimming, the shape and React Aria's observer follow the offset. A drag
is the browser's own scrolling, on the compositor; the main thread only
follows it.

**Traced** (`kit time --trace` with `test/e2e/kit/sheet-lab-frames.ts`,
`kit frames`; production build, 390 × 844, CPU 4× and 6× slower; Sheet
Lab's "Long list" opening, then a 120 px drag by the handle):

| Part     | Frames (120 Hz) | Complete | A frame behind | Dropped | Long tasks                       |
| -------- | --------------- | -------- | -------------- | ------- | -------------------------------- |
| Open, 4× | 70 in 642 ms    | 11       | 48             | 11      | 11, 14 ms at start; 13 ms at end |
| Drag, 4× | 63 in 660 ms    | 52       | 11             | 0       | 10 ms                            |
| Open, 6× | 73 in 660 ms    | 9        | 49             | 15      | four of 9–19 ms                  |
| Drag, 6× | 65 in 667 ms    | 54       | 11             | 0       | none                             |

The opening loses frames at its start, while the sheet's content mounts,
and runs a frame behind for most of the rest: Chrome shows each frame with
the page's update for the frame before, because the main thread does not
finish a frame in time. The drag keeps up.

**Not Safari's limit.** WebKit's "Prefer Page Rendering Updates near
60fps" (`PreferPageRenderingUpdatesNear60FPSEnabled`, on by default)
holds a page's rendering updates, and so `requestAnimationFrame`, near
60 fps; Core Animation animations that WebKit creates for a page opt into a
high frame rate (`PlatformCAAnimationRemote.mm`). Chrome has no such
setting: on Android it asks the system for "no preference" for ordinary
frames (`root_compositor_frame_sink_impl.cc`), and an adaptive rate that
follows scroll speed is behind a flag that is off by default
(`kUseFrameIntervalDeciderAdaptiveFrameRate`, `features.cc`). Android then
picks the display's rate: higher while a finger is on the screen and lower
when it idles
([multiple refresh rate](https://source.android.com/docs/core/graphics/multiple-refresh-rate)).
So a drag likely runs at 120 Hz because a finger is down, and an opening
after a tap may run at whatever rate Android drops to. That is a guess
until a phone shows it.

**Tried and set aside: opening on the compositor.** The sheet went to rest
at once and a transform on its scroller brought it up on the same spring,
with the dimming fading in alongside. In Playwright's WebKit, React Aria's
IntersectionObserver then never reported the sheet in view (a new observer
did), so a swipe left it open below the screen; it could only run in
Chromium, where Reader's sheet tests passed with it. In a trace at 4× it
changed little (20 complete frames of 68 against 12 of 61, 46 and 47 a
frame behind, 2 dropped each), since Sheet Lab's readout keeps the main
thread updating every frame. Without a phone to show a gain, the patch is
not in the tree.

**Tried and set aside: mounting the content after the slide.** Traced at
the OPPO Pad Mini's size (672 × 868 at density 2.5, production build, CPU
4× slower, the same steps, two runs): the tap's task takes 56–58 ms
before the sheet's first frame, 50–53 ms of it React's commit of the sheet
and its content, and 7–8 frames drop while it runs. Two tasks of 9–12 ms
follow in the first 100 ms, one of them React's. Then, while the sheet
slides, a main frame takes 1.4 ms (median; 2.6 ms at p90), yet 46–49 of
66–68 frames are a frame behind. So the content's mount delays the start;
it does not slow the slide. Mounting it after the slide would:

- move that commit to where the sheet lands, so the sheet would stop there
  for as long;
- leave a fitting sheet without the height it rests at, and React Aria's
  `onEnter` without the detent markers it scrolls to;
- show an empty sheet, then its content, which UIKit never does, and give
  focus nothing to move into when the sheet has entered.

It is not cheap or safe, and the trace gives it nothing to fix, so it is
not done. Whether the frames a frame behind come from the refresh rate,
the rAF-driven scroll or the CPU slowdown needs a trace on a device.

**Trace it on the tablet.** Sheet Lab marks each opening and each drag
(`kit:open`, `kit:drag`), so `kit frames` reads a trace from a device.

1. On the tablet, turn on Developer options: tap **Build number** seven
   times. The place differs by maker; it is under **Settings** → **About**.
2. In **Developer options**, turn on **USB debugging** and **Show refresh
   rate**. The refresh rate then shows in a corner of the screen.
3. Connect the tablet to the Mac with a USB cable, not through a hub.
   Accept the debugging prompt on the tablet.
4. On the Mac, open `chrome://inspect#devices` in Chrome, with **Discover
   USB devices** on. Wait for the tablet's model name.
5. In Chrome on the tablet, open Reader, turn on Settings → Debug mode, and
   open Debug tools → Sheet Lab. Note the line at the top (the window, the
   density).
6. On the Mac, click **Inspect** under the Sheet Lab tab. Do not use the
   screencast: it lowers the frame rate.
7. In DevTools, open **Performance** and click Record. On the tablet, tap
   **Long list**, wait until it rests, drag it down by its handle and let
   go, and wait until it rests again. Watch the refresh rate as it opens
   and as you drag. Stop the recording.
8. Save the trace with the Performance panel's download button and run
   `bun run kit frames <file>`. Repeat in landscape. A trace from a device
   has not been read with `kit frames` yet; if it finds no frames, the
   Frames track in DevTools shows each frame.

If the opening shows 60 Hz and the drag 120 Hz or more, with the frames
complete, the rate is Android's choice. If the opening's frames are behind
or dropped at a high rate, it is the page.

## Page turns

A reader turns a page hundreds of times a sitting, across the whole screen,
so a page turn is both the largest movement in the app and the most frequent.
Measured in Reader at the OPPO Pad Mini's size (1008 × 640, seven runs each,
`test/e2e/kit/reader-turn-motion.ts`, from the finger's lift to rest):

| Turn          | Before                               | Now                              |
| ------------- | ------------------------------------ | -------------------------------- |
| Tap           | 474 ms: a slide of 0.35 s and 0.45 s | 174 ms: a 150 ms cross-fade      |
| Swipe release | 425 ms: a spring of `duration: 0.4`  | 323 ms: response 0.2 s, critical |

Each includes about 40 ms from the lift to the first new frame. The swipe's
page has 98% of its way behind it about 240 ms after the lift.

- **A tap cross-fades.** Nothing connects a tap at the page's edge to a whole
  page travelling across the screen, and text in motion cannot be read. The
  new page fades in over the old one, so only one layer changes and the ink
  mixes with no dip to the paper colour.
- **A swipe keeps the page under the finger**, since there the movement is
  the person's own. It lands on a critically damped spring that takes the
  finger's speed, so a flick is quicker than a drag.
- **Reduced motion** keeps the fade, which moves nothing; a swipe still follows
  the finger and lands at once.
- The Debug curls keep their own spring (`CURL_SETTLE_SPRING`).

**Why short, for something this big.** Guidance for large movements allows
more time, up to 400–500 ms, but it does so for travel that a person needs to
follow, and every source pulls frequent actions the other way:

- [NN/g, Animation duration](https://www.nngroup.com/articles/animation-duration/):
  100–400 ms in most cases, the top reserved for big movements across large
  screens; at 500 ms an animation drags. Animations are far more often too
  long than too short, and the more often one shows, the shorter and subtler
  it should be.
- [Apple, HIG Motion](https://developer.apple.com/design/human-interface-guidelines/motion):
  aim for brevity in feedback, and generally avoid adding motion to
  interactions that occur frequently.
- [Apple, HIG Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility):
  with Reduce Motion, replace transitions in the x, y and z axes with fades.
- [Emil Kowalski, You don't need animations](https://emilkowal.ski/ui/you-dont-need-animations):
  stay under 300 ms; animation on repeated actions makes them feel slow; never
  animate what the keyboard starts. Reader's arrow keys still get the fade,
  so that a turn reads as a turn. It is the one place this goes against a
  source, and Page animations off removes it.
- [Material motion tokens](https://github.com/material-components/material-components-android/blob/master/docs/theming/Motion.md):
  durations from 50 ms to 1 s, and springs of damping 0.9 at stiffness 1400
  (fast), 700 and 300. Fast is a response of 0.17 s, close to the 0.2 s here.

## Sheet behaviour

The rules every sheet in Reader, Arctic and Spaced follows, taken from
UIKit. The shared sheet carries them (`src/detent-sheet.tsx`), so a screen
gets them by being in it. Debug tools → Sheet Lab shows each one.

### What UIKit does

Measured on the iOS 27 simulator (iPhone 17e, 390 × 844 pt, display corner
47.33 pt) with `UISheetPresentationController`, frames read from the
presentation layer.

**Shape.**

| Where the sheet is   | Inset (sides, bottom) | Top corners | Bottom corners       |
| -------------------- | --------------------- | ----------- | -------------------- |
| A partial detent     | 8 pt                  | 38 pt       | 39.33 pt (47.33 − 8) |
| Between it and large | 8 → 0 pt, linear      | 38 pt       | 47.33 − inset        |
| Large (top at 47 pt) | 0                     | 38 pt       | square, at rest      |
| Landscape, compact   | 0 (covers the screen) | –           | –                    |

- The bottom corners stay concentric with the display's. The surface is a
  continuous curve with no shadow; the page dims 20% black at every detent
  and does not scale back.
- In a programmed move the inset follows the sheet's position, on the same
  spring. Opening, the inset grows from 0 to 8 pt with the sheet; the web
  keeps 8 pt.
- **A sheet over a sheet.** Upper at medium: the lower sheet gets 12% more
  dimming and the upper rests about 5.4 pt lower. Upper at large: the lower
  sheet scales to 0.92 and moves up 32.7 pt; the upper's top is at 57 pt.

**Height.**

- A **fixed detent** (medium, large, a constant) never moves when the
  content changes. Rows that animate in or out do so inside the sheet; the
  table view absorbs the change and scrolls.
- A **fitting detent** (a resolver that reads the content's height) moves
  only when the app calls `invalidateDetents()`, once per call, on the
  detent spring (response 0.344 s, critical) inside `animateChanges`.
  Without the call the sheet stays where it is, however the content grows.
- `UITableView` inserts and deletes rows on response 0.30 s, critical,
  0.44 s. A pinned bottom bar stays on the sheet's bottom edge while the
  sheet resizes.
- **The keyboard.** A field at medium raises the sheet to large on the
  keyboard's curve (response 0.267 s, critical, `SPRINGS.snappy`). The
  selected detent stays medium, and the sheet returns there when the
  keyboard goes.

### The rules

1. **A sheet changes height for a reason, once.** The person moves it, the
   app asks (a tab, a page, a detent), or the content has settled. It never
   follows the frames of a content animation.
2. **Fixed detents hold.** At a partial detent the sheet runs on below
   the screen, and only that part changes: its height changes at once and
   it re-snaps in the same frame, so its top edge holds. A spring there
   would shift it by a fraction of a pixel each frame, since scroll offsets
   are whole pixels. Only a sheet that becomes shorter than its detent
   moves its top edge, on the spring. A sheet shorter than its detent rests
   at both the detent and full view, and keeps the one it was at, as UIKit
   keeps the selected detent: content that grows again takes it back there.
3. **Content changes.** A sheet without detents fits its content and
   glides to a new height on `SPRINGS.snappy`, its bottom edge holding.
   A sheet with detents in full view keeps its height when its content
   shrinks, as UIKit's detents do, so rows that go leave room at the
   bottom and the top stays put; content that grows lifts it. At a
   partial detent it fits its content again.
4. **Nothing resizes under a finger.** A touch, a mouse button, or a scroll
   the person started less than 120 ms ago holds every height change until
   it ends.
5. **Content animates in place.** Rows collapse and expand on their own
   curve inside the sheet. A height change never scrolls the content.
6. **Scroll or move.** At a partial detent a swipe moves the sheet; the
   content scrolls only at full height. Full height is the end of the
   sheet's travel, and it does not stretch past it. At full height a pull
   down on content at its top lowers the sheet; content flicked back to
   its top stops there without a bounce ("Two scrollers, one touch").
7. **The keyboard.** A field at a partial detent raises the sheet to full
   height on `SPRINGS.snappy`; when the field lets go the sheet returns to
   the detent nearest where it was, never the closed place, on the same
   spring. Dragged below full height, the sheet puts the keyboard away.
8. **Shape follows position.** Below its highest partial detent a sheet
   floats with the measured inset and corners. Between that detent and
   full view the inset and the bottom corners follow the sheet's position,
   so a drag keeps them in step. A sheet
   shorter than its maximum height floats in full view too. On a phone in
   landscape, sheets meet the edges.
9. **Reduced motion** makes every move instant, after the same waits, so
   the content still does not jump twice.

**Markup.** The overlay (`.detent-sheet-overlay`) has `data-sheet-layout`
(`phone` or `form`), `data-position` (`bottom` or `center`),
`data-sheet-shape`, `data-sheet-full` at full height, `data-closing` while
it leaves, and `data-stack-base` on the lowest open sheet. A sheet with
detents (`.detent-sheet[data-clipped]`) runs on below the screen, and the
stage's clip-path draws its floating inset and bottom corners. Tests wait
for the sheet's animations to finish (`waitForSheetToRest`).

**Why the Notebook jumped.** Its full position is a fitting detent, and its
height was the content's in every frame. Each swiped row collapsed on a
height tween, and the sheet's top edge followed every frame of it, three or
four times in a row; Undo grew it back in a frame or two. Main-thread
stalls of 60–100 ms in development builds (the whole list renders again on
each delete) dropped frames in the middle. Now, in full view, the sheet
keeps its height while rows go, and its top stays put.

## Feedback

- **Copy**: the copy glyph shrinks away and a check draws itself, short
  stroke first (`pathLength`, `SPRINGS.snappy`).
- **Saved to notebook**: on phones the saved words fly from the field into
  the notice's mark along a short arc (two springs, across and down), shrink
  to a dot of the highlight colour, and the mark pops and draws its check.
  The copy that flies is hidden from assistive technology; the notice is a
  status.
- **Note deleted**: the note dissolves into the notice (blur, fade, a little
  scale) and Undo counts down. Undo brings back a **Note restored** notice.
- **Toasts** in Arctic (the shared `Toast`) open out of a pill at their
  centre on `SPRINGS.pop` (`--wb-spring-pop` in `toast.css`), their words
  fading in once there is room, and fold back as they leave. Reader's are
  the bar under "Telegram for iOS" above; it shares the countdown.
- The island's shape changes on `SPRINGS.morph` (ratio 0.8, 1.5% overshoot).
- With reduced motion, everything cross-fades: no flight, no shape change.

Prototypes of the alternatives were in Reader's Design ideas → Feedback
(the notes bubble that swells and counts on; a pill grown out of the tapped
button) and Design ideas → Sheet motion (smooth scroll, UIKit's spring,
Telegram's). Both pages are removed; Git history keeps them (before commit
`a2ab107c`).

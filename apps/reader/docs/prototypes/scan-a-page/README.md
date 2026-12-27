# Scan a page

**Parked · December 2026** · [Open the interactive prototype](index.html) · [Bundled font and library licenses](LICENSES.txt)

Open the HTML in a browser. At phone width, choose **Try a sample page**. On desktop, pick a case in the sidebar. Start with **Marked passage**, press the shutter, then try **Highlight in ebook**. Compare that with **Page in an ebook** and **Two editions**.

The sample pages contain prepared transcriptions. The page runs the matcher locally. Camera and upload controls remain in the design, but recognition of new photos requires a separate Mac service that is outside this archive. There is no connection to a Reader account. Reloading clears progress and highlights. The browser may remember the last book selection. **Reset demo** clears that preference.

## The experience worth keeping

Someone puts down a paperback at home and picks up the ebook on the train. The camera can find the passage, but only the reader knows where they stopped. Show them the surrounding paragraphs and let them choose one. A second common reason to scan is to mark a sentence in a borrowed book without writing in it. That should leave their reading progress alone.

- **Start with the book.** Show the cover and title together as a compact switcher above the viewfinder. Prefill the last book used for a confirmed scan. Let someone switch copies without taking the photograph again. Opening a book from its own menu should preselect that book.
- **Keep the camera quiet.** Give the page most of the screen. Use corner guides, a familiar shutter and equal access to photos. Keep the book picker, dismiss and overflow controls on one horizontal axis. Put the two intentions within thumb reach. Use **Reading progress** and **Highlight**. “Reading place” was unclear.
- **Return to familiar typography.** Once the text matches, use Reader’s normal page, selection gestures and ink. Use a soft wash to show the proposed paragraph. Reserve permanent ink for confirmed highlights. Keep transitions brief and let book switches and paragraph taps respond immediately.
- **Keep implementation details out of the reading experience.** The desktop scenario list and sample labels belong to the prototype. Readers need a clear choice when two copies fit, without OCR scores or technical terminology.

## Decisions and recovery

| Situation | What Reader should do |
| --- | --- |
| Clear match | Preview the relevant text. Choose a paragraph, then **Update reading progress**. Confirm an earlier jump and offer Undo. |
| Existing ink | Offer editable, individually selectable passages for review. Allow a switch to **Highlight in ebook** even when a mark was detected. |
| Clean paper | Open the matched text for selection. Tapping a paragraph is a shortcut. Saving a highlight leaves the resume point, reading time and completion status alone. |
| Two pages in frame | Ask which side to read and offer the whole image. Preserve the original for another crop. |
| Wrong book or missing ebook | Keep the image and intention while changing the book or opening an EPUB. Try matching again without another capture. |
| Multiple matches | Show edition details or nearby text to disambiguate. Two textbook editions may share a whole page despite different chapter order, examples or pagination. |
| Blurry, unrelated or unreadable photo | Give one specific recovery action. Offer retake, a different image or manual entry. Never infer progress from a failed scan. |
| Camera denied or unavailable | Offer photo upload and manual page entry. Release the camera on exit, cancellation and backgrounding. |
| Mac offline or busy | Keep the pending photo in memory for retry. Cancel stale requests when the book or image changes. |
| Paper only or page number cropped out | Save a confirmed page or text excerpt under a manually entered title. A printed page number alone must never replace an ebook checkpoint. |

## Model for a future implementation

Keep one **work** for the shared Journal history, with separate editions, files and readings. A reread has its own checkpoint. A photograph is evidence of a location, never proof of time spent or a finish. Scope every saved link to its owner.

Keep the original quote, surrounding text when available, source, chapter and printed page independently of any derived ebook range. A placement belongs to one version of one file. Tie a confirmed print page to that range. Estimate pages only between trusted points in the same print edition and label the estimate. Preserve the original evidence across reimports and allow corrections.

The same approach could place historical highlights inside a newly imported ebook. Establish the work first. A long quote can appear in an unrelated book. For a one-word mark, use a verified chapter, nearby confirmed passages or surrounding text. Leave uncertain marks in Journal. Retain provenance, allow hiding earlier ink on a reread and keep dictionary lookups out of scope.

## What was tested

The prototype sent a resized JPEG to a loopback service on a Mac. Apple Vision returned text and bounding boxes. The browser matched ordered word sequences against the chosen EPUB. A yellow-pixel heuristic proposed marked lines. A multimodal model could supply the same blocks for difficult pages. That path was not implemented.

In a controlled check of 65 typeset pages, 61 had a unique correct file match and four were ambiguous. Of the 61, 54 started at the exact expected offset. These were rendered from the same digital texts. Six real photographs had no corresponding ebook in the sample, so they tested abstention only. Curved lines, gutters and cropped numbers still need paired real-world tests.

Simulator Safari on iOS 27 supported the upload flow and reported zero video inputs. Chromium exercised the shutter using a controlled stream. The ebook view here approximates Reader with simplified text offsets. Physical camera capture, Reader’s real selection engine, durable sync and a secure phone-to-Mac connection remain unverified.

**If revisited**, start with paired paperback and ebook samples on a physical phone. Include different textbook editions, pencil underlines, marginalia, uneven lighting and two-column layouts. Measure wrong placements separately from missed matches. The future cover-scanning idea is to identify or create a work, confirm the edition and attach paper observations before an ebook is available.

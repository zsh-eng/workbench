import { useState, useSyncExternalStore } from "react";
import { Link, useParams } from "react-router-dom";
import { useBooksWithStatuses } from "@/hooks/use-books-with-statuses";
import {
  DEVICES,
  DeviceFrame,
  useRowScale,
  type DeviceId,
} from "./DeviceFrame";
import { Choice, ElementsLayout, ElementsSection } from "./ElementsLayout";
import { IDEA_TOPICS, isIdeaTopic, type IdeaTopic } from "./idea-topics";

interface Idea {
  id: string;
  title: string;
  description: string;
  /** A route, or one built from the book you read last. */
  src: string | ((bookId: string) => string);
}

interface TopicIdeas {
  /** What ships today. */
  current: Idea;
  ideas: Idea[];
}

/**
 * Each part of the app as it ships, then its unshipped ideas. Add an idea with
 * a route that renders it full-window, and it joins the comparison.
 */
const TOPICS: Record<IdeaTopic, TopicIdeas> = {
  reader: {
    current: {
      id: "reader-current",
      title: "Current Reader header",
      description:
        "What ships today: Library, the title in small capitals, and one button for every tool.",
      src: (bookId) => `/reader/${bookId}`,
    },
    ideas: [
      {
        id: "reader-split",
        title: "Aa and Contents",
        description:
          "Appearance and Contents get their own controls. The chapter follows the title. On a phone, Aa sits beside the menu.",
        src: (bookId) => `/reader/${bookId}?header=split`,
      },
    ],
  },
  search: {
    current: {
      id: "search-tint",
      title: "Tint and underline",
      description:
        "What ships: every match on the page tinted with the text colour, the one you are on darker and underlined. Searching “the” in the book you read last shows the busiest page.",
      src: (bookId) => `/reader/${bookId}?search=the&searchMarks=tint`,
    },
    ideas: [
      {
        id: "search-underline",
        title: "Underlines only",
        description:
          "Other matches get a thin underline instead of a tint, so they never look like your highlights. The one you are on stays tinted.",
        src: (bookId) => `/reader/${bookId}?search=the&searchMarks=underline`,
      },
      {
        id: "search-current",
        title: "Only the current match",
        description:
          "Nothing marks the other matches; the page stays quiet and the stepper says where the next one is.",
        src: (bookId) => `/reader/${bookId}?search=the&searchMarks=current`,
      },
    ],
  },
  paper: {
    current: {
      id: "paper-slide",
      title: "Today's slide",
      description:
        "What ships: a swipe slides the next page in over this one, on a plain screen.",
      src: (bookId) => `/reader/${bookId}?turn=slide&paper=off`,
    },
    ideas: [
      {
        id: "paper-leaf",
        title: "A leaf you can hold",
        description:
          "Take the page anywhere and the paper under your finger stays under it: pull a corner and it folds on the diagonal, the middle of the edge and it rolls straight. Hold it part way, let go short of half way and it falls back; past it, or with a flick, it falls over. Draw the last page back from anywhere and it comes by its edge, the fold across your pull. The leaf shows its cut edge, the unread pages' edges narrow at the right as you read, and highlights are ink in the fine tooth.",
        src: (bookId) =>
          `/reader/${bookId}?turn=curl&paper=fine&ink=in&grip=anywhere&nib=chisel&block=on`,
      },
      {
        id: "paper-edge-grip",
        title: "Held at the edge",
        description:
          "The same leaf held as before: the fore-edge runs ahead of your finger round a roll that tilts only near a corner. Compare a corner pull with the leaf held anywhere.",
        src: (bookId) =>
          `/reader/${bookId}?turn=curl&paper=fine&ink=in&grip=edge&nib=chisel&block=on`,
      },
      {
        id: "paper-flat-marks",
        title: "Today's highlights on paper",
        description:
          "The leaf with the app's own highlight fill, a box of colour behind the words, to judge what the pigment adds.",
        src: (bookId) =>
          `/reader/${bookId}?turn=curl&paper=fine&ink=in&grip=anywhere&nib=plain&block=on`,
      },
      {
        id: "paper-curl-v1",
        title: "The first curl",
        description:
          "The curl before: a cylinder drawn along your finger, with a glossy roll and the grain under the text. Keep it beside the leaf to compare.",
        src: (bookId) => `/reader/${bookId}?turn=curl-v1&paper=fine&ink=on`,
      },
      {
        id: "paper-ink",
        title: "Ink drawn into the paper",
        description:
          "The leaf, with the text drawn by WebGL into the grain: ink wicks a little along the fibres and thins on the tooth. The live text stays underneath, clear, so selection works.",
        src: (bookId) => `/reader/${bookId}?turn=curl&paper=fine&ink=gl`,
      },
      {
        id: "paper-laid",
        title: "Laid paper",
        description:
          "The leaf on a fuller sheet: tooth, a faint cloudy formation, a few wisps of fibre and a soft vignette. Warmest on Flexoki light, quietest at Night.",
        src: (bookId) => `/reader/${bookId}?turn=curl&paper=rich&ink=in`,
      },
      {
        id: "paper-plain-curl",
        title: "Leaf alone",
        description:
          "The leaf with no grain, no book around it and an opaque back, to judge what the paper, the book and the show-through add.",
        src: (bookId) =>
          `/reader/${bookId}?turn=curl&paper=off&showThrough=off&block=off`,
      },
    ],
  },
  covers: {
    current: {
      id: "covers-current",
      title: "Today's covers",
      description: "What ships: each cover as a flat image with a soft shadow.",
      src: "/",
    },
    ideas: [
      {
        id: "covers-hero",
        title: "A book to hold",
        description:
          "One book as an object, lit from above. Tilt the phone or drag the book to turn it; foil catches the light and deep art moves behind the surface. Depth and Foil and life show the hand-made maps.",
        src: "/debug/ideas/living-covers?variant=hero",
      },
      {
        id: "covers-grid",
        title: "Library with tilt",
        description:
          "Your Library's covers, lit by one lamp in the room. Scroll and each cover catches the light as it passes; tilt for more. Books without a scene get the automatic sheen.",
        src: "/debug/ideas/living-covers?variant=grid",
      },
      {
        id: "covers-detail",
        title: "Book page",
        description:
          "A book's own page with its cover as the hero, above the title and a Read button.",
        src: "/debug/ideas/living-covers?variant=detail",
      },
    ],
  },
  reviews: {
    current: {
      id: "reviews-none",
      title: "No reviews",
      description:
        "What ships: Finished is a reading status. The last page turns, a toast says the status changed, and nothing asks what you thought.",
      src: "/debug/ideas/reviews?view=none",
    },
    ideas: [
      {
        id: "reviews-finish",
        title: "Rate as you finish",
        description:
          "The last page turns and a sheet asks how it was, with what the reading took. Five stars in halves: tap a star's left half or its right, or slide across the row. A tap fills them one after another, as Airbnb's do, each swelling as its turn comes, and a word under them says what the rating means; five ends with a small wave. Once there is a rating, your highlights appear as cards to keep one line with the review, over a field for a few words. Save answers with a toast that can reopen it. Not now leaves the book finished and unrated.",
        src: "/debug/ideas/reviews?view=finish",
      },
      {
        id: "reviews-page",
        title: "Your reviews",
        description:
          "After Airbnb's reviews: your average set large in a wreath, how your ratings spread, three facts from your reading history, then each book with its stars, the day you finished it and your words, cut to three lines until you ask for more. A finished book with no rating waits at the top with Rate.",
        src: "/debug/ideas/reviews?view=page",
      },
    ],
  },
};

const SECTIONS = [
  { id: "compare", label: "Compare" },
  { id: "notes", label: "Notes" },
] as const;

const NOTES_KEY = "reader-library-idea-notes";

function readNotes(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(NOTES_KEY) ?? "{}");
  } catch {
    return {};
  }
}

type View = "desktop" | "phone" | "both";

const PHONE_QUERY = "(max-width: 767px)";

/**
 * True on a phone, from the first render. The desktop frames are wider than
 * a phone, and once they overflow, a phone browser widens the page to fit
 * them, so a width read after they render says desktop.
 */
function usePhoneWidth(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(PHONE_QUERY);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia(PHONE_QUERY).matches,
  );
}

/**
 * Ideas next to what ships, at the same size and theme. The frames run the
 * real app, so with dev:local-data both sides show your books.
 */
export function DesignIdeasPage() {
  const { topic: topicParam } = useParams();
  // A link without a topic opens the newest.
  const topic: IdeaTopic = isIdeaTopic(topicParam)
    ? topicParam
    : IDEA_TOPICS[0].id;
  return <TopicPage key={topic} topic={topic} />;
}

function TopicPage({ topic }: { topic: IdeaTopic }) {
  const { current: CURRENT, ideas: IDEAS } = TOPICS[topic];
  // Reader ideas open the book you read last, or any book.
  const { data } = useBooksWithStatuses();
  const bookId =
    data?.categorized.continueReading[0]?.id ?? data?.books[0]?.id ?? null;
  const needsBook = [CURRENT, ...IDEAS].some(
    (item) => typeof item.src === "function",
  );
  const isMobile = usePhoneWidth();
  const [ideaId, setIdeaId] = useState(IDEAS[0].id);
  const [view, setView] = useState<View>("desktop");
  const [notes, setNotes] = useState(readNotes);
  const idea = IDEAS.find((item) => item.id === ideaId) ?? IDEAS[0];
  const rows: DeviceId[] = view === "both" ? ["desktop", "phone"] : [view];

  return (
    <ElementsLayout page={topic} sections={SECTIONS}>
      {isMobile ? (
        <ElementsSection
          id="compare"
          title="Compare"
          description="What ships, then each idea, at phone size. Each is live, or open it full screen."
        >
          {needsBook && !bookId ? (
            <p className="py-16 text-center text-sm text-muted-foreground">
              {data
                ? "Add a book to compare the Reader."
                : "Loading your books…"}
            </p>
          ) : (
            <PhoneComparison
              items={[CURRENT, ...IDEAS]}
              bookId={bookId ?? ""}
            />
          )}
        </ElementsSection>
      ) : (
        <ElementsSection
          id="compare"
          title="Compare"
          description="What ships on the left, an idea on the right. Both are live: scroll, search and open books in either."
          actions={
            <div className="flex flex-wrap items-center gap-3">
              {IDEAS.length > 1 && (
                <Choice
                  label="Idea"
                  value={ideaId}
                  options={IDEAS.map(({ id, title }) => ({ id, label: title }))}
                  onChange={setIdeaId}
                />
              )}
              <Choice
                label="Devices"
                value={view}
                options={[
                  { id: "desktop", label: "Desktop" },
                  { id: "phone", label: "Phone" },
                  { id: "both", label: "Both" },
                ]}
                onChange={setView}
              />
            </div>
          }
        >
          <div className="mb-3 grid grid-cols-2 gap-6">
            {[CURRENT, idea].map((item) => (
              <div key={item.id}>
                <h3 className="text-sm font-medium">{item.title}</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {item.description}
                </p>
              </div>
            ))}
          </div>
          {needsBook && !bookId ? (
            <p className="py-16 text-center text-sm text-muted-foreground">
              {data
                ? "Add a book to compare the Reader."
                : "Loading your books…"}
            </p>
          ) : (
            <div className="space-y-8">
              {rows.map((device) => (
                <ComparisonRow
                  key={device}
                  device={device}
                  left={CURRENT}
                  right={idea}
                  bookId={bookId ?? ""}
                />
              ))}
            </div>
          )}
        </ElementsSection>
      )}
      <ElementsSection
        id="notes"
        title="Notes"
        description="What works and what does not, kept in this browser only."
      >
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          {[CURRENT, ...IDEAS].map((item) => (
            <label key={item.id} className="block">
              <span className="text-sm font-medium">{item.title}</span>
              <textarea
                value={notes[item.id] ?? ""}
                onChange={(event) => {
                  const next = { ...notes, [item.id]: event.target.value };
                  setNotes(next);
                  try {
                    localStorage.setItem(NOTES_KEY, JSON.stringify(next));
                  } catch {
                    // A blocked store keeps the note for this visit only.
                  }
                }}
                rows={5}
                placeholder="Keep, change, or drop…"
                className="mt-2 block w-full resize-y rounded-xl border border-border bg-background p-3 text-sm leading-relaxed placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
              />
            </label>
          ))}
        </div>
      </ElementsSection>
    </ElementsLayout>
  );
}

function resolveSrc(item: Idea, bookId: string): string {
  return typeof item.src === "function" ? item.src(bookId) : item.src;
}

/**
 * On a phone, two frames side by side are too small to judge, so one shows
 * at a time at nearly full width. Open leaves for the page itself.
 */
function PhoneComparison({
  items,
  bookId,
}: {
  items: readonly Idea[];
  bookId: string;
}) {
  const [shownId, setShownId] = useState(items[0]!.id);
  const shown = items.find((item) => item.id === shownId) ?? items[0]!;
  const src = resolveSrc(shown, bookId);
  const { row, scale } = useRowScale(["phone"]);
  return (
    <div className="space-y-4">
      <Choice
        label="Show"
        value={shown.id}
        options={items.map(({ id, title }) => ({ id, label: title }))}
        onChange={setShownId}
      />
      <div>
        <h3 className="text-sm font-medium">{shown.title}</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {shown.description}
        </p>
        <Link
          to={src}
          className="mt-2 inline-flex h-8 items-center rounded-full bg-secondary px-3 text-xs font-medium text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          Open full screen
        </Link>
      </div>
      <div ref={row} className="flex justify-center">
        <DeviceFrame
          key={shown.id}
          device="phone"
          src={src}
          title={`${shown.title}, phone`}
          scale={scale}
        />
      </div>
    </div>
  );
}

/** The same device for both sides, at one scale, so sizes compare fairly. */
function ComparisonRow({
  device,
  left,
  right,
  bookId,
}: {
  device: DeviceId;
  left: Idea;
  right: Idea;
  bookId: string;
}) {
  const { row, scale } = useRowScale([device, device]);
  return (
    <div
      ref={row}
      className="grid grid-cols-2 items-start gap-6"
      style={{ minWidth: 0 }}
    >
      {[left, right].map((item) => (
        <div
          key={item.id}
          className={device === "phone" ? "flex justify-center" : undefined}
        >
          <DeviceFrame
            device={device}
            src={resolveSrc(item, bookId)}
            title={`${item.title}, ${DEVICES[device].label.toLowerCase()}`}
            scale={scale}
          />
        </div>
      ))}
    </div>
  );
}

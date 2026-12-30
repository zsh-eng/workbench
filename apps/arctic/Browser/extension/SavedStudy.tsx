import { Popover } from "@base-ui/react/popover";
import { Highlighter } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Study } from "../src/typography/Study";
import { HighlightChoices } from "../src/typography/HighlightChoices";
import { capturePlace, restorePlace, type Position } from "../src/place";
import { resolve, type Annotation } from "../src/annotations";
import { reportError } from "../src/state";
import { send, scrollTime, type Snapshot } from "./messages";

function Highlights({ items, reveal }: { items: Annotation[]; reveal: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className="shelf-more" aria-label="Highlights">
        <Highlighter size={17} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          className="study-layer"
          positionMethod="fixed"
          align="end"
          sideOffset={6}
        >
          <Popover.Popup className="study-menu decision-menu" aria-label="Highlights">
            <HighlightChoices
              highlights={items}
              back={() => setOpen(false)}
              reveal={(id) => {
                setOpen(false);
                reveal(id);
              }}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

type Props = {
  url: string;
  initial: Snapshot;
  passage?: string;
  original: () => void;
  clock: ReactNode;
};

// The publisher indexes prose alone. Keep those offsets when moving between
// its DOM and Study, whose title and byline are outside the saved text.
function Tracking({
  url,
  initial,
  passage,
  original,
  clock,
  flush,
  finding,
}: Props & { flush: RefObject<() => void>; finding: boolean }) {
  const searching = useRef(finding);
  useLayoutEffect(() => {
    searching.current = finding;
  }, [finding]);
  useLayoutEffect(() => {
    const root = document.querySelector(".study-sheet .prose")!;
    let active = true,
      last = 0;
    let timer: number | undefined;
    let savedAt: number | undefined;
    const save = () => {
      clearTimeout(timer);
      if (
        searching.current ||
        last === scrollY ||
        !root.isConnected ||
        !root.getClientRects().length
      )
        return;
      last = scrollY;
      const position = capturePlace(root);
      if (savedAt !== undefined) position.savedAt = savedAt;
      savedAt = undefined;
      void send(url, { op: "position", position }).catch(reportError);
    };
    const move = () => {
      if (searching.current) return;
      if (scrollY !== last) savedAt = scrollTime();
      clearTimeout(timer);
      timer = window.setTimeout(save, 320);
    };
    const key = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !searching.current &&
        !document.querySelector(".study-menu,.passage-bar,[role=dialog]")
      ) {
        save();
        original();
      }
    };
    void document.fonts.ready.then(() => {
      if (!active) return;
      const saved = initial.position;
      if (saved?.progress) {
        restorePlace(saved.progress, saved, root);
        const rect = passage && resolve(root, initial.marks).get(passage)?.getBoundingClientRect();
        if (rect && (rect.top < 64 || rect.bottom > innerHeight - 30))
          scrollTo({
            top: Math.max(0, scrollY + rect.top - innerHeight * 0.3),
            behavior: "instant",
          });
      }
      last = scrollY;
      window.addEventListener("scroll", move);
      // Removing an embedded document can zero its viewport before
      // pagehide. Flush explicitly while its text is still laid out.
      flush.current = save;
      if (parent === window) window.addEventListener("pagehide", save);
      window.addEventListener("keydown", key);
      if (parent !== window) parent.postMessage("arctic-ready", "*");
    });
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener("scroll", move);
      window.removeEventListener("pagehide", save);
      window.removeEventListener("keydown", key);
    };
  }, [url, initial, passage, original, flush]);
  return finding ? null : clock;
}

export function SavedStudy(props: Props) {
  const { initial, url, original } = props;
  const lookup = useRef<Position | null>(null);
  const flush = useRef(() => {});
  const [annotations, setAnnotations] = useState(initial.marks);
  useEffect(() => {
    const refresh = () =>
      void send(url, { op: "read" })
        .then((next) => {
          if (next) setAnnotations(next.marks);
        })
        .catch(reportError);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [url]);
  async function edit(item: Annotation, fields: Partial<Annotation>) {
    const next = await send(url, { op: "edit", id: item.id, previousNote: item.note, fields });
    if (next) setAnnotations(next.marks);
  }
  async function save(item: Annotation) {
    const next = await send(url, { op: "mark", item });
    if (next) setAnnotations(next.marks);
  }
  return (
    <Study
      articles={[{ id: url, url, title: initial.title, byline: initial.byline }]}
      read={async () => initial.body}
      library={{
        back: () => {
          flush.current();
          original();
        },
        backLabel: "Original",
        resume: initial.position,
        actions: (items, reveal) => <Highlights items={items} reveal={reveal} />,
        lookup,
        tracking: (finding) => <Tracking {...props} flush={flush} finding={finding} />,
        after: null,
        marks: {
          annotations,
          save,
          edit,
        },
      }}
    />
  );
}

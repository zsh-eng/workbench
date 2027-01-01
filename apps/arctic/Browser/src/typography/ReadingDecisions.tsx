import { HighlightChoices } from "./HighlightChoices";
import {
  ArchiveBox,
  Marker,
  Books,
  FinishedSeal,
  QueueAdd,
  QueueRemove,
  Ribbon,
  SavedBook,
  StoppedSeal,
} from "./MenuArt";
import { ArticleLinks } from "./ArticleLinks";
import type { Sample } from "./Study";
import type { Annotation } from "../annotations";
import { Popover } from "@base-ui/react/popover";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Ellipsis,
  Hash,
  Trash2,
} from "lucide-react";
import { useState } from "react";

export type Outcome = "saved" | "finished" | "dnf" | "archived";
export type Decision = { status: Outcome; kept: boolean };
export type View = Outcome | "kept" | "all" | "highlights";
export const initialDecision: Decision = { status: "saved", kept: false };
export const views = {
  saved: { title: "Inbox", icon: SavedBook },
  kept: { title: "Favourites", icon: Ribbon },
  highlights: { title: "Highlights", icon: Marker },
  finished: { title: "Finished", icon: FinishedSeal },
  dnf: { title: "Didn’t finish", icon: StoppedSeal },
  archived: { title: "Archive", icon: ArchiveBox },
  all: { title: "All articles", icon: Books },
};
export function loadDecisions(key: string) {
  try {
    const values = JSON.parse(localStorage.getItem(key) ?? "{}");
    return Object.fromEntries(
      Object.entries<Decision>(values).filter(
        ([, v]) =>
          v &&
          ["saved", "finished", "dnf", "archived"].includes(v.status) &&
          typeof v.kept === "boolean",
      ),
    );
  } catch {
    return {} as Record<string, Decision>;
  }
}

export function ViewPicker({
  view,
  select,
  totals,
}: {
  view: View;
  select: (view: View) => void;
  totals: Record<View, number>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className="shelf-view"
        aria-label={"View, " + views[view].title}
      >
        {views[view].title}
        <ChevronDown size={14} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          positionMethod="fixed"
          className="study-layer"
          sideOffset={6}
          align="start"
        >
          <Popover.Popup
            className="study-menu decision-menu shelf-view-menu"
            aria-label="Library views"
          >
            {(Object.keys(views) as View[]).map((name) => {
              const { title, icon: Icon } = views[name];
              return (
                <button
                  key={name}
                  data-divider={
                    name === "finished" || name === "all" || undefined
                  }
                  aria-label={title}
                  aria-pressed={view === name}
                  onClick={() => {
                    select(name);
                    setOpen(false);
                  }}
                >
                  <Icon />
                  {title}
                  <span>{totals[name]}</span>
                </button>
              );
            })}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

export type Actions = Decision & {
  setOutcome: (status: Outcome, advance?: boolean) => void;
  toggleFavourite: () => void;
};
function Favourite({ actions }: { actions: Actions }) {
  return (
    <button aria-pressed={actions.kept} onClick={actions.toggleFavourite}>
      <Ribbon />
      {actions.kept ? "Remove from Favourites" : "Favourite"}
    </button>
  );
}
export function OutcomeChoices({
  status,
  setOutcome,
}: Pick<Actions, "status" | "setOutcome">) {
  return (
    <div className="decision-group">
      {status !== "saved" && (
        <button onClick={() => setOutcome("saved")}>
          <SavedBook />
          Move to Inbox
        </button>
      )}
      {status === "saved" && (
        <button onClick={() => setOutcome("archived")}>
          <ArchiveBox />
          Archive
        </button>
      )}
      {status !== "dnf" && (
        <button onClick={() => setOutcome("dnf")}>
          <StoppedSeal />
          Didn’t finish
        </button>
      )}
      {status !== "finished" && (
        <button onClick={() => setOutcome("finished")}>
          <FinishedSeal />
          Mark as finished
        </button>
      )}
    </div>
  );
}

export function RemoveFromLibrary({ remove }: { remove: () => void }) {
  return (
    <div className="decision-group">
      <button className="remove-article" onClick={remove}>
        <Trash2 size={18} />
        Remove from library
      </button>
    </div>
  );
}

export function ReadingMenu({
  details,
  save,
  remove,
  article,
  queuePosition,
  refreshQueue,
  toggleQueue,
  highlights,
  reveal,
  actions,
  tags,
  search,
}: {
  remove?: () => void;
  details?: React.ReactNode;
  save?: () => void;
  actions: Actions;
  article: Sample;
  queuePosition: number;
  refreshQueue: () => void;
  toggleQueue: () => void;
  highlights: Annotation[];
  reveal: (id: string) => void;
  tags: string[];
  search: (tag: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [notes, showNotes] = useState(false);
  const { status, setOutcome } = actions;
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (next) {
          showNotes(false);
          if (status === "saved") refreshQueue();
        }
        setOpen(next);
      }}
    >
      <Popover.Trigger aria-label="Article actions" className="shelf-more">
        <Ellipsis size={19} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          positionMethod="fixed"
          className="study-layer"
          sideOffset={6}
          align="end"
        >
          <Popover.Popup
            className="study-menu decision-menu"
            aria-label="Article actions"
          >
            {!notes ? (
              <>
                <ArticleLinks article={article} close={() => setOpen(false)} />
                {!save && status === "saved" && (
                  <button onClick={toggleQueue}>
                    {queuePosition ? <QueueRemove /> : <QueueAdd />}
                    {queuePosition ? "Remove from queue" : "Add to queue"}
                    {queuePosition > 0 && <span>#{queuePosition}</span>}
                  </button>
                )}
                {save ? (
                  <button
                    onClick={() => {
                      setOpen(false);
                      save();
                    }}
                  >
                    <SavedBook />
                    Save to library
                  </button>
                ) : (
                  <Favourite actions={actions} />
                )}
                {highlights.length > 0 && (
                  <button onClick={() => showNotes(true)}>
                    <Marker />
                    Highlights<span>{highlights.length}</span>
                  </button>
                )}
                {!save && (
                  <OutcomeChoices
                    status={status}
                    setOutcome={(value) => {
                      setOpen(false);
                      setOutcome(value);
                    }}
                  />
                )}
                {tags.length > 0 && (
                  <div className="decision-group">
                    {tags.map((tag) => (
                      <button key={tag} onClick={() => search(tag)}>
                        <Hash size={16} />
                        {tag}
                      </button>
                    ))}
                  </div>
                )}
                {details}
                {remove && (
                  <RemoveFromLibrary
                    remove={() => {
                      setOpen(false);
                      remove();
                    }}
                  />
                )}
              </>
            ) : (
              <HighlightChoices
                highlights={highlights}
                back={() => showNotes(false)}
                reveal={(id) => {
                  setOpen(false);
                  reveal(id);
                }}
              />
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function EndChoices({
  actions,
  next,
  go,
}: {
  actions: Actions;
  next?: string;
  go: () => void;
}) {
  const { status, setOutcome } = actions;
  if (status !== "saved" && !next) return null;
  return (
    <footer className="reading-choices">
      {status === "saved" && (
        <button className="reading-done" onClick={() => setOutcome("finished")}>
          <Check size={16} />
          Finish
        </button>
      )}
      {next && (
        <button
          className="shelf-next"
          title={status === "saved" ? "Finish and open " + next : next}
          aria-label={
            (status === "saved" ? "Finish and open " : "Open ") + next
          }
          onClick={() =>
            status === "saved" ? setOutcome("finished", true) : go()
          }
        >
          <span>
            {status === "saved" && <small>Finish &amp; next</small>}
            {next}
          </span>
          <ArrowRight size={16} />
        </button>
      )}
    </footer>
  );
}

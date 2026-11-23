import { Popover } from "@base-ui/react/popover";
import {
  Archive,
  Bookmark,
  Clock,
  Hash,
  Highlighter,
  History,
  Search,
  Star,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import { AddLinkButton } from "./AddLink";
import { folders, type Folder } from "./articles";
import { openPalette, typing } from "./Palette";
import { AccountMenu, Tip } from "./ui";

/** The folders' icons in the rail. */
export const RAIL_ICONS: Record<Folder, ReactNode> = {
  saved: <Bookmark size={18} strokeWidth={1.8} />,
  favourites: <Star size={18} strokeWidth={1.8} />,
  archive: <Archive size={18} strokeWidth={1.8} />,
  history: <History size={18} strokeWidth={1.8} />,
};

/**
 * The wide window's navigation: a narrow rail of icons in place of a
 * labelled sidebar, after Matter for Web's. A label shows on hover, with
 * its key. Topics open in a panel beside the rail, with a field to find
 * one, and close when one is picked: the lists are a step away and never
 * sit beside the article.
 */
export function Rail({
  folder,
  counts,
  icons,
  query,
  topics,
}: {
  /** The folder in view, if any. */
  folder?: Folder;
  counts?: Record<Folder, number>;
  icons: Record<Folder, ReactNode>;
  query?: string;
  topics?: TopicChoice;
}) {
  return (
    <nav className="rail" aria-label="Arctic">
      <Link to="/" className="rail-mark" aria-label="Arctic">
        <img src="/icon-64.png" alt="" />
      </Link>
      <RailTip label="Search" keys="⌘K">
        <button
          type="button"
          className="rail-item"
          aria-label="Search"
          onClick={() => openPalette()}
        >
          <Search size={18} strokeWidth={1.8} />
        </button>
      </RailTip>
      <AddLinkButton rail />
      <span className="rail-rule" aria-hidden />
      {folders.map((item, index) => (
        <RailTip
          key={item.id}
          label={item.title}
          keys={`G ${index + 1}`}
          count={counts?.[item.id]}
        >
          <Link
            to={item.path + (query ? `?q=${encodeURIComponent(query)}` : "")}
            className="rail-item"
            aria-label={item.title}
            aria-current={item.id === folder ? "page" : undefined}
          >
            {icons[item.id]}
          </Link>
        </RailTip>
      ))}
      {topics && <TopicsPanel {...topics} />}
      <div className="rail-end">
        <RailTip label="Highlights">
          <Link to="/highlights" className="rail-item" aria-label="Highlights">
            <Highlighter size={18} strokeWidth={1.8} />
          </Link>
        </RailTip>
        <RailTip label="Reading time">
          <Link to="/reading" className="rail-item" aria-label="Reading time">
            <Clock size={18} strokeWidth={1.8} />
          </Link>
        </RailTip>
        <AccountMenu rail />
      </div>
    </nav>
  );
}

function RailTip({
  label,
  keys,
  count,
  children,
}: {
  label: string;
  keys?: string;
  count?: number;
  children: ReactElement;
}) {
  return (
    <Tip
      label={
        count === undefined ? label : `${label}  ${count.toLocaleString()}`
      }
      keys={keys}
      side="right"
    >
      {children}
    </Tip>
  );
}

export interface TopicChoice {
  /** Each topic and how many articles have it, most first. */
  list: [string, number][];
  all: number;
  topic: string | null;
  onTopic: (topic: string | null) => void;
}

/** The topics, in a panel the height of the window beside the rail. */
function TopicsPanel({ list, all, topic, onTopic }: TopicChoice) {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState("");
  const shown = useMemo(() => {
    const words = find.trim().toLowerCase();
    return words
      ? list.filter(([name]) => name.toLowerCase().includes(words))
      : list;
  }, [list, find]);
  // T opens the panel.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "t" || event.metaKey || event.ctrlKey || event.altKey)
        return;
      if (typing(event)) return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const pick = (name: string | null) => {
    onTopic(name);
    setOpen(false);
    setFind("");
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <RailTip label={topic ? `Topic: ${topic}` : "Topics"} keys="T">
        <Popover.Trigger
          render={
            <button
              type="button"
              className="rail-item"
              aria-label="Topics"
              aria-pressed={topic !== null}
              data-topics-button=""
            >
              <Hash size={18} strokeWidth={1.8} />
            </button>
          }
        />
      </RailTip>
      <Popover.Portal>
        <Popover.Positioner
          className="popup-layer rail-sheet-layer"
          side="right"
          align="start"
          sideOffset={0}
        >
          <Popover.Popup className="rail-sheet" aria-label="Topics">
            <div className="rail-sheet-head">
              <h2>Topics</h2>
              {topic && (
                <button
                  type="button"
                  className="rail-sheet-clear"
                  onClick={() => pick(null)}
                >
                  <X size={13} strokeWidth={2} />
                  {topic}
                </button>
              )}
            </div>
            <input
              className="rail-sheet-find"
              type="search"
              placeholder="Find a topic"
              aria-label="Find a topic"
              value={find}
              autoFocus
              onChange={(event) => setFind(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && shown[0]) pick(shown[0][0]);
              }}
            />
            <div className="rail-sheet-list">
              {!find && (
                <TopicRow
                  name="All"
                  n={all}
                  current={topic === null}
                  onPick={() => pick(null)}
                />
              )}
              {shown.map(([name, n]) => (
                <TopicRow
                  key={name}
                  name={name}
                  n={n}
                  current={topic === name}
                  onPick={() => pick(name)}
                />
              ))}
              {shown.length === 0 && (
                <p className="rail-sheet-empty">No topic matches.</p>
              )}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function TopicRow({
  name,
  n,
  current,
  onPick,
}: {
  name: string;
  n: number;
  current: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      className="rail-sheet-row"
      aria-current={current || undefined}
      onClick={onPick}
    >
      <span>{name}</span>
      <span className="rail-sheet-count">{n.toLocaleString()}</span>
    </button>
  );
}

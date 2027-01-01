import { Popover } from "@base-ui/react/popover";
import { ArrowUp, Clipboard, Link2, Plus, X } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { useNavigate } from "react-router-dom";
import { editLibrary, removeArticle, type Article } from "./articles";
import { articleId, canonicalURL, saveWithPreview } from "./links";
import { listMotion } from "./motion";
import {
  articles as projected,
  reportError,
  showToast,
  useSession,
} from "./state";
import { useAboveKeyboard } from "./surface";
import type { Session } from "./sync/session";
import { Tip } from "./ui";

/**
 * The article saved last on this page. Its card arrives with a motion once;
 * a later render, such as after a folder change, does not repeat it.
 */
let fresh = "";
export function isFresh(id: string) {
  if (id !== fresh) return false;
  fresh = "";
  return true;
}

/**
 * Saves a link and says so, with Undo. A new link goes to the top of Inbox;
 * one already there is pointed out instead.
 */
export async function addLink(
  session: Session,
  input: string,
  show: () => void,
) {
  const known = projected(session);
  // The card renders as the records are written, so it is marked first.
  // With view transitions, the list motion brings it in instead.
  const url = canonicalURL(input);
  // Not a link: nothing moves.
  if (!url) return { kind: "invalid" } as const;
  if (!document.startViewTransition) fresh = await articleId(url);
  // The list motion brings the card in; its preview follows (links.ts).
  const result = await saveWithPreview(session, input, known);
  if (result.kind === "invalid") return result;
  show();
  if (result.kind === "already") {
    fresh = "";
    showToast(known.find((article) => article.id === result.id)?.archived
      ? "Already in Archive"
      : "Already in Inbox");
    return result;
  }
  const before = known.find((article) => article.id === result.id);
  showToast(
    (count) => (count === 1 ? "Saved" : `${count} saved`),
    {
      label: "Undo",
      run: () => void undo(session, result.id, before),
      done: "Undone",
    },
    { key: "save-link" },
  );
  return result;
}

async function undo(session: Session, id: string, before?: Article) {
  const article = projected(session).find((item) => item.id === id);
  if (!article) return;
  try {
    // A link from History goes back to History; a new one goes away.
    await listMotion<unknown>(() =>
      before
        ? editLibrary(session.arctic, article, { saved: false })
        : removeArticle(session.arctic, session.copies, article),
    );
    session.syncSoon();
  } catch (error) {
    reportError(error);
  }
}

/** Pasting a link anywhere outside a field saves it. */
export function usePasteToSave(onShow?: () => void) {
  const session = useSession();
  const show = useShow();
  const onPaste = useEffectEvent((event: ClipboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest?.("input, textarea, [contenteditable]")) return;
    const text = event.clipboardData?.getData("text/plain") ?? "";
    // Only a whole address, so pasted prose is never saved by accident.
    if (!/^https?:\/\/\S+$/i.test(text.trim()) || !canonicalURL(text)) return;
    event.preventDefault();
    void addLink(session, text, onShow ?? show).catch(reportError);
  });
  useEffect(() => {
    const listener = (event: ClipboardEvent) => onPaste(event);
    document.addEventListener("paste", listener);
    return () => document.removeEventListener("paste", listener);
  }, []);
}

/** Shows Inbox, where a saved link appears first. */
export function useShow() {
  const navigate = useNavigate();
  return () => {
    if (location.pathname !== "/library" || location.search)
      navigate("/library", { state: { from: location.pathname, showAll: true } });
    else window.scrollTo({ top: 0, behavior: "smooth" });
  };
}

/**
 * The + button of a middle-width window's bar: a popover under it. A wide
 * window saves from its one field (Index.tsx), and a phone from its bottom
 * bar (`LinkDock`).
 */
export function AddLinkButton() {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Tip label="Save a link" keys="⌘V">
        <Popover.Trigger
          render={
            <button
              type="button"
              className="icon-button"
              aria-label="Save a link"
            >
              <Plus size={20} />
            </button>
          }
        />
      </Tip>
      <Popover.Portal>
        <Popover.Positioner
          className="popup-layer"
          sideOffset={8}
          align="end"
          side="bottom"
        >
          <Popover.Popup className="menu link-popover">
            <LinkForm onDone={() => setOpen(false)} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * A link being typed, and saving it: one for the popover, one for the dock.
 * A link closes its field first, so the list moves with nothing over it.
 */
function useLinkField(onSaved: () => void, onShow?: () => void) {
  const session = useSession();
  const show = useShow();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const submit = async (text: string) => {
    if (!text.trim()) return;
    if (!canonicalURL(text)) {
      setError("That is not a web address. Links start with https://.");
      input.current?.focus();
      return;
    }
    setValue("");
    onSaved();
    await addLink(session, text, onShow ?? show).catch(reportError);
  };
  return {
    input,
    value,
    error,
    change(text: string) {
      setValue(text);
      setError("");
    },
    reset() {
      setValue("");
      setError("");
    },
    submit,
  };
}

/** The field's attributes: a URL keyboard, and nothing changed as it is typed. */
const URL_FIELD = {
  type: "url",
  inputMode: "url",
  autoComplete: "off",
  autoCapitalize: "off",
  spellCheck: false,
  placeholder: "Paste a link",
} as const;

function LinkForm({ onDone }: { onDone: () => void }) {
  const link = useLinkField(onDone);
  const { input } = link;
  useLayoutEffect(() => input.current?.focus({ preventScroll: true }), [input]);
  return (
    <form
      className="link-form"
      // Arctic reads "example.com/page" as a link; the browser's check does not.
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void link.submit(link.value);
      }}
    >
      <label className="link-field">
        <span className="visually-hidden">Link</span>
        <input
          ref={input}
          {...URL_FIELD}
          value={link.value}
          aria-invalid={link.error ? true : undefined}
          onChange={(event) => link.change(event.target.value)}
        />
      </label>
      <p className={link.error ? "link-note error" : "link-note"} role="status">
        {link.error ||
          "Arctic adds the title and image from the page, and your iPhone its topics."}
      </p>
      <div className="link-actions">
        <button
          type="submit"
          className="button primary"
          disabled={!link.value.trim()}
        >
          Save
        </button>
      </div>
    </form>
  );
}

// Only read the clipboard inside a tap. An OS permission prompt can outlive
// the screen, or the user can start typing while the read is pending.
function useQuickPaste(
  submit: (text: string) => Promise<void>,
  manual: () => void,
) {
  const generation = useRef(0);
  const [waiting, setWaiting] = useState(false);
  const available = !!navigator.clipboard?.readText;
  function invalidate() {
    generation.current++;
  }
  useLayoutEffect(() => {
    setWaiting(false);
    return invalidate;
  }, []);
  function cancel() {
    invalidate();
    setWaiting(false);
  }
  async function paste() {
    if (!available) return manual();
    if (waiting) return;
    const request = ++generation.current;
    setWaiting(true);
    let text = "";
    try {
      text = (await navigator.clipboard.readText()).trim();
    } catch {
      // A denied read leaves the ordinary URL field available.
    }
    if (request !== generation.current) return;
    if (!canonicalURL(text)) {
      cancel();
      manual();
      return;
    }
    try {
      await submit(text);
    } finally {
      if (request === generation.current) setWaiting(false);
    }
  }
  return { available, waiting, paste, cancel };
}

/** Stay on the reading shelf when a link arrives. */
export function ShelfPaste({ onShow }: { onShow: () => void }) {
  const [editing, edit] = useState(false);
  const link = useLinkField(close, onShow);
  usePasteToSave(onShow);
  function close() {
    edit(false);
    link.reset();
  }
  const quick = useQuickPaste(link.submit, () => {
    flushSync(() => edit(true));
    link.input.current?.focus({ preventScroll: true });
  });
  if (!editing)
    return (
      <button
        type="button"
        className="quick-paste"
        aria-label={quick.available ? "Paste" : "Add link"}
        disabled={quick.waiting}
        aria-busy={quick.waiting}
        onClick={quick.paste}
      >
        {quick.available ? (
          <>
            <Clipboard size={16} />
            <span>Paste</span>
          </>
        ) : (
          <>
            <Plus size={16} />
            <span>Add link</span>
          </>
        )}
      </button>
    );
  return (
    <form
      className="shelf-url"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void link.submit(link.value);
      }}
    >
      <input
        ref={link.input}
        {...URL_FIELD}
        aria-label="Link"
        enterKeyHint="go"
        value={link.value}
        onChange={(event) => link.change(event.target.value)}
        aria-invalid={!!link.error}
        onKeyDown={(event) => {
          if (event.key === "Escape") close();
        }}
      />
      <button type="submit" disabled={!link.value.trim()}>
        Save
      </button>
      <button type="button" aria-label="Cancel" onClick={close}>
        <X size={18} />
      </button>
      {link.error && <span role="alert">{link.error}</span>}
    </form>
  );
}

/** Paste directly from the dock, or use + to type a link. */
export function LinkDock({ children }: { children: ReactNode }) {
  const [adding, setAdding] = useState(false);
  const dock = useRef<HTMLDivElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const link = useLinkField(() => {
    if (adding) close();
  });
  const { input } = link;
  const quick = useQuickPaste(link.submit, open);
  useAboveKeyboard(dock, adding);

  function open() {
    quick.cancel();
    // Render the field and focus it in this tap, so the phone opens its
    // keyboard. Without preventScroll the page would scroll to the field.
    flushSync(() => setAdding(true));
    input.current?.focus({ preventScroll: true });
  }
  function close() {
    quick.cancel();
    input.current?.blur();
    setAdding(false);
    link.reset();
  }
  // A press on a control keeps the field focused, and the keyboard up.
  // Focus moves on mousedown, and Safari on iOS sends one for each tap even
  // when pointerdown is cancelled. Without this, the blur closes an empty
  // field, and the tap's click lands on the closed form instead of Paste.
  const keepFocus = (event: { preventDefault: () => void }) =>
    event.preventDefault();

  return (
    <>
      {adding && (
        <div
          className="dock-scrim"
          aria-hidden
          onPointerDown={(event) => {
            event.preventDefault();
            close();
          }}
        />
      )}
      <div
        className="library-dock"
        ref={dock}
        data-adding={adding || undefined}
      >
        {link.error && (
          <p className="dock-note" role="alert">
            {link.error}
          </p>
        )}
        <div className="dock-row">
          <div className="dock-slot">
            <div className="dock-search" inert={adding}>
              {children}
              {!adding && quick.available && (
                <button
                  type="button"
                  className="dock-paste"
                  disabled={quick.waiting}
                  aria-busy={quick.waiting}
                  onClick={quick.paste}
                >
                  Paste
                </button>
              )}
            </div>
            <form
              className="dock-link"
              inert={!adding}
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void link.submit(link.value);
              }}
            >
              <Link2 size={17} aria-hidden />
              <input
                ref={input}
                {...URL_FIELD}
                aria-label="Link"
                enterKeyHint="go"
                value={link.value}
                aria-invalid={link.error ? true : undefined}
                onChange={(event) => {
                  quick.cancel();
                  link.change(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Escape") return;
                  close();
                  add.current?.focus({ preventScroll: true });
                }}
                // The keyboard put away on an empty field ends the edit.
                onBlur={() => {
                  if (!link.value.trim()) close();
                }}
              />
              {link.value.trim() ? (
                <button
                  type="submit"
                  className="dock-save"
                  aria-label="Save"
                  onMouseDown={keepFocus}
                >
                  <ArrowUp size={18} />
                </button>
              ) : (
                adding &&
                quick.available && (
                  <button
                    type="button"
                    className="dock-paste"
                    onMouseDown={keepFocus}
                    disabled={quick.waiting}
                    onClick={quick.paste}
                  >
                    Paste
                  </button>
                )
              )}
            </form>
          </div>
          <button
            ref={add}
            type="button"
            className="icon-button dock-add"
            aria-label={adding ? "Cancel" : "Save a link"}
            aria-expanded={adding}
            onMouseDown={adding ? keepFocus : undefined}
            onClick={adding ? close : open}
          >
            <Plus size={20} />
          </button>
        </div>
      </div>
    </>
  );
}

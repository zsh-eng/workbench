import { Clipboard, Plus, X } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { editLibrary, removeArticle, type Article } from "./articles";
import { canonicalURL, saveWithPreview } from "./links";
import { listMotion } from "./motion";
import {
  articles as projected,
  reportError,
  showToast,
  useSession,
} from "./state";
import type { Session } from "./sync/session";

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
  const result = await saveWithPreview(session, input, known);
  if (result.kind === "invalid") return result;
  show();
  if (result.kind === "already") {
    showToast(
      known.find((article) => article.id === result.id)?.archived
        ? "Already in Archive"
        : "Already in Inbox",
    );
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
function usePasteToSave(ready: boolean, onShow: () => void) {
  const session = useSession();
  const onPaste = useEffectEvent((event: ClipboardEvent) => {
    if (!ready) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest?.("input, textarea, [contenteditable]")) return;
    const text = event.clipboardData?.getData("text/plain") ?? "";
    // Only a whole address, so pasted prose is never saved by accident.
    if (!/^https?:\/\/\S+$/i.test(text.trim()) || !canonicalURL(text)) return;
    event.preventDefault();
    void addLink(session, text, onShow).catch(reportError);
  });
  useEffect(() => {
    const listener = (event: ClipboardEvent) => onPaste(event);
    document.addEventListener("paste", listener);
    return () => document.removeEventListener("paste", listener);
  }, []);
}

function useLinkField(onSaved: () => void, onShow: () => void) {
  const session = useSession();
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
    await addLink(session, text, onShow).catch(reportError);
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
export function ShelfPaste({
  ready,
  onShow,
}: {
  ready: boolean;
  onShow: () => void;
}) {
  const [editing, edit] = useState(false);
  const link = useLinkField(close, onShow);
  usePasteToSave(ready, onShow);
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
        disabled={!ready || quick.waiting}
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

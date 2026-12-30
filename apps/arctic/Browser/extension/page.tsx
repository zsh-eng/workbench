import { Tooltip } from "@base-ui/react/tooltip";
import { X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { PassageLayer } from "../src/Passages";
import { Toaster, ToolPortal } from "../src/ui";
import { dismissToast, reportError, showToast, useToast } from "../src/state";
import { useReadingClock } from "../src/reading";
import { capturePlace, restorePlace } from "../src/place";
import { resolve, type Annotation, type Quote } from "../src/annotations";
import { send, attach, revoked, scrollTime, type Snapshot, type SaveReceipt } from "./messages";
import { articleSnapshot } from "./snapshot";
import { address, projectQuote } from "./match";
import { ArcticMark } from "../src/typography/ArcticMark";
import { HighlightChoices } from "../src/typography/HighlightChoices";
import { SavedStudy } from "./SavedStudy";
import { OutcomeChoices, RemoveFromLibrary } from "../src/typography/ReadingDecisions";
import { useShelf } from "./shelf";
import { Marker, SavedBook } from "../src/typography/MenuArt";

declare const ARCTIC_STYLE: string, ARCTIC_FONTS: string[];
const reader = location.protocol === "chrome-extension:";
const host = document.createElement("arctic-tools");
const shadow = host.attachShadow({ mode: "closed" });
const portal = document.createElement("div");
portal.className = "arctic-overlay";
function css(root: ShadowRoot | Document, text: string) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(text);
  root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
}
function ActiveClock({ url }: { url: string }) {
  useReadingClock(
    {
      reading: {
        view: () => undefined,
        write: async (rows) => {
          for (const row of rows) await send(url, { op: "time", ...row });
        },
      },
      syncSoon: () => {},
    },
    url,
    true,
  );
  return null;
}
function original() {
  if (window.parent === window) window.close();
  else window.parent.postMessage("arctic-close", "*");
}
function savedPage(root: Element, body: string) {
  const target = document.implementation.createHTMLDocument("").body;
  target.innerHTML = body;
  const text = target.textContent.replace(/\s+/g, " ");
  return {
    position() {
      const position = capturePlace(root);
      // A publisher paragraph can also be an unsent draft. Keep the
      // progress fraction but never sync text outside the saved article.
      if (!text.includes(position.anchor)) position.anchor = "";
      return position;
    },
    project(quote: Quote) {
      const mapped = projectQuote(target, quote);
      const back = mapped && projectQuote(root, mapped);
      return back && back.start === quote.start + quote.exact.search(/\S/) ? mapped : null;
    },
  };
}
// The user may request the clean view while extraction is still in progress.
let requested = false;
let afterRemoval: (() => void) | undefined;
let enter: (() => void) | undefined;
function onView(
  message: { target: string },
  sender: chrome.runtime.MessageSender,
  reply: (ok: boolean) => void,
) {
  if (message.target !== "arctic-view" || sender.id !== chrome.runtime.id || sender.tab) return;
  if (!host.isConnected || address(location.href) !== publisher) return;
  if (afterRemoval) {
    // A toolbar click after removal is a fresh capture, even during Undo.
    afterRemoval();
    reply(false);
    return;
  }
  if (enter) enter();
  else requested = true;
  reply(true);
}
const publisher = reader ? null : address(location.href);
// Leave only the toast mounted after removing an article. Wait for the
// shared exit animation before releasing the publisher's isolated world.
function Removed({ close }: { close: () => void }) {
  const toast = useToast();
  useEffect(() => {
    if (toast) return;
    const timer = setTimeout(close, 300);
    return () => clearTimeout(timer);
  }, [toast, close]);
  return null;
}
function Overlay({
  root,
  initial,
  url,
  remove,
  missing,
}: {
  root: HTMLDivElement;
  initial: Snapshot;
  url: string;
  remove: () => void;
  missing: () => void;
}) {
  const [data, setData] = useState(initial);
  const shelf = useShelf(url, data, setData);
  const [menu, setMenu] = useState<"main" | "highlights" | null>(null);
  const [frame, setFrame] = useState("");
  const [reveal, setReveal] = useState<{ id: string }>();
  const prose = useRef(root),
    ink = useRef<HTMLDivElement>(null),
    badge = useRef<HTMLButtonElement>(null),
    picker = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLIFrameElement>(null);
  const crowded = useCallback(
    () =>
      [...root.querySelectorAll("p,li,pre")]
        .slice(0, 40)
        .some(
          (node) =>
            node.textContent.trim().length > 60 &&
            node.getBoundingClientRect().right > innerWidth - 56,
        ),
    [root],
  );
  const [edge, setEdge] = useState(crowded);
  const dock = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = dock.current!;
    let timer: number | undefined;
    // Hit-test the default corner, ignoring our own shadow host. Only shift
    // for actual controls, and only after scrolling settles.
    const place = () => {
      const size = edge ? 24 : 34,
        right = document.documentElement.clientWidth - (edge ? 4 : 16);
      const inset = edge ? 8 : 14;
      const blocked = (y: number) => {
        for (const x of [right - size + 1, right - size / 2, right - 1]) {
          for (const top of [y + 1, y + size / 2, y + size - 1]) {
            const under = document.elementsFromPoint(x, top).find((e) => e !== host);
            if (
              under?.closest(
                "a[href],button,label,input,select,textarea,summary,[role=button],[role=link],[tabindex],[onclick]",
              ) ||
              (under && getComputedStyle(under).cursor === "pointer")
            )
              return true;
          }
        }
        return false;
      };
      let y = inset;
      while (y < inset + 120 && blocked(y)) y += size + 6;
      el.style.top = y + "px";
    };
    function schedule() {
      window.clearTimeout(timer);
      timer = window.setTimeout(place, 90);
    }
    place();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [edge]);
  useEffect(() => {
    const resize = () => setEdge(crowded());
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [crowded]);
  const marks = useMemo(
    () =>
      data.marks.flatMap((item) => {
        if (!item.quote) return [item];
        const quote = projectQuote(root, item.quote);
        return quote ? [{ ...item, quote }] : [];
      }),
    [data.marks, root],
  );
  const close = () => {
    setMenu(null);
    badge.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    const target = picker.current;
    if (menu) target?.querySelector("button")?.focus({ preventScroll: true });
    function outside(e: Event) {
      if (e.type === "selectionchange" && getSelection()?.isCollapsed) return;
      if (e.target !== host) setMenu(null);
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (menu) close();
        else if (frame) setFrame("");
        else return;
        e.preventDefault();
        e.stopPropagation();
      }
      if (!menu || !target) return;
      const list = [...target.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
      const i = list.indexOf(shadow.activeElement as HTMLButtonElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        list[(i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
      }
      if (e.key === "Tab" && (e.shiftKey ? i === 0 : i === list.length - 1)) {
        e.preventDefault();
        close();
      }
    }
    const collapse = () => setMenu(null);
    window.addEventListener("scroll", collapse, { passive: true });
    document.addEventListener("pointerdown", outside);
    document.addEventListener("selectionchange", outside);
    document.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("scroll", collapse);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("selectionchange", outside);
      document.removeEventListener("keydown", key);
    };
  }, [menu, frame]);
  useEffect(() => {
    if (!frame) return;
    const x = scrollX,
      y = scrollY;
    const wasInert = document.body.inert;
    const trigger = badge.current;
    const ready = (e: MessageEvent) => {
      if (
        !e.isTrusted ||
        e.source !== view.current?.contentWindow ||
        e.origin !== "chrome-extension://" + chrome.runtime.id
      )
        return;
      if (e.data === "arctic-ready") {
        clearTimeout(timer);
        document.body.inert = true;
        view.current!.style.visibility = "visible";
        view.current!.focus({ preventScroll: true });
      } else if (e.data === "arctic-close") setFrame("");
      else if (e.data === "arctic-remove") remove();
    };
    window.addEventListener("message", ready);
    const timer = setTimeout(() => {
      setFrame("");
      void send(url, { op: "reader" }).catch(reportError);
    }, 2800);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("message", ready);
      document.body.inert = wasInert;
      scrollTo({ left: x, top: y, behavior: "instant" });
      trigger?.focus({ preventScroll: true });
      if (afterRemoval || !host.isConnected) return;
      void send(url, { op: "read" })
        .then((next) => {
          if (next) setData(next);
          else missing();
        })
        .catch(reportError);
    };
  }, [frame, url, remove, missing]);
  const flush = useRef<() => Promise<void> | void>(() => {});
  const fromPublisher = useRef(true);
  const saved = useMemo(() => savedPage(root, data.body), [root, data.body]);
  useEffect(() => {
    if (frame) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = scrollY;
    let savedAt: number;
    function save() {
      clearTimeout(timer);
      if (!timer) return;
      timer = undefined;
      const position = { ...saved.position(), savedAt };
      return send(url, { op: "position", position }).then(() => {}, reportError);
    }
    function move() {
      if (!document.hasFocus() || last === scrollY) return;
      last = scrollY;
      fromPublisher.current = true;
      savedAt = scrollTime();
      clearTimeout(timer);
      timer = setTimeout(save, 320);
    }
    const focus = () =>
      void send(url, { op: "read" })
        .then((next) => {
          if (next) setData(next);
          else missing();
        })
        .catch(reportError);
    flush.current = save;
    window.addEventListener("focus", focus);
    window.addEventListener("scroll", move);
    window.addEventListener("blur", save);
    window.addEventListener("pagehide", save);
    return () => {
      void save();
      window.removeEventListener("focus", focus);
      window.removeEventListener("scroll", move);
      window.removeEventListener("blur", save);
      window.removeEventListener("pagehide", save);
    };
  }, [frame, url, saved, missing]);
  async function edit(item: Annotation, fields: Partial<Annotation>) {
    const next = await send(url, { op: "edit", id: item.id, previousNote: item.note, fields });
    if (next) setData(next);
  }
  async function write(item: Annotation) {
    // New selections already use the saved copy's coordinates. An edit
    // comes from the live page, so retain the original quote and context.
    const quote = data.marks.find((m) => m.id === item.id)?.quote ?? item.quote;
    const next = await send(url, { op: "mark", item: { ...item, quote } });
    if (next) setData(next);
  }
  const opening = useRef(false);
  useLayoutEffect(() => {
    enter = () => {
      if (frame || opening.current) return;
      opening.current = true;
      void visit()
        .catch(reportError)
        .finally(() => {
          opening.current = false;
        });
    };
    if (requested) {
      requested = false;
      enter();
    }
    return () => {
      enter = undefined;
    };
  });
  async function visit() {
    close();
    if (address(location.href) !== url || !root.isConnected) return;
    // Returning from Arctic restores the publisher's old scroll offset. Only
    // a new scroll on that page can supersede the checkpoint from Arctic.
    dismissToast();
    await flush.current();
    if (address(location.href) !== url || !root.isConnected || !host.isConnected) return;
    const token = crypto.randomUUID();
    // A revealed passage can sit well below the paragraph at the window's
    // top, especially when the publisher's byline vanishes on extraction.
    const visible = resolve(root, fromPublisher.current ? marks : []);
    const passage = [...visible.keys()]
      .sort((a, b) => Number(b === reveal?.id) - Number(a === reveal?.id))
      .find((id) => {
        const rect = visible.get(id)!.getBoundingClientRect();
        return rect.top >= 0 && rect.top < innerHeight - 32;
      });
    await send(url, { op: "frame", token, passage });
    fromPublisher.current = false;
    setFrame(chrome.runtime.getURL("reader.html") + "#" + token);
  }
  return (
    <>
      {!frame && <ActiveClock url={url} />}
      <div className="text-pen-layer" ref={ink} />
      <div ref={dock} className="arctic-dock study-layer" data-edge={edge} inert={!!frame}>
        <button
          ref={badge}
          aria-label="Arctic"
          className="badge"
          title="Arctic"
          aria-expanded={!!menu}
          onClick={() => setMenu(menu ? null : "main")}
        >
          <ArcticMark />
        </button>
        {menu && (
          <div
            ref={picker}
            className="study-menu decision-menu"
            role="dialog"
            aria-label="Article actions"
          >
            {menu === "main" ? (
              <>
                <button aria-label="Arctic view" onClick={() => enter?.()}>
                  <SavedBook />
                  Arctic view
                </button>
                <button aria-label="Highlights" onClick={() => setMenu("highlights")}>
                  <Marker />
                  Highlights<span>{data.marks.length}</span>
                </button>
                <OutcomeChoices
                  status={data.shelf.status}
                  setOutcome={(status) => {
                    close();
                    shelf.actions.setOutcome(status);
                  }}
                />
                <RemoveFromLibrary
                  remove={() => {
                    close();
                    remove();
                  }}
                />
              </>
            ) : (
              <HighlightChoices
                back={() => setMenu("main")}
                highlights={data.marks}
                missing={(id) => !marks.some((m) => m.id === id)}
                reveal={(id) => {
                  close();
                  fromPublisher.current = true;
                  setReveal({ id });
                }}
              />
            )}
          </div>
        )}
      </div>
      <PassageLayer
        article={{ url }}
        prose={prose}
        ink={ink}
        ready
        reveal={reveal}
        footnotes={[]}
        marginRoom={false}
        portal={portal}
        annotations={marks}
        project={saved.project}
        save={write}
        edit={edit}
      />
      {frame && (
        <iframe
          ref={view}
          className="reader-frame"
          style={{ visibility: "hidden" }}
          title="Arctic view"
          src={frame}
        />
      )}
    </>
  );
}
async function start() {
  let url: string | null;
  let passage: string | undefined;
  if (reader) {
    const response = await chrome.runtime.sendMessage({
      target: "worker",
      request: { op: "claim" },
      token: location.hash.slice(1),
    });
    if (response?.lease) attach(response.lease);
    url = response?.url;
    passage = response?.passage;
    if (!url) {
      if (window.parent !== window) {
        original();
        return;
      }
      const button = document.createElement("button");
      button.textContent = "Return to the original";
      button.onclick = original;
      document.body.style.cssText = "font:16px system-ui;margin:12vh auto;width:min(90vw,460px)";
      const message = document.createElement("p");
      message.textContent = "This view expired. Open Arctic again from the article.";
      document.body.append(message, button);
      return;
    }
  } else {
    url = publisher;
    chrome.runtime.onMessage.addListener(onView);
  }
  css(shadow, ARCTIC_STYLE.replaceAll(":root", ".arctic-overlay"));
  // Leave publisher click handlers out of Arctic's controls. Some sites
  // walk from the retargeted host to body, which is a sibling here.
  host.addEventListener("click", (event) => event.stopPropagation());
  shadow.append(portal);
  document.documentElement.append(host);
  const app = createRoot(reader ? document.body : portal);
  try {
    if (!url) throw Error("Open a public article to save with Arctic.");
    const known = await send(url, { op: "read" });
    // The account check can outlive a same-document navigation. Never
    // snapshot the new page under the previous article's identity.
    if (!reader && address(location.href) !== url) {
      chrome.runtime.onMessage.removeListener(onView);
      host.remove();
      await send(url, { op: "clear" });
      return;
    }
    const initial =
      known ?? (!reader ? await send(url, { op: "save", html: articleSnapshot() }) : null);
    if (!initial) throw Error("No local copy of this article.");
    if (!reader && address(location.href) !== url) {
      chrome.runtime.onMessage.removeListener(onView);
      host.remove();
      await send(url, { op: "clear" });
      return;
    }
    const activeURL = url;
    let timer: ReturnType<typeof setInterval> | undefined;
    function dispose() {
      clearInterval(timer);
      if (chrome.runtime.id) {
        chrome.runtime.onMessage.removeListener(lock);
        chrome.runtime.onMessage.removeListener(onView);
      }
      host.remove();
      app.unmount();
      if (reader) original();
    }
    function lock(msg: { target: string; revoked: string }) {
      if (msg?.target === "revoke" && revoked(msg.revoked)) dispose();
    }
    chrome.runtime.onMessage.addListener(lock);
    const families = ["Arctic Geist", "Arctic Paper Mono"];
    for (const [i, base64] of ARCTIC_FONTS.entries()) {
      const font = new FontFace(
        families[i]!,
        Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)),
        { weight: i ? "100 800" : "100 900" },
      );
      document.fonts.add(font);
      void font.load();
    }

    if (reader) {
      css(document, ARCTIC_STYLE);
      document.documentElement.style.setProperty(
        "--type-sans",
        '"Arctic Geist",system-ui,sans-serif',
      );
      document.documentElement.style.setProperty("--type-mono", '"Arctic Paper Mono",monospace');
      document.title = initial.title + " · Arctic";
    }
    const root = (document.querySelector("article") ??
      document.querySelector("main") ??
      document.body) as HTMLDivElement;
    let changing = false;
    function missing() {
      if (afterRemoval || changing || !host.isConnected) return;
      void send(activeURL, { op: "clear" });
      dispose();
    }
    async function restore(token: string) {
      try {
        const next = await send(activeURL, { op: "restore", token });
        if (!next) throw Error("Save the article again to reopen it.");
        if (!host.isConnected) return;
        afterRemoval = undefined;
        render(next);
      } catch (error) {
        reportError(error);
      }
    }
    async function remove(undoSave?: SaveReceipt) {
      if (changing || !host.isConnected || afterRemoval) return;
      if (reader && window.parent !== window) {
        // The publisher overlay owns the Undo toast after the frame closes.
        window.parent.postMessage("arctic-remove", "*");
        return;
      }
      changing = true;
      try {
        const { token } = await send(activeURL, { op: "remove", undoSave });
        if (!host.isConnected) return;
        afterRemoval = dispose;
        if (token)
          showToast("Removed from library", {
            label: "Undo",
            done: "Restored",
            run: () => void restore(token),
          });
        render(null);
      } catch (error) {
        reportError(error);
      } finally {
        changing = false;
      }
    }
    function render(data: Snapshot | null) {
      app.render(
        <ToolPortal.Provider value={reader ? document.body : portal}>
          <Tooltip.Provider delay={500}>
            {!data ? (
              <Removed close={dispose} />
            ) : reader ? (
              <SavedStudy
                url={activeURL}
                initial={data}
                passage={passage}
                original={original}
                remove={remove}
                clock={<ActiveClock url={activeURL} />}
              />
            ) : (
              <Overlay
                root={root}
                initial={data}
                url={activeURL}
                remove={remove}
                missing={missing}
              />
            )}
            <Toaster portal={reader ? undefined : portal} />
          </Tooltip.Provider>
        </ToolPortal.Provider>,
      );
    }
    if (initial.newSave)
      showToast("Saved", {
        label: "Undo",
        done: "Removed",
        run: () => void remove(initial.newSave),
      });
    render(initial);
    if (reader) return;
    css(
      document,
      "::highlight(arctic-yellow){background:#f5c74080}::highlight(arctic-blue){background:#38a4d152}::highlight(arctic-sage){background:#4bab6f52}::highlight(arctic-rose){background:#e5688c52}",
    );
    timer = setInterval(() => {
      if (
        address(location.href) === url &&
        host.isConnected &&
        root.isConnected &&
        chrome.runtime.id
      )
        return;
      dispose();
      if (chrome.runtime.id) void send(activeURL, { op: "clear" });
    }, 500);
    if (!known)
      void send(url, { op: "position", position: savedPage(root, initial.body).position() }).catch(
        reportError,
      );
    else if (initial.position && getSelection()?.isCollapsed)
      restorePlace(initial.position.progress, initial.position, root);
  } catch (e) {
    chrome.runtime.onMessage.removeListener(onView);
    const dismiss = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    function close() {
      document.removeEventListener("keydown", dismiss);
      app.unmount();
      chrome.runtime.onMessage.removeListener(onView);
      host.remove();
    }
    document.addEventListener("keydown", dismiss);
    host.addEventListener("retry", close, { once: true });
    app.render(
      <div role="alert" className="save-error">
        <button aria-label="Dismiss" onClick={close}>
          <X size={14} />
        </button>
        {e instanceof Error ? e.message : "Could not save this article."}
        {e instanceof Error && e.message.startsWith("Connect the extension") && (
          <p>
            <button
              className="connect-action"
              onClick={() => {
                void chrome.runtime.sendMessage({ target: "worker", request: { op: "setup" } });
                close();
              }}
            >
              Connect to Arctic
            </button>
          </p>
        )}
      </div>,
    );
    if (!(e instanceof Error && e.message.startsWith("Connect the extension")))
      setTimeout(close, 6500);
  }
}
document.querySelector("arctic-tools")?.dispatchEvent(new Event("retry"));
if (!document.querySelector("arctic-tools")) void start();

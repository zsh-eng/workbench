import { useLayoutEffect, useRef, type MouseEvent, type PointerEvent } from "react";
import * as stylex from "@stylexjs/stylex";
import { Copy, Download, History, PenLine, Reply, MapPin, Captions } from "lucide-react";
import { t } from "../design/tokens.stylex";
import { saveAs } from "../vault/transfer";
import { openWebsite } from "../shell/navigation";
import { Option, useDismiss } from "./controls";
import type { JournalEvent } from "./model";
import type { Head, Journal } from "./store";
import { describe } from "./stream";

type Point = { x: number; y: number };
export type MenuTarget = { head: Head; anchor: HTMLElement; point?: Point };
export type Actions = (head: Head, anchor: HTMLElement, point?: Point, inspect?: boolean) => void;

// Let the browser own selection, links and vertical pans until a stationary hold wins.
export function useEntryPress(head: Head, actions: Actions) {
  const selected = useRef(false);
  const tracking = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(() => () => tracking.current?.abort(), [head]);
  return {
    onContextMenu(event: MouseEvent<HTMLElement>) {
      if ((event.target as Element).closest("a,input,textarea")) return;
      // WebKit selects a word between secondary pointerdown and contextmenu.
      // Retain only a selection the reader made before the click.
      const selection = window.getSelection();
      if (selection?.toString()) {
        if (selected.current || event.button !== 2) return;
        selection.removeAllRanges();
      }
      event.preventDefault();
      tracking.current?.abort();
      actions(head, event.currentTarget, { x: event.clientX, y: event.clientY });
    },
    onPointerDown(event: PointerEvent<HTMLElement>) {
      selected.current = !!window.getSelection()?.toString();
      if (
        event.pointerType === "mouse" ||
        !event.isPrimary ||
        event.button !== 0 ||
        (event.target as Element).closest("a,input,textarea,[role=slider]") ||
        window.getSelection()?.toString()
      )
        return;
      tracking.current?.abort();
      const tracker = (tracking.current = new AbortController());
      const { signal } = tracker;
      const node = event.currentTarget;
      const x = event.clientX,
        y = event.clientY;
      const press = !matchMedia("(prefers-reduced-motion: reduce)").matches
        ? node.animate([{ scale: "1" }, { scale: ".979" }], {
            duration: 330,
            easing: "ease-out",
            fill: "forwards",
          })
        : undefined;
      const timer = window.setTimeout(() => {
        tracker.abort();
        if (!node.isConnected || window.getSelection()?.toString()) return;
        // A touch released over a link or playback button must not also activate it.
        const guard = new AbortController();
        const clear = () => guard.abort();
        window.addEventListener(
          "click",
          (e) => {
            e.preventDefault();
            e.stopImmediatePropagation();
            clear();
          },
          { capture: true, signal: guard.signal },
        );
        window.addEventListener("pointerdown", clear, { capture: true, signal: guard.signal });
        window.setTimeout(clear, 1600);
        actions(head, node, { x, y });
      }, 385);
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        press?.cancel();
      });
      const stop = () => tracker.abort();
      for (const type of ["pointerup", "pointercancel", "pointerdown", "scroll", "blur"])
        window.addEventListener(type, stop, { signal, capture: true, passive: true });
      window.addEventListener(
        "pointermove",
        (e) => {
          if (Math.hypot(e.clientX - x, e.clientY - y) > 8) stop();
        },
        { signal, passive: true, capture: true },
      );
    },
  };
}
const s = stylex.create({
  menu: {
    position: "absolute",
    zIndex: 32,
    backgroundColor: t.pop,
    boxShadow: t.shadow,
    padding: 5,
    borderRadius: 13,
    width: 194,
    maxWidth: "calc(100% - 16px)",
    color: t.ink,
    overflowY: "auto",
    overscrollBehavior: "contain",
  },
  floating: { borderRadius: 19, width: 206, outlineStyle: "none" },
  shade: {
    position: "absolute",
    inset: 0,
    zIndex: 20,
    backgroundColor: "rgba(19,22,25,.18)",
    backdropFilter: "blur(7px)",
  },
  divider: { margin: "4px 7px", height: 1, backgroundColor: t.border },
});
export function EntryMenu({
  db,
  target,
  mobile,
  close,
  reply,
  edit,
  history,
  error,
  notify,
}: {
  db: Journal;
  target: MenuTarget;
  mobile: boolean;
  close: () => void;
  reply?: (row: JournalEvent) => boolean;
  edit: (row: JournalEvent) => void;
  history: () => void;
  error: (message: string) => void;
  notify: (message: string) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const { head, point, anchor } = target;
  const item = head.event,
    body = item.body;
  useDismiss(close, true);
  useLayoutEffect(() => {
    const menu = panel.current!;
    const page = menu.parentElement!.getBoundingClientRect();
    const trigger = anchor.getBoundingClientRect();
    const article = anchor.closest<HTMLElement>("[data-message]");
    if (!article || !anchor.isConnected) {
      close();
      return;
    }
    const bubble = article.querySelector<HTMLElement>("[data-bubble]") ?? article;
    const bounds = bubble.getBoundingClientRect();
    const height = Math.min(page.height, (window.visualViewport?.height ?? innerHeight) - page.top);
    menu.style.maxHeight = Math.max(90, height - (mobile ? 88 : 16)) + "px";
    const w = menu.offsetWidth,
      h = menu.offsetHeight;
    const left = mobile ? bounds.right - w : (point?.x ?? trigger.right - w);

    const top = mobile
      ? Math.min(bounds.bottom + 5, (point?.y ?? trigger.bottom) + 20)
      : (point?.y ?? trigger.bottom + 3);
    const y = Math.max(page.top + (mobile ? 64 : 8), Math.min(top, page.top + height - h - 9));
    menu.style.left = Math.max(8, Math.min(page.width - w - 8, left - page.left)) + "px";
    menu.style.top = y - page.top + "px";
    const animate = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dy = y - 5 - bounds.bottom;
    if (mobile) {
      bubble.style.position = "relative";
      bubble.style.zIndex = "21";
      bubble.style.translate = "0 " + dy + "px";
      if (animate) {
        bubble.animate(
          [
            { translate: "0 0", scale: ".98" },
            { translate: "0 " + dy + "px", scale: "1" },
          ],
          { duration: 190, easing: "cubic-bezier(.2,.8,.2,1)" },
        );
        menu.animate(
          [
            { opacity: 0, transform: "translateY(-6px) scale(.97)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: 145, easing: "ease-out" },
        );
      }
    }
    const handle = new AbortController();
    const opts = { capture: true, signal: handle.signal };
    const outside = (e: Event) => {
      if (!menu.contains(e.target as Node)) close();
    };
    window.addEventListener("pointerdown", outside, opts);
    const stream = article.closest<HTMLElement>("[data-stream]");
    const initial = stream?.scrollTop;
    stream?.addEventListener(
      "scroll",
      () => {
        if (stream.scrollTop !== initial) close();
      },
      opts,
    );
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Tab")
          requestAnimationFrame(() => {
            if (!handle.signal.aborted && !menu.contains(document.activeElement)) close();
          });
      },
      opts,
    );
    window.addEventListener("resize", close, opts);
    const stop = db.subscribe((n) => {
      if (n.messages.includes(item.message)) close();
    });
    if (mobile) menu.focus({ preventScroll: true });
    else menu.querySelector("button")?.focus({ preventScroll: true });
    return () => {
      stop();
      handle.abort();
      if (mobile) {
        bubble.style.removeProperty("position");
        bubble.style.removeProperty("z-index");
        bubble.style.removeProperty("translate");
        if (animate)
          bubble.animate([{ translate: "0 " + dy + "px" }, { translate: "0 0" }], {
            duration: 150,
            easing: "ease-out",
          });
      }
      if (menu.contains(document.activeElement))
        (anchor.matches("button")
          ? anchor
          : (article.querySelector<HTMLElement>("button:last-child") ?? article)
        ).focus({ preventScroll: true });
    };
  }, [anchor, point, mobile, close, db, item.message]);
  const fail = (reason: unknown) => {
    close();
    error(describe(reason));
  };
  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    notify("Copied");
    close();
  };
  const save = async (item: JournalEvent) => {
    const body = item.body;
    if (body.kind === "place" || body.kind === "text") return;
    const files =
      body.kind === "photos"
        ? body.photos.map((p) => ({ file: p.file, name: p.name }))
        : [
            {
              file: body.file,
              name:
                body.kind === "document"
                  ? body.title + ".md"
                  : "Recording." +
                    (body.file.type === "audio/mp4"
                      ? "m4a"
                      : body.file.type === "audio/ogg"
                        ? "ogg"
                        : "webm"),
            },
          ];
    for (const entry of files) {
      const blob = await db.object(entry.file);
      if (!blob) throw Error("The original file hasn’t downloaded yet.");
      if (!(await saveAs(blob, entry.name.replace(/[\p{Cc}/\\?%*:|"<>]/gu, "-")))) return;
    }
    close();
  };

  const transcript = body.kind === "voice" && body.transcript?.trim() ? body.transcript : "";
  return (
    <>
      {mobile && <div aria-hidden {...stylex.props(s.shade)} />}
      <div
        ref={panel}
        {...stylex.props(s.menu, mobile && s.floating)}
        tabIndex={-1}
        data-journal-menu=""
        role="group"
        aria-label="Message actions"
        onKeyDown={(e) => {
          if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
          e.preventDefault();
          e.stopPropagation();
          const items = [...e.currentTarget.querySelectorAll("button")];
          const i = items.indexOf(document.activeElement as HTMLButtonElement);
          items[
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? items.length - 1
                : (i + items.length + (e.key === "ArrowDown" ? 1 : -1)) % items.length
          ]?.focus();
        }}
      >
        {reply && (
          <Option
            glyph={Reply}
            label="Reply"
            onClick={() => {
              close();
              if (!reply(item)) error("Finish the current Journal action before replying.");
            }}
          />
        )}
        {body.kind === "place" && (
          <>
            <Option
              glyph={MapPin}
              label="Open in Maps"
              onClick={() => {
                close();
                void openWebsite(
                  "https://maps.apple.com/?ll=" + body.latitude + "," + body.longitude,
                  error,
                );
              }}
            />
            <Option
              glyph={Copy}
              label="Copy coordinates"
              onClick={() => void copy(body.latitude + ", " + body.longitude).catch(fail)}
            />
          </>
        )}
        <Option
          glyph={PenLine}
          label={
            head.tips.length > 1
              ? "Review edits"
              : body.kind === "document"
                ? "Edit document"
                : body.kind === "text"
                  ? "Edit"
                  : "Edit caption"
          }
          onClick={() => {
            close();
            if (head.tips.length > 1) history();
            else edit(item);
          }}
        />
        {transcript && (
          <Option
            glyph={Captions}
            label="Copy transcript"
            onClick={() => void copy(transcript).catch(fail)}
          />
        )}
        {(body.text || body.kind === "document") && (
          <Option
            glyph={Copy}
            label="Copy text"
            onClick={() =>
              void (
                body.kind === "document" ? db.markdown(item).then(copy) : copy(body.text)
              ).catch(fail)
            }
          />
        )}
        <div {...stylex.props(s.divider)} />
        {body.kind !== "text" && body.kind !== "place" && (
          <Option
            glyph={Download}
            label={body.kind === "document" ? "Export Markdown" : "Save original"}
            onClick={() => void save(item).catch(fail)}
          />
        )}
        <Option
          glyph={History}
          label="History"
          onClick={() => {
            close();
            history();
          }}
        />
      </div>
    </>
  );
}

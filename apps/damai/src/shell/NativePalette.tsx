import { useLayoutEffect, useEffectEvent, useRef, useState } from "react";
import type { ApplePalette } from "../design/platform";
import type { Option } from "./Palette";
import type { Mode } from "./workspace";

export type NativePresentation = { bridge: ApplePalette; fallback: () => void };
type Props = NativePresentation & {
  mode: Mode;
  title: string;
  prompt: string;
  query: string;
  choices: Option[];
  waiting: boolean;
  change: (mode: Mode, value: string) => void;
  choose: (row: Option) => void;
  dismiss: () => void;
};

function row(option: Option, mode: Mode) {
  const { hit, nameMatch } = option;
  // Keep offsets in UTF-16, the same unit as NSAttributedString.
  const start = hit?.highlights[0]?.from ?? 0;
  const offset = start > 28 ? start - 28 : 0;
  const snippet = hit?.snippet.slice(offset, offset + 192).replace(/[\r\n]/g, " ") ?? "";
  return {
    key: option.key,
    navigate: !!option.file && !option.command && !option.create && mode !== "trash",
    name: option.name.slice(0, 512),
    extra: snippet || (option.extra ?? "").slice(-256),
    folder: snippet ? (option.extra ?? "").slice(-256) : "",
    isSnippet: !!snippet,
    chosen: !!option.chosen,
    nameMatches: nameMatch ? [nameMatch] : [],
    matches:
      hit?.highlights
        .filter((x) => x.from >= offset && x.from < offset + snippet.length)
        .map((x) => ({ from: x.from - offset, to: Math.min(snippet.length, x.to - offset) })) ?? [],
  };
}

type Action = {
  session: string;
  op: string;
  mode: Mode;
  query: string;
  revision: number;
  index: number;
  key: string;
};

// UIKit owns the keyboard, scrolling and presentation. Reuse the exact worker,
// ranking, command validation and selection used by the desktop palette.
export function NativePalette({
  bridge,
  fallback,
  mode,
  prompt,
  title,
  query,
  choices,
  waiting,
  change,
  choose,
  dismiss,
}: Props) {
  const [session] = useState(() => crypto.randomUUID());
  const revision = useRef(0);
  const [count, extend] = useState(120);
  const onAction = useEffectEvent((event: Event) => {
    const data = (event as CustomEvent<Action>).detail;
    if (!data || data.session !== session) return;
    if (data.op === "dismiss") return dismiss();
    if (data.op === "query") {
      if (
        typeof data.query !== "string" ||
        (data.mode !== mode && !["open", "search", "commands"].includes(data.mode))
      )
        return;
      extend(120);
      change(data.mode, data.query);
      return;
    }
    if (data.op === "more") {
      if (data.revision === revision.current) extend((n) => n + 120);
      return;
    }
    if (data.op !== "pick") return;
    const option = choices[data.index];
    if (
      !waiting &&
      data.revision === revision.current &&
      data.mode === mode &&
      data.query === query &&
      option?.key === data.key &&
      option
    )
      choose(option);
    else dismiss();
  });
  useLayoutEffect(() => {
    const receive = (e: Event) => onAction(e);
    window.addEventListener("damai:palette", receive);
    return () => {
      window.removeEventListener("damai:palette", receive);
      void bridge.postMessage({ op: "close", session }).catch(() => {});
    };
  }, [bridge, session]);
  const fail = useEffectEvent(fallback);
  useLayoutEffect(() => {
    let alive = true;
    const failed = () => {
      if (alive) fail();
    };
    const state = {
      op: "show",
      session,
      mode,
      query,
      title,
      prompt,
      waiting,
      dark: document.documentElement.dataset.theme === "dark",
      revision: ++revision.current,
      more: !waiting && choices.length > count,
      rows: waiting ? [] : choices.slice(0, count).map((option) => row(option, mode)),
    };
    void bridge.postMessage(state).then((ok) => {
      if (!ok) failed();
    }, failed);
    return () => {
      alive = false;
    };
  }, [bridge, session, mode, query, title, prompt, choices, waiting, count]);
  return null;
}

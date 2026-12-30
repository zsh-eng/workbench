import {
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { AppleSidebar } from "../design/platform";
import type { Controller } from "./controller";
import type { State } from "./workspace";
import { flatten } from "./tree";

// UIKit owns scrolling and direct manipulation. Workbench owns the tree,
// folding, file identity and navigation. Row indices are valid for one
// snapshot only. No paths, note bodies or attachment bytes cross the bridge.
export function NativeSidebar({
  c,
  state,
  dark,
  channel,
  fallback,
}: {
  c: Controller;
  state: State;
  dark: boolean;
  channel: AppleSidebar;
  fallback: () => void;
}) {
  const { w } = c;
  const [session] = useState(() => crypto.randomUUID());
  const sent = useRef<string | undefined>(undefined);
  const { phase } = useSyncExternalStore(w.sync.subscribe, w.sync.snapshot);
  const warning = phase === "error" || phase === "locked";
  const file = w.active ?? "";
  const open = state.drawer === "left" && !state.layer;
  const blocked = !!state.layer || state.drawer === "right" || (state.zen && !open);
  const title = w.profile.name;
  const { expanded } = state.sidebar;
  const tree = w.fileTree(state.topology);
  const snapshot = useMemo(() => {
    const rows = flatten(tree, expanded);
    const set = new Set(expanded);
    const indices = new Map<string, number>();
    const labels = rows.map(({ name, depth, file, path }, i) => {
      if (file) indices.set(file, i);
      return file ? { name, depth } : { name, depth, expanded: set.has(path) };
    });
    return { rows, labels, indices, version: crypto.randomUUID() };
  }, [tree, expanded]);
  const selected = snapshot.indices.get(file) ?? -1;
  const fail = useEffectEvent(fallback);
  const receive = useEffectEvent(
    (data: { op: string; version?: string; index?: number; file?: string }) => {
      const { op, version, index } = data;
      const current = w.state;
      if (!current.mobile || current.layer || current.drawer === "right") return;
      if (op === "open") {
        if (data.file !== (w.active ?? "") || current.zen) return false;
        if (!current.drawer) w.update({ drawer: "left" });
        return true;
      }
      if (current.drawer !== "left") return;
      if (op === "close") return w.update({ drawer: undefined });
      if (op === "vault") {
        w.update({ drawer: undefined });
        return w.layer({ type: "actions", kind: "vault", at: { x: 16, y: 48 } });
      }
      if (op === "view.quickOpen" || op === "note.new" || op === "vault.import") return c.run(op);
      if (version !== snapshot.version || index === undefined || !Number.isSafeInteger(index))
        return;
      const row = snapshot.rows[index];
      if (!row || current.topology !== state.topology || current.sidebar.expanded !== expanded)
        return;
      const { file: id, path } = row;
      if (op === "actions") {
        w.update({ drawer: undefined });
        return w.layer({
          type: "actions",
          kind: id ? "file" : "folder",
          id,
          path,
          at: { x: 16, y: 48 },
        });
      }
      if (op !== "select") return;
      if (id) return c.open(id);
      w.sidebar({
        expanded: expanded.includes(path)
          ? expanded.filter((p) => p !== path)
          : [...expanded, path],
      });
    },
  );
  useLayoutEffect(() => {
    const event = (e: Event) => {
      const data = (e as CustomEvent).detail;
      if (data?.session === session && receive(data) === true) e.preventDefault();
    };
    window.addEventListener("damai:sidebar", event);
    return () => {
      window.removeEventListener("damai:sidebar", event);
      sent.current = undefined;
      void channel.postMessage({ op: "detach", session }).catch(() => {});
    };
  }, [channel, session]);
  useLayoutEffect(() => {
    let active = true;
    const message: Record<string, unknown> = {
      op: "sync",
      session,
      version: snapshot.version,
      open,
      blocked,
      file,
      selected,
      title,
      dark,
      warning,
    };
    if (open && w.treePosition.reveal) {
      const target = w.treePosition.takeReveal();
      message.reveal = snapshot.rows.findIndex((row) => row.path === target);
    }
    if (sent.current !== snapshot.version) {
      message.rows = snapshot.labels;
      sent.current = snapshot.version;
    }
    const fallback = () => {
      if (active) fail();
    };
    void channel.postMessage(message).then((ok) => {
      if (!ok) fallback();
    }, fallback);
    return () => {
      active = false;
    };
  }, [channel, session, snapshot, open, blocked, file, selected, title, dark, warning, w]);
  return null;
}

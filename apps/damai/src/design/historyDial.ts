import { useEffectEvent, useLayoutEffect, useState } from "react";
import type { HistorySession } from "../vault/history";

type Channel = { postMessage(payload: Record<string, unknown>): Promise<boolean> };
function bridge() {
  if (window.damaiNative?.platform !== "ios") return;
  return (window as Window & { webkit?: { messageHandlers?: { damaiHistory?: Channel } } }).webkit
    ?.messageHandlers?.damaiHistory;
}

// Controls are native siblings of the packaged view. Neither document text
// nor Loro state crosses this channel. Old swipes cannot address a new note.
export function useHistoryDial(
  mobile: boolean,
  session: HistorySession | undefined,
  stamps: readonly { title: string; caption: string }[],
  index: number,
  choose: (index: number) => void,
  dismiss: () => void,
) {
  const [channel, connect] = useState(bridge);
  const active = mobile && !!channel && !!session && session.rows.length > 1;
  const current = useEffectEvent(() => index);
  const action = useEffectEvent((op: string, n: number) => {
    if (op === "close") dismiss();
    else if (op === "seek" && Number.isInteger(n)) choose(n);
  });
  useLayoutEffect(() => {
    if (!active || !channel || !session) return;
    const token = crypto.randomUUID();
    const handle = (e: Event) => {
      const data = (e as CustomEvent).detail;
      if (data?.session === token) action(data.op, data.index);
    };
    window.addEventListener("damai:history", handle);
    const stops = session.rows.map(({ magnitude }, i) => ({ ...stamps[i], magnitude }));
    let listening = true;
    const fallback = () => {
      if (listening) connect(undefined);
    };
    void channel
      .postMessage({
        op: "show",
        session: token,
        stops,
        index: current(),
        dark: document.documentElement.dataset.theme === "dark",
      })
      .then((ok) => {
        if (!ok) fallback();
      }, fallback);
    return () => {
      listening = false;
      window.removeEventListener("damai:history", handle);
      void channel.postMessage({ op: "close", session: token }).catch(() => {});
    };
  }, [channel, active, session, stamps]);
  return active;
}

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
  const select = useEffectEvent(choose);
  const close = useEffectEvent(dismiss);
  useLayoutEffect(() => {
    if (!active || !channel || !session) return;
    const token = crypto.randomUUID();
    let listening = true;
    let sequence = 0;
    const handle = (e: Event) => {
      const data = (e as CustomEvent).detail;
      if (!listening || data?.session !== token) return;
      if (data.op === "close") {
        listening = false;
        close();
        return;
      }
      const { index: next, sequence: serial } = data;
      if (
        data.op !== "seek" ||
        !Number.isSafeInteger(next) ||
        next < 0 ||
        next >= session.rows.length
      )
        return;
      // A newer native seek may overtake a busy preview. Preserve the
      // original unnumbered events for an older native host.
      if (serial !== undefined) {
        if (!Number.isSafeInteger(serial) || serial <= sequence) return;
        sequence = serial;
      }
      select(next);
    };
    window.addEventListener("damai:history", handle);
    const stops = session.rows.map(({ magnitude }, i) => ({ ...stamps[i], magnitude }));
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

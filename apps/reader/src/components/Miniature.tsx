import { cacheEarlyImage } from "@/lib/cache-early-image";
import { useState, type ReactNode } from "react";
import highlights from "@/assets/miniature-highlights.webp";
import notes from "@/assets/miniature-notes.webp";
import sessions from "@/assets/miniature-sessions.webp";
import { useDebugEnabled } from "@/lib/debug-preference";
import "./miniature.css";

const sheets = { highlights, notes, sessions };
export type Subject = keyof typeof sheets;

// Keep the existing print marks outside the experiment, including offline
// when the optional study sheets aren't available.
export function Miniature({
  subject,
  className,
  children,
}: {
  subject: Subject;
  className: string;
  children?: ReactNode;
}) {
  const enabled = useDebugEnabled();
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  if (!enabled || state === "failed") return children;
  return (
    <span className={`miniature ${className}`} aria-hidden data-miniature={subject}>
      <img
        alt=""
        ref={import.meta.env.PROD ? cacheEarlyImage : undefined}
        src={sheets[subject]}
        draggable={false}
        onLoad={() => setState("ready")}
        onError={() => setState("failed")}
        data-ready={state === "ready" || undefined}
      />
    </span>
  );
}

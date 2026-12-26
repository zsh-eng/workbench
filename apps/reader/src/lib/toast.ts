import { dismissLiftToast, showLiftToast, type LiftToast } from "@/components/ui/lift-toast";
import { CircleCheck, OctagonX, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** What a toast may carry besides its words. */
export interface ToastExtras {
  /** One subject keeps one toast: a toast with the same id changes in place. */
  id?: string;
  /** A second line: what to do. The message is then the bold first line. */
  description?: ReactNode;
  /** Milliseconds on screen. */
  duration?: number;
  /** One thing to do about it. Choosing it closes the toast. */
  action?: { label: string; onClick: () => void };
}

const DEFAULT_MS = 3000;

function show(
  message: ReactNode,
  { id, description, duration, action }: ToastExtras = {},
  icon?: LucideIcon,
  tone: "default" | "error" = "default",
): LiftToast {
  return showLiftToast({
    id,
    title: description ? message : undefined,
    message: description ?? message,
    icon,
    tone,
    duration: duration ?? (action || tone === "error" ? 8000 : DEFAULT_MS),
    action: action && { label: action.label, onSelect: action.onClick },
  });
}

/**
 * Says what happened, in Reader's toast (components/ui/lift-toast.tsx):
 * `toast.success` with a check, `toast.error` with a stop sign, `toast`
 * itself with no icon. `toast.dismiss` sends one away by its id, or all.
 */
export const toast = Object.assign(
  (message: ReactNode, extras?: ToastExtras) => show(message, extras),
  {
    success: (message: ReactNode, extras?: ToastExtras) => show(message, extras, CircleCheck),
    error: (message: ReactNode, extras?: ToastExtras) => show(message, extras, OctagonX, "error"),
    dismiss: dismissLiftToast,
  },
);

import { toast as notify } from "@/lib/toast";
import type { ReactNode } from "react";

interface ToastOptions {
  message: ReactNode;
  /** A second line: what happened, and what to do. */
  description?: ReactNode;
  variant?: "default" | "destructive";
  duration?: number;
  /** One subject keeps one toast: a toast with the same id changes in place. */
  id?: string;
  /** One thing to do about it. Choosing it closes the toast. */
  action?: { label: string; onClick: () => void };
}

/** App notifications use one message, with optional actions. */
function toast({ message, variant, ...extras }: ToastOptions) {
  return (variant === "destructive" ? notify.error : notify.success)(
    message,
    extras,
  );
}

function dismiss(id: string) {
  notify.dismiss(id);
}

export function useToast() {
  return { toast, dismiss };
}

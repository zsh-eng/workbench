import { createContext } from "react";
import type { bind } from "./bind";

/** Only the first reading prompt for the newly imported book receives its jacket. */
export interface IncomingJacket {
  bookId: string;
  paint: Awaited<ReturnType<typeof bind>>;
  onReady: () => void;
}

export const IncomingJacketContext = createContext<IncomingJacket | undefined>(undefined);

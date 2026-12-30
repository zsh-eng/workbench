import type { NormalizedRect } from "textglide";
import type { Mark, Edition, Paper, Anchor, Position } from "../model";
import type { Library } from "../library";
export type Selection = {
  quote: string;
  anchors: Anchor[];
  article?: Mark["article"];
  kind?: Mark["kind"];
  x: number;
  y: number;
  clear: () => void;
};
export type Bubble = Selection & { mark?: Mark };
export type Jump = { mark?: Mark; page?: number; region?: NormalizedRect };
export interface Navigation {
  host: HTMLElement | null;
  page: number;
  close: () => void;
  picked: () => void;
  find: () => void;
}
export interface Surface {
  nav: Navigation;
  contents: boolean;
  closeContents: () => void;
  paper: Paper;
  edition: Edition;
  library: Library;
  marks: Mark[];
  jump?: Jump;
  initial: Position;
  zoom: number;
  query: string;
  hit: number;
  hits: (total: number) => void;
  progress: (changes: Partial<Position>) => void;
  select: (selection: Bubble | null) => void;
  report: (text: string) => void;
}
export type Panel = "notes" | "details" | null;

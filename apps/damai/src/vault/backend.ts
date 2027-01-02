import type { ImageFrames } from "./imageFrames";
import type { Entry } from "./types";
import type { Edit } from "./records";
import type { Commit, Draft, Listener, Vault } from "./store";

// A committed value has stable identity until an observed change. Implementations
// publish changes only after the write is durable. Editors never own sync cursors.
export interface VaultBackend {
  readonly key: string;
  readonly actor: string;
  readonly entries: ReadonlyMap<string, Entry>;
  readonly folders?: readonly string[];
  readonly images: ImageFrames;
  readonly replica?: Vault;
  readonly writeDraft?: (draft: Draft) => Promise<Entry>;
  // An external writer can change the backend independently of this tab.
  // close() must stop notifications and release any resources held by watch().
  watch?(problem: (e: unknown) => void, conflict: (file: Entry, original: string) => void): void;
  readonly skipped?: number;
  live(): Entry[];
  byPath(path: string, except?: string): Entry | undefined;
  conflicts(path: string, moving?: Entry): boolean;
  subscribe(listener: Listener): () => void;
  refresh(ids?: string[]): Promise<void>;
  close(): void;
  object(digest: string): Promise<Blob | undefined>;
  commit(items: readonly Entry[], options?: Commit): Promise<Entry[]>;
  observeText?(id: string, displayed: () => Entry | undefined): () => void;
  editsFrom?(before: Entry): Edit[] | undefined;
  nextDraftOrder(): number;
  saveDraft(draft: Draft): Promise<unknown>;
  candidates(): Promise<Iterable<Pick<Draft, "actor" | "id" | "at">>>;
  claimDraft(actor: string, id: string, before?: number): Promise<Draft | "busy" | undefined>;
}

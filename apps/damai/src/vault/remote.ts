import type { AgentFeed } from "./agent-feed";
import type { Hub } from "./types";
import type { Vault, Binding } from "./store";

// A provider owns its transport and merge protocol. Secrets live in the
// session, never in Hub, Binding, synchronized entries or settings.
export interface Remote {
  readonly hub: Hub;
  readonly origin: string;
  watch?(changed: (high: number) => void): () => void;
  watchAgents?(feed: AgentFeed, changed: (high: number) => void): void;
  initialize?(signal: AbortSignal): Promise<void>;
  exchange(vault: Vault, generation: string, signal: AbortSignal): Promise<Binding>;
}
export class RemoteLocked extends Error {}

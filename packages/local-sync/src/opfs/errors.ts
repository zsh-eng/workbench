/** Stable application decisions across the worker boundary. IO failures
 * can have an ambiguous commit outcome. Re-read before retrying an edit. */
export type ReplicaErrorCode =
  | "profile_changed"
  | "epoch_changed"
  | "conflict"
  | "quota"
  | "corrupt"
  | "unavailable"
  | "closed"
  | "busy"
  | "storage";

export class ReplicaError extends Error {
  readonly code: ReplicaErrorCode;
  constructor(code: ReplicaErrorCode, message: string) {
    super(message);
    this.name = "ReplicaError";
    this.code = code;
  }
}

export function errorCode(error: unknown): ReplicaErrorCode {
  if (error instanceof ReplicaError) return error.code;
  if (error instanceof Error) {
    if (error.name === "QuotaExceededError") return "quota";
    if (
      ["NotAllowedError", "SecurityError", "NotSupportedError"].includes(
        error.name,
      )
    )
      return "unavailable";
  }
  return "storage";
}

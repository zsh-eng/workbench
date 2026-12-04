import type { FileDiffMetadata, ParsedPatch } from "@pierre/diffs";

type ParsePatchFiles = (patch: string, options?: { throwOnError?: boolean }) => ParsedPatch[];

let loader: Promise<ParsePatchFiles> | undefined;

/** Loads `@pierre/diffs` on first patch parse so CLI/host startup stays fast. */
export function loadPatchParser(): Promise<ParsePatchFiles> {
  return (loader ??= import("@pierre/diffs").then((mod) => mod.parsePatchFiles));
}

export type { FileDiffMetadata, ParsedPatch, ParsePatchFiles };

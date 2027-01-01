/** Wraps a cited passage in `<quote>...</quote>` tags so its position relative
 * to surrounding user text is preserved for both the editor and the agent. */
export function encodeInlineQuote(text: string): string {
  // Add one escape even when the passage itself shows an escaped tag.
  const cleaned = text.trim().replace(/<([\\]*\/quote>)/gi, "<\\$1");
  return cleaned ? `<quote>${cleaned}</quote>` : "";
}

/** Decodes an encoded `<quote>` body back into readable text. */
export function decodeInlineQuote(raw: string): string {
  return raw.replace(/<\\([\\]*\/quote>)/gi, "<$1").trim();
}

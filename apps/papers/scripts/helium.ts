// Expose only a fixed category. Provider diagnostics can contain page text.
export const filtered = "Helium declined the request. Review the source without retrying.";

export function providerReply(code: number, stdout: string, stderr: string) {
  const failure = (message: string) => {
    const denied = /filtered because it may contain material|copyrighted works/i;
    return Error(denied.test(stdout) || denied.test(stderr) ? filtered : message);
  };
  if (code !== 0) throw failure("Antigravity exited with code " + code + ".");
  let result;
  try {
    result = JSON.parse(stdout);
  } catch {
    throw failure("Unexpected Antigravity response format.");
  }
  if (
    result?.status !== "SUCCESS" ||
    typeof result.response !== "string" ||
    !result.response.trim()
  )
    throw failure("No usable response from Antigravity.");
  return result.response.trim() as string;
}

// A paper itself may start "I cannot reproduce these results." Require
// an explicit request failure or a refusal to transcribe the supplied text.
export function declined(text: string) {
  const start = text.trimStart().slice(0, 400).replace(/\s+/g, " ");
  if (/^ERROR:/i.test(start)) return true;
  const refusal = start
    .replace(/^(?:I(?:['’]m| am) sorry|I apologize|sorry)[,.:! ]+(?:but )?/i, "")
    .match(/^I(?: (?:cannot|can['’]t|couldn['’]t|could not)|(?:['’]m| am) unable to) (.+)/i);
  if (!refusal) return false;
  const action = refusal[1].match(
    /^(read|transcribe|reproduce|provide|copy|fulfill|comply with|help with) (.+)/i,
  );
  if (!action) return false;
  if (
    /^(transcribe|comply with|help with)$/i.test(action[1]) &&
    /^(this|that|it)(?:[.!]|$)/i.test(action[2])
  )
    return true;
  const subject = action[2].replace(
    /^(?:(?:a|an|the|this|that|these|those|your|full|complete|entire|exact|verbatim|word-for-word|copyrighted|supplied|provided|attached|requested|scanned) )+/i,
    "",
  );
  return /^(?:pages?|text|content|material|transcript(?:ion)?|document|pdf|scan|image|request)\b/i.test(
    subject,
  );
}

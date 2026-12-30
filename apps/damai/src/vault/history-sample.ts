import { examples } from "./sample";
import type { Entry } from "./types";

// Fictional drafts for the untouched opening page of Fieldwork only.
// These are never inserted into a vault, dated or sent to another device.
export function sampleDrafts(vaultKey: string, entry: Entry) {
  const [path, final] = examples[0];
  if (
    vaultKey !== "sample" ||
    entry.snapshot ||
    entry.editedAt.n !== 1 ||
    entry.path !== path ||
    entry.text !== final
  )
    return [];

  const [title, lead, drawing, heading, reef, clicks, quote, take, next, tasks] = final
    .trimEnd()
    .split("\n\n");
  const draft = (...paragraphs: string[]) => paragraphs.join("\n\n") + "\n";
  const field = "# Pool 3, falling tide";
  const listen = "03:14 — A click at the left edge of the pool. Then another, closer to the sea.";
  const question = "Can you tell how far a sound has travelled with your eyes shut?";
  const rough = "I came here to record silence. Back in the room I could hear the fridge running.";
  const plan = "- [ ] Mark the waterline on the sketch\n- [ ] Bring a second microphone";
  return [
    draft(field, listen),
    draft(field, listen, question),
    draft(field, reef, listen, question),
    draft(title, rough, reef, listen, question),
    draft(title, lead, heading, reef, listen, question),
    draft(title, lead, heading, reef, clicks, question),
    draft(title, lead, heading, reef, clicks, quote),
    draft(title, lead, heading, reef, clicks, quote, take),
    draft(title, lead, heading, reef, clicks, quote, take, next, plan),
    draft(title, lead, drawing, heading, reef, clicks, quote, take, next, plan),
    draft(
      title,
      lead,
      drawing,
      heading,
      reef,
      clicks,
      quote,
      take,
      next,
      tasks.replace("[x]", "[ ]"),
    ),
  ];
}

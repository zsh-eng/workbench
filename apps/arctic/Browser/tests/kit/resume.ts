import type { KitContext } from "../../../../../packages/agent-kit/kit";
import { identity, paragraphs, phone } from "../phone";
import account from "./account";

/** A phone stopped at paragraph six. Open the same article on a desktop. */
export default async function resume(kit: KitContext) {
  await account(kit);
  const id = identity("https://example.com/floe");
  await phone(kit.context.request, "arctic-reading").push([
    {
      key: `session/position/${id}/iphone`,
      value: JSON.stringify({
        index: 6,
        anchor: paragraphs(6).split("<p>")[6]!.replace("</p>", ""),
        fraction: 0,
        progress: 0.42,
        savedAt: Date.now(),
      }),
    },
  ]);
}

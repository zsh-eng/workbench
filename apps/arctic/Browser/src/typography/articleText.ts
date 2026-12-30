/** The same text stream for an inert cached copy and the displayed prose.
 * Inline elements don't split a word or phrase. Keep block boundaries and
 * UTF-16 offsets, so matching an emphasis or link needs no DOM edits. */
export function passages(root: Node) {
  const parts: { id: string; text: string; nodes: Text[] }[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let previous: Element | null | undefined;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (parent?.closest("script,style,template,noscript,[hidden]")) continue;
    const block =
      parent?.closest(
        "p,li,h1,h2,h3,h4,h5,h6,pre,td,th,blockquote,figcaption,div,section",
      ) ?? null;
    if (block !== previous) {
      parts.push({ id: String(parts.length), text: "", nodes: [] });
      previous = block;
    }
    const part = parts.at(-1)!;
    part.text += (node as Text).data;
    part.nodes.push(node as Text);
  }
  return parts;
}

export function rangeAt(nodes: Text[], start: number, end: number) {
  const range = document.createRange();
  let offset = 0;
  for (const node of nodes) {
    const next = offset + node.length;
    if (start >= offset && start < next) range.setStart(node, start - offset);
    if (end <= next) {
      range.setEnd(node, end - offset);
      return range;
    }
    offset = next;
  }
}

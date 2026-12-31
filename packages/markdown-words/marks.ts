// Shared by the Words tree and source-backed previews. Only exact
// formatting tokens can become markup. No imported attributes survive.
export const marks = new Map([
  ["b", "strong"],
  ["strong", "strong"],
  ["i", "em"],
  ["em", "em"],
  ["del", "del"],
  ["s", "del"],
  ["kbd", "kbd"],
  ["sup", "sup"],
  ["sub", "sub"],
  ["code", "code"],
  ["br", "br"],
  ["wbr", "wbr"],
]);

export function inlineMark(html: string) {
  const tag = /^<(\/?)([a-z]+)\s*\/?>$/i.exec(html);
  const name = tag?.[2]?.toLowerCase() ?? "";
  const mark = marks.get(name);
  return mark ? { name, mark, closing: Boolean(tag?.[1]) } : undefined;
}

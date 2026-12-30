import type { CommentThread, CommentAnchor } from "@/v2/behaviors/markdown-comments";
import type { SelectedWords } from "@/v2/behaviors/selection-comment";

interface UnsentComment {
  words: SelectedWords;
  source: string;
  body: string;
}

// A file can reuse a footnote number. Only restore a reply to the same
// first message, just as the writer checks before replaying an edit.
export const replyKey = (thread: CommentThread) => JSON.stringify([thread.id, thread.messages[0]]);

/** The window, not a mounted document, owns unsubmitted text. Nothing is
 * written to the file or to browser storage. Only nonempty fields remain. */
export function createDocumentDrafts() {
  const lines = new Map<string, { anchor: CommentAnchor; body: string; quote?: string }>();
  const comments = new Map<string, UnsentComment>();
  const replies = new Map<string, Map<string, string>>();
  return (file: string) => ({
    linePaths: () =>
      Array.from(lines.keys())
        .filter((key) => key.startsWith(file + "\0"))
        .map((key) => key.slice(file.length + 1)),
    line: (path: string) => lines.get(file + "\0" + path),
    editLine(anchor: CommentAnchor, body: string, quote?: string) {
      const key = file + "\0" + anchor.path;
      if (body) lines.set(key, { anchor, body, quote });
      else lines.delete(key);
    },
    comment: () => comments.get(file),
    editComment(next?: UnsentComment) {
      if (next?.body) comments.set(file, next);
      else comments.delete(file);
    },
    reply: (id: string) => replies.get(file)?.get(id),
    editReply(id: string, text: string) {
      const list = replies.get(file) ?? new Map<string, string>();
      list.delete(id);
      if (text) list.set(id, text);
      if (list.size) replies.set(file, list);
      else replies.delete(file);
    },
    active(threads: readonly CommentThread[]) {
      const list = replies.get(file);
      if (!list) return;
      const latest = Array.from(list.keys()).at(-1);
      return threads.find((thread) => replyKey(thread) === latest)?.id;
    },
  });
}

export type DocumentDrafts = ReturnType<ReturnType<typeof createDocumentDrafts>>;

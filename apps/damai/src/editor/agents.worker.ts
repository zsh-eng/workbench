import { openNote } from "../vault/records";
import { resolveSelection } from "../vault/presence";
import type { SelectionJob, SelectionReply } from "./agent-positions";

// Most cursor reports move over an unchanged revision. Decode a snapshot
// once, regardless of how many agents or splits point at it.
const cached = new Map<
  number,
  { note: Awaited<ReturnType<typeof openNote>>; file: string; text: string; size: number }
>();
let bytes = 0;
const budget = 8 * 1024 * 1024;
function release(key: number) {
  const doc = cached.get(key);
  if (doc) {
    bytes -= doc.size;
    doc.note.close();
    cached.delete(key);
  }
}
async function resolve(job: SelectionJob): Promise<SelectionReply> {
  const { base, key, agents, request } = job;
  const reply: SelectionReply = { request, cached: false, marks: [] };
  let entry = cached.get(key);
  if (!entry) {
    if (!base) return { ...reply, missing: true };
    const size = 2 * (base.text.length + (base.snapshot?.length ?? 0));
    while (cached.size && (bytes + size > budget || cached.size >= 4))
      release(cached.keys().next().value!);
    entry = { note: await openNote(base), file: base.id, text: base.text, size };
    if (size <= budget) {
      cached.set(key, entry);
      bytes += size;
    }
  } else {
    cached.delete(key);
    cached.set(key, entry);
  }
  reply.cached = cached.has(key);
  try {
    for (const { file, session, kind, label, selection, seq } of agents) {
      if (file !== entry.file) continue;
      try {
        const offsets = resolveSelection(entry.note, entry.text, selection);
        if (offsets)
          reply.marks.push({
            session,
            label,
            kind,
            seq,
            report: request,
            ...offsets,
          });
      } catch {
        /* An unreadable remote position cannot interrupt the writer. */
      }
    }
  } finally {
    if (!reply.cached) entry.note.close();
  }
  return reply;
}
let queue = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<SelectionJob | { release: number }>) => {
  queue = queue.then(async () => {
    if ("release" in data) return release(data.release);
    let reply: SelectionReply;
    try {
      reply = await resolve(data);
    } catch {
      reply = { request: data.request, cached: false, marks: [] };
    }
    postMessage(reply);
  });
};

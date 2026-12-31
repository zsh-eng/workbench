// Whole-note imports and agent edits have no editor transactions. Keep
// the original Loro character IDs wherever text is retained. Offsets are
// UTF-16, matching CodeMirror, Loro's JavaScript API and native NSRange.
type MutableText = {
  insert(at: number, text: string): void;
  delete(at: number, count: number): void;
  update(text: string, options: { useRefinedDiff: boolean; timeoutMs: number }): void;
};

export function reconcileText(target: MutableText, before: string, after: string) {
  if (/[\ud800-\udfff]/u.test(after) || /[\ud800-\udfff]/u.test(before))
    throw Error("Incomplete Unicode character.");
  if (before === after) return;
  // Refinement combines nearby changes, including short retained runs.
  // Keep it disabled so XabcY → ZabcW leaves the IDs of abc alone.
  function update() {
    try {
      target.update(after, { useRefinedDiff: false, timeoutMs: 250 });
    } catch (cause) {
      throw Error("Couldn’t compare these versions. Try a smaller edit.", { cause });
    }
  }
  if (Math.max(before.length, after.length) < 2048) return update();
  const adding = before.length < after.length;
  const small = adding ? before : after,
    large = adding ? after : before;
  // A large paste or deletion is often a single splice. Removing the
  // shared ends also protects the first and last partial lines.
  let a = 0,
    end = small.length;
  while (a < end && small[a] === large[a]) a++;
  if (a && /[\ud800-\udbff]/.test(small[a - 1])) a--;
  const gap = large.length - small.length;
  while (end > a && small[end - 1] === large[end - 1 + gap]) end--;
  if (/[\udc00-\udfff]/.test(small[end] ?? "")) end++;
  const kept = small.slice(a, end);
  const at = large.indexOf(kept, a);
  if (at >= a && at <= a + gap) {
    // Insert or delete from the right to keep earlier offsets valid.
    swap(end, end, at + kept.length, end + gap);
    swap(a, a, a, at);
    return;
  }
  // Replacing a sentence with a large document can make edit-distance
  // search quadratic. Match the retained characters in order and issue
  // edits in reverse so that earlier offsets stay valid.
  const spans = kept.length + gap < 2048 ? undefined : retained(kept, large.slice(a, end + gap));
  if (!spans) return update();
  let i = end,
    j = end + gap;
  for (const [s, l, size] of spans) {
    swap(a + s + size, i, a + l + size, j);
    i = a + s;
    j = a + l;
  }
  swap(a, i, a, j);
  function swap(from: number, to: number, start: number, stop: number) {
    const pos = adding ? from : start;
    const count = adding ? to - from : stop - start;
    const value = adding ? large.slice(start, stop) : small.slice(from, to);
    if (count) target.delete(pos, count);
    if (value) target.insert(pos, value);
  }
}

// The longest *substring* may be a repeated phrase appended at the
// end. Jumping there would erase IDs between the matches and could
// undo a phone's offline deletion. Find a longest in-order subsequence
// instead (Hunt–Szymanski). Match whole Unicode scalars at UTF-16 offsets.
function retained(small: string, large: string) {
  if (small.length > 0xffff) return;
  const positions = new Map<number, number[]>();
  const step = (scalar: number) => (scalar > 0xffff ? 2 : 1);
  for (let i = 0; i < small.length;) {
    const c = small.codePointAt(i)!;
    const matches = positions.get(c);
    if (matches) matches.push(i);
    else positions.set(c, [i]);
    i += step(c);
  }
  // Ten bytes per possible pair. Allow at most 20 MiB for tracing
  // repeated letters. Fall back before mutating the document.
  let pairs = 0;
  for (let j = 0; j < large.length;) {
    const c = large.codePointAt(j)!;
    pairs += positions.get(c)?.length ?? 0;
    if (pairs > 2 * 1024 * 1024) return;
    j += step(c);
  }
  const left = new Uint16Array(pairs),
    right = new Uint32Array(pairs),
    previous = new Int32Array(pairs);
  // tails[k] is the best endpoint of a k-character match so far.
  // Scan equal letters right to left to use each character only once.
  const tails = [-1];
  let count = 0;
  for (let j = 0; j < large.length;) {
    const c = large.codePointAt(j)!;
    const matches = positions.get(c);
    if (matches)
      for (let n = matches.length - 1; n >= 0; n--) {
        const i = matches[n];
        let lo = 1,
          hi = tails.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (left[tails[mid]] < i) lo = mid + 1;
          else hi = mid;
        }
        if (lo < tails.length && left[tails[lo]] === i) continue;
        left[count] = i;
        right[count] = j;
        previous[count] = tails[lo - 1];
        tails[lo] = count++;
      }
    j += step(c);
  }
  const spans: [number, number, number][] = [];
  for (let k = tails.at(-1)!; k >= 0; k = previous[k]) {
    const a = left[k],
      b = right[k],
      size = step(small.codePointAt(a)!);
    const last = spans.at(-1);
    if (last && last[0] === a + size && last[1] === b + size) {
      last[0] = a;
      last[1] = b;
      last[2] += size;
    } else spans.push([a, b, size]);
  }
  return spans;
}

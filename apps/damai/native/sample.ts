// The iOS app reads the same sample pages without shipping a web runtime.
// Drafts are presentation-only and their times are relative to the seed date.
import { span } from "../src/vault/history";
import { historyExamples } from "../src/vault/history-examples";
import { exampleTime } from "../src/vault/history-sample";
import { examples, sampleInterval, soundings } from "../src/vault/sample";

const notes = examples.map(([path, text]) => {
  const example = historyExamples.find((entry) => entry.path === path);
  const drafts = example?.drafts(text) ?? [];
  if (drafts.length !== (example?.edits ?? 0)) throw Error("Invalid history for " + path);
  const history = drafts.length
    ? [...drafts, text].map((body, i) => ({
        text: body,
        offset: exampleTime(0, drafts.length - i),
        magnitude: span(drafts[i - 1] ?? "", body),
      }))
    : [];
  return { path, text, history };
});

process.stdout.write(JSON.stringify({ notes, interval: sampleInterval, soundings: soundings() }));

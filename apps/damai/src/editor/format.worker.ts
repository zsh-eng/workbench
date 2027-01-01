import { loadOxfmt } from "./oxfmt";
import { formatSource, type FormatRequest, type FormatResult } from "./format-source";

// Start loading even for large fences prepared without text. A failed fetch can be retried on demand.
void loadOxfmt().catch(() => {});

self.onmessage = async ({ data }: MessageEvent<FormatRequest>) => {
  let result: FormatResult;
  try {
    result = await formatSource(data);
  } catch {
    result = { error: "Couldn’t load the formatter." };
  }
  self.postMessage(result);
};

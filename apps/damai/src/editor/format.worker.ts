import { formatSource, type FormatRequest, type FormatResult } from "./format-source";

self.onmessage = async ({ data }: MessageEvent<FormatRequest>) => {
  let result: FormatResult;
  try {
    result = await formatSource(data);
  } catch {
    result = { error: "Couldn’t load the formatter." };
  }
  self.postMessage(result);
};

import { loadOxfmt } from "./oxfmt";
import { formatSource, type FormatRequest, type FormatResult } from "./format-source";

// Preload the engine only. Document text arrives exclusively on command.
void loadOxfmt().catch(() => {});

self.onmessage = async ({ data }: MessageEvent<FormatRequest>) => {
  let result: FormatResult;
  try {
    const engine = await loadOxfmt();
    result = formatSource(engine, data);
    // Linear memory can grow but cannot shrink between commands.
    if (engine.memory.buffer.byteLength > 8 * 1024 * 1024) result.recycle = true;
  } catch {
    result = { error: "Couldn’t load the formatter.", recycle: true };
  }
  self.postMessage(result);
};

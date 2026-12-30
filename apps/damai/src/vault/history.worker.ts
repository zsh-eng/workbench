import { historyIndex, type HistoryInput, type HistoryResponse } from "./history-index";

let index: Awaited<ReturnType<typeof historyIndex>> | undefined;

self.onmessage = async ({ data }: MessageEvent<HistoryInput | string>) => {
  let reply: HistoryResponse;
  try {
    if (typeof data !== "string") {
      index = await historyIndex(data);
      reply = { rows: index.rows, limited: index.limited };
    } else {
      if (!index) throw Error("History is unavailable.");
      reply = { text: index.read(data) };
    }
  } catch (error) {
    reply = { error: error instanceof Error ? error.message : "Couldn't read this version." };
  }
  postMessage(reply);
};

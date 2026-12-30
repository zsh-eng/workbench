import { changeText, EngineUnavailable } from "../vault/records";
import type { Draft } from "../vault/store";

self.onmessage = async (event: MessageEvent<Draft>) => {
  const { token, base, text, actor, at } = event.data;
  try {
    const entry = await changeText(base, text, actor, at);
    postMessage({ token, entry });
  } catch (error) {
    postMessage({
      token,
      retry: error instanceof EngineUnavailable,
      error: error instanceof Error ? error.message : "Could not save changes.",
    });
  }
};

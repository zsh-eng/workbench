// One instance per worker. A worker handles only one command at a time.
export type Engine = {
  memory: WebAssembly.Memory;
  reserve(bytes: number): number;
  format(width: number): number;
  output(): number;
};

async function loadEngine() {
  const response = await fetch(new URL("./oxfmt.wasm", import.meta.url));
  if (!response.ok) throw Error("Oxfmt unavailable");
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
  return instance.exports as unknown as Engine;
}

let engine: Promise<Engine> | undefined;
export function loadOxfmt() {
  return (engine ??= loadEngine().catch((error) => {
    engine = undefined;
    throw error;
  }));
}

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function format(engine: Engine, language: string, input: string, tabWidth: number) {
  const bytes = encoder.encode(language + "\0" + input);
  // Both reserve and format can grow memory and invalidate earlier views.
  const start = engine.reserve(bytes.length);
  new Uint8Array(engine.memory.buffer, start, bytes.length).set(bytes);
  const length = engine.format(tabWidth);
  if (length < 0) throw new SyntaxError("Invalid source");
  return decoder.decode(new Uint8Array(engine.memory.buffer, engine.output(), length));
}

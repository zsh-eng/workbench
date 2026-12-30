import { createIndexHandler, type Request } from "./controller";

const receive = createIndexHandler((reply) => globalThis.postMessage(reply));
globalThis.onmessage = (event: MessageEvent<Request>) => receive(event.data);

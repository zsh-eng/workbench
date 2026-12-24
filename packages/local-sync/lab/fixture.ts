import { group, streamKey, type Stream } from "../src/opfs/profile.js";
import { fileName } from "../src/opfs/worker.js";

// WebKit on macOS can reuse OPFS across temporary Playwright profiles.
// Only address the exact control and data files for this unique fixture.
export async function fixtureFiles(stream: Stream) {
  if (!/^(library|reader-test)-[a-f0-9-]{36}$/.test(stream.profile.app))
    throw Error("Expected an isolated test app");
  const key = streamKey(stream);
  return Promise.all(
    [group(stream.profile), key, key + ".alternate"].map(fileName),
  );
}

// Runs in the test origin after its workers stop.
export async function removeFixture(names: string[]) {
  const root = await navigator.storage.getDirectory();
  for (const name of new Set(names)) {
    try {
      await root.removeEntry(name);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "NotFoundError"))
        throw error;
    }
  }
}

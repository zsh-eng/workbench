import { expect, test } from "vite-plus/test";
import { workspaceAddress } from "../../src/web/data/workspace-address";

test("seeded workspace paths retain only an explicit Classic choice and the target file", () => {
  let seed = 330;
  const next = (limit: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 8) % limit;
  };
  const origin = "http://localhost:6330";
  for (let i = 0; i < 1024; i++) {
    const name = Array.from({ length: 12 }, () => "abc+ %?&/#=☃."[next(13)]).join("");
    const from = new URL(origin + "/?from=old");
    const classic = next(2) === 1;
    from.searchParams.set("view", classic ? "classic" : name);
    const path = [
      "/",
      "/review/r" + i,
      "/vault/v?" + new URLSearchParams({ file: name }) + "#line",
    ][next(3)]!;
    const result = workspaceAddress(path, from);
    const expected = new URL(path, origin);
    if (classic) expected.searchParams.set("view", "classic");
    expect(new URL(result, origin).href).toBe(expected.href);
    expect(workspaceAddress(result, from)).toBe(result);
  }
});

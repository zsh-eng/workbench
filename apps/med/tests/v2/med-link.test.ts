import { describe, expect, it } from "vite-plus/test";
import { medLink } from "@/v2/behaviors/med-link";

const origin = "https://med.local:4433";

describe("links in the local window", () => {
  it.each([
    "/r/abcddcbaabcddcba",
    "/review/example",
    "/v2/review/example",
    "/vault/notes?file=Day.md",
    "/file?repo=app&path=main.ts&line=8",
    "/usage",
    "/files",
    "/file/tmp/notes.md",
    "/settings/theme",
    "/dashboards/team",
    "/new/draft",
  ])("routes %s with or without its origin", (path) => {
    expect(medLink(path, origin)?.href).toBe(origin + path);
    expect(medLink(origin + path, origin)?.href).toBe(origin + path);
  });
  it.each([
    "#heading",
    "//other.host/review/x",
    "https://med.local:4434/review/y",
    "http://med.local:4433/review/a",
    "https://med.local:4433.evil.test/usage",
    "https://user@med.local:4433/usage",
    "/api/threads",
    "/sources/file.ts",
    "/file?repo=app",
    "/tmp/doc.md",
    "../notes.md",
    "javascript:alert(1)",
  ])("leaves %s alone", (href) => {
    expect(medLink(href, origin)).toBeUndefined();
  });
});

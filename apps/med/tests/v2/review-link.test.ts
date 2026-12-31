import { expect, it } from "vite-plus/test";
import { reviewAddress, reviewPath } from "@/shared/review-link";
import { reviewIdOfPath } from "@/v2/behaviors/main-mode";

it("keeps the whole ID in a short URL, including leading zeroes", () => {
  for (const [hex, code] of [
    ["000102030405060708090a0b", "AAECAwQFBgcICQoL"],
    ["ffffffffffffffffffffffff", "________________"],
    ["fbefbefbefbefbefbefbefbe", "----------------"],
  ] as const) {
    const id = "r_" + hex;
    expect(reviewPath(id)).toBe("/r/" + code);
    expect(reviewAddress("/r/" + code)).toBe(id);
    expect(reviewIdOfPath("/v2/r/" + code + "/")).toBe(id);
    expect(reviewAddress("/review/" + id)).toBe(id);
  }
});

it("preserves thread addresses and rejects ambiguous or malformed short codes", () => {
  expect(reviewPath("claude-session")).toBe("/review/claude-session");
  expect(reviewAddress("/review/claude-session")).toBe("claude-session");
  for (const path of [
    "/r/",
    "/r/123",
    "/r/1234567890123456more",
    "/r/AAECAwQFBgcICQo+",
    "/r/AAECAwQFBgcICQoL/more",
    "/x/r/AAECAwQFBgcICQoL",
  ]) {
    expect(reviewAddress(path)).toBeUndefined();
  }
});

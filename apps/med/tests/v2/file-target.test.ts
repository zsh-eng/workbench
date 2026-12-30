import { it, expect } from "vite-plus/test";
import { fileTarget } from "@/v2/behaviors/file-target";

const repo = { id: "t", path: "/code/tide", name: "tide" };
const thread = { repository: repo, checkout: "/review/morning", linked: true };
it("looks in the session checkout and respects a draft's own repository", () => {
  expect(fileTarget([repo], thread)).toEqual({ path: thread.checkout, label: "tide · morning" });
  expect(fileTarget([repo], { checkout: thread.checkout })).toEqual({
    path: thread.checkout,
    label: "morning",
  });
  expect(fileTarget([repo], thread, { repositoryId: "t" })).toEqual({
    path: repo.path,
    label: "tide",
  });
});
it("never reads from a different repository after a source is removed", () => {
  expect(fileTarget([repo], thread, { repositoryId: "old" })).toBeUndefined();
  expect(fileTarget([repo], {})).toBeUndefined();
});

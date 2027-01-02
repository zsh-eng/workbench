import { describe, expect, it, vi } from "vite-plus/test";
import { plugin } from "../src/plugins";

describe("plugin activation", () => {
  it("defers work and shares a single import across panes", async () => {
    const load = vi.fn(async () => ({ value: 1 }));
    const activate = plugin("pdf", load);
    expect(load).not.toHaveBeenCalled();
    const first = activate();
    expect(activate()).toBe(first);
    const module = await first;
    expect(await activate()).toBe(module);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("permits retry after a failed load", async () => {
    const load = vi.fn(async () => 1).mockRejectedValueOnce(Error("offline"));
    const activate = plugin("journal", load);
    await expect(activate()).rejects.toThrow("offline");
    expect(await activate()).toBe(1);
    expect(load).toHaveBeenCalledTimes(2);
  });
});

it("keeps a loaded provider usable if performance measures are unavailable", async () => {
  const measure = vi.spyOn(performance, "measure").mockImplementation(() => {
    throw Error("Unsupported performance options");
  });
  try {
    const activate = plugin("managed", async () => 42);
    expect(await activate()).toBe(42);
  } finally {
    measure.mockRestore();
  }
});

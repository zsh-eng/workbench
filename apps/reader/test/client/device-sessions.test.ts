import { useSessions } from "@/features/devices/use-sessions";
import { useSyncDevices, useSyncDeviceNames } from "@/features/sync-history/device-names";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  auth: {
    user: { id: "A" } as { id: string } | undefined,
    isLoading: false,
    isAuthenticated: true,
  },
  get: vi.fn(),
  devices: vi.fn(),
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => state.auth }));
vi.mock("@/lib/api", () => ({
  honoClient: { api: { devices: { $get: state.devices }, sessions: { $get: state.get } } },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("isolates cached device lists across accounts and waits for ready authentication", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  state.auth = { user: { id: "A" }, isLoading: false, isAuthenticated: true };
  state.get.mockResolvedValueOnce({
    ok: true,
    json: async () => ({ sessions: [{ id: "A-device" }] }),
  });
  const { result, rerender } = renderHook(useSessions, {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children),
  });
  await waitFor(() => expect(result.current.data?.[0]?.id).toBe("A-device"));
  state.auth = { user: undefined, isLoading: false, isAuthenticated: false };
  rerender();
  expect(result.current.data).toBeUndefined();
  expect(state.get).toHaveBeenCalledTimes(1);
  state.auth = { user: { id: "B" }, isLoading: true, isAuthenticated: true };
  rerender();
  expect(result.current.data).toBeUndefined();
  expect(state.get).toHaveBeenCalledTimes(1);
  let finish!: (value: unknown) => void;
  state.get.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  state.auth = { user: { id: "B" }, isLoading: false, isAuthenticated: true };
  rerender();
  expect(result.current.data).toBeUndefined();
  await waitFor(() => expect(state.get).toHaveBeenCalledTimes(2));
  finish({ ok: true, json: async () => ({ sessions: [{ id: "B-device" }] }) });
  await waitFor(() => expect(result.current.data?.[0]?.id).toBe("B-device"));
  client.clear();
});

it("remembers activity per account offline and keeps browser qualifiers out of device titles", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  state.auth = { user: { id: "first" }, isLoading: false, isAuthenticated: true };
  state.devices.mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      devices: [
        { clientId: "one", os: "iOS", browser: "Mobile Safari", deviceType: "mobile" },
        { clientId: "two", os: "iOS", browser: "Chrome", deviceType: "mobile" },
      ],
    }),
  });
  const live = renderHook(() => useSyncDevices(), { wrapper });
  await waitFor(() =>
    expect(live.result.current.data?.[0]).toMatchObject({ browser: "Safari", label: "iPhone" }),
  );
  live.unmount();
  client.clear();
  const cached = renderHook(() => useSyncDeviceNames({ enabled: false }), { wrapper });
  expect(cached.result.current.name("one")).toBe("your iPhone (Safari)");
  state.auth = { user: { id: "second" }, isLoading: true, isAuthenticated: true };
  cached.rerender();
  expect(cached.result.current.devices).toEqual([]);
  state.auth.isLoading = false;
  cached.rerender();
  expect(cached.result.current.devices).toEqual([]);
  expect(state.devices).toHaveBeenCalledTimes(1);
  cached.unmount();
  client.clear();
});

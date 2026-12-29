import { ReadingFontChoices } from "@/components/appearance/ReadingControls";
import { getReadingFont } from "@/lib/reading-fonts";
import { ReaderSettingsProvider, useReaderSettings } from "@/hooks/use-reader-settings";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { toast } from "@/lib/toast";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("@/lib/toast", () => ({ toast: { error: vi.fn() } }));

function Probe() {
  const { settings, appearanceMode, setAppearanceMode } = useReaderSettings();
  return createElement(
    "button",
    {
      onClick: () => setAppearanceMode(appearanceMode === "light" ? "dark" : "light"),
    },
    `${appearanceMode}:${settings.theme}`,
  );
}

function mount() {
  render(createElement(ReaderSettingsProvider, null, createElement(Probe)));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  localStorage.clear();
  document.documentElement.className = "";
});

describe("Justify's default", () => {
  function TextAlignProbe() {
    const { settings, updateSettings } = useReaderSettings();
    return createElement(
      "button",
      { onClick: () => updateSettings({ textAlign: "left" }) },
      settings.textAlign,
    );
  }

  function mountOnScreen(width: number, height: number) {
    vi.spyOn(window.screen, "width", "get").mockReturnValue(width);
    vi.spyOn(window.screen, "height", "get").mockReturnValue(height);
    return render(createElement(ReaderSettingsProvider, null, createElement(TextAlignProbe)));
  }

  const shown = () => screen.getByRole("button").textContent;

  it("is on for a tablet or a desktop, and off for a phone", () => {
    mountOnScreen(1008, 640);
    expect(shown()).toBe("justify-knuth-plass");
    cleanup();
    mountOnScreen(390, 844);
    expect(shown()).toBe("left");
  });

  it("replaces the left every device saved, until the reader chooses", () => {
    localStorage.setItem("epub-reader-settings", '{"textAlign":"left"}');
    mountOnScreen(1008, 640);
    expect(shown()).toBe("justify-knuth-plass");

    fireEvent.click(screen.getByRole("button"));
    expect(shown()).toBe("left");
    cleanup();
    mountOnScreen(1008, 640);
    expect(shown()).toBe("left");
  });

  it("keeps an alignment the reader saved", () => {
    localStorage.setItem("epub-reader-settings", '{"textAlign":"center"}');
    mountOnScreen(1008, 640);
    expect(shown()).toBe("center");
  });
});

it("falls back when storage access is denied without replacing saved preferences", () => {
  localStorage.setItem("epub-reader-settings", '{"theme":"night"}');
  const get = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("Denied", "SecurityError");
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mount();
  expect(screen.getByRole("button").textContent).toBe("light:light");
  expect(document.documentElement.classList.contains("light")).toBe(true);
  get.mockRestore();
  expect(localStorage.getItem("epub-reader-settings")).toBe('{"theme":"night"}');
});

it("applies themes after write failures, reports once, and saves after recovery", () => {
  mount();
  const set = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  fireEvent.click(screen.getByRole("button"));
  expect(screen.getByRole("button").textContent).toBe("dark:dark");
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  fireEvent.click(screen.getByRole("button"));
  expect(document.documentElement.classList.contains("light")).toBe(true);
  expect(toast.error).toHaveBeenCalledTimes(1);
  set.mockRestore();
  fireEvent.click(screen.getByRole("button"));
  expect(JSON.parse(localStorage.getItem("epub-reader-settings")!).theme).toBe("dark");
  expect(localStorage.getItem("epub-reader-appearance")).toBe("dark");
});

it("preserves unread settings while saved System appearance applies", () => {
  const saved = '{"theme":"night","fontSize":24}';
  localStorage.setItem("epub-reader-settings", saved);
  localStorage.setItem("epub-reader-appearance", "system");
  const read = localStorage.getItem.bind(localStorage);
  const get = vi.spyOn(localStorage, "getItem").mockImplementation((key) => {
    if (key === "epub-reader-settings") throw new DOMException("Denied", "SecurityError");
    return read(key);
  });
  vi.spyOn(window, "matchMedia").mockReturnValue({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  } as unknown as MediaQueryList);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mount();
  expect(screen.getByRole("button").textContent).toBe("system:dark");
  get.mockRestore();
  expect(localStorage.getItem("epub-reader-settings")).toBe(saved);
});

it("reopens a saved Inter choice in System, the sans that replaced it", () => {
  localStorage.setItem("epub-reader-settings", '{"fontFamily":"inter"}');
  function FontProbe() {
    return createElement("output", null, useReaderSettings().settings.fontFamily);
  }
  render(createElement(ReaderSettingsProvider, null, createElement(FontProbe)));
  expect(screen.getByRole("status").textContent).toBe("system");
});

it("shows the actual fallback without replacing a saved Seravek preference", () => {
  // An unavailable family measures exactly like the fallback.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    measureText: () => ({ width: 140 }),
  } as unknown as CanvasRenderingContext2D);
  const saved = '{"fontFamily":"seravek"}';
  localStorage.setItem("epub-reader-settings", saved);
  function FontProbe() {
    const { settings, updateSettings } = useReaderSettings();
    return createElement(
      "div",
      null,
      createElement(ReadingFontChoices, {
        value: settings.fontFamily,
        onChange: (fontFamily) => updateSettings({ fontFamily }),
      }),
      createElement("button", { onClick: () => updateSettings({ fontSize: 20 }) }, "Larger"),
    );
  }
  render(createElement(ReaderSettingsProvider, null, createElement(FontProbe)));
  expect(screen.queryByRole("button", { name: "Seravek" })).toBeNull();
  expect(screen.getByRole("button", { name: "Source Sans", pressed: true })).toBeTruthy();
  expect(getReadingFont("seravek").stack).toEqual(getReadingFont("source-sans").stack);
  fireEvent.click(screen.getByRole("button", { name: "Larger" }));
  expect(JSON.parse(localStorage.getItem("epub-reader-settings")!)).toMatchObject({
    fontFamily: "seravek",
    fontSize: 20,
  });
});

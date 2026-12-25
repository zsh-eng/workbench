import {
  AWAY_FOR_CHECK_MS,
  AWAY_FOR_UPDATE_MS,
  LAUNCH_MS,
  updateMoment,
  updatePolicy,
  readerReloadGuard,
  type UpdateMomentContext,
} from "@/lib/app-update";
import { describe, expect, it } from "vite-plus/test";

const library: UpdateMomentContext = {
  pathname: "/",
  busy: false,
  pageAgeMs: 60_000,
};
const reading = { ...library, pathname: "/reader/emma" };
const ready = { status: "ready", takenOver: false } as const;
const idle = { status: "idle", takenOver: false } as const;
const away = (awayMs: number) => ({ type: "visible", awayMs }) as const;

describe("an update that is ready", () => {
  it("holds a launch during an edit but honors Restart from an already open Activity sheet", () => {
    const launch = readerReloadGuard();
    const sheet = document.createElement("div");
    sheet.setAttribute("role", "dialog");
    document.body.append(sheet);
    try {
      expect(launch()).toBe(false);
      expect(readerReloadGuard()()).toBe(true);
    } finally {
      sheet.remove();
    }
  });
  it("waits for a safe moment once the page is in use", () => {
    expect(updatePolicy(library)).toBe("wait");
  });

  it("switches at once on a page that has just started away from a book", () => {
    expect(updatePolicy({ ...library, pageAgeMs: LAUNCH_MS - 1 })).toBe("now");
    expect(updatePolicy({ ...reading, pageAgeMs: 0 })).toBe("wait");
    expect(updatePolicy({ ...library, pageAgeMs: 1, busy: true })).toBe("wait");
    expect(updatePolicy({ ...library, pageAgeMs: 1, touched: true })).toBe("wait");
    expect(
      updateMoment({ ...ready, takenOver: true }, away(AWAY_FOR_UPDATE_MS), {
        ...library,
        busy: true,
      }),
    ).toBeNull();
  });

  it("switches when you come back after two minutes away", () => {
    expect(updateMoment(ready, away(AWAY_FOR_UPDATE_MS), library)).toBe("apply");
    expect(updateMoment(ready, away(AWAY_FOR_UPDATE_MS - 1), library)).toBe(null);
  });

  it("never switches on a book", () => {
    expect(updateMoment(ready, away(AWAY_FOR_CHECK_MS), reading)).toBeNull();
    expect(
      updateMoment({ status: "ready", takenOver: true }, { type: "route", from: "/" }, reading),
    ).toBeNull();
  });

  it("holds while a download you asked for runs", () => {
    expect(updateMoment(ready, away(AWAY_FOR_UPDATE_MS), { ...library, busy: true })).toBeNull();
  });

  it("reloads at the first moment away from a book after another tab switched", () => {
    expect(
      updateMoment(
        { status: "ready", takenOver: true },
        { type: "route", from: "/reader/emma" },
        library,
      ),
    ).toBe("apply");
    expect(
      updateMoment(
        { status: "ready", takenOver: false },
        { type: "route", from: "/reader/emma" },
        library,
      ),
    ).toBeNull();
  });

  it("looks for a new version when you come back after a long time away", () => {
    expect(updateMoment(idle, away(AWAY_FOR_CHECK_MS), reading)).toBe("check");
    expect(updateMoment(idle, away(AWAY_FOR_CHECK_MS - 1), library)).toBeNull();
    expect(
      updateMoment({ status: "downloading", takenOver: false }, away(AWAY_FOR_CHECK_MS), library),
    ).toBeNull();
  });
});

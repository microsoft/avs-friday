import { describe, it, expect } from "vitest";
import { buildWindow, toLocalInput } from "./window.js";

describe("buildWindow", () => {
  it("passes a preset range through", () => {
    expect(buildWindow({ timeRange: "12h", customStart: "", customEnd: "" })).toEqual({ window: { timeRange: "12h" } });
  });

  it("converts custom local datetimes to ISO start/end", () => {
    const start = "2026-07-17T00:00";
    const end = "2026-07-17T06:30";
    expect(buildWindow({ timeRange: "custom", customStart: start, customEnd: end })).toEqual({
      window: { start: new Date(start).toISOString(), end: new Date(end).toISOString() },
    });
  });

  it("requires both custom dates", () => {
    expect(buildWindow({ timeRange: "custom", customStart: "2026-07-17T00:00", customEnd: "" }).error).toMatch(/start and end/);
  });

  it("rejects an end that is not after start", () => {
    const r = buildWindow({ timeRange: "custom", customStart: "2026-07-17T06:00", customEnd: "2026-07-17T06:00" });
    expect(r.error).toMatch(/after start/);
  });
});

describe("toLocalInput", () => {
  it("round-trips through a datetime-local value", () => {
    const ms = new Date(2026, 6, 17, 9, 5).getTime();
    expect(toLocalInput(ms)).toBe("2026-07-17T09:05");
  });
});

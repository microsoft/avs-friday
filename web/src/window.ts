import type { WindowInput } from "./api.js";
import type { TimeRange } from "./types.js";

export type RangeChoice = TimeRange | "custom";

export interface WindowChoice {
  timeRange: RangeChoice;
  customStart: string;
  customEnd: string;
}

export type BuiltWindow = { window: WindowInput; error?: undefined } | { window?: undefined; error: string };

/** Maps the UI selection to the API window: a preset range or absolute ISO start/end. */
export function buildWindow(choice: WindowChoice): BuiltWindow {
  if (choice.timeRange !== "custom") return { window: { timeRange: choice.timeRange } };
  return customWindow(choice.customStart, choice.customEnd);
}

function customWindow(start: string, end: string): BuiltWindow {
  if (!start || !end) return { error: "both start and end are required" };
  const startMs = new Date(start).getTime();
  const endMs = new Date(end).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return { error: "invalid start/end date" };
  if (endMs <= startMs) return { error: "end must be after start" };
  return { window: { start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString() } };
}

/** Formats epoch ms as a `datetime-local` input value (local time, minute precision). */
export function toLocalInput(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

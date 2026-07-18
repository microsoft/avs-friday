import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { VerdictBanner } from "./VerdictBanner.js";
import type { SimulationEnvelope } from "../types.js";

function env(over: Partial<SimulationEnvelope> = {}): SimulationEnvelope {
  return {
    schemaVersion: "1",
    executionStatus: "complete",
    verdict: "would_fire",
    provenance: {
      monitorId: "m", monitorName: "M", monitorVersion: null, contentHash: "h",
      tenant: "T", windowStartUtc: "a", windowEndUtc: "b", source: "geneva-preview",
      homeStamp: "s", generatedAtUtc: "g",
    },
    summary: { totalResources: 3, firingResources: 1, healthyResources: 2, noDataResources: 0, erroredResources: 0 },
    resources: [],
    decisionTraces: [],
    diagnostics: [],
    ...over,
  };
}

describe("VerdictBanner", () => {
  it("renders the verdict label and counts", () => {
    render(<VerdictBanner env={env()} />);
    expect(screen.getByText("WOULD FIRE")).toBeTruthy();
    expect(screen.getByText("execution: complete")).toBeTruthy();
  });

  it("shows a trust banner when partial", () => {
    render(<VerdictBanner env={env({ executionStatus: "partial", verdict: "indeterminate" })} />);
    expect(screen.getByText(/Partial data/)).toBeTruthy();
  });
});

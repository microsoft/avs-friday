import { describe, it, expect } from "vitest";
import { renderMarkdown } from "./render-markdown.js";
import { renderHtml } from "./render-html.js";
import type { SimulationEnvelopeV1 } from "./envelope.js";

function firingEnvelope(over: Partial<SimulationEnvelopeV1> = {}): SimulationEnvelopeV1 {
  return {
    schemaVersion: "1",
    executionStatus: "complete",
    verdict: "would_fire",
    provenance: {
      monitorId: "mon-1",
      monitorName: "ExampleMonitor",
      monitorVersion: 3,
      contentHash: "abc123",
      tenant: "SkyLinkPROD",
      windowStartUtc: "2026-07-17T00:00:00.000Z",
      windowEndUtc: "2026-07-17T06:00:00.000Z",
      source: "geneva-preview",
      homeStamp: "prod5.prod.microsoftmetrics.com",
      generatedAtUtc: "2026-07-17T06:00:01.000Z",
    },
    summary: {
      totalResources: 1,
      firingResources: 1,
      healthyResources: 0,
      noDataResources: 0,
      erroredResources: 0,
    },
    resources: [
      {
        key: "SddcID=sddc-1;location=eastus",
        dimensions: { SddcID: "sddc-1", location: "eastus" },
        status: "firing",
        severity: 3,
        firingCount: 2,
        message: null,
      },
    ],
    decisionTraces: [
      {
        evidenceId: "deadbeef12345678",
        resourceKey: "SddcID=sddc-1;location=eastus",
        conditionName: "sev3",
        firedAtUtc: "2026-07-17T01:00:00.000Z",
        severity: 3,
        summary: "Violation: heartbeats 0 < 1",
        metrics: { agentHeartbeats: 0 },
      },
    ],
    diagnostics: [],
    ...over,
  };
}

describe("renderMarkdown", () => {
  it("renders the verdict, firing table, and evidence id", () => {
    const md = renderMarkdown(firingEnvelope());
    expect(md).toContain("WOULD FIRE");
    expect(md).toContain("## Firings (1)");
    expect(md).toContain("deadbeef12345678");
    expect(md).toContain("sev3");
  });

  it("shows a no-firings note for a healthy run", () => {
    const md = renderMarkdown(
      firingEnvelope({
        verdict: "would_not_fire",
        summary: { totalResources: 1, firingResources: 0, healthyResources: 1, noDataResources: 0, erroredResources: 0 },
        resources: [
          { key: "SddcID=sddc-2", dimensions: { SddcID: "sddc-2" }, status: "healthy", severity: null, firingCount: 0, message: null },
        ],
        decisionTraces: [],
      }),
    );
    expect(md).toContain("No firings in this window.");
  });

  it("escapes pipe characters in cells", () => {
    const md = renderMarkdown(
      firingEnvelope({
        decisionTraces: [
          {
            evidenceId: "aa11bb22cc33dd44",
            resourceKey: "SddcID=a|b",
            conditionName: "sev3",
            firedAtUtc: "2026-07-17T01:00:00.000Z",
            severity: 3,
            summary: "pipe | here",
            metrics: {},
          },
        ],
      }),
    );
    expect(md).toContain("pipe \\| here");
  });
});

describe("renderHtml", () => {
  it("produces a self-contained document with a CSP and verdict class", () => {
    const html = renderHtml(firingEnvelope());
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("Content-Security-Policy");
    expect(html).toContain('class="verdict fire"');
    expect(html).toContain("WOULD FIRE");
  });

  it("escapes HTML injection from monitor-controlled text", () => {
    const html = renderHtml(
      firingEnvelope({
        provenance: { ...firingEnvelope().provenance, monitorName: "<script>alert(1)</script>" },
      }),
    );
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("shows the trust banner when execution is partial", () => {
    const html = renderHtml(
      firingEnvelope({
        executionStatus: "partial",
        verdict: "indeterminate",
        summary: { totalResources: 0, firingResources: 0, healthyResources: 0, noDataResources: 0, erroredResources: 0 },
        resources: [],
        decisionTraces: [],
      }),
    );
    expect(html).toContain('class="banner"');
    expect(html).toContain("Partial data");
  });

  it("renders collapsible groups by dimension, firing groups expanded", () => {
    const html = renderHtml(firingEnvelope(), "location");
    expect(html).toContain("grouped by location");
    expect(html).toContain("<details");
    expect(html).toContain("location = <b>eastus</b>");
    expect(html).toContain('class="group fire" open');
  });

  it("renders a flat table when grouping is disabled", () => {
    const html = renderHtml(firingEnvelope(), "none");
    expect(html).not.toContain("<details");
    expect(html).not.toContain("grouped by");
  });

  it("nests groups when given a multi-level hierarchy", () => {
    const env = firingEnvelope({
      summary: { totalResources: 2, firingResources: 1, healthyResources: 1, noDataResources: 0, erroredResources: 0 },
      resources: [
        { key: "location=eastus;SddcID=a", dimensions: { location: "eastus", SddcID: "a" }, status: "firing", severity: 3, firingCount: 1, message: null },
        { key: "location=eastus;SddcID=b", dimensions: { location: "eastus", SddcID: "b" }, status: "healthy", severity: null, firingCount: 0, message: null },
      ],
      decisionTraces: [
        { evidenceId: "deadbeef12345678", resourceKey: "location=eastus;SddcID=a", conditionName: "sev3", firedAtUtc: "2026-07-17T01:00:00.000Z", severity: 3, summary: "x", metrics: {} },
      ],
    });
    const html = renderHtml(env, "location,SddcID");
    expect(html).toContain("grouped by location › SddcID");
    expect(html).toContain("location = <b>eastus</b>");
    expect(html).toContain("SddcID = <b>a</b>");
    // both the region parent and the firing child carry the fire+open state
    expect((html.match(/class="group fire" open/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
});

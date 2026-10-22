import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Controls, type ControlsState, type ControlsProps } from "./Controls.js";

const baseState: ControlsState = {
  monitor: "",
  mode: "single",
  ref: "",
  baseRef: "",
  changeRef: "",
  timeRange: "6h",
  customStart: "",
  customEnd: "",
};

function renderControls(over: Partial<ControlsProps> = {}) {
  const props: ControlsProps = {
    state: baseState,
    branches: null,
    loading: false,
    resyncing: false,
    refreshKey: 0,
    onChange: () => {},
    onRun: () => {},
    onResync: () => {},
    ...over,
  };
  return render(<Controls {...props} />);
}

describe("Controls custom window", () => {
  it("hides the date pickers for a preset range", () => {
    renderControls();
    expect(screen.queryByLabelText("Start")).toBeNull();
  });

  it("seeds a 24h window ending now when Custom is chosen", () => {
    const onChange = vi.fn();
    renderControls({ onChange });
    fireEvent.change(screen.getByLabelText("Time range"), { target: { value: "custom" } });
    const patch = onChange.mock.calls[0]![0];
    expect(patch.timeRange).toBe("custom");
    expect(new Date(patch.customEnd).getTime() - new Date(patch.customStart).getTime()).toBe(86_400_000);
  });

  it("shows start/end pickers and reports edits", () => {
    const onChange = vi.fn();
    renderControls({ onChange, state: { ...baseState, timeRange: "custom", customStart: "2026-07-17T00:00", customEnd: "2026-07-17T06:00" } });
    fireEvent.change(screen.getByLabelText("End"), { target: { value: "2026-07-17T08:00" } });
    expect(onChange).toHaveBeenCalledWith({ customEnd: "2026-07-17T08:00" });
  });

  it("disables Run when the custom window is invalid", () => {
    renderControls({ state: { ...baseState, monitor: "m", timeRange: "custom", customStart: "2026-07-17T06:00", customEnd: "2026-07-17T00:00" } });
    expect((screen.getByText("Run Simulation") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/after start/)).toBeTruthy();
  });
});

describe("Controls resync", () => {
  it("calls onResync when the resync button is clicked", () => {
    const onResync = vi.fn();
    renderControls({ onResync });
    fireEvent.click(screen.getByText("Resync monitors"));
    expect(onResync).toHaveBeenCalledOnce();
  });

  it("disables and relabels the button while resyncing", () => {
    renderControls({ resyncing: true });
    const btn = screen.getByText("Resyncing…") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });
});

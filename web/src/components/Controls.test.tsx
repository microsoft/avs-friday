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

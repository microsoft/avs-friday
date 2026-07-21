import { describe, it, expect } from "vitest";
import { parseTopology, hierarchyForResourceType, intersectHierarchy } from "./topology.js";

const sample = {
  resourceTypeConfigurations: [
    { name: "ScriptingAgentHealthV4", identifierProperties: ["location", "SddcID"] },
    { name: "ScriptingAgentHealthV3", identifierProperties: ["location", "SddcID", "role"] },
    { name: "ScriptingAgentLocation", identifierProperties: ["location"] },
    { name: "NoProps", identifierProperties: [] },
    { name: "Bad", identifierProperties: "not-an-array" },
    { notName: true },
  ],
};

describe("parseTopology", () => {
  it("maps resource type -> ordered identifierProperties", () => {
    const map = parseTopology(sample);
    expect(map["ScriptingAgentHealthV4"]).toEqual(["location", "SddcID"]);
    expect(map["ScriptingAgentHealthV3"]).toEqual(["location", "SddcID", "role"]);
    expect(map["ScriptingAgentLocation"]).toEqual(["location"]);
  });

  it("skips entries with empty, non-array, or missing name", () => {
    const map = parseTopology(sample);
    expect(map["NoProps"]).toBeUndefined();
    expect(map["Bad"]).toBeUndefined();
    expect(Object.keys(map)).toHaveLength(3);
  });

  it("returns an empty map for a shape without resourceTypeConfigurations", () => {
    expect(parseTopology({})).toEqual({});
    expect(parseTopology(null)).toEqual({});
  });
});

describe("hierarchyForResourceType", () => {
  it("returns the declared hierarchy", () => {
    const map = parseTopology(sample);
    expect(hierarchyForResourceType(map, "ScriptingAgentHealthV4")).toEqual(["location", "SddcID"]);
  });

  it("returns [] for an unknown or undefined resource type", () => {
    const map = parseTopology(sample);
    expect(hierarchyForResourceType(map, "Nope")).toEqual([]);
    expect(hierarchyForResourceType(map, undefined)).toEqual([]);
  });
});

describe("intersectHierarchy", () => {
  it("keeps only levels present in the data, in order", () => {
    expect(intersectHierarchy(["location", "SddcID"], ["SddcID", "location", "role"])).toEqual([
      "location",
      "SddcID",
    ]);
  });

  it("drops levels the data does not have", () => {
    expect(intersectHierarchy(["location", "SddcID", "role"], ["location", "SddcID"])).toEqual([
      "location",
      "SddcID",
    ]);
  });
});

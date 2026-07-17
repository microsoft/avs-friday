import { describe, it, expect } from "vitest";
import { ok, err, isOk, isErr, mapResult, unwrapOr } from "./result.js";

describe("result", () => {
  it("ok carries a value and is recognized", () => {
    const r = ok(42);
    expect(isOk(r)).toBe(true);
    expect(isErr(r)).toBe(false);
    if (r.ok) expect(r.value).toBe(42);
  });

  it("err carries an error and is recognized", () => {
    const r = err("boom");
    expect(isErr(r)).toBe(true);
    expect(isOk(r)).toBe(false);
    if (!r.ok) expect(r.error).toBe("boom");
  });

  it("mapResult transforms a success value", () => {
    expect(mapResult(ok(2), (n) => n * 3)).toEqual(ok(6));
  });

  it("mapResult passes an error through untouched", () => {
    expect(mapResult(err("bad"), (n: number) => n * 3)).toEqual(err("bad"));
  });

  it("unwrapOr returns the value on ok and the fallback on err", () => {
    expect(unwrapOr(ok(5), 0)).toBe(5);
    expect(unwrapOr(err("x") as any, 0)).toBe(0);
  });
});

import { describe, expect, it } from "vitest";
import { integrateDormandPrince54 } from "../src/dynamics/integrators/dormandPrince54.js";

describe("Dormand-Prince integrator", () => {
  it.each([
    ["non-finite start time", Number.NaN, 0, [1], {}, /tStart must be finite/],
    ["non-finite end time", 0, Number.POSITIVE_INFINITY, [1], {}, /tEnd must be finite/],
    ["empty state", 0, 0, [], {}, /initialState must not be empty/],
    ["non-finite state", 0, 0, [Number.NaN], {}, /initialState\[0\] must be finite/],
    ["zero absolute tolerance", 0, 0, [1], { absTolerance: 0 }, /absTolerance must be greater than 0/],
    ["negative relative tolerance", 0, 0, [1], { relTolerance: -1 }, /relTolerance must be at least 0/],
    ["zero minimum step", 0, 0, [1], { minStepSeconds: 0 }, /minStepSeconds must be greater than 0/],
    [
      "maximum step below minimum",
      0,
      0,
      [1],
      { minStepSeconds: 2, maxStepSeconds: 1 },
      /maxStepSeconds must be greater than or equal to minStepSeconds/
    ],
    ["negative initial step", 0, 0, [1], { initialStepSeconds: -1 }, /initialStepSeconds must be greater than 0/],
    ["zero iteration limit", 0, 0, [1], { maxIterations: 0 }, /maxIterations must be a positive integer/],
    ["fractional iteration limit", 0, 0, [1], { maxIterations: 1.5 }, /maxIterations must be a positive integer/]
  ])("rejects %s", (_name, tStart, tEnd, initialState, options, message) => {
    expect(() =>
      integrateDormandPrince54(tStart as number, tEnd as number, initialState as number[], () => [0], options)
    ).toThrow(message as RegExp);
  });

  it.each([
    ["wrong-sized derivative", () => [], /system derivative must contain 1 values/],
    ["non-finite derivative", () => [Number.NaN], /system derivative\[0\] must be finite/]
  ])("rejects a %s", (_name, system, message) => {
    expect(() => integrateDormandPrince54(0, 1, [1], system as () => number[], { maxIterations: 1 })).toThrow(
      message as RegExp
    );
  });

  it("matches exponential growth for y' = y", () => {
    const result = integrateDormandPrince54(0, 1, [1], (_time, state) => [state[0]], {
      absTolerance: 1e-12,
      relTolerance: 1e-12,
      minStepSeconds: 1e-4,
      maxStepSeconds: 0.1,
      initialStepSeconds: 0.01
    });

    expect(result.state[0]).toBeCloseTo(Math.E, 9);
  });

  it("integrates backwards in time", () => {
    const result = integrateDormandPrince54(1, 0, [Math.E], (_time, state) => [state[0]], {
      absTolerance: 1e-12,
      relTolerance: 1e-12,
      minStepSeconds: 1e-4,
      maxStepSeconds: 0.1,
      initialStepSeconds: 0.01
    });

    expect(result.state[0]).toBeCloseTo(1, 9);
  });
});

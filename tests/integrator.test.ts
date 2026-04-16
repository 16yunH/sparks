import { describe, expect, it } from "vitest";
import { integrateDormandPrince54 } from "../src/dynamics/integrators/dormandPrince54.js";

describe("Dormand-Prince integrator", () => {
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
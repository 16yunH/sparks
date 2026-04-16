import { describe, expect, it } from "vitest";
import { solveLambertTransfer } from "../src/planner/lambertSolver.js";

const KM = 1000;

describe("lambert solver", () => {
  it("matches a known Vallado benchmark case", () => {
    const r1 = { x: 5000 * KM, y: 10000 * KM, z: 2100 * KM };
    const r2 = { x: -14600 * KM, y: 2500 * KM, z: 7000 * KM };
    const dt = 3600;
    const muEarth = 398600.4418e9;

    const solution = solveLambertTransfer(r1, r2, dt, muEarth, {
      prograde: true,
      toleranceSeconds: 1e-5
    });

    expect(solution.departureVelocity.x / KM).toBeCloseTo(-5.9925, 2);
    expect(solution.departureVelocity.y / KM).toBeCloseTo(1.9254, 2);
    expect(solution.departureVelocity.z / KM).toBeCloseTo(3.2456, 2);

    expect(solution.arrivalVelocity.x / KM).toBeCloseTo(-3.3125, 2);
    expect(solution.arrivalVelocity.y / KM).toBeCloseTo(-4.1966, 2);
    expect(solution.arrivalVelocity.z / KM).toBeCloseTo(-0.3853, 2);
    expect(Math.abs(solution.timeOfFlightResidualSeconds)).toBeLessThan(1e-3);
  });

  it("throws for invalid time of flight", () => {
    const r1 = { x: 7000 * KM, y: 0, z: 0 };
    const r2 = { x: 0, y: 7000 * KM, z: 0 };

    expect(() => solveLambertTransfer(r1, r2, 0, 398600.4418e9)).toThrow();
  });
});
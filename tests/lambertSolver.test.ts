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

  it("fails explicitly when the configured z range cannot bracket a solution", () => {
    const r1 = { x: 7000 * KM, y: 0, z: 0 };
    const r2 = { x: 0, y: 7000 * KM, z: 0 };

    expect(() => solveLambertTransfer(r1, r2, 1, 398600.4418e9)).toThrow(/bracket/i);
  });

  it("fails explicitly when the iteration budget is exhausted before reaching tolerance", () => {
    const r1 = { x: 5000 * KM, y: 10000 * KM, z: 2100 * KM };
    const r2 = { x: -14600 * KM, y: 2500 * KM, z: 7000 * KM };

    expect(() =>
      solveLambertTransfer(r1, r2, 3600, 398600.4418e9, {
        maxIterations: 1,
        toleranceSeconds: Number.MIN_VALUE
      })
    ).toThrow(/converge/i);
  });

  it("rejects non-finite physical inputs before attempting a solve", () => {
    const validR1 = { x: 7000 * KM, y: 0, z: 0 };
    const validR2 = { x: 0, y: 7000 * KM, z: 0 };
    const muEarth = 398600.4418e9;

    expect(() => solveLambertTransfer({ ...validR1, x: Number.NaN }, validR2, 3600, muEarth)).toThrow(
      /departurePosition.*finite/i
    );
    expect(() => solveLambertTransfer(validR1, validR2, Number.POSITIVE_INFINITY, muEarth)).toThrow(
      /time of flight.*finite/i
    );
    expect(() => solveLambertTransfer(validR1, validR2, 3600, Number.POSITIVE_INFINITY)).toThrow(
      /gravitational parameter.*finite/i
    );
  });

  it("rejects invalid solver options before attempting a solve", () => {
    const r1 = { x: 7000 * KM, y: 0, z: 0 };
    const r2 = { x: 0, y: 7000 * KM, z: 0 };
    const muEarth = 398600.4418e9;

    expect(() => solveLambertTransfer(r1, r2, 3600, muEarth, { maxIterations: 0 })).toThrow(
      /maxIterations.*positive integer/i
    );
    expect(() => solveLambertTransfer(r1, r2, 3600, muEarth, { toleranceSeconds: Number.NaN })).toThrow(
      /toleranceSeconds.*finite and positive/i
    );
    expect(() => solveLambertTransfer(r1, r2, 3600, muEarth, { minZ: 1, maxZ: 1 })).toThrow(/minZ.*less than maxZ/i);
    expect(() =>
      solveLambertTransfer(r1, r2, 3600, muEarth, {
        prograde: "yes" as unknown as boolean
      })
    ).toThrow(/prograde.*boolean/i);
    expect(() => solveLambertTransfer(r1, r2, 3600, muEarth, null as never)).toThrow(/options.*object/i);
  });
});

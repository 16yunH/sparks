import { describe, expect, it } from "vitest";
import { ASTRONOMICAL_UNIT_METERS, CELESTIAL_BODIES } from "../src/constants/planetaryConstants.js";
import { getBodyStateAtTt, getEphemerisTargetStateAtTt } from "../src/ephemeris/planetEphemeris.js";
import { add, distance, magnitude, scale } from "../src/math/vector3.js";

describe("ephemeris bootstrap", () => {
  it("keeps Earth near 1 AU at J2000", () => {
    const earth = getBodyStateAtTt("earth", 0);
    const radius = magnitude(earth.position);

    expect(radius).toBeGreaterThan(0.97 * ASTRONOMICAL_UNIT_METERS);
    expect(radius).toBeLessThan(1.03 * ASTRONOMICAL_UNIT_METERS);
  });

  it("keeps Moon-Earth distance within realistic bounds", () => {
    const earth = getBodyStateAtTt("earth", 0);
    const moon = getBodyStateAtTt("moon", 0);
    const earthMoonDistance = distance(earth.position, moon.position);

    expect(earthMoonDistance).toBeGreaterThan(300_000_000);
    expect(earthMoonDistance).toBeLessThan(450_000_000);
  });

  it("separates the Earth body center from the Earth-Moon system barycenter", () => {
    const earth = getBodyStateAtTt("earth", 0);
    const moon = getBodyStateAtTt("moon", 0);
    const earthSystemBarycenter = getEphemerisTargetStateAtTt("earth", 0);
    const totalMu = CELESTIAL_BODIES.earth.mu + CELESTIAL_BODIES.moon.mu;
    const reconstructedPosition = scale(
      add(scale(earth.position, CELESTIAL_BODIES.earth.mu), scale(moon.position, CELESTIAL_BODIES.moon.mu)),
      1 / totalMu
    );
    const reconstructedVelocity = scale(
      add(scale(earth.velocity, CELESTIAL_BODIES.earth.mu), scale(moon.velocity, CELESTIAL_BODIES.moon.mu)),
      1 / totalMu
    );

    expect(distance(earth.position, earthSystemBarycenter.position)).toBeGreaterThan(4_000_000);
    expect(distance(earth.position, earthSystemBarycenter.position)).toBeLessThan(6_000_000);
    expect(distance(reconstructedPosition, earthSystemBarycenter.position)).toBeLessThan(1e-4);
    expect(distance(reconstructedVelocity, earthSystemBarycenter.velocity)).toBeLessThan(1e-9);
  });

  it("keeps analytical pipeline targets on the declared system-barycenter contract", () => {
    const earthBodyCenter = getBodyStateAtTt("earth", 0);
    const earthTarget = getEphemerisTargetStateAtTt("earth", 0);
    const moonBodyCenter = getBodyStateAtTt("moon", 0);
    const moonTarget = getEphemerisTargetStateAtTt("moon", 0);

    expect(distance(earthBodyCenter.position, earthTarget.position)).toBeGreaterThan(4_000_000);
    expect(distance(moonBodyCenter.position, moonTarget.position)).toBe(0);
  });

  it("rejects non-finite analytical epochs at the public boundary", () => {
    expect(() => getBodyStateAtTt("earth", Number.NaN)).toThrow(/must be finite/i);
    expect(() => getEphemerisTargetStateAtTt("mars", Number.POSITIVE_INFINITY)).toThrow(/must be finite/i);
  });
});

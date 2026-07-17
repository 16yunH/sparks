import { describe, expect, it } from "vitest";
import { ASTRONOMICAL_UNIT_METERS } from "../src/constants/planetaryConstants.js";
import { getBodyStateAtTt } from "../src/ephemeris/planetEphemeris.js";
import { distance, magnitude } from "../src/math/vector3.js";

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
});

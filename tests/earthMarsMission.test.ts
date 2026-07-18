import { describe, expect, it } from "vitest";
import { distance, magnitude, subtract } from "../src/math/vector3.js";
import { EarthMarsMissionInputError, planEarthMarsMission } from "../src/planner/earthMarsMission.js";
import { utcDateToTtSecondsSinceJ2000 } from "../src/time/timeScales.js";

const DAY_SECONDS = 86_400;
const DEPARTURE_EPOCH = utcDateToTtSecondsSinceJ2000(new Date("2028-12-11T00:00:00Z"));

describe("Earth to Mars patched-conic mission planner", () => {
  it("plans a heliocentric Lambert leg and converts v-infinity into parking-orbit burns", () => {
    const plan = planEarthMarsMission({
      departureEpochTtSeconds: DEPARTURE_EPOCH,
      timeOfFlightSeconds: 220 * DAY_SECONDS,
      earthParkingAltitudeMeters: 300_000,
      marsParkingAltitudeMeters: 250_000,
      sampleCount: 25
    });

    expect(plan.kind).toBe("earth-mars-patched-conic");
    expect(plan.arrivalEpochTtSeconds).toBe(DEPARTURE_EPOCH + 220 * DAY_SECONDS);
    expect(plan.timeOfFlightSeconds).toBe(220 * DAY_SECONDS);
    expect(plan.lambert.timeOfFlightResidualSeconds).toBeLessThan(1e-2);

    const departureVInfinity = subtract(plan.lambert.departureVelocity, plan.departure.bodyState.velocity);
    const arrivalVInfinity = subtract(plan.lambert.arrivalVelocity, plan.arrival.bodyState.velocity);
    expect(plan.departure.hyperbolicExcessVelocity).toEqual(departureVInfinity);
    expect(plan.arrival.hyperbolicExcessVelocity).toEqual(arrivalVInfinity);
    expect(plan.departure.hyperbolicExcessSpeedMetersPerSecond).toBeCloseTo(magnitude(departureVInfinity), 8);
    expect(plan.arrival.hyperbolicExcessSpeedMetersPerSecond).toBeCloseTo(magnitude(arrivalVInfinity), 8);

    // This analytical 2028 opportunity is in the expected order of magnitude
    // for a practical Earth-to-Mars transfer, guarding against frame mixing.
    expect(plan.departure.hyperbolicExcessSpeedMetersPerSecond).toBeGreaterThan(2_500);
    expect(plan.departure.hyperbolicExcessSpeedMetersPerSecond).toBeLessThan(4_500);
    expect(plan.departure.c3SquareKilometersPerSquareSecond).toBeGreaterThan(7);
    expect(plan.departure.c3SquareKilometersPerSquareSecond).toBeLessThan(20);
    expect(plan.deltaV.earthInjectionMetersPerSecond).toBeGreaterThan(3_300);
    expect(plan.deltaV.earthInjectionMetersPerSecond).toBeLessThan(4_300);
    expect(plan.deltaV.marsCaptureMetersPerSecond).toBeGreaterThan(2_000);
    expect(plan.deltaV.marsCaptureMetersPerSecond).toBeLessThan(3_500);
    expect(plan.deltaV.totalMetersPerSecond).toBeCloseTo(
      plan.deltaV.earthInjectionMetersPerSecond + plan.deltaV.marsCaptureMetersPerSecond,
      10
    );

    const parkingRadiusMeters = plan.departure.parkingOrbit.radiusMeters;
    expect(distance(plan.departureParkingStateAbsolute.position, plan.departure.bodyState.position)).toBeCloseTo(
      parkingRadiusMeters,
      4
    );
    expect(plan.departurePostInjectionStateAbsolute.position).toEqual(plan.departureParkingStateAbsolute.position);
    expect(
      magnitude(
        subtract(plan.departurePostInjectionStateAbsolute.velocity, plan.departureParkingStateAbsolute.velocity)
      )
    ).toBeCloseTo(plan.deltaV.earthInjectionMetersPerSecond, 8);
    expect(
      magnitude(subtract(plan.departurePostInjectionStateAbsolute.velocity, plan.departure.bodyState.velocity))
    ).toBeCloseTo(plan.departure.parkingOrbit.hyperbolicPeriapsisSpeedMetersPerSecond, 8);
    expect(plan.departure.hyperbola.eccentricity).toBeGreaterThan(1);
    expect(plan.departure.hyperbola.betaRadians).toBeCloseTo(Math.asin(1 / plan.departure.hyperbola.eccentricity), 12);
    expect(magnitude(plan.departure.hyperbola.outboundAsymptoteDirection)).toBeCloseTo(1, 12);
    for (const state of [plan.departureParkingStateAbsolute, plan.departurePostInjectionStateAbsolute]) {
      expect(Object.values(state.position).every(Number.isFinite)).toBe(true);
      expect(Object.values(state.velocity).every(Number.isFinite)).toBe(true);
    }

    expect(plan.trajectorySamples).toHaveLength(25);
    expect(plan.trajectorySamples[0]).toMatchObject({
      ttSecondsSinceJ2000: DEPARTURE_EPOCH,
      position: plan.departure.bodyState.position,
      velocity: plan.lambert.departureVelocity
    });
    expect(plan.trajectorySamples.at(-1)?.ttSecondsSinceJ2000).toBe(plan.arrivalEpochTtSeconds);
    expect(distance(plan.trajectorySamples.at(-1)!.position, plan.arrival.bodyState.position)).toBeLessThan(10_000);

    expect(plan.provenance.ephemeris).toMatch(/analytical/i);
    expect(plan.provenance.transfer).toMatch(/Lambert/i);
    expect(plan.assumptions.join(" ")).toMatch(/patched-conic/i);
  });

  it("provides useful defaults for parking orbits, sampling, and transfer direction", () => {
    const plan = planEarthMarsMission({
      departureEpochTtSeconds: DEPARTURE_EPOCH,
      timeOfFlightSeconds: 220 * DAY_SECONDS
    });

    expect(plan.departure.parkingOrbit.altitudeMeters).toBe(300_000);
    expect(plan.arrival.parkingOrbit.altitudeMeters).toBe(250_000);
    expect(plan.trajectorySamples).toHaveLength(97);
    expect(plan.lambert.prograde).toBe(true);
  });

  it.each([
    ["departureEpochTtSeconds", Number.NaN, "not_finite"],
    ["departureEpochTtSeconds", Number.POSITIVE_INFINITY, "not_finite"],
    ["timeOfFlightSeconds", Number.NaN, "not_finite"],
    ["timeOfFlightSeconds", 59 * DAY_SECONDS, "out_of_range"],
    ["timeOfFlightSeconds", 501 * DAY_SECONDS, "out_of_range"],
    ["earthParkingAltitudeMeters", 100_000, "out_of_range"],
    ["earthParkingAltitudeMeters", 2_000_001, "out_of_range"],
    ["marsParkingAltitudeMeters", 99_999, "out_of_range"],
    ["marsParkingAltitudeMeters", 2_000_001, "out_of_range"],
    ["sampleCount", 1, "out_of_range"],
    ["sampleCount", 2.5, "not_integer"],
    ["sampleCount", 1_002, "out_of_range"]
  ] as const)("rejects invalid %s input with a structured error", (field, value, code) => {
    const input = {
      departureEpochTtSeconds: DEPARTURE_EPOCH,
      timeOfFlightSeconds: 220 * DAY_SECONDS,
      [field]: value
    };

    try {
      planEarthMarsMission(input);
      throw new Error("expected the mission input to fail validation");
    } catch (error) {
      expect(error).toBeInstanceOf(EarthMarsMissionInputError);
      expect(error).toMatchObject({ field, code, value });
    }
  });

  it("rejects malformed top-level and boolean inputs before querying ephemerides", () => {
    expect(() => planEarthMarsMission(null as never)).toThrow(/input.*object/i);
    expect(() =>
      planEarthMarsMission({
        departureEpochTtSeconds: DEPARTURE_EPOCH,
        timeOfFlightSeconds: 220 * DAY_SECONDS,
        prograde: "yes" as never
      })
    ).toThrowError(
      expect.objectContaining({
        name: "EarthMarsMissionInputError",
        field: "prograde",
        code: "invalid_type"
      })
    );
  });
});

import { describe, expect, it } from "vitest";
import { SolarSystemSimulator } from "../src/dynamics/simulator.js";
import { STANDARD_GRAVITY } from "../src/dynamics/forces.js";
import { getBodyStateAtTt } from "../src/ephemeris/planetEphemeris.js";
import { distance } from "../src/math/vector3.js";
import { createDefaultMissionDocument } from "../src/mission/missionDocument.js";
import { planEarthMarsMission } from "../src/planner/earthMarsMission.js";

describe("v0.2 default mission integration", () => {
  it("opens on a practical, propellant-feasible Earth-to-Mars design", () => {
    const document = createDefaultMissionDocument();
    expect(document.departure.bodyId).toBe("earth");
    expect(document.arrival.bodyId).toBe("mars");

    const plan = planEarthMarsMission({
      departureEpochTtSeconds: document.epoch.ttSecondsSinceJ2000,
      timeOfFlightSeconds: document.propagation.horizonSeconds,
      earthParkingAltitudeMeters: document.departure.parkingAltitudeMeters,
      marsParkingAltitudeMeters: document.arrival.captureAltitudeMeters,
      prograde: document.planning.prograde
    });
    const finalMassKilograms =
      document.spacecraft.initialMassKilograms *
      Math.exp(-plan.deltaV.totalMetersPerSecond / (STANDARD_GRAVITY * document.spacecraft.ispSeconds));

    expect(plan.departure.c3SquareKilometersPerSquareSecond).toBeGreaterThan(7);
    expect(plan.departure.c3SquareKilometersPerSquareSecond).toBeLessThan(20);
    expect(plan.deltaV.totalMetersPerSecond).toBeGreaterThan(6_500);
    expect(plan.deltaV.totalMetersPerSecond).toBeLessThan(7_600);
    expect(finalMassKilograms).toBeGreaterThan(document.spacecraft.dryMassKilograms);
    expect(finalMassKilograms).toBeLessThan(document.spacecraft.initialMassKilograms);
  });

  it(
    "keeps the propagated patched-conic seed within a disclosed correction-scale miss distance",
    { timeout: 15_000 },
    () => {
      const document = createDefaultMissionDocument();
      const plan = planEarthMarsMission({
        departureEpochTtSeconds: document.epoch.ttSecondsSinceJ2000,
        timeOfFlightSeconds: document.propagation.horizonSeconds,
        earthParkingAltitudeMeters: document.departure.parkingAltitudeMeters,
        marsParkingAltitudeMeters: document.arrival.captureAltitudeMeters,
        prograde: document.planning.prograde
      });
      const simulator = new SolarSystemSimulator({
        gravitationalBodies: document.propagation.gravitationalBodies
      });
      const propagated = simulator.simulateToTime(
        {
          ttSecondsSinceJ2000: plan.departureEpochTtSeconds,
          spacecraft: {
            ...plan.departurePostInjectionStateAbsolute,
            mass: document.spacecraft.initialMassKilograms
          }
        },
        plan.arrivalEpochTtSeconds
      );
      const marsAtArrival = getBodyStateAtTt("mars", plan.arrivalEpochTtSeconds);
      const missDistanceKilometers = distance(propagated.spacecraft.position, marsAtArrival.position) / 1_000;

      // v0.2 deliberately reports this residual instead of presenting the
      // ideal Lambert endpoint as an N-body intercept. Differential correction
      // remains a later, separate targeting stage.
      expect(missDistanceKilometers).toBeLessThan(2_500_000);
    }
  );
});

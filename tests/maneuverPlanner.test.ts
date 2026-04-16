import { describe, expect, it } from "vitest";
import { CELESTIAL_BODIES } from "../src/constants/planetaryConstants.js";
import {
  convertBurnPlanToPropulsionCommands,
  planHohmannTransfer
} from "../src/planner/maneuverPlanner.js";

describe("maneuver planner", () => {
  it("creates a two-burn Earth-Mars style hohmann transfer", () => {
    const rEarth = 149_597_870_700;
    const rMars = 227_939_200_000;
    const muSun = CELESTIAL_BODIES.sun.mu;

    const departureCircularSpeed = Math.sqrt(muSun / rEarth);
    const targetCircularSpeed = Math.sqrt(muSun / rMars);

    const plan = planHohmannTransfer(
      {
        centralBodyId: "sun",
        startTime: 0,
        departureStateRelativeToCentral: {
          position: { x: rEarth, y: 0, z: 0 },
          velocity: { x: 0, y: departureCircularSpeed, z: 0 }
        },
        targetStateRelativeToCentral: {
          position: { x: rMars, y: 0, z: 0 },
          velocity: { x: 0, y: targetCircularSpeed, z: 0 }
        }
      },
      muSun
    );

    expect(plan.burns).toHaveLength(2);
    expect(plan.transferTimeSeconds).toBeGreaterThan(1e7);
    expect(plan.totalDeltaV).toBeGreaterThan(4_000);
    expect(plan.totalDeltaV).toBeLessThan(8_000);
    expect(plan.burns[1].ttSecondsSinceJ2000).toBeGreaterThan(plan.burns[0].ttSecondsSinceJ2000);
  });

  it("converts burn plan into thrust commands", () => {
    const plan = {
      strategy: "hohmann-coplanar" as const,
      centralBodyId: "sun" as const,
      transferTimeSeconds: 1000,
      requiredPhaseAngleRadians: 1,
      totalDeltaV: 200,
      burns: [
        {
          name: "burn-1",
          ttSecondsSinceJ2000: 10,
          deltaVInertial: { x: 100, y: 0, z: 0 },
          deltaVMagnitude: 100
        },
        {
          name: "burn-2",
          ttSecondsSinceJ2000: 20,
          deltaVInertial: { x: 0, y: 100, z: 0 },
          deltaVMagnitude: 100
        }
      ]
    };

    const commands = convertBurnPlanToPropulsionCommands(plan, {
      thrustNewtons: 25_000,
      ispSeconds: 320,
      initialMassKilograms: 10_000
    });

    expect(commands).toHaveLength(2);
    expect(commands[0].startTime).toBe(10);
    expect(commands[0].endTime).toBeGreaterThan(10);
    expect(commands[0].directionInertial.x).toBeCloseTo(1, 10);
    expect(commands[1].directionInertial.y).toBeCloseTo(1, 10);
  });
});
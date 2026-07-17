import { describe, expect, it } from "vitest";
import { CELESTIAL_BODIES } from "../src/constants/planetaryConstants.js";
import {
  assessHohmannTransferPhase,
  convertBurnNodesToPropulsionCommands,
  convertBurnPlanToPropulsionCommands,
  planHohmannTransfer,
  planLambertTransferFromAbsoluteStates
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
    expect(plan.currentPhaseAngleRadians).toBeCloseTo(0, 12);
    expect(plan.phaseAngleErrorRadians).toBeCloseTo(-plan.requiredPhaseAngleRadians, 12);
    expect(plan.isPhaseAligned).toBe(false);
    expect(plan.burns[1].deltaVInertial.x).toBeCloseTo(0, 12);
    expect(plan.burns[1].deltaVInertial.y).toBeLessThan(0);
  });

  it("exposes a stable phase assessment for rejecting a wrong launch window", () => {
    const rEarth = 149_597_870_700;
    const rMars = 227_939_200_000;
    const muSun = CELESTIAL_BODIES.sun.mu;
    const input = {
      centralBodyId: "sun" as const,
      startTime: 0,
      departureStateRelativeToCentral: {
        position: { x: rEarth, y: 0, z: 0 },
        velocity: { x: 0, y: Math.sqrt(muSun / rEarth), z: 0 }
      },
      targetStateRelativeToCentral: {
        position: { x: rMars, y: 0, z: 0 },
        velocity: { x: 0, y: Math.sqrt(muSun / rMars), z: 0 }
      }
    };

    const assessment = assessHohmannTransferPhase(input, muSun);

    expect(assessment.currentPhaseAngleRadians).toBeCloseTo(0, 12);
    expect(assessment.requiredPhaseAngleRadians).toBeGreaterThan(0);
    expect(assessment.phaseAngleErrorRadians).toBeCloseTo(-assessment.requiredPhaseAngleRadians, 12);
    expect(assessment.phaseToleranceRadians).toBeGreaterThan(0);
    expect(assessment.isPhaseAligned).toBe(false);
  });

  it("rejects states that violate the circular and coplanar Hohmann assumptions", () => {
    const rEarth = 149_597_870_700;
    const rMars = 227_939_200_000;
    const muSun = CELESTIAL_BODIES.sun.mu;
    const earthSpeed = Math.sqrt(muSun / rEarth);
    const marsSpeed = Math.sqrt(muSun / rMars);
    const validInput = {
      centralBodyId: "sun" as const,
      startTime: 0,
      departureStateRelativeToCentral: {
        position: { x: rEarth, y: 0, z: 0 },
        velocity: { x: 0, y: earthSpeed, z: 0 }
      },
      targetStateRelativeToCentral: {
        position: { x: rMars, y: 0, z: 0 },
        velocity: { x: 0, y: marsSpeed, z: 0 }
      }
    };

    expect(() =>
      planHohmannTransfer(
        {
          ...validInput,
          departureStateRelativeToCentral: {
            ...validInput.departureStateRelativeToCentral,
            velocity: { x: earthSpeed * 0.1, y: earthSpeed, z: 0 }
          }
        },
        muSun
      )
    ).toThrow(/departure.*circular/i);

    expect(() =>
      planHohmannTransfer(
        {
          ...validInput,
          targetStateRelativeToCentral: {
            ...validInput.targetStateRelativeToCentral,
            velocity: { x: 0, y: 0, z: marsSpeed }
          }
        },
        muSun
      )
    ).toThrow(/coplanar.*same direction/i);
  });

  it("rejects non-finite Hohmann inputs and invalid tolerances", () => {
    const radius = 149_597_870_700;
    const muSun = CELESTIAL_BODIES.sun.mu;
    const circularSpeed = Math.sqrt(muSun / radius);
    const validInput = {
      centralBodyId: "sun" as const,
      startTime: 0,
      departureStateRelativeToCentral: {
        position: { x: radius, y: 0, z: 0 },
        velocity: { x: 0, y: circularSpeed, z: 0 }
      },
      targetStateRelativeToCentral: {
        position: { x: radius * 1.5, y: 0, z: 0 },
        velocity: { x: 0, y: Math.sqrt(muSun / (radius * 1.5)), z: 0 }
      }
    };

    expect(() => planHohmannTransfer(validInput, Number.POSITIVE_INFINITY)).toThrow(/centralMu.*finite and positive/i);
    expect(() => planHohmannTransfer({ ...validInput, startTime: Number.NaN }, muSun)).toThrow(/startTime.*finite/i);
    expect(() =>
      planHohmannTransfer(
        {
          ...validInput,
          targetStateRelativeToCentral: {
            ...validInput.targetStateRelativeToCentral,
            velocity: { x: 0, y: Number.POSITIVE_INFINITY, z: 0 }
          }
        },
        muSun
      )
    ).toThrow(/target velocity.*finite/i);
    expect(() => planHohmannTransfer(validInput, muSun, { phaseToleranceRadians: -1 })).toThrow(
      /phaseToleranceRadians.*between 0 and pi/i
    );
    expect(() => planHohmannTransfer(validInput, muSun, { circularityRelativeTolerance: Number.NaN })).toThrow(
      /circularityRelativeTolerance.*between 0 and 1/i
    );
    expect(() => planHohmannTransfer(validInput, muSun, { coplanarityToleranceRadians: Math.PI + 1 })).toThrow(
      /coplanarityToleranceRadians.*between 0 and pi/i
    );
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

  it("updates mass from the actual duration when finite burns are capped", () => {
    const commands = convertBurnNodesToPropulsionCommands(
      [
        {
          name: "burn-1",
          ttSecondsSinceJ2000: 10,
          deltaVInertial: { x: 15_000, y: 0, z: 0 },
          deltaVMagnitude: 15_000
        },
        {
          name: "burn-2",
          ttSecondsSinceJ2000: 100,
          deltaVInertial: { x: 0, y: 15_000, z: 0 },
          deltaVMagnitude: 15_000
        }
      ],
      {
        thrustNewtons: 1_000,
        ispSeconds: 300,
        initialMassKilograms: 1_000,
        maxBurnDurationSeconds: 50
      }
    );

    expect(commands[0].endTime - commands[0].startTime).toBeCloseTo(50, 12);
    expect(commands[1].endTime - commands[1].startTime).toBeCloseTo(50, 12);
  });

  it("rejects non-finite configuration and inconsistent burn vectors", () => {
    const validBurn = {
      name: "burn",
      ttSecondsSinceJ2000: 10,
      deltaVInertial: { x: 100, y: 0, z: 0 },
      deltaVMagnitude: 100
    };
    const validConfig = {
      thrustNewtons: 25_000,
      ispSeconds: 320,
      initialMassKilograms: 10_000
    };

    expect(() =>
      convertBurnNodesToPropulsionCommands([validBurn], {
        ...validConfig,
        thrustNewtons: Number.POSITIVE_INFINITY
      })
    ).toThrow(/thrustNewtons.*finite and positive/i);
    expect(() =>
      convertBurnNodesToPropulsionCommands([validBurn], {
        ...validConfig,
        maxBurnDurationSeconds: 0
      })
    ).toThrow(/maxBurnDurationSeconds.*finite and positive/i);
    expect(() =>
      convertBurnNodesToPropulsionCommands([{ ...validBurn, ttSecondsSinceJ2000: Number.NaN }], validConfig)
    ).toThrow(/ttSecondsSinceJ2000.*finite/i);
    expect(() =>
      convertBurnNodesToPropulsionCommands(
        [{ ...validBurn, deltaVInertial: { x: Number.POSITIVE_INFINITY, y: 0, z: 0 } }],
        validConfig
      )
    ).toThrow(/deltaVInertial.*finite/i);
    expect(() =>
      convertBurnNodesToPropulsionCommands([{ ...validBurn, deltaVMagnitude: Number.NaN }], validConfig)
    ).toThrow(/deltaVMagnitude.*finite and non-negative/i);
    expect(() =>
      convertBurnNodesToPropulsionCommands([{ ...validBurn, deltaVInertial: { x: 90, y: 0, z: 0 } }], validConfig)
    ).toThrow(/deltaVInertial magnitude.*deltaVMagnitude/i);
  });

  it("builds a Lambert-based two-burn plan from absolute states", () => {
    const rEarth = 149_597_870_700;
    const rMars = 227_939_200_000;
    const muSun = CELESTIAL_BODIES.sun.mu;
    const earthCircularVelocity = Math.sqrt(muSun / rEarth);
    const marsCircularVelocity = Math.sqrt(muSun / rMars);

    const transferDays = 260;
    const transferSeconds = transferDays * 86400;

    const plan = planLambertTransferFromAbsoluteStates(
      {
        centralBodyId: "sun",
        startTime: 0,
        transferTimeSeconds: transferSeconds,
        centralBodyDepartureState: {
          position: { x: 0, y: 0, z: 0 },
          velocity: { x: 0, y: 0, z: 0 }
        },
        centralBodyArrivalState: {
          position: { x: 0, y: 0, z: 0 },
          velocity: { x: 0, y: 0, z: 0 }
        },
        departureAbsoluteState: {
          position: { x: rEarth, y: 0, z: 0 },
          velocity: { x: 0, y: earthCircularVelocity, z: 0 }
        },
        targetArrivalAbsoluteState: {
          position: { x: 0, y: rMars, z: 0 },
          velocity: { x: -marsCircularVelocity, y: 0, z: 0 }
        }
      },
      muSun
    );

    expect(plan.strategy).toBe("lambert-universal-variable");
    expect(plan.burns).toHaveLength(2);
    expect(plan.transferTimeSeconds).toBe(transferSeconds);
    expect(plan.totalDeltaV).toBeGreaterThan(1000);
    expect(plan.totalDeltaV).toBeLessThan(60_000);
    expect(Math.abs(plan.timeOfFlightResidualSeconds)).toBeLessThan(1e-2);
  });

  it("rejects non-finite absolute-state Lambert planning inputs", () => {
    const muEarth = 398600.4418e9;
    const zeroState = {
      position: { x: 0, y: 0, z: 0 },
      velocity: { x: 0, y: 0, z: 0 }
    };
    const validInput = {
      centralBodyId: "earth" as const,
      startTime: 0,
      transferTimeSeconds: 3600,
      centralBodyDepartureState: zeroState,
      centralBodyArrivalState: zeroState,
      departureAbsoluteState: {
        position: { x: 5_000_000, y: 10_000_000, z: 2_100_000 },
        velocity: { x: 0, y: 0, z: 0 }
      },
      targetArrivalAbsoluteState: {
        position: { x: -14_600_000, y: 2_500_000, z: 7_000_000 },
        velocity: { x: 0, y: 0, z: 0 }
      }
    };

    expect(() => planLambertTransferFromAbsoluteStates({ ...validInput, startTime: Number.NaN }, muEarth)).toThrow(
      /startTime.*finite/i
    );
    expect(() =>
      planLambertTransferFromAbsoluteStates(
        {
          ...validInput,
          targetArrivalAbsoluteState: {
            ...validInput.targetArrivalAbsoluteState,
            velocity: { x: Number.POSITIVE_INFINITY, y: 0, z: 0 }
          }
        },
        muEarth
      )
    ).toThrow(/targetArrivalAbsoluteState velocity.*finite/i);
  });
});

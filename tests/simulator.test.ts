import { describe, expect, it } from "vitest";
import { ASTRONOMICAL_UNIT_METERS, CELESTIAL_BODIES } from "../src/constants/planetaryConstants.js";
import { MAX_TRAJECTORY_SAMPLE_COUNT, SolarSystemSimulator } from "../src/dynamics/simulator.js";
import type { BodyStateProvider, PropulsionCommand, SimulationState } from "../src/dynamics/types.js";
import { magnitude } from "../src/math/vector3.js";

const distantBodyStateProvider: BodyStateProvider = (_time, bodyIds) =>
  Object.fromEntries(
    bodyIds.map((bodyId) => [
      bodyId,
      {
        position: { x: 1e30, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: 0 }
      }
    ])
  ) as ReturnType<BodyStateProvider>;

function buildForceFreeSimulator(): SolarSystemSimulator {
  return new SolarSystemSimulator({
    gravitationalBodies: ["sun"],
    bodyStateProvider: distantBodyStateProvider
  });
}

function buildStationaryState(time = 0, mass = 1_000): SimulationState {
  return {
    ttSecondsSinceJ2000: time,
    spacecraft: {
      position: { x: 0, y: 0, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
      mass
    }
  };
}

describe("solar system simulator", () => {
  it("treats a forward state at an impulse timestamp as post-event", () => {
    const simulator = buildForceFreeSimulator();
    const initialState = buildStationaryState();
    const commands: PropulsionCommand[] = [
      {
        startTime: 10,
        endTime: 10,
        mode: "impulse",
        magnitude: 100,
        ispSeconds: 300,
        directionInertial: { x: 1, y: 0, z: 0 }
      }
    ];

    const stateAtImpulse = simulator.simulateToTime(initialState, 10, commands);
    const chainedState = simulator.simulateToTime(stateAtImpulse, 20, commands);
    const directState = simulator.simulateToTime(initialState, 20, commands);
    const trajectory = simulator.simulateTrajectory(initialState, 20, 10, commands);

    expect(stateAtImpulse.spacecraft.velocity.x).toBeCloseTo(100, 12);
    expect(chainedState.spacecraft.velocity.x).toBeCloseTo(directState.spacecraft.velocity.x, 12);
    expect(chainedState.spacecraft.mass).toBeCloseTo(directState.spacecraft.mass, 12);
    expect(trajectory.map((point) => point.ttSecondsSinceJ2000)).toEqual([0, 10, 20]);
    expect(trajectory.map((point) => point.spacecraft.velocity.x)).toEqual([0, 100, 100]);
  });

  it("includes exact post-event samples for impulses between the regular sample times", () => {
    const simulator = buildForceFreeSimulator();
    const commands: PropulsionCommand[] = [
      {
        startTime: 5,
        endTime: 5,
        mode: "impulse",
        magnitude: 100,
        directionInertial: { x: 1, y: 0, z: 0 }
      }
    ];

    const trajectory = simulator.simulateTrajectory(buildStationaryState(), 20, 10, commands);

    expect(trajectory.map((point) => point.ttSecondsSinceJ2000)).toEqual([0, 5, 10, 20]);
    expect(trajectory.map((point) => point.spacecraft.velocity.x)).toEqual([0, 100, 100, 100]);
  });

  it("does not reapply an exact post-event impulse during a sub-microsecond forward step", () => {
    const simulator = buildForceFreeSimulator();
    const command: PropulsionCommand = {
      startTime: 0,
      endTime: 0,
      mode: "impulse",
      magnitude: 100,
      directionInertial: { x: 1, y: 0, z: 0 }
    };

    const propagated = simulator.simulateToTime(buildStationaryState(), 0.5e-6, [command]);
    expect(propagated.spacecraft.velocity.x).toBeCloseTo(0, 30);
  });

  it("restores mass when backwards propagation crosses an impulse", () => {
    const simulator = buildForceFreeSimulator();
    const initialState = buildStationaryState();
    const commands: PropulsionCommand[] = [
      {
        startTime: 10,
        endTime: 10,
        mode: "impulse",
        magnitude: 100,
        ispSeconds: 300,
        directionInertial: { x: 1, y: 0, z: 0 }
      }
    ];

    const postImpulseState = simulator.simulateToTime(initialState, 10, commands);
    const recoveredState = simulator.simulateToTime(postImpulseState, 0, commands);

    expect(recoveredState.spacecraft.velocity.x).toBeCloseTo(0, 12);
    expect(recoveredState.spacecraft.mass).toBeCloseTo(initialState.spacecraft.mass, 12);
  });

  it.each([
    {
      name: "a non-finite target time",
      run: (simulator: SolarSystemSimulator) => simulator.simulateToTime(buildStationaryState(), Number.NaN),
      message: /targetTtSecondsSinceJ2000 must be finite/
    },
    {
      name: "a non-finite state component",
      run: (simulator: SolarSystemSimulator) =>
        simulator.simulateToTime(
          {
            ...buildStationaryState(),
            spacecraft: {
              ...buildStationaryState().spacecraft,
              position: { x: Number.POSITIVE_INFINITY, y: 0, z: 0 }
            }
          },
          1
        ),
      message: /currentState\.spacecraft\.position\.x must be finite/
    },
    {
      name: "a non-positive spacecraft mass",
      run: (simulator: SolarSystemSimulator) => simulator.simulateToTime(buildStationaryState(0, 0), 1),
      message: /currentState\.spacecraft\.mass must be greater than 0/
    }
  ])("rejects $name", ({ run, message }) => {
    expect(() => run(buildForceFreeSimulator())).toThrow(message);
  });

  it.each([
    {
      name: "a non-finite trajectory horizon",
      horizon: Number.NaN,
      sampleInterval: 1,
      message: /horizonSeconds must be finite/
    },
    {
      name: "a non-finite sample interval",
      horizon: 10,
      sampleInterval: Number.POSITIVE_INFINITY,
      message: /sampleIntervalSeconds must be finite/
    },
    {
      name: "a trajectory exceeding the sample-count safety limit",
      horizon: MAX_TRAJECTORY_SAMPLE_COUNT,
      sampleInterval: 1,
      message: /trajectory must contain at most 100001 samples/
    }
  ])("rejects $name", ({ horizon, sampleInterval, message }) => {
    expect(() => buildForceFreeSimulator().simulateTrajectory(buildStationaryState(), horizon, sampleInterval)).toThrow(
      message
    );
  });

  it("counts off-grid impulse samples toward the trajectory safety limit", () => {
    const command: PropulsionCommand = {
      startTime: 0.5,
      endTime: 0.5,
      mode: "impulse",
      magnitude: 1,
      directionInertial: { x: 1, y: 0, z: 0 }
    };

    expect(() =>
      buildForceFreeSimulator().simulateTrajectory(buildStationaryState(), MAX_TRAJECTORY_SAMPLE_COUNT - 1, 1, [
        command
      ])
    ).toThrow(/at most 100001 samples including impulses/);
  });

  it.each([
    ["non-positive absolute tolerance", { absTolerance: 0 }, /integrator\.absTolerance must be greater than 0/],
    ["negative relative tolerance", { relTolerance: -1 }, /integrator\.relTolerance must be at least 0/],
    ["non-positive minimum step", { minStepSeconds: 0 }, /integrator\.minStepSeconds must be greater than 0/],
    [
      "a maximum step below the minimum",
      { minStepSeconds: 2, maxStepSeconds: 1 },
      /integrator\.maxStepSeconds must be greater than or equal to integrator\.minStepSeconds/
    ],
    [
      "a non-positive initial step",
      { initialStepSeconds: -1 },
      /integrator\.initialStepSeconds must be greater than 0/
    ],
    ["a non-finite tolerance", { relTolerance: Number.NaN }, /integrator\.relTolerance must be finite/]
  ])("rejects %s", (_name, integrator, message) => {
    expect(
      () =>
        new SolarSystemSimulator({
          gravitationalBodies: ["sun"],
          integrator
        })
    ).toThrow(message);
  });

  it.each([
    ["an unknown command mode", { mode: "warp" }, /commands\[0\]\.mode must be thrust, acceleration, or impulse/],
    ["a non-finite command start time", { startTime: Number.NaN }, /commands\[0\]\.startTime must be finite/],
    ["a non-finite command end time", { endTime: Number.POSITIVE_INFINITY }, /commands\[0\]\.endTime must be finite/],
    [
      "an inverted command interval",
      { startTime: 2, endTime: 1 },
      /commands\[0\]\.endTime must be greater than startTime/
    ],
    ["a non-finite command magnitude", { magnitude: Number.NaN }, /commands\[0\]\.magnitude must be finite/],
    ["a negative command magnitude", { magnitude: -1 }, /commands\[0\]\.magnitude must be at least 0/],
    [
      "a non-finite command direction",
      { directionInertial: { x: Number.POSITIVE_INFINITY, y: 0, z: 0 } },
      /commands\[0\]\.directionInertial\.x must be finite/
    ],
    [
      "a zero direction for a non-zero command",
      { directionInertial: { x: 0, y: 0, z: 0 } },
      /commands\[0\]\.directionInertial must be non-zero when magnitude is greater than 0/
    ],
    [
      "an impulse with mismatched event times",
      { mode: "impulse", startTime: 1, endTime: 2 },
      /commands\[0\] impulse startTime and endTime must match/
    ],
    ["a zero specific impulse", { ispSeconds: 0 }, /commands\[0\]\.ispSeconds must be greater than 0/],
    ["a negative specific impulse", { ispSeconds: -1 }, /commands\[0\]\.ispSeconds must be greater than 0/],
    ["a non-finite specific impulse", { ispSeconds: Number.NaN }, /commands\[0\]\.ispSeconds must be finite/],
    [
      "a thrust command without specific impulse",
      { ispSeconds: undefined },
      /commands\[0\]\.ispSeconds is required for thrust mode/
    ]
  ])("rejects %s", (_name, overrides, message) => {
    const command = {
      startTime: 1,
      endTime: 2,
      mode: "thrust",
      magnitude: 1,
      ispSeconds: 300,
      directionInertial: { x: 1, y: 0, z: 0 },
      ...overrides
    } as PropulsionCommand;

    expect(() => buildForceFreeSimulator().simulateToTime(buildStationaryState(), 0, [command])).toThrow(message);
  });

  it.each([
    {
      name: "an impulse drives mass below representable positive mass",
      command: {
        startTime: 1,
        endTime: 1,
        mode: "impulse" as const,
        magnitude: 3_000_000,
        ispSeconds: 300,
        directionInertial: { x: 1, y: 0, z: 0 }
      },
      targetTime: 1
    },
    {
      name: "a finite burn consumes all available mass",
      command: {
        startTime: 0,
        endTime: 20,
        mode: "thrust" as const,
        magnitude: 1,
        ispSeconds: 1,
        directionInertial: { x: 1, y: 0, z: 0 }
      },
      targetTime: 20
    }
  ])("fails explicitly when $name", ({ command, targetTime }) => {
    expect(() => buildForceFreeSimulator().simulateToTime(buildStationaryState(0, 1), targetTime, [command])).toThrow(
      /Spacecraft propellant exhausted/
    );
  });

  it.each([
    {
      name: "omits a requested body",
      provider: () => ({}),
      message: /bodyStateProvider did not return a state for sun/
    },
    {
      name: "returns a non-finite body state",
      provider: () => ({
        sun: {
          position: { x: Number.NaN, y: 0, z: 0 },
          velocity: { x: 0, y: 0, z: 0 }
        }
      }),
      message: /bodyStates\.sun\.position\.x must be finite/
    }
  ])("rejects a body-state provider that $name", ({ provider, message }) => {
    const simulator = new SolarSystemSimulator({
      gravitationalBodies: ["sun"],
      bodyStateProvider: provider
    });

    expect(() => simulator.simulateToTime(buildStationaryState(), 1)).toThrow(message);
  });

  it("uses the configured body pole for J2 acceleration", () => {
    const earthAtOrigin: BodyStateProvider = () => ({
      earth: {
        position: { x: 0, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: 0 }
      }
    });
    const initialState: SimulationState = {
      ttSecondsSinceJ2000: 0,
      spacecraft: {
        position: { x: CELESTIAL_BODIES.earth.radius * 2, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: 0 },
        mass: 1_000
      }
    };
    const buildSimulatorWithPole = (pole: { x: number; y: number; z: number }) =>
      new SolarSystemSimulator({
        gravitationalBodies: ["earth"],
        referenceFrame: { kind: "inertial" },
        includeJ2: true,
        j2PoleDirections: { earth: pole },
        bodyStateProvider: earthAtOrigin
      });

    const poleAligned = buildSimulatorWithPole({ x: 1, y: 0, z: 0 }).simulateToTime(initialState, 1);
    const polePerpendicular = buildSimulatorWithPole({ x: 0, y: 0, z: 1 }).simulateToTime(initialState, 1);

    expect(poleAligned.spacecraft.velocity.x).toBeGreaterThan(polePerpendicular.spacecraft.velocity.x);
  });

  it("maintains a near-circular heliocentric orbit without thrust", () => {
    const r = ASTRONOMICAL_UNIT_METERS;
    const circularSpeed = Math.sqrt(CELESTIAL_BODIES.sun.mu / r);

    const simulator = new SolarSystemSimulator({
      gravitationalBodies: ["sun"]
    });

    const initialState: SimulationState = {
      ttSecondsSinceJ2000: 0,
      spacecraft: {
        position: { x: r, y: 0, z: 0 },
        velocity: { x: 0, y: circularSpeed, z: 0 },
        mass: 10_000
      }
    };

    const trajectory = simulator.simulateTrajectory(initialState, 7 * 86400, 3600);
    const finalState = trajectory[trajectory.length - 1].spacecraft;
    const radialError = Math.abs(magnitude(finalState.position) - r);

    expect(radialError).toBeLessThan(5e8);
    expect(finalState.mass).toBeCloseTo(initialState.spacecraft.mass, 10);
  });

  it("applies thrust commands and consumes mass", () => {
    const r = ASTRONOMICAL_UNIT_METERS;
    const circularSpeed = Math.sqrt(CELESTIAL_BODIES.sun.mu / r);

    const simulator = new SolarSystemSimulator({
      gravitationalBodies: ["sun"]
    });

    const initialState: SimulationState = {
      ttSecondsSinceJ2000: 0,
      spacecraft: {
        position: { x: r, y: 0, z: 0 },
        velocity: { x: 0, y: circularSpeed, z: 0 },
        mass: 2_000
      }
    };

    const commands: PropulsionCommand[] = [
      {
        startTime: 10,
        endTime: 70,
        mode: "thrust",
        magnitude: 5_000,
        ispSeconds: 300,
        directionInertial: { x: 0, y: 1, z: 0 }
      }
    ];

    const finalState = simulator.simulateToTime(initialState, 120, commands).spacecraft;
    const initialSpeed = magnitude(initialState.spacecraft.velocity);
    const finalSpeed = magnitude(finalState.velocity);

    expect(finalSpeed).toBeGreaterThan(initialSpeed);
    expect(finalState.mass).toBeLessThan(initialState.spacecraft.mass);
  });

  it("applies impulse commands without integrator failure", { timeout: 15_000 }, () => {
    const r = ASTRONOMICAL_UNIT_METERS;
    const circularSpeed = Math.sqrt(CELESTIAL_BODIES.sun.mu / r);

    const simulator = new SolarSystemSimulator({
      gravitationalBodies: ["sun", "earth", "mars"]
    });

    const initialState: SimulationState = {
      ttSecondsSinceJ2000: 0,
      spacecraft: {
        position: { x: r, y: 0, z: 0 },
        velocity: { x: 0, y: circularSpeed, z: 0 },
        mass: 13_000
      }
    };

    const commands: PropulsionCommand[] = [
      {
        startTime: 120,
        endTime: 120,
        mode: "impulse",
        magnitude: 13_900,
        ispSeconds: 350,
        directionInertial: { x: 0, y: 1, z: 0 }
      },
      {
        startTime: 260 * 86400,
        endTime: 260 * 86400,
        mode: "impulse",
        magnitude: 5_500,
        ispSeconds: 350,
        directionInertial: { x: -1, y: 0, z: 0 }
      }
    ];

    expect(() => simulator.simulateTrajectory(initialState, 300 * 86400, 7200, commands)).not.toThrow();

    const postBurnState = simulator.simulateToTime(initialState, 121, commands).spacecraft;
    expect(magnitude(postBurnState.velocity)).toBeGreaterThan(magnitude(initialState.spacecraft.velocity));
    expect(postBurnState.mass).toBeLessThan(initialState.spacecraft.mass);
  });
});

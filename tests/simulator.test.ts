import { describe, expect, it } from "vitest";
import {
  ASTRONOMICAL_UNIT_METERS,
  CELESTIAL_BODIES
} from "../src/constants/planetaryConstants.js";
import { SolarSystemSimulator } from "../src/dynamics/simulator.js";
import type { PropulsionCommand, SimulationState } from "../src/dynamics/types.js";
import { magnitude } from "../src/math/vector3.js";

describe("solar system simulator", () => {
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

  it("applies impulse commands without integrator failure", () => {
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
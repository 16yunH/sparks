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
});
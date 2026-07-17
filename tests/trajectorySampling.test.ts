import { describe, expect, it } from "vitest";
import { sampleTrajectoryAtTime } from "../clients/web/src/trajectorySampling.js";
import type { TrajectoryPoint } from "../src/dynamics/types.js";

const trajectory: TrajectoryPoint[] = [
  {
    ttSecondsSinceJ2000: 10,
    spacecraft: {
      position: { x: 0, y: 10, z: 20 },
      velocity: { x: 1, y: 2, z: 3 },
      mass: 100
    }
  },
  {
    ttSecondsSinceJ2000: 20,
    spacecraft: {
      position: { x: 20, y: 30, z: 40 },
      velocity: { x: 3, y: 4, z: 5 },
      mass: 80
    }
  }
];

describe("trajectory sampling", () => {
  it("interpolates a worker trajectory at a maneuver-node time", () => {
    expect(sampleTrajectoryAtTime(trajectory, 15)).toEqual({
      position: { x: 10, y: 20, z: 30 },
      velocity: { x: 2, y: 3, z: 4 },
      mass: 90
    });
  });

  it("returns null outside worker trajectory coverage", () => {
    expect(sampleTrajectoryAtTime(trajectory, 9)).toBeNull();
    expect(sampleTrajectoryAtTime(trajectory, 21)).toBeNull();
  });
});

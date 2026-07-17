import { describe, expect, it } from "vitest";
import { CELESTIAL_BODIES } from "../src/constants/planetaryConstants.js";
import { computePointMassGravityAcceleration } from "../src/dynamics/forces.js";

describe("point-mass gravity", () => {
  it("subtracts origin acceleration in the default heliocentric frame but not in an inertial frame", () => {
    const earthDistance = 1e11;
    const bodyStates = {
      earth: {
        position: { x: earthDistance, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: 0 }
      }
    };

    const heliocentricAcceleration = computePointMassGravityAcceleration({ x: 0, y: 0, z: 0 }, bodyStates, ["earth"]);
    const inertialAcceleration = computePointMassGravityAcceleration({ x: 0, y: 0, z: 0 }, bodyStates, ["earth"], {
      kind: "inertial"
    });

    expect(heliocentricAcceleration).toEqual({ x: 0, y: 0, z: 0 });
    expect(inertialAcceleration.x).toBeCloseTo(CELESTIAL_BODIES.earth.mu / earthDistance ** 2, 15);
    expect(inertialAcceleration.y).toBe(0);
    expect(inertialAcceleration.z).toBe(0);
  });
});

import { describe, expect, it } from "vitest";
import type { BodyId } from "../src/constants/planetaryConstants.js";
import {
  EphemerisPipeline
} from "../src/ephemeris/pipeline/ephemerisPipeline.js";
import { parseHorizonsVectorResponse } from "../src/ephemeris/pipeline/horizonsApiProvider.js";
import {
  SpiceTableProvider,
  type SpiceTableDataset
} from "../src/ephemeris/pipeline/spiceTableProvider.js";
import type { KinematicState } from "../src/types/kinematics.js";

describe("ephemeris pipeline", () => {
  it("parses Horizons vector text payload", () => {
    const payload = `\n$$SOE\n2451545.000000000 = A.D. 2000-Jan-01 12:00:00.0000 TDB\n X =-2.650302140523886E+07 Y = 1.446832919623889E+08 Z =-3.475220915814497E+03\n VX=-2.978723765330607E+01 VY=-5.455733502113005E+00 VZ= 1.349206885534000E-04\n$$EOE\n`;

    const state = parseHorizonsVectorResponse(payload);

    expect(state.position.x).toBeCloseTo(-2.650302140523886e10, 2);
    expect(state.position.y).toBeCloseTo(1.446832919623889e11, 2);
    expect(state.velocity.x).toBeCloseTo(-2.978723765330607e4, 2);
    expect(state.velocity.y).toBeCloseTo(-5.455733502113005e3, 2);
  });

  it("interpolates SPICE table samples", async () => {
    const dataset: SpiceTableDataset = {
      earth: [
        {
          ttSecondsSinceJ2000: 0,
          positionKilometers: [100, 0, 0],
          velocityKilometersPerSecond: [0, 30, 0]
        },
        {
          ttSecondsSinceJ2000: 10,
          positionKilometers: [110, 20, 0],
          velocityKilometersPerSecond: [0, 31, 0]
        }
      ]
    };

    const provider = new SpiceTableProvider(dataset);
    const state = await provider.getBodyStateAtTt("earth", 5);

    expect(state).not.toBeNull();
    expect(state?.position.x).toBeCloseTo(105_000, 6);
    expect(state?.position.y).toBeCloseTo(10_000, 6);
    expect(state?.velocity.y).toBeCloseTo(30_500, 6);
  });

  it("falls back to secondary source when primary has no data", async () => {
    const primary = {
      name: "primary",
      async getBodyStateAtTt(_bodyId: BodyId, _tt: number): Promise<KinematicState | null> {
        return null;
      }
    };

    const secondary = {
      name: "secondary",
      async getBodyStateAtTt(_bodyId: BodyId, _tt: number): Promise<KinematicState | null> {
        return {
          position: { x: 1, y: 2, z: 3 },
          velocity: { x: 4, y: 5, z: 6 }
        };
      }
    };

    const pipeline = new EphemerisPipeline({ sources: [primary, secondary] });
    const resolved = await pipeline.getBodyStateAtTt("mars", 0);

    expect(resolved.source).toBe("secondary");
    expect(resolved.state.position.x).toBe(1);
  });
});
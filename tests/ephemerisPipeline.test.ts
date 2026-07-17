import { describe, expect, expectTypeOf, it } from "vitest";
import { ASTRONOMICAL_UNIT_METERS, type BodyId } from "../src/constants/planetaryConstants.js";
import { EphemerisPipeline } from "../src/ephemeris/pipeline/ephemerisPipeline.js";
import { AnalyticalEphemerisProvider } from "../src/ephemeris/pipeline/analyticalProvider.js";
import { HorizonsApiProvider, parseHorizonsVectorResponse } from "../src/ephemeris/pipeline/horizonsApiProvider.js";
import { loadSpiceTableDatasetFromFile } from "../src/ephemeris/pipeline/nodeSpiceTableLoader.js";
import {
  parseSpiceTableDataset,
  SpiceTableProvider,
  type SpiceTableDataset
} from "../src/ephemeris/pipeline/spiceTableProvider.js";
import { getBodyStatesAtTt as getAnalyticalBodyStatesAtTt } from "../src/ephemeris/planetEphemeris.js";
import { STANDARD_EPHEMERIS_REFERENCE, assertCompleteBodyRecord } from "../src/ephemeris/pipeline/types.js";
import type { KinematicState } from "../src/types/kinematics.js";

const STANDARD_SPICE_METADATA = {
  frame: "ECLIPJ2000",
  observer: "SUN",
  timeScale: "TT",
  planetaryTargetType: "SYSTEM_BARYCENTER"
} as const;

describe("ephemeris pipeline", () => {
  it("rejects a body record that is missing a requested key", () => {
    const state: KinematicState = {
      position: { x: 0, y: 0, z: 0 },
      velocity: { x: 0, y: 0, z: 0 }
    };

    expect(() => assertCompleteBodyRecord({ earth: state }, ["earth", "mars"], "test record")).toThrow(
      /test record is missing requested body mars/i
    );
  });

  it("rejects a body record whose requested value is undefined", () => {
    expect(() => assertCompleteBodyRecord({ earth: undefined }, ["earth"], "test record")).toThrow(
      /test record is missing requested body earth/i
    );
  });

  it("publishes one reference contract across built-in providers", () => {
    const analytical = new AnalyticalEphemerisProvider();
    const horizons = new HorizonsApiProvider();

    expect(analytical.metadata).toEqual(STANDARD_EPHEMERIS_REFERENCE);
    expect(horizons.metadata).toEqual(STANDARD_EPHEMERIS_REFERENCE);
  });

  it("rejects SPICE tables without coordinate and time metadata", () => {
    expect(() => parseSpiceTableDataset({ earth: [] })).toThrow(/SPICE dataset metadata is required/i);
  });

  it("retains SPICE coordinate and time metadata", () => {
    const metadata = {
      ...STANDARD_SPICE_METADATA,
      source: "test-table",
      generatedAtIso: "2026-01-01T00:00:00Z"
    } as const;

    const dataset = parseSpiceTableDataset({ metadata, earth: [] });
    const provider = new SpiceTableProvider(dataset);

    expect(dataset.metadata).toEqual(metadata);
    expect(provider.metadata).toEqual(metadata);
  });

  it.each([
    ["frame", "J2000"],
    ["observer", "SOLAR SYSTEM BARYCENTER"],
    ["timeScale", "TDB"],
    ["planetaryTargetType", "BODY_CENTER"]
  ] as const)("rejects unsupported SPICE metadata %s=%s", (field, value) => {
    expect(() =>
      parseSpiceTableDataset({
        metadata: { ...STANDARD_SPICE_METADATA, [field]: value },
        earth: []
      })
    ).toThrow(new RegExp(`unsupported SPICE metadata ${field}`, "i"));
  });

  it("validates metadata when a SPICE provider is constructed directly", () => {
    expect(
      () =>
        new SpiceTableProvider({
          metadata: {
            ...STANDARD_SPICE_METADATA,
            timeScale: "TDB"
          } as never,
          earth: []
        })
    ).toThrow(/unsupported SPICE metadata timeScale/i);
  });

  it("rejects unknown body keys in SPICE tables", () => {
    expect(() =>
      parseSpiceTableDataset({
        metadata: STANDARD_SPICE_METADATA,
        erath: []
      })
    ).toThrow(/unknown SPICE body key: erath/i);
  });

  it("rejects duplicate timestamps in a SPICE body table", () => {
    const sample = {
      ttSecondsSinceJ2000: 0,
      positionKilometers: [1, 2, 3],
      velocityKilometersPerSecond: [4, 5, 6]
    };

    expect(() =>
      parseSpiceTableDataset({
        metadata: STANDARD_SPICE_METADATA,
        earth: [sample, { ...sample, positionKilometers: [7, 8, 9] }]
      })
    ).toThrow(/duplicate SPICE timestamp.*earth.*0/i);
  });

  it("keeps fallback Earth and Mars positions at heliocentric planetary scale", async () => {
    const dataset = await loadSpiceTableDatasetFromFile("data/ephemeris/spice/sample-spice-table.json");
    const provider = new SpiceTableProvider(dataset);

    const earth = await provider.getBodyStateAtTt("earth", 0);
    const mars = await provider.getBodyStateAtTt("mars", 0);
    const radiusAu = (state: NonNullable<typeof earth>) =>
      Math.hypot(state.position.x, state.position.y, state.position.z) / ASTRONOMICAL_UNIT_METERS;

    expect(earth).not.toBeNull();
    expect(mars).not.toBeNull();
    expect(radiusAu(earth!)).toBeGreaterThan(0.9);
    expect(radiusAu(earth!)).toBeLessThan(1.1);
    expect(radiusAu(mars!)).toBeGreaterThan(1.3);
    expect(radiusAu(mars!)).toBeLessThan(1.7);
  });

  it("parses Horizons vector text payload", () => {
    const payload = `\n$$SOE\n2451545.000000000 = A.D. 2000-Jan-01 12:00:00.0000 TDB\n X =-2.650302140523886E+07 Y = 1.446832919623889E+08 Z =-3.475220915814497E+03\n VX=-2.978723765330607E+01 VY=-5.455733502113005E+00 VZ= 1.349206885534000E-04\n$$EOE\n`;

    const state = parseHorizonsVectorResponse(payload);

    expect(state.position.x).toBeCloseTo(-2.650302140523886e10, 2);
    expect(state.position.y).toBeCloseTo(1.446832919623889e11, 2);
    expect(state.velocity.x).toBeCloseTo(-2.978723765330607e4, 2);
    expect(state.velocity.y).toBeCloseTo(-5.455733502113005e3, 2);
  });

  it("requests planetary-system barycenters from Horizons", async () => {
    let requestUrl = "";
    const vectorPayload = `$$SOE\n X = 1 Y = 2 Z = 3\n VX = 4 VY = 5 VZ = 6\n$$EOE`;
    const provider = new HorizonsApiProvider({
      fetchImpl: async (input) => {
        requestUrl = String(input);
        return new Response(vectorPayload, { status: 200 });
      }
    });

    const state = await provider.getBodyStateAtTt("mars", 0);
    const query = new URL(requestUrl).searchParams;

    expect(state).not.toBeNull();
    expect(query.get("COMMAND")).toBe("4");
  });

  it("rejects a Horizons observer that contradicts provider metadata", () => {
    expect(() => new HorizonsApiProvider({ centerCode: "500@0" })).toThrow(
      /centerCode must remain 500@10.*SUN observer/i
    );
  });

  it("interpolates SPICE table samples", async () => {
    const dataset: SpiceTableDataset = {
      metadata: STANDARD_SPICE_METADATA,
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

  it("rejects non-finite SPICE query epochs instead of returning NaN states", () => {
    const provider = new SpiceTableProvider({
      metadata: STANDARD_SPICE_METADATA,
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
    });

    expect(() => provider.getBodyStateAtTtSync("earth", Number.NaN)).toThrow(/epoch must be finite/i);
    expect(() => provider.getBodyStateAtTtSync("earth", Number.POSITIVE_INFINITY)).toThrow(/epoch must be finite/i);
  });

  it("adapts a fully covered SPICE table to a strict synchronous body-state provider", () => {
    const provider = new SpiceTableProvider({
      metadata: STANDARD_SPICE_METADATA,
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
    });

    const bodyStateProvider = provider.createBodyStateProvider();
    const covered = bodyStateProvider(5, ["earth"] as const);

    expect(covered.earth.position.x).toBe(105_000);
    expect(() => bodyStateProvider(11, ["earth"] as const)).toThrow(/SPICE table does not cover earth at TT 11/i);
    expect(() => bodyStateProvider(5, ["mars"] as const)).toThrow(/SPICE table does not cover mars at TT 5/i);
  });

  it("falls through the pipeline when a SPICE query is outside table coverage", async () => {
    const table = new SpiceTableProvider({
      metadata: STANDARD_SPICE_METADATA,
      earth: [
        {
          ttSecondsSinceJ2000: 0,
          positionKilometers: [100, 0, 0],
          velocityKilometersPerSecond: [0, 30, 0]
        },
        {
          ttSecondsSinceJ2000: 10,
          positionKilometers: [110, 0, 0],
          velocityKilometersPerSecond: [0, 30, 0]
        }
      ]
    });
    const fallback = {
      name: "fallback",
      async getBodyStateAtTt(): Promise<KinematicState> {
        return {
          position: { x: 42, y: 0, z: 0 },
          velocity: { x: 0, y: 0, z: 0 }
        };
      }
    };
    const pipeline = new EphemerisPipeline({ sources: [table, fallback] });

    const before = await pipeline.getBodyStateAtTt("earth", -1);
    const after = await pipeline.getBodyStateAtTt("earth", 11);

    expect(before.source).toBe("fallback");
    expect(after.source).toBe("fallback");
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

  it("types batch results with exactly the requested body keys", async () => {
    const bodyIds = ["earth", "mars"] as const;
    const source = {
      name: "constant",
      async getBodyStateAtTt(): Promise<KinematicState> {
        return {
          position: { x: 0, y: 0, z: 0 },
          velocity: { x: 0, y: 0, z: 0 }
        };
      }
    };
    const pipeline = new EphemerisPipeline({ sources: [source] });

    const resolved = await pipeline.getBodyStatesAtTt(0, bodyIds);
    const analytical = getAnalyticalBodyStatesAtTt(0, bodyIds);

    expectTypeOf(resolved.states).toEqualTypeOf<Record<(typeof bodyIds)[number], KinematicState>>();
    expectTypeOf(resolved.sourceByBody).toEqualTypeOf<Record<(typeof bodyIds)[number], string>>();
    expectTypeOf(analytical).toEqualTypeOf<Record<(typeof bodyIds)[number], KinematicState>>();
    expect(Object.keys(resolved.states)).toEqual(["earth", "mars"]);
  });

  it("resolves bodies concurrently while preserving source priority per body", async () => {
    const startedBodies: BodyId[] = [];
    let releasePrimary!: () => void;
    const primaryGate = new Promise<void>((resolve) => {
      releasePrimary = resolve;
    });
    const state: KinematicState = {
      position: { x: 1, y: 2, z: 3 },
      velocity: { x: 4, y: 5, z: 6 }
    };
    const primary = {
      name: "primary",
      async getBodyStateAtTt(bodyId: BodyId): Promise<KinematicState | null> {
        startedBodies.push(bodyId);
        await primaryGate;
        return bodyId === "earth" ? state : null;
      }
    };
    const secondary = {
      name: "secondary",
      async getBodyStateAtTt(): Promise<KinematicState> {
        return state;
      }
    };
    const pipeline = new EphemerisPipeline({ sources: [primary, secondary] });

    const pending = pipeline.getBodyStatesAtTt(0, ["earth", "mars"] as const);
    await Promise.resolve();
    const startedBeforeRelease = [...startedBodies];
    releasePrimary();
    const resolved = await pending;

    expect(startedBeforeRelease).toEqual(["earth", "mars"]);
    expect(resolved.sourceByBody).toEqual({
      earth: "primary",
      mars: "secondary"
    });
  });
});

import { describe, expect, it } from "vitest";
import {
  createDefaultMissionDocument,
  decodeMissionDocument,
  encodeMissionDocument,
  parseMissionDocumentJson,
  type MissionDocumentV1
} from "../src/mission/missionDocument.js";

const DAY_SECONDS = 86_400;

function validMission(): MissionDocumentV1 {
  return {
    schemaVersion: 1,
    id: "mars-demo",
    name: "Mars demo",
    epoch: { ttSecondsSinceJ2000: 1000 },
    departure: { bodyId: "earth", parkingAltitudeMeters: 450_000 },
    arrival: { bodyId: "mars", captureAltitudeMeters: 250_000 },
    spacecraft: { initialMassKilograms: 13_000, dryMassKilograms: 5_500, ispSeconds: 320 },
    planning: { strategy: "earth-mars-patched-conic", prograde: true },
    maneuvers: [
      {
        id: "tmi",
        name: "Trans-Mars injection",
        startTime: 1100,
        deltaVInertial: { x: 0, y: 3_600, z: 0 },
        ispSeconds: 450
      },
      {
        id: "moi",
        name: "Mars orbit insertion",
        startTime: 1_900,
        deltaVInertial: { x: 0, y: -1_800, z: 0 },
        ispSeconds: 450
      }
    ],
    propagation: {
      horizonSeconds: 220 * DAY_SECONDS,
      sampleIntervalSeconds: 21_600,
      gravitationalBodies: ["sun", "earth", "mars"],
      includeJ2: false
    }
  };
}

describe("mission document", () => {
  it("decodes a complete v1 mission through the public seam", () => {
    expect(decodeMissionDocument(validMission())).toEqual(validMission());
  });

  it("round-trips through canonical JSON without losing mission data", () => {
    const document = validMission();
    const encoded = encodeMissionDocument(document);

    expect(encoded.startsWith('{\n  "schemaVersion": 1,\n  "id": "mars-demo"')).toBe(true);
    expect(encoded.endsWith("\n")).toBe(true);
    expect(parseMissionDocumentJson(encoded)).toEqual(document);
    expect(encodeMissionDocument(parseMissionDocumentJson(encoded))).toBe(encoded);
  });

  it("creates an independently mutable Earth-to-Mars default", () => {
    const first = createDefaultMissionDocument();
    const second = createDefaultMissionDocument();

    expect(first.schemaVersion).toBe(1);
    expect(first.departure.bodyId).toBe("earth");
    expect(first.arrival.bodyId).toBe("mars");
    expect(first.propagation.horizonSeconds).toBeGreaterThan(200 * 86_400);
    first.propagation.gravitationalBodies.push("moon");
    expect(second.propagation.gravitationalBodies).toEqual(["sun", "earth", "mars"]);
  });

  it("migrates a minimal unversioned mission to a complete Earth-to-Mars v1 document", () => {
    const migrated = decodeMissionDocument({ name: "Legacy Mars Study" });

    expect(migrated.schemaVersion).toBe(1);
    expect(migrated.id).toBe("legacy-mars-study");
    expect(migrated.departure).toEqual({ bodyId: "earth", parkingAltitudeMeters: 450_000 });
    expect(migrated.arrival).toEqual({ bodyId: "mars", captureAltitudeMeters: 250_000 });
    expect(parseMissionDocumentJson(encodeMissionDocument(migrated))).toEqual(migrated);
  });

  it("migrates explicit v0 scalar fields and body names", () => {
    const migrated = decodeMissionDocument({
      schemaVersion: 0,
      id: "old-mission",
      name: "Old mission",
      epoch: 42,
      departure: "earth",
      arrival: "mars",
      parkingAltitudeMeters: 300_000,
      captureAltitudeMeters: 180_000,
      massKilograms: 8_000,
      ispSeconds: 360,
      prograde: false
    });

    expect(migrated).toMatchObject({
      schemaVersion: 1,
      epoch: { ttSecondsSinceJ2000: 42 },
      departure: { bodyId: "earth", parkingAltitudeMeters: 300_000 },
      arrival: { bodyId: "mars", captureAltitudeMeters: 180_000 },
      spacecraft: { initialMassKilograms: 8_000, dryMassKilograms: 2_500, ispSeconds: 360 },
      planning: { strategy: "earth-mars-patched-conic", prograde: false }
    });
  });

  it("fills omitted nested v0 settings without overwriting the supplied values", () => {
    const migrated = decodeMissionDocument({
      name: "Partial legacy mission",
      departure: { bodyId: "earth" },
      arrival: { bodyId: "mars" },
      spacecraft: { massKilograms: 5_000 },
      propagation: { horizonSeconds: 100 * DAY_SECONDS }
    });

    expect(migrated.departure).toEqual({ bodyId: "earth", parkingAltitudeMeters: 450_000 });
    expect(migrated.arrival).toEqual({ bodyId: "mars", captureAltitudeMeters: 250_000 });
    expect(migrated.spacecraft).toEqual({
      initialMassKilograms: 5_000,
      dryMassKilograms: 2_500,
      ispSeconds: 450
    });
    expect(migrated.propagation.horizonSeconds).toBe(100 * DAY_SECONDS);
    expect(migrated.propagation.sampleIntervalSeconds).toBe(21_600);
  });

  it.each([
    ["unknown top-level fields", { ...validMission(), surprise: true }, /\$\.surprise.*not a supported field/i],
    ["unsupported versions", { ...validMission(), schemaVersion: 99 }, /unsupported schema version 99/i],
    [
      "unknown nested fields",
      { ...validMission(), spacecraft: { ...validMission().spacecraft, payloadMassKilograms: 1_000 } },
      /spacecraft\.payloadMassKilograms.*not a supported field/i
    ],
    [
      "dry mass above initial mass",
      {
        ...validMission(),
        spacecraft: { ...validMission().spacecraft, dryMassKilograms: 14_000 }
      },
      /dryMassKilograms.*must not exceed initialMassKilograms/i
    ],
    [
      "unsupported planning strategies",
      {
        ...validMission(),
        planning: { strategy: "magic", prograde: true }
      },
      /planning\.strategy.*earth-mars-patched-conic/i
    ],
    [
      "departures incompatible with the fixed planning strategy",
      { ...validMission(), departure: { bodyId: "venus", parkingAltitudeMeters: 450_000 } },
      /departure\.bodyId.*earth-mars-patched-conic requires earth/i
    ],
    [
      "arrivals incompatible with the fixed planning strategy",
      { ...validMission(), arrival: { bodyId: "earth", captureAltitudeMeters: 250_000 } },
      /arrival\.bodyId.*earth-mars-patched-conic requires mars/i
    ],
    [
      "non-finite numbers",
      { ...validMission(), epoch: { ttSecondsSinceJ2000: Number.NaN } },
      /epoch\.ttSecondsSinceJ2000.*finite number/i
    ],
    [
      "mission end-time overflow",
      {
        ...validMission(),
        epoch: { ttSecondsSinceJ2000: Number.MAX_VALUE },
        propagation: {
          ...validMission().propagation,
          horizonSeconds: Number.MAX_VALUE,
          sampleIntervalSeconds: Number.MAX_VALUE
        }
      },
      /propagation\.horizonSeconds.*finite mission end time/i
    ],
    [
      "Earth parking altitudes outside the planning strategy envelope",
      { ...validMission(), departure: { bodyId: "earth", parkingAltitudeMeters: 3_000_000 } },
      /departure\.parkingAltitudeMeters.*between 160000 and 2000000/i
    ],
    [
      "Mars capture altitudes outside the planning strategy envelope",
      { ...validMission(), arrival: { bodyId: "mars", captureAltitudeMeters: 50_000 } },
      /arrival\.captureAltitudeMeters.*between 100000 and 2000000/i
    ],
    [
      "transfer times outside the planning strategy envelope",
      { ...validMission(), propagation: { ...validMission().propagation, horizonSeconds: 30 * DAY_SECONDS } },
      /propagation\.horizonSeconds.*between 5184000 and 43200000/i
    ],
    [
      "propagation settings exceeding the trajectory sample-count safety limit",
      {
        ...validMission(),
        propagation: { ...validMission().propagation, sampleIntervalSeconds: 1e-9 }
      },
      /sampleIntervalSeconds.*at most 100001 trajectory samples/i
    ],
    [
      "maneuver samples exceeding the trajectory sample-count safety limit",
      {
        ...validMission(),
        maneuvers: [
          {
            ...validMission().maneuvers[0],
            startTime: validMission().epoch.ttSecondsSinceJ2000 + 0.5
          }
        ],
        propagation: {
          ...validMission().propagation,
          horizonSeconds: 60 * DAY_SECONDS,
          sampleIntervalSeconds: (60 * DAY_SECONDS) / 100_000
        }
      },
      /maneuvers.*at most 100001 trajectory samples including maneuvers/i
    ],
    [
      "unsupported bodies",
      { ...validMission(), arrival: { bodyId: "pluto", captureAltitudeMeters: 1 } },
      /arrival\.bodyId.*supported celestial body/i
    ],
    [
      "duplicate maneuver ids",
      {
        ...validMission(),
        maneuvers: [validMission().maneuvers[0], { ...validMission().maneuvers[1], id: "tmi" }]
      },
      /duplicates maneuver id/i
    ],
    [
      "maneuvers outside the propagation horizon",
      {
        ...validMission(),
        maneuvers: [
          {
            ...validMission().maneuvers[0],
            startTime: validMission().epoch.ttSecondsSinceJ2000 + validMission().propagation.horizonSeconds + 1
          }
        ]
      },
      /startTime.*propagation time range/i
    ],
    [
      "duplicate gravitational bodies",
      {
        ...validMission(),
        propagation: { ...validMission().propagation, gravitationalBodies: ["sun", "earth", "earth"] }
      },
      /gravitationalBodies.*duplicate/i
    ]
  ])("rejects %s", (_caseName, input, expectedError) => {
    expect(() => decodeMissionDocument(input)).toThrow(expectedError);
  });

  it("rejects legacy omissions instead of silently changing supplied mass or propagation values", () => {
    expect(() => decodeMissionDocument({ spacecraft: { massKilograms: 2_000 } })).toThrow(
      /dryMassKilograms.*must not exceed initialMassKilograms/i
    );
    expect(() => decodeMissionDocument({ propagation: { horizonSeconds: 10_000 } })).toThrow(
      /sampleIntervalSeconds.*must not exceed horizonSeconds/i
    );
  });

  it("reports malformed JSON before schema decoding", () => {
    expect(() => parseMissionDocumentJson("{not-json")).toThrow(/Invalid mission JSON/i);
  });
});

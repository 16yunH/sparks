import { CELESTIAL_BODIES, type BodyId } from "../constants/planetaryConstants.js";
import { MAX_TRAJECTORY_SAMPLE_COUNT } from "../dynamics/trajectoryLimits.js";
import type { Vector3 } from "../math/vector3.js";
import { EARTH_MARS_MISSION_LIMITS } from "../planner/earthMarsMissionLimits.js";
import { utcDateToTtSecondsSinceJ2000 } from "../time/timeScales.js";

export const MISSION_DOCUMENT_SCHEMA_VERSION = 1 as const;

export interface MissionEpochV1 {
  /** Terrestrial Time seconds elapsed since the J2000 epoch. */
  ttSecondsSinceJ2000: number;
}

export interface MissionDepartureV1 {
  bodyId: BodyId;
  parkingAltitudeMeters: number;
}

export interface MissionArrivalV1 {
  bodyId: BodyId;
  captureAltitudeMeters: number;
}

export interface MissionSpacecraftV1 {
  initialMassKilograms: number;
  dryMassKilograms: number;
  ispSeconds: number;
}

export interface MissionManeuverV1 {
  id: string;
  name: string;
  /** Absolute TT seconds since J2000. */
  startTime: number;
  deltaVInertial: Vector3;
  ispSeconds: number;
}

export interface MissionPlanningV1 {
  strategy: "earth-mars-patched-conic";
  prograde: boolean;
}

export interface MissionPropagationV1 {
  horizonSeconds: number;
  sampleIntervalSeconds: number;
  gravitationalBodies: BodyId[];
  includeJ2: boolean;
}

export interface MissionDocumentV1 {
  schemaVersion: typeof MISSION_DOCUMENT_SCHEMA_VERSION;
  id: string;
  name: string;
  epoch: MissionEpochV1;
  departure: MissionDepartureV1;
  arrival: MissionArrivalV1;
  spacecraft: MissionSpacecraftV1;
  planning: MissionPlanningV1;
  maneuvers: MissionManeuverV1[];
  propagation: MissionPropagationV1;
}

type UnknownRecord = Record<string, unknown>;

const DEFAULT_EPOCH_UTC = "2028-12-11T00:00:00.000Z";
const BODY_IDS = new Set<string>(Object.keys(CELESTIAL_BODIES));

function fail(path: string, message: string): never {
  throw new Error(`Invalid mission document at ${path}: ${message}`);
}

function readRecord(value: unknown, path: string): UnknownRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail(path, "must be an object");
  }
  return value as UnknownRecord;
}

function assertExactKeys(record: UnknownRecord, allowed: readonly string[], path: string): void {
  const allowedKeys = new Set(allowed);
  const unknownKey = Object.keys(record).find((key) => !allowedKeys.has(key));
  if (unknownKey !== undefined) {
    fail(`${path}.${unknownKey}`, "is not a supported field");
  }
}

function readNonEmptyString(value: unknown, path: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    fail(path, "must be a non-empty string");
  }
  return value;
}

function readFiniteNumber(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    fail(path, "must be a finite number");
  }
  return value;
}

function readPositiveNumber(value: unknown, path: string): number {
  const number = readFiniteNumber(value, path);
  if (number <= 0) {
    fail(path, "must be greater than zero");
  }
  return number;
}

function readNonNegativeNumber(value: unknown, path: string): number {
  const number = readFiniteNumber(value, path);
  if (number < 0) {
    fail(path, "must be zero or greater");
  }
  return number;
}

function assertInclusiveRange(value: number, minimum: number, maximum: number, path: string): void {
  if (value < minimum || value > maximum) {
    fail(path, `must be between ${minimum} and ${maximum}`);
  }
}

function readBodyId(value: unknown, path: string): BodyId {
  if (typeof value !== "string" || !BODY_IDS.has(value)) {
    fail(path, "must be a supported celestial body id");
  }
  return value as BodyId;
}

function readVector3(value: unknown, path: string): Vector3 {
  const record = readRecord(value, path);
  assertExactKeys(record, ["x", "y", "z"], path);
  return {
    x: readFiniteNumber(record.x, `${path}.x`),
    y: readFiniteNumber(record.y, `${path}.y`),
    z: readFiniteNumber(record.z, `${path}.z`)
  };
}

function decodeEpoch(value: unknown, path: string): MissionEpochV1 {
  const record = readRecord(value, path);
  assertExactKeys(record, ["ttSecondsSinceJ2000"], path);
  return { ttSecondsSinceJ2000: readFiniteNumber(record.ttSecondsSinceJ2000, `${path}.ttSecondsSinceJ2000`) };
}

function decodeDeparture(value: unknown, path: string): MissionDepartureV1 {
  const record = readRecord(value, path);
  assertExactKeys(record, ["bodyId", "parkingAltitudeMeters"], path);
  return {
    bodyId: readBodyId(record.bodyId, `${path}.bodyId`),
    parkingAltitudeMeters: readNonNegativeNumber(record.parkingAltitudeMeters, `${path}.parkingAltitudeMeters`)
  };
}

function decodeArrival(value: unknown, path: string): MissionArrivalV1 {
  const record = readRecord(value, path);
  assertExactKeys(record, ["bodyId", "captureAltitudeMeters"], path);
  return {
    bodyId: readBodyId(record.bodyId, `${path}.bodyId`),
    captureAltitudeMeters: readNonNegativeNumber(record.captureAltitudeMeters, `${path}.captureAltitudeMeters`)
  };
}

function decodeSpacecraft(value: unknown, path: string): MissionSpacecraftV1 {
  const record = readRecord(value, path);
  assertExactKeys(record, ["initialMassKilograms", "dryMassKilograms", "ispSeconds"], path);
  const initialMassKilograms = readPositiveNumber(record.initialMassKilograms, `${path}.initialMassKilograms`);
  const dryMassKilograms = readPositiveNumber(record.dryMassKilograms, `${path}.dryMassKilograms`);
  if (dryMassKilograms > initialMassKilograms) {
    fail(`${path}.dryMassKilograms`, "must not exceed initialMassKilograms");
  }
  return {
    initialMassKilograms,
    dryMassKilograms,
    ispSeconds: readPositiveNumber(record.ispSeconds, `${path}.ispSeconds`)
  };
}

function decodeManeuvers(value: unknown, path: string): MissionManeuverV1[] {
  if (!Array.isArray(value)) {
    fail(path, "must be an array");
  }

  const seenIds = new Set<string>();
  return value.map((item, index) => {
    const itemPath = `${path}[${index}]`;
    const record = readRecord(item, itemPath);
    assertExactKeys(record, ["id", "name", "startTime", "deltaVInertial", "ispSeconds"], itemPath);
    const id = readNonEmptyString(record.id, `${itemPath}.id`);
    if (seenIds.has(id)) {
      fail(`${itemPath}.id`, `duplicates maneuver id ${JSON.stringify(id)}`);
    }
    seenIds.add(id);

    return {
      id,
      name: readNonEmptyString(record.name, `${itemPath}.name`),
      startTime: readFiniteNumber(record.startTime, `${itemPath}.startTime`),
      deltaVInertial: readVector3(record.deltaVInertial, `${itemPath}.deltaVInertial`),
      ispSeconds: readPositiveNumber(record.ispSeconds, `${itemPath}.ispSeconds`)
    };
  });
}

function decodePlanning(value: unknown, path: string): MissionPlanningV1 {
  const record = readRecord(value, path);
  assertExactKeys(record, ["strategy", "prograde"], path);
  if (record.strategy !== "earth-mars-patched-conic") {
    fail(`${path}.strategy`, "must equal earth-mars-patched-conic");
  }
  if (typeof record.prograde !== "boolean") {
    fail(`${path}.prograde`, "must be a boolean");
  }
  return {
    strategy: "earth-mars-patched-conic",
    prograde: record.prograde
  };
}

function decodePropagation(value: unknown, path: string): MissionPropagationV1 {
  const record = readRecord(value, path);
  assertExactKeys(record, ["horizonSeconds", "sampleIntervalSeconds", "gravitationalBodies", "includeJ2"], path);
  const horizonSeconds = readPositiveNumber(record.horizonSeconds, `${path}.horizonSeconds`);
  const sampleIntervalSeconds = readPositiveNumber(record.sampleIntervalSeconds, `${path}.sampleIntervalSeconds`);
  if (sampleIntervalSeconds > horizonSeconds) {
    fail(`${path}.sampleIntervalSeconds`, "must not exceed horizonSeconds");
  }
  const sampleCount = Math.ceil(horizonSeconds / sampleIntervalSeconds) + 1;
  if (!Number.isSafeInteger(sampleCount) || sampleCount > MAX_TRAJECTORY_SAMPLE_COUNT) {
    fail(`${path}.sampleIntervalSeconds`, `must produce at most ${MAX_TRAJECTORY_SAMPLE_COUNT} trajectory samples`);
  }
  if (!Array.isArray(record.gravitationalBodies) || record.gravitationalBodies.length === 0) {
    fail(`${path}.gravitationalBodies`, "must be a non-empty array");
  }
  const gravitationalBodies = record.gravitationalBodies.map((bodyId, index) =>
    readBodyId(bodyId, `${path}.gravitationalBodies[${index}]`)
  );
  if (new Set(gravitationalBodies).size !== gravitationalBodies.length) {
    fail(`${path}.gravitationalBodies`, "must not contain duplicate body ids");
  }
  if (typeof record.includeJ2 !== "boolean") {
    fail(`${path}.includeJ2`, "must be a boolean");
  }
  return {
    horizonSeconds,
    sampleIntervalSeconds,
    gravitationalBodies,
    includeJ2: record.includeJ2
  };
}

function decodeV1(record: UnknownRecord): MissionDocumentV1 {
  assertExactKeys(
    record,
    [
      "schemaVersion",
      "id",
      "name",
      "epoch",
      "departure",
      "arrival",
      "spacecraft",
      "planning",
      "maneuvers",
      "propagation"
    ],
    "$"
  );
  if (record.schemaVersion !== MISSION_DOCUMENT_SCHEMA_VERSION) {
    fail("$.schemaVersion", `must equal ${MISSION_DOCUMENT_SCHEMA_VERSION}`);
  }

  const epoch = decodeEpoch(record.epoch, "$.epoch");
  const departure = decodeDeparture(record.departure, "$.departure");
  const arrival = decodeArrival(record.arrival, "$.arrival");
  const planning = decodePlanning(record.planning, "$.planning");
  const propagation = decodePropagation(record.propagation, "$.propagation");
  const maneuvers = decodeManeuvers(record.maneuvers, "$.maneuvers");
  if (departure.bodyId !== "earth") {
    fail("$.departure.bodyId", `${planning.strategy} requires earth`);
  }
  if (arrival.bodyId !== "mars") {
    fail("$.arrival.bodyId", `${planning.strategy} requires mars`);
  }
  const missionEndTime = epoch.ttSecondsSinceJ2000 + propagation.horizonSeconds;
  if (!Number.isFinite(missionEndTime)) {
    fail("$.propagation.horizonSeconds", "must produce a finite mission end time when added to the epoch");
  }
  assertInclusiveRange(
    epoch.ttSecondsSinceJ2000,
    EARTH_MARS_MISSION_LIMITS.minDepartureEpochTtSeconds,
    EARTH_MARS_MISSION_LIMITS.maxDepartureEpochTtSeconds,
    "$.epoch.ttSecondsSinceJ2000"
  );
  assertInclusiveRange(
    departure.parkingAltitudeMeters,
    EARTH_MARS_MISSION_LIMITS.minEarthParkingAltitudeMeters,
    EARTH_MARS_MISSION_LIMITS.maxEarthParkingAltitudeMeters,
    "$.departure.parkingAltitudeMeters"
  );
  assertInclusiveRange(
    arrival.captureAltitudeMeters,
    EARTH_MARS_MISSION_LIMITS.minMarsParkingAltitudeMeters,
    EARTH_MARS_MISSION_LIMITS.maxMarsParkingAltitudeMeters,
    "$.arrival.captureAltitudeMeters"
  );
  assertInclusiveRange(
    propagation.horizonSeconds,
    EARTH_MARS_MISSION_LIMITS.minTimeOfFlightSeconds,
    EARTH_MARS_MISSION_LIMITS.maxTimeOfFlightSeconds,
    "$.propagation.horizonSeconds"
  );
  for (const [index, maneuver] of maneuvers.entries()) {
    if (maneuver.startTime < epoch.ttSecondsSinceJ2000 || maneuver.startTime > missionEndTime) {
      fail(`$.maneuvers[${index}].startTime`, "must fall within the propagation time range");
    }
  }
  const trajectorySampleTimes = new Set<number>([epoch.ttSecondsSinceJ2000]);
  const regularSampleCount = Math.ceil(propagation.horizonSeconds / propagation.sampleIntervalSeconds);
  for (let step = 1; step <= regularSampleCount; step += 1) {
    const elapsed = Math.min(step * propagation.sampleIntervalSeconds, propagation.horizonSeconds);
    trajectorySampleTimes.add(epoch.ttSecondsSinceJ2000 + elapsed);
  }
  for (const maneuver of maneuvers) {
    trajectorySampleTimes.add(maneuver.startTime);
  }
  if (trajectorySampleTimes.size > MAX_TRAJECTORY_SAMPLE_COUNT) {
    fail("$.maneuvers", `must produce at most ${MAX_TRAJECTORY_SAMPLE_COUNT} trajectory samples including maneuvers`);
  }

  return {
    schemaVersion: MISSION_DOCUMENT_SCHEMA_VERSION,
    id: readNonEmptyString(record.id, "$.id"),
    name: readNonEmptyString(record.name, "$.name"),
    epoch,
    departure,
    arrival,
    spacecraft: decodeSpacecraft(record.spacecraft, "$.spacecraft"),
    planning,
    maneuvers,
    propagation
  };
}

export function createDefaultMissionDocument(): MissionDocumentV1 {
  return {
    schemaVersion: MISSION_DOCUMENT_SCHEMA_VERSION,
    id: "earth-mars-mission",
    name: "Earth to Mars Mission",
    epoch: { ttSecondsSinceJ2000: utcDateToTtSecondsSinceJ2000(new Date(DEFAULT_EPOCH_UTC)) },
    departure: { bodyId: "earth", parkingAltitudeMeters: 450_000 },
    arrival: { bodyId: "mars", captureAltitudeMeters: 250_000 },
    spacecraft: { initialMassKilograms: 13_000, dryMassKilograms: 2_500, ispSeconds: 450 },
    planning: { strategy: "earth-mars-patched-conic", prograde: true },
    maneuvers: [],
    propagation: {
      horizonSeconds: 220 * 86_400,
      sampleIntervalSeconds: 21_600,
      gravitationalBodies: ["sun", "earth", "mars"],
      includeJ2: false
    }
  };
}

export function decodeMissionDocument(input: unknown): MissionDocumentV1 {
  const record = readRecord(input, "$");
  if (!("schemaVersion" in record) || record.schemaVersion === 0) {
    return migrateLegacyMissionDocument(record);
  }
  if (record.schemaVersion !== MISSION_DOCUMENT_SCHEMA_VERSION) {
    fail("$.schemaVersion", `unsupported schema version ${JSON.stringify(record.schemaVersion)}`);
  }
  return decodeV1(record);
}

export function encodeMissionDocument(document: unknown): string {
  return `${JSON.stringify(decodeMissionDocument(document), null, 2)}\n`;
}

export function parseMissionDocumentJson(json: string): MissionDocumentV1 {
  if (typeof json !== "string") {
    throw new Error("Mission JSON must be a string");
  }
  let input: unknown;
  try {
    input = JSON.parse(json) as unknown;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid mission JSON: ${message}`);
  }
  return decodeMissionDocument(input);
}

function legacyId(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return slug.length > 0 ? slug : "earth-mars-mission";
}

function legacyEpoch(value: unknown, fallback: MissionEpochV1): MissionEpochV1 {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value === "number") {
    return { ttSecondsSinceJ2000: value };
  }
  if (typeof value === "string") {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      fail("$.epoch", "must be an ISO date string, TT second number, or epoch object");
    }
    return { ttSecondsSinceJ2000: utcDateToTtSecondsSinceJ2000(date) };
  }
  return decodeEpoch(value, "$.epoch");
}

function legacyDeparture(record: UnknownRecord, fallback: MissionDepartureV1): MissionDepartureV1 {
  const value = record.departure;
  if (value === undefined) {
    return {
      bodyId: fallback.bodyId,
      parkingAltitudeMeters:
        record.parkingAltitudeMeters === undefined
          ? fallback.parkingAltitudeMeters
          : readNonNegativeNumber(record.parkingAltitudeMeters, "$.parkingAltitudeMeters")
    };
  }
  if (typeof value === "string") {
    return {
      bodyId: readBodyId(value, "$.departure"),
      parkingAltitudeMeters:
        record.parkingAltitudeMeters === undefined
          ? fallback.parkingAltitudeMeters
          : readNonNegativeNumber(record.parkingAltitudeMeters, "$.parkingAltitudeMeters")
    };
  }
  const departure = readRecord(value, "$.departure");
  assertExactKeys(departure, ["bodyId", "parkingAltitudeMeters"], "$.departure");
  return {
    bodyId: departure.bodyId === undefined ? fallback.bodyId : readBodyId(departure.bodyId, "$.departure.bodyId"),
    parkingAltitudeMeters: readNonNegativeNumber(
      departure.parkingAltitudeMeters ?? record.parkingAltitudeMeters ?? fallback.parkingAltitudeMeters,
      "$.departure.parkingAltitudeMeters"
    )
  };
}

function legacyArrival(record: UnknownRecord, fallback: MissionArrivalV1): MissionArrivalV1 {
  const value = record.arrival;
  if (value === undefined) {
    return {
      bodyId: fallback.bodyId,
      captureAltitudeMeters:
        record.captureAltitudeMeters === undefined
          ? fallback.captureAltitudeMeters
          : readNonNegativeNumber(record.captureAltitudeMeters, "$.captureAltitudeMeters")
    };
  }
  if (typeof value === "string") {
    return {
      bodyId: readBodyId(value, "$.arrival"),
      captureAltitudeMeters:
        record.captureAltitudeMeters === undefined
          ? fallback.captureAltitudeMeters
          : readNonNegativeNumber(record.captureAltitudeMeters, "$.captureAltitudeMeters")
    };
  }
  const arrival = readRecord(value, "$.arrival");
  assertExactKeys(arrival, ["bodyId", "captureAltitudeMeters"], "$.arrival");
  return {
    bodyId: arrival.bodyId === undefined ? fallback.bodyId : readBodyId(arrival.bodyId, "$.arrival.bodyId"),
    captureAltitudeMeters: readNonNegativeNumber(
      arrival.captureAltitudeMeters ?? record.captureAltitudeMeters ?? fallback.captureAltitudeMeters,
      "$.arrival.captureAltitudeMeters"
    )
  };
}

function legacySpacecraft(record: UnknownRecord, fallback: MissionSpacecraftV1): MissionSpacecraftV1 {
  let initialMassKilograms: number;
  let dryMassValue: unknown;
  let ispSeconds: number;
  if (record.spacecraft !== undefined) {
    const spacecraft = readRecord(record.spacecraft, "$.spacecraft");
    assertExactKeys(
      spacecraft,
      ["initialMassKilograms", "massKilograms", "dryMassKilograms", "ispSeconds"],
      "$.spacecraft"
    );
    initialMassKilograms = readPositiveNumber(
      spacecraft.initialMassKilograms ??
        spacecraft.massKilograms ??
        record.initialMassKilograms ??
        record.massKilograms ??
        fallback.initialMassKilograms,
      "$.spacecraft.initialMassKilograms"
    );
    dryMassValue = spacecraft.dryMassKilograms ?? record.dryMassKilograms;
    ispSeconds = readPositiveNumber(
      spacecraft.ispSeconds ?? record.ispSeconds ?? fallback.ispSeconds,
      "$.spacecraft.ispSeconds"
    );
  } else {
    initialMassKilograms =
      record.initialMassKilograms === undefined && record.massKilograms === undefined
        ? fallback.initialMassKilograms
        : readPositiveNumber(record.initialMassKilograms ?? record.massKilograms, "$.initialMassKilograms");
    dryMassValue = record.dryMassKilograms;
    ispSeconds =
      record.ispSeconds === undefined ? fallback.ispSeconds : readPositiveNumber(record.ispSeconds, "$.ispSeconds");
  }

  const dryMassKilograms =
    dryMassValue === undefined
      ? fallback.dryMassKilograms
      : readPositiveNumber(dryMassValue, "$.spacecraft.dryMassKilograms");
  if (dryMassKilograms > initialMassKilograms) {
    fail("$.spacecraft.dryMassKilograms", "must not exceed initialMassKilograms");
  }
  return {
    initialMassKilograms,
    dryMassKilograms,
    ispSeconds
  };
}

function legacyPropagation(value: unknown, fallback: MissionPropagationV1): MissionPropagationV1 {
  if (value === undefined) {
    return fallback;
  }
  const propagation = readRecord(value, "$.propagation");
  assertExactKeys(
    propagation,
    ["horizonSeconds", "sampleIntervalSeconds", "gravitationalBodies", "includeJ2"],
    "$.propagation"
  );
  const horizonSeconds =
    propagation.horizonSeconds === undefined
      ? fallback.horizonSeconds
      : readPositiveNumber(propagation.horizonSeconds, "$.propagation.horizonSeconds");
  return decodePropagation(
    {
      horizonSeconds,
      sampleIntervalSeconds:
        propagation.sampleIntervalSeconds === undefined
          ? fallback.sampleIntervalSeconds
          : propagation.sampleIntervalSeconds,
      gravitationalBodies: propagation.gravitationalBodies ?? fallback.gravitationalBodies,
      includeJ2: propagation.includeJ2 ?? fallback.includeJ2
    },
    "$.propagation"
  );
}

/** Migrates the unversioned/explicit-v0 document shape into the current schema. */
export function migrateLegacyMissionDocument(input: unknown): MissionDocumentV1 {
  const record = readRecord(input, "$");
  assertExactKeys(
    record,
    [
      "schemaVersion",
      "id",
      "name",
      "epoch",
      "departure",
      "arrival",
      "parkingAltitudeMeters",
      "captureAltitudeMeters",
      "spacecraft",
      "planning",
      "prograde",
      "initialMassKilograms",
      "massKilograms",
      "dryMassKilograms",
      "ispSeconds",
      "maneuvers",
      "propagation"
    ],
    "$"
  );
  if ("schemaVersion" in record && record.schemaVersion !== 0) {
    fail("$.schemaVersion", "legacy schema version must be 0 or omitted");
  }

  const fallback = createDefaultMissionDocument();
  const name = record.name === undefined ? fallback.name : readNonEmptyString(record.name, "$.name");
  const migrated: MissionDocumentV1 = {
    schemaVersion: MISSION_DOCUMENT_SCHEMA_VERSION,
    id: record.id === undefined ? legacyId(name) : readNonEmptyString(record.id, "$.id"),
    name,
    epoch: legacyEpoch(record.epoch, fallback.epoch),
    departure: legacyDeparture(record, fallback.departure),
    arrival: legacyArrival(record, fallback.arrival),
    spacecraft: legacySpacecraft(record, fallback.spacecraft),
    planning:
      record.planning === undefined
        ? {
            ...fallback.planning,
            prograde:
              record.prograde === undefined
                ? fallback.planning.prograde
                : typeof record.prograde === "boolean"
                  ? record.prograde
                  : fail("$.prograde", "must be a boolean")
          }
        : decodePlanning(record.planning, "$.planning"),
    maneuvers: record.maneuvers === undefined ? [] : decodeManeuvers(record.maneuvers, "$.maneuvers"),
    propagation: legacyPropagation(record.propagation, fallback.propagation)
  };
  return decodeV1(migrated as unknown as UnknownRecord);
}

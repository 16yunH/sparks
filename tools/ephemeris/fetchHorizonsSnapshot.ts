import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  HorizonsApiProvider,
  utcDateToTtSecondsSinceJ2000,
  type BodyId,
  type KinematicState
} from "../../src/index.js";

const DEFAULT_BODIES: BodyId[] = [
  "sun",
  "mercury",
  "venus",
  "earth",
  "moon",
  "mars",
  "jupiter",
  "saturn",
  "uranus",
  "neptune"
];

interface SnapshotBodyState {
  positionMeters: [number, number, number];
  velocityMetersPerSecond: [number, number, number];
}

interface SnapshotFile {
  metadata: {
    source: string;
    utcIso: string;
    ttSecondsSinceJ2000: number;
    generatedAtIso: string;
  };
  bodies: Partial<Record<BodyId, SnapshotBodyState>>;
}

function toSnapshotBodyState(state: KinematicState): SnapshotBodyState {
  return {
    positionMeters: [state.position.x, state.position.y, state.position.z],
    velocityMetersPerSecond: [state.velocity.x, state.velocity.y, state.velocity.z]
  };
}

function parseArgs() {
  const utcArg = process.argv.find((arg) => arg.startsWith("--utc="))?.slice("--utc=".length);
  const bodiesArg = process.argv.find((arg) => arg.startsWith("--bodies="))?.slice("--bodies=".length);

  const utcDate = utcArg ? new Date(utcArg) : new Date();
  if (Number.isNaN(utcDate.getTime())) {
    throw new Error("Invalid --utc value, expected ISO date-time");
  }

  const bodies = bodiesArg
    ? (bodiesArg
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean) as BodyId[])
    : DEFAULT_BODIES;

  return { utcDate, bodies };
}

async function main() {
  const { utcDate, bodies } = parseArgs();
  const ttSecondsSinceJ2000 = utcDateToTtSecondsSinceJ2000(utcDate);

  const provider = new HorizonsApiProvider({
    requestTimeoutMs: 15_000
  });

  const snapshot: SnapshotFile = {
    metadata: {
      source: provider.name,
      utcIso: utcDate.toISOString(),
      ttSecondsSinceJ2000,
      generatedAtIso: new Date().toISOString()
    },
    bodies: {}
  };

  for (const bodyId of bodies) {
    const state = await provider.getBodyStateAtTt(bodyId, ttSecondsSinceJ2000);
    if (!state) {
      throw new Error(`Unable to fetch Horizons state for ${bodyId}`);
    }
    snapshot.bodies[bodyId] = toSnapshotBodyState(state);
  }

  const outputDir = join(process.cwd(), "data", "ephemeris", "horizons");
  await mkdir(outputDir, { recursive: true });

  const timestamp = utcDate.toISOString().replace(/[:.]/g, "-");
  const outputFile = join(outputDir, `snapshot-${timestamp}.json`);
  await writeFile(outputFile, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");

  console.log("Horizons snapshot written:", outputFile);
}

await main();

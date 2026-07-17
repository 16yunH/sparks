import { CELESTIAL_BODIES, type BodyId } from "../../constants/planetaryConstants.js";
import { subtract } from "../../math/vector3.js";
import type { KinematicState } from "../../types/kinematics.js";
import {
  STANDARD_EPHEMERIS_REFERENCE,
  assertCompleteBodyRecord,
  type EphemerisDataSource,
  type EphemerisReferenceMetadata
} from "./types.js";

const METERS_PER_KILOMETER = 1000;

export interface SpiceTableSample {
  ttSecondsSinceJ2000: number;
  positionKilometers: [number, number, number];
  velocityKilometersPerSecond: [number, number, number];
}

export interface SpiceTableMetadata extends EphemerisReferenceMetadata {
  [key: string]: unknown;
}

export type SpiceTableDataset = Partial<Record<BodyId, SpiceTableSample[]>> & {
  metadata: SpiceTableMetadata;
};

export type SynchronousBodyStateProvider = <const TBodyIds extends readonly BodyId[]>(
  ttSecondsSinceJ2000: number,
  bodyIds: TBodyIds
) => Record<TBodyIds[number], KinematicState>;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function assertSampleShape(sample: unknown): asserts sample is SpiceTableSample {
  if (!sample || typeof sample !== "object") {
    throw new Error("Invalid SPICE table sample format");
  }

  const candidate = sample as Record<string, unknown>;
  if (!isFiniteNumber(candidate.ttSecondsSinceJ2000)) {
    throw new Error("Invalid ttSecondsSinceJ2000 in SPICE sample");
  }

  const position = candidate.positionKilometers;
  const velocity = candidate.velocityKilometersPerSecond;
  if (!Array.isArray(position) || position.length !== 3 || !position.every(isFiniteNumber)) {
    throw new Error("Invalid positionKilometers in SPICE sample");
  }
  if (!Array.isArray(velocity) || velocity.length !== 3 || !velocity.every(isFiniteNumber)) {
    throw new Error("Invalid velocityKilometersPerSecond in SPICE sample");
  }
}

export function parseSpiceTableDataset(rawData: unknown): SpiceTableDataset {
  if (!rawData || typeof rawData !== "object") {
    throw new Error("SPICE dataset must be an object keyed by body id");
  }

  const rawRecord = rawData as Record<string, unknown>;
  const rawMetadata = rawRecord.metadata;
  if (!rawMetadata || typeof rawMetadata !== "object" || Array.isArray(rawMetadata)) {
    throw new Error("SPICE dataset metadata is required");
  }

  const metadataRecord = rawMetadata as Record<string, unknown>;
  for (const [field, expectedValue] of Object.entries(STANDARD_EPHEMERIS_REFERENCE)) {
    if (metadataRecord[field] !== expectedValue) {
      throw new Error(
        `Unsupported SPICE metadata ${field}: expected ${expectedValue}, received ${String(metadataRecord[field])}`
      );
    }
  }

  const result: SpiceTableDataset = {
    metadata: Object.freeze({ ...(rawMetadata as SpiceTableMetadata) })
  };
  const bodyEntries = Object.entries(rawRecord);
  for (const [bodyKey, rawSamples] of bodyEntries) {
    if (bodyKey === "metadata") {
      continue;
    }
    if (!Object.hasOwn(CELESTIAL_BODIES, bodyKey)) {
      throw new Error(`Unknown SPICE body key: ${bodyKey}`);
    }
    if (!Array.isArray(rawSamples)) {
      throw new Error(`SPICE samples for ${bodyKey} must be an array`);
    }

    const samples = rawSamples
      .map((sample) => {
        assertSampleShape(sample);
        return sample;
      })
      .sort((a, b) => a.ttSecondsSinceJ2000 - b.ttSecondsSinceJ2000);

    for (let index = 1; index < samples.length; index += 1) {
      if (samples[index - 1].ttSecondsSinceJ2000 === samples[index].ttSecondsSinceJ2000) {
        throw new Error(`Duplicate SPICE timestamp for ${bodyKey}: ${samples[index].ttSecondsSinceJ2000}`);
      }
    }

    result[bodyKey as BodyId] = samples;
  }

  return result;
}

function toKinematicState(sample: SpiceTableSample): KinematicState {
  return {
    position: {
      x: sample.positionKilometers[0] * METERS_PER_KILOMETER,
      y: sample.positionKilometers[1] * METERS_PER_KILOMETER,
      z: sample.positionKilometers[2] * METERS_PER_KILOMETER
    },
    velocity: {
      x: sample.velocityKilometersPerSecond[0] * METERS_PER_KILOMETER,
      y: sample.velocityKilometersPerSecond[1] * METERS_PER_KILOMETER,
      z: sample.velocityKilometersPerSecond[2] * METERS_PER_KILOMETER
    }
  };
}

function interpolateSample(a: SpiceTableSample, b: SpiceTableSample, alpha: number): KinematicState {
  const lerp = (left: number, right: number) => left + (right - left) * alpha;

  return {
    position: {
      x: lerp(a.positionKilometers[0], b.positionKilometers[0]) * METERS_PER_KILOMETER,
      y: lerp(a.positionKilometers[1], b.positionKilometers[1]) * METERS_PER_KILOMETER,
      z: lerp(a.positionKilometers[2], b.positionKilometers[2]) * METERS_PER_KILOMETER
    },
    velocity: {
      x: lerp(a.velocityKilometersPerSecond[0], b.velocityKilometersPerSecond[0]) * METERS_PER_KILOMETER,
      y: lerp(a.velocityKilometersPerSecond[1], b.velocityKilometersPerSecond[1]) * METERS_PER_KILOMETER,
      z: lerp(a.velocityKilometersPerSecond[2], b.velocityKilometersPerSecond[2]) * METERS_PER_KILOMETER
    }
  };
}

export class SpiceTableProvider implements EphemerisDataSource {
  readonly name = "spice-table";
  readonly metadata: SpiceTableMetadata;

  private readonly dataset: SpiceTableDataset;

  constructor(dataset: SpiceTableDataset) {
    const validatedDataset = parseSpiceTableDataset(dataset);
    this.dataset = validatedDataset;
    this.metadata = validatedDataset.metadata;
  }

  getBodyStateAtTtSync(bodyId: BodyId, ttSecondsSinceJ2000: number): KinematicState | null {
    if (!Number.isFinite(ttSecondsSinceJ2000)) {
      throw new Error("SPICE table epoch must be finite TT seconds since J2000");
    }

    const bodySamples = this.dataset[bodyId];
    if (!bodySamples || bodySamples.length === 0) {
      return null;
    }

    if (ttSecondsSinceJ2000 < bodySamples[0].ttSecondsSinceJ2000) {
      return null;
    }

    if (ttSecondsSinceJ2000 === bodySamples[0].ttSecondsSinceJ2000) {
      return toKinematicState(bodySamples[0]);
    }

    const lastSample = bodySamples[bodySamples.length - 1];
    if (ttSecondsSinceJ2000 > lastSample.ttSecondsSinceJ2000) {
      return null;
    }

    if (ttSecondsSinceJ2000 === lastSample.ttSecondsSinceJ2000) {
      return toKinematicState(lastSample);
    }

    for (let index = 0; index < bodySamples.length - 1; index += 1) {
      const left = bodySamples[index];
      const right = bodySamples[index + 1];
      if (ttSecondsSinceJ2000 < left.ttSecondsSinceJ2000 || ttSecondsSinceJ2000 > right.ttSecondsSinceJ2000) {
        continue;
      }

      const alpha =
        (ttSecondsSinceJ2000 - left.ttSecondsSinceJ2000) / (right.ttSecondsSinceJ2000 - left.ttSecondsSinceJ2000);
      return interpolateSample(left, right, alpha);
    }

    return null;
  }

  async getBodyStateAtTt(bodyId: BodyId, ttSecondsSinceJ2000: number): Promise<KinematicState | null> {
    return this.getBodyStateAtTtSync(bodyId, ttSecondsSinceJ2000);
  }

  createBodyStateProvider(): SynchronousBodyStateProvider {
    return <const TBodyIds extends readonly BodyId[]>(
      ttSecondsSinceJ2000: number,
      bodyIds: TBodyIds
    ): Record<TBodyIds[number], KinematicState> => {
      type RequestedBodyId = TBodyIds[number];
      const states: Partial<Record<RequestedBodyId, KinematicState>> = {};

      for (const bodyId of bodyIds) {
        const requestedBodyId = bodyId as RequestedBodyId;
        const state = this.getBodyStateAtTtSync(bodyId, ttSecondsSinceJ2000);
        if (!state) {
          throw new Error(`SPICE table does not cover ${bodyId} at TT ${ttSecondsSinceJ2000}`);
        }
        states[requestedBodyId] = state;
      }

      assertCompleteBodyRecord(states, bodyIds as readonly RequestedBodyId[], "SPICE body-state record");
      return states;
    };
  }

  getCoverage(bodyId: BodyId) {
    const bodySamples = this.dataset[bodyId];
    if (!bodySamples || bodySamples.length === 0) {
      return null;
    }

    return {
      fromTtSecondsSinceJ2000: bodySamples[0].ttSecondsSinceJ2000,
      toTtSecondsSinceJ2000: bodySamples[bodySamples.length - 1].ttSecondsSinceJ2000,
      sampleCount: bodySamples.length
    };
  }

  estimateInterpolationErrorMeters(bodyId: BodyId, ttSecondsSinceJ2000: number): number | null {
    const bodySamples = this.dataset[bodyId];
    if (!bodySamples || bodySamples.length < 2) {
      return null;
    }

    for (let index = 0; index < bodySamples.length - 1; index += 1) {
      const left = bodySamples[index];
      const right = bodySamples[index + 1];
      if (ttSecondsSinceJ2000 < left.ttSecondsSinceJ2000 || ttSecondsSinceJ2000 > right.ttSecondsSinceJ2000) {
        continue;
      }

      const predictedByVelocity = {
        x:
          left.positionKilometers[0] * METERS_PER_KILOMETER +
          left.velocityKilometersPerSecond[0] * METERS_PER_KILOMETER * (ttSecondsSinceJ2000 - left.ttSecondsSinceJ2000),
        y:
          left.positionKilometers[1] * METERS_PER_KILOMETER +
          left.velocityKilometersPerSecond[1] * METERS_PER_KILOMETER * (ttSecondsSinceJ2000 - left.ttSecondsSinceJ2000),
        z:
          left.positionKilometers[2] * METERS_PER_KILOMETER +
          left.velocityKilometersPerSecond[2] * METERS_PER_KILOMETER * (ttSecondsSinceJ2000 - left.ttSecondsSinceJ2000)
      };

      const interpolated = interpolateSample(
        left,
        right,
        (ttSecondsSinceJ2000 - left.ttSecondsSinceJ2000) / (right.ttSecondsSinceJ2000 - left.ttSecondsSinceJ2000)
      );

      const residual = subtract(interpolated.position, predictedByVelocity);
      return Math.sqrt(residual.x * residual.x + residual.y * residual.y + residual.z * residual.z);
    }

    return null;
  }
}

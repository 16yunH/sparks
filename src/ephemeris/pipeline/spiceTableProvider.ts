import type { BodyId } from "../../constants/planetaryConstants.js";
import { subtract } from "../../math/vector3.js";
import type { KinematicState } from "../../types/kinematics.js";
import type { EphemerisDataSource } from "./types.js";

const METERS_PER_KILOMETER = 1000;

export interface SpiceTableSample {
  ttSecondsSinceJ2000: number;
  positionKilometers: [number, number, number];
  velocityKilometersPerSecond: [number, number, number];
}

export type SpiceTableDataset = Partial<Record<BodyId, SpiceTableSample[]>>;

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

  const result: SpiceTableDataset = {};
  const bodyEntries = Object.entries(rawData as Record<string, unknown>);
  for (const [bodyKey, rawSamples] of bodyEntries) {
    if (!Array.isArray(rawSamples)) {
      continue;
    }

    const samples = rawSamples.map((sample) => {
      assertSampleShape(sample);
      return sample;
    });

    result[bodyKey as BodyId] = samples.sort((a, b) => a.ttSecondsSinceJ2000 - b.ttSecondsSinceJ2000);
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

  private readonly dataset: SpiceTableDataset;

  constructor(dataset: SpiceTableDataset) {
    this.dataset = dataset;
  }

  async getBodyStateAtTt(bodyId: BodyId, ttSecondsSinceJ2000: number): Promise<KinematicState | null> {
    const bodySamples = this.dataset[bodyId];
    if (!bodySamples || bodySamples.length === 0) {
      return null;
    }

    if (ttSecondsSinceJ2000 <= bodySamples[0].ttSecondsSinceJ2000) {
      return toKinematicState(bodySamples[0]);
    }

    const lastSample = bodySamples[bodySamples.length - 1];
    if (ttSecondsSinceJ2000 >= lastSample.ttSecondsSinceJ2000) {
      return toKinematicState(lastSample);
    }

    for (let index = 0; index < bodySamples.length - 1; index += 1) {
      const left = bodySamples[index];
      const right = bodySamples[index + 1];
      if (ttSecondsSinceJ2000 < left.ttSecondsSinceJ2000 || ttSecondsSinceJ2000 > right.ttSecondsSinceJ2000) {
        continue;
      }

      const alpha =
        (ttSecondsSinceJ2000 - left.ttSecondsSinceJ2000) /
        (right.ttSecondsSinceJ2000 - left.ttSecondsSinceJ2000);
      return interpolateSample(left, right, alpha);
    }

    return null;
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
        (ttSecondsSinceJ2000 - left.ttSecondsSinceJ2000) /
          (right.ttSecondsSinceJ2000 - left.ttSecondsSinceJ2000)
      );

      const residual = subtract(interpolated.position, predictedByVelocity);
      return Math.sqrt(residual.x * residual.x + residual.y * residual.y + residual.z * residual.z);
    }

    return null;
  }
}
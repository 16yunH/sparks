import type { BodyId } from "../../constants/planetaryConstants.js";
import type { KinematicState } from "../../types/kinematics.js";

export interface EphemerisReferenceMetadata {
  readonly frame: "ECLIPJ2000";
  readonly observer: "SUN";
  readonly timeScale: "TT";
  readonly planetaryTargetType: "SYSTEM_BARYCENTER";
}

export const STANDARD_EPHEMERIS_REFERENCE: EphemerisReferenceMetadata = Object.freeze({
  frame: "ECLIPJ2000",
  observer: "SUN",
  timeScale: "TT",
  planetaryTargetType: "SYSTEM_BARYCENTER"
});

export function assertCompleteBodyRecord<TBodyId extends BodyId, TValue>(
  record: Partial<Record<TBodyId, TValue>>,
  requestedBodyIds: readonly TBodyId[],
  label: string
): asserts record is Record<TBodyId, TValue> {
  for (const bodyId of requestedBodyIds) {
    if (!Object.hasOwn(record, bodyId) || record[bodyId] === undefined) {
      throw new Error(`${label} is missing requested body ${bodyId}`);
    }
  }
}

export interface EphemerisDataSource {
  readonly name: string;
  getBodyStateAtTt(bodyId: BodyId, ttSecondsSinceJ2000: number): Promise<KinematicState | null>;
}

export interface ResolvedBodyState {
  bodyId: BodyId;
  source: string;
  state: KinematicState;
}

export interface EphemerisResolutionReport<TBodyId extends BodyId = BodyId> {
  states: Record<TBodyId, KinematicState>;
  sourceByBody: Record<TBodyId, string>;
}

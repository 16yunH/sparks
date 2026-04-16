import type { BodyId } from "../../constants/planetaryConstants.js";
import type { KinematicState } from "../../types/kinematics.js";

export interface EphemerisDataSource {
  readonly name: string;
  getBodyStateAtTt(bodyId: BodyId, ttSecondsSinceJ2000: number): Promise<KinematicState | null>;
}

export interface ResolvedBodyState {
  bodyId: BodyId;
  source: string;
  state: KinematicState;
}

export interface EphemerisResolutionReport {
  states: Record<BodyId, KinematicState>;
  sourceByBody: Record<BodyId, string>;
}
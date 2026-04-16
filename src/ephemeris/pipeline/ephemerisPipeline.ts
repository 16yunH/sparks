import type { BodyId } from "../../constants/planetaryConstants.js";
import type { KinematicState } from "../../types/kinematics.js";
import type {
  EphemerisDataSource,
  EphemerisResolutionReport,
  ResolvedBodyState
} from "./types.js";

export interface EphemerisPipelineOptions {
  sources: EphemerisDataSource[];
}

export class EphemerisPipeline {
  private readonly sources: EphemerisDataSource[];

  constructor(options: EphemerisPipelineOptions) {
    if (options.sources.length === 0) {
      throw new Error("EphemerisPipeline requires at least one data source");
    }

    this.sources = options.sources;
  }

  async getBodyStateAtTt(bodyId: BodyId, ttSecondsSinceJ2000: number): Promise<ResolvedBodyState> {
    for (const source of this.sources) {
      const state = await source.getBodyStateAtTt(bodyId, ttSecondsSinceJ2000);
      if (state) {
        return {
          bodyId,
          state,
          source: source.name
        };
      }
    }

    throw new Error(`No ephemeris data source could resolve body ${bodyId}`);
  }

  async getBodyStatesAtTt(
    ttSecondsSinceJ2000: number,
    bodyIds: readonly BodyId[]
  ): Promise<EphemerisResolutionReport> {
    const states: Partial<Record<BodyId, KinematicState>> = {};
    const sourceByBody: Partial<Record<BodyId, string>> = {};

    for (const bodyId of bodyIds) {
      const resolved = await this.getBodyStateAtTt(bodyId, ttSecondsSinceJ2000);
      states[bodyId] = resolved.state;
      sourceByBody[bodyId] = resolved.source;
    }

    return {
      states: states as Record<BodyId, KinematicState>,
      sourceByBody: sourceByBody as Record<BodyId, string>
    };
  }
}
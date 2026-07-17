import type { BodyId } from "../../constants/planetaryConstants.js";
import type { KinematicState } from "../../types/kinematics.js";
import {
  assertCompleteBodyRecord,
  type EphemerisDataSource,
  type EphemerisResolutionReport,
  type ResolvedBodyState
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

  async getBodyStatesAtTt<const TBodyIds extends readonly BodyId[]>(
    ttSecondsSinceJ2000: number,
    bodyIds: TBodyIds
  ): Promise<EphemerisResolutionReport<TBodyIds[number]>> {
    type RequestedBodyId = TBodyIds[number];
    const states: Partial<Record<RequestedBodyId, KinematicState>> = {};
    const sourceByBody: Partial<Record<RequestedBodyId, string>> = {};

    const resolvedBodies = await Promise.all(
      bodyIds.map(async (bodyId) => ({
        bodyId: bodyId as RequestedBodyId,
        resolved: await this.getBodyStateAtTt(bodyId, ttSecondsSinceJ2000)
      }))
    );

    for (const { bodyId: requestedBodyId, resolved } of resolvedBodies) {
      states[requestedBodyId] = resolved.state;
      sourceByBody[requestedBodyId] = resolved.source;
    }

    const requestedBodyIds = bodyIds as readonly RequestedBodyId[];
    assertCompleteBodyRecord(states, requestedBodyIds, "Ephemeris state record");
    assertCompleteBodyRecord(sourceByBody, requestedBodyIds, "Ephemeris source record");

    return {
      states,
      sourceByBody
    };
  }
}

import type { BodyId } from "../../constants/planetaryConstants.js";
import { getBodyStateAtTt as getAnalyticalBodyStateAtTt } from "../planetEphemeris.js";
import { STANDARD_EPHEMERIS_REFERENCE, type EphemerisDataSource } from "./types.js";

export class AnalyticalEphemerisProvider implements EphemerisDataSource {
  readonly name = "analytical-kepler";
  readonly metadata = STANDARD_EPHEMERIS_REFERENCE;

  async getBodyStateAtTt(bodyId: BodyId, ttSecondsSinceJ2000: number) {
    try {
      return getAnalyticalBodyStateAtTt(bodyId, ttSecondsSinceJ2000);
    } catch {
      return null;
    }
  }
}

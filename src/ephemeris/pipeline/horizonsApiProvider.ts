import type { BodyId } from "../../constants/planetaryConstants.js";
import {
  J2000_JULIAN_DATE,
  julianDateToUnixSeconds,
  ttToTdbUnixSeconds,
  unixSecondsToJulianDate
} from "../../time/timeScales.js";
import type { KinematicState } from "../../types/kinematics.js";
import { STANDARD_EPHEMERIS_REFERENCE, type EphemerisDataSource } from "./types.js";

const METERS_PER_KILOMETER = 1000;

// Primary planet BodyIds use planetary-system barycenters. This matches the
// targets available in standard JPL DE SPICE kernels; natural satellites use
// their individual body centers.
const HORIZONS_COMMAND_BY_BODY: Record<BodyId, string> = {
  sun: "10",
  mercury: "1",
  venus: "2",
  earth: "3",
  moon: "301",
  mars: "4",
  jupiter: "5",
  io: "501",
  europa: "502",
  ganymede: "503",
  callisto: "504",
  saturn: "6",
  titan: "606",
  uranus: "7",
  neptune: "8",
  triton: "801"
};

interface CacheEntry {
  atUnixMs: number;
  state: KinematicState;
}

export interface HorizonsApiProviderOptions {
  endpointUrl?: string;
  centerCode?: string;
  requestTimeoutMs?: number;
  cacheTtlMs?: number;
  fetchImpl?: typeof fetch;
}

function decodeFortranExponent(value: string): number {
  return Number.parseFloat(value.replace(/[dD]/g, "E"));
}

export function parseHorizonsVectorResponse(responseText: string): KinematicState {
  const numberPattern = "([+-]?\\d+(?:\\.\\d+)?(?:[eEdD][+-]?\\d+)?)";
  const positionRegex = new RegExp(
    `\\bX\\s*=\\s*${numberPattern}\\s*Y\\s*=\\s*${numberPattern}\\s*Z\\s*=\\s*${numberPattern}`
  );
  const velocityRegex = new RegExp(
    `\\bVX\\s*=\\s*${numberPattern}\\s*VY\\s*=\\s*${numberPattern}\\s*VZ\\s*=\\s*${numberPattern}`
  );

  const positionMatch = responseText.match(positionRegex);
  const velocityMatch = responseText.match(velocityRegex);

  if (!positionMatch || !velocityMatch) {
    throw new Error("Unable to parse Horizons vector response");
  }

  return {
    position: {
      x: decodeFortranExponent(positionMatch[1]) * METERS_PER_KILOMETER,
      y: decodeFortranExponent(positionMatch[2]) * METERS_PER_KILOMETER,
      z: decodeFortranExponent(positionMatch[3]) * METERS_PER_KILOMETER
    },
    velocity: {
      x: decodeFortranExponent(velocityMatch[1]) * METERS_PER_KILOMETER,
      y: decodeFortranExponent(velocityMatch[2]) * METERS_PER_KILOMETER,
      z: decodeFortranExponent(velocityMatch[3]) * METERS_PER_KILOMETER
    }
  };
}

function ttSecondsSinceJ2000ToJulianDateTt(ttSecondsSinceJ2000: number): number {
  return J2000_JULIAN_DATE + ttSecondsSinceJ2000 / 86400;
}

function ttSecondsSinceJ2000ToJulianDateTdb(ttSecondsSinceJ2000: number): number {
  const ttUnixSeconds = julianDateToUnixSeconds(ttSecondsSinceJ2000ToJulianDateTt(ttSecondsSinceJ2000));
  return unixSecondsToJulianDate(ttToTdbUnixSeconds(ttUnixSeconds));
}

export class HorizonsApiProvider implements EphemerisDataSource {
  readonly name = "jpl-horizons-api";
  readonly metadata = STANDARD_EPHEMERIS_REFERENCE;

  private readonly endpointUrl: string;
  private readonly centerCode: string;
  private readonly requestTimeoutMs: number;
  private readonly cacheTtlMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly cache = new Map<string, CacheEntry>();

  constructor(options: HorizonsApiProviderOptions = {}) {
    this.endpointUrl = options.endpointUrl ?? "https://ssd.jpl.nasa.gov/api/horizons.api";
    const centerCode = options.centerCode ?? "500@10";
    if (centerCode !== "500@10") {
      throw new Error("Horizons centerCode must remain 500@10 to match the declared SUN observer");
    }
    this.centerCode = centerCode;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 12_000;
    this.cacheTtlMs = options.cacheTtlMs ?? 5 * 60 * 1000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async getBodyStateAtTt(bodyId: BodyId, ttSecondsSinceJ2000: number): Promise<KinematicState | null> {
    const command = HORIZONS_COMMAND_BY_BODY[bodyId];
    if (!command) {
      return null;
    }

    const cacheKey = `${bodyId}:${ttSecondsSinceJ2000.toFixed(3)}`;
    const cachedEntry = this.cache.get(cacheKey);
    const now = Date.now();
    if (cachedEntry && now - cachedEntry.atUnixMs <= this.cacheTtlMs) {
      return cachedEntry.state;
    }

    // Horizons vector epochs are TDB. Convert the pipeline's TT epoch before
    // sending TLIST instead of relabeling the same numeric Julian date.
    const julianDate = ttSecondsSinceJ2000ToJulianDateTdb(ttSecondsSinceJ2000);
    const query = new URLSearchParams({
      format: "text",
      COMMAND: command,
      CENTER: this.centerCode,
      MAKE_EPHEM: "YES",
      EPHEM_TYPE: "VECTORS",
      TLIST: julianDate.toFixed(9),
      OUT_UNITS: "KM-S",
      REF_SYSTEM: "ICRF",
      REF_PLANE: "ECLIPTIC"
    });

    const requestUrl = `${this.endpointUrl}?${query.toString()}`;
    const abortController = new AbortController();
    const timeoutHandle = setTimeout(() => abortController.abort(), this.requestTimeoutMs);

    try {
      const response = await this.fetchImpl(requestUrl, { signal: abortController.signal });
      if (!response.ok) {
        return null;
      }

      const responseText = await response.text();
      const state = parseHorizonsVectorResponse(responseText);
      this.cache.set(cacheKey, { atUnixMs: now, state });
      return state;
    } catch {
      return null;
    } finally {
      clearTimeout(timeoutHandle);
    }
  }

  createMetadata(ttSecondsSinceJ2000: number) {
    const julianDateTt = ttSecondsSinceJ2000ToJulianDateTt(ttSecondsSinceJ2000);
    const julianDateTdb = ttSecondsSinceJ2000ToJulianDateTdb(ttSecondsSinceJ2000);
    const ttUnixSeconds = julianDateToUnixSeconds(julianDateTt);

    return {
      ...this.metadata,
      centerCode: this.centerCode,
      julianDate: julianDateTt,
      julianDateTt,
      julianDateTdb,
      ttUnixSeconds,
      ttIso: new Date(ttUnixSeconds * 1000).toISOString(),
      source: this.name,
      generatedAtIso: new Date().toISOString(),
      generatedAtUnixJulianDate: unixSecondsToJulianDate(Date.now() / 1000)
    };
  }
}

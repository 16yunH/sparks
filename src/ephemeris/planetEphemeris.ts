import { ASTRONOMICAL_UNIT_METERS, CELESTIAL_BODIES, type BodyId } from "../constants/planetaryConstants.js";
import { add } from "../math/vector3.js";
import type { KinematicState } from "../types/kinematics.js";
import { propagateOrbitalState, type OrbitalElements } from "./kepler.js";
import { assertCompleteBodyRecord } from "./pipeline/types.js";

const J2000_EPOCH_TT_SECONDS = 0;

const DEG_TO_RAD = Math.PI / 180;

function degreesToRadians(degrees: number): number {
  return degrees * DEG_TO_RAD;
}

/**
 * Build the low-order JPL planetary elements. These elements describe the
 * primary planetary-system barycenters, matching Horizons commands 1..8 and
 * the targets exported from the sampled SPICE pipeline. They are not planet
 * body-center elements.
 */
function buildSystemElements(
  centralBodyId: BodyId,
  semiMajorAxisAu: number,
  eccentricity: number,
  inclinationDeg: number,
  meanLongitudeDeg: number,
  longitudeOfPeriapsisDeg: number,
  ascendingNodeDeg: number
): OrbitalElements {
  return {
    centralBodyId,
    semiMajorAxis: semiMajorAxisAu * ASTRONOMICAL_UNIT_METERS,
    eccentricity,
    inclination: degreesToRadians(inclinationDeg),
    longitudeOfAscendingNode: degreesToRadians(ascendingNodeDeg),
    argumentOfPeriapsis: degreesToRadians(longitudeOfPeriapsisDeg - ascendingNodeDeg),
    meanAnomalyAtEpoch: degreesToRadians(meanLongitudeDeg - longitudeOfPeriapsisDeg),
    epochTtSeconds: J2000_EPOCH_TT_SECONDS
  };
}

function buildMoonElements(
  centralBodyId: BodyId,
  semiMajorAxisMeters: number,
  eccentricity: number,
  inclinationDeg: number,
  ascendingNodeDeg: number,
  argumentOfPeriapsisDeg: number,
  meanAnomalyDeg: number
): OrbitalElements {
  return {
    centralBodyId,
    semiMajorAxis: semiMajorAxisMeters,
    eccentricity,
    inclination: degreesToRadians(inclinationDeg),
    longitudeOfAscendingNode: degreesToRadians(ascendingNodeDeg),
    argumentOfPeriapsis: degreesToRadians(argumentOfPeriapsisDeg),
    meanAnomalyAtEpoch: degreesToRadians(meanAnomalyDeg),
    epochTtSeconds: J2000_EPOCH_TT_SECONDS
  };
}

const ORBITAL_MODELS: Partial<Record<BodyId, OrbitalElements>> = {
  mercury: buildSystemElements("sun", 0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593),
  venus: buildSystemElements("sun", 0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255),
  earth: buildSystemElements("sun", 1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0),
  mars: buildSystemElements("sun", 1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891),
  jupiter: buildSystemElements("sun", 5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909),
  saturn: buildSystemElements("sun", 9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448),
  uranus: buildSystemElements("sun", 19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.9542763, 74.01692503),
  neptune: buildSystemElements("sun", 30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574),
  moon: buildMoonElements("earth", 384_400_000, 0.0549, 5.145, 125.08, 318.15, 115.3654),
  io: buildMoonElements("jupiter", 421_700_000, 0.0041, 0.036, 43.977, 84.129, 171.016),
  europa: buildMoonElements("jupiter", 671_100_000, 0.0094, 0.466, 219.106, 88.97, 347.1),
  ganymede: buildMoonElements("jupiter", 1_070_400_000, 0.0013, 0.177, 63.552, 192.417, 63.6),
  callisto: buildMoonElements("jupiter", 1_882_700_000, 0.0074, 0.192, 298.848, 52.643, 235.2),
  titan: buildMoonElements("saturn", 1_221_870_000, 0.0288, 0.349, 28.06, 186.585, 10.0),
  triton: buildMoonElements("neptune", 354_759_000, 0.000016, 156.865, 0, 0, 45)
};

function resolveBodyState(
  bodyId: BodyId,
  ttSecondsSinceJ2000: number,
  cache: Partial<Record<BodyId, KinematicState>>
): KinematicState {
  const cached = cache[bodyId];
  if (cached) {
    return cached;
  }

  if (bodyId === "sun") {
    const sunState: KinematicState = {
      position: { x: 0, y: 0, z: 0 },
      velocity: { x: 0, y: 0, z: 0 }
    };
    cache.sun = sunState;
    return sunState;
  }

  const orbitalElements = ORBITAL_MODELS[bodyId];
  if (!orbitalElements) {
    throw new Error(`No orbital model registered for body: ${bodyId}`);
  }

  const centralBodyConstant = CELESTIAL_BODIES[orbitalElements.centralBodyId];
  const bodyConstant = CELESTIAL_BODIES[bodyId];
  const relativeState = propagateOrbitalState(
    orbitalElements,
    ttSecondsSinceJ2000,
    centralBodyConstant.mu + bodyConstant.mu
  );

  if (orbitalElements.centralBodyId === "sun") {
    cache[bodyId] = relativeState;
    return relativeState;
  }

  const parentState = resolveBodyState(orbitalElements.centralBodyId, ttSecondsSinceJ2000, cache);
  const absoluteState: KinematicState = {
    position: add(parentState.position, relativeState.position),
    velocity: add(parentState.velocity, relativeState.velocity)
  };

  cache[bodyId] = absoluteState;
  return absoluteState;
}

export function getBodyStateAtTt(bodyId: BodyId, ttSecondsSinceJ2000: number): KinematicState {
  return resolveBodyState(bodyId, ttSecondsSinceJ2000, {});
}

export function getBodyStatesAtTt<const TBodyIds extends readonly BodyId[]>(
  ttSecondsSinceJ2000: number,
  bodyIds: TBodyIds
): Record<TBodyIds[number], KinematicState> {
  type RequestedBodyId = TBodyIds[number];
  const cache: Partial<Record<BodyId, KinematicState>> = {};
  const result: Partial<Record<RequestedBodyId, KinematicState>> = {};

  for (const bodyId of bodyIds) {
    const requestedBodyId = bodyId as RequestedBodyId;
    result[requestedBodyId] = resolveBodyState(bodyId, ttSecondsSinceJ2000, cache);
  }

  assertCompleteBodyRecord(result, bodyIds as readonly RequestedBodyId[], "Analytical ephemeris state record");
  return result;
}

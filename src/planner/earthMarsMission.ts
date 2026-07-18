import { CELESTIAL_BODIES } from "../constants/planetaryConstants.js";
import { getBodyStateAtTt } from "../ephemeris/planetEphemeris.js";
import { add, cross, dot, magnitude, normalize, scale, subtract, type Vector3 } from "../math/vector3.js";
import type { KinematicState } from "../types/kinematics.js";
import { EARTH_MARS_MISSION_LIMITS } from "./earthMarsMissionLimits.js";
import { solveLambertTransfer } from "./lambertSolver.js";
import { stumpffC, stumpffS } from "./universalVariables.js";

export { EARTH_MARS_MISSION_LIMITS } from "./earthMarsMissionLimits.js";

const DEFAULT_EARTH_PARKING_ALTITUDE_METERS = 300_000;
const DEFAULT_MARS_PARKING_ALTITUDE_METERS = 250_000;
const DEFAULT_SAMPLE_COUNT = 97;

export type EarthMarsMissionInputErrorCode = "invalid_type" | "not_finite" | "not_integer" | "out_of_range";

export type EarthMarsMissionInputField =
  | "input"
  | "departureEpochTtSeconds"
  | "timeOfFlightSeconds"
  | "earthParkingAltitudeMeters"
  | "marsParkingAltitudeMeters"
  | "sampleCount"
  | "prograde";

export class EarthMarsMissionInputError extends Error {
  readonly field: EarthMarsMissionInputField;
  readonly code: EarthMarsMissionInputErrorCode;
  readonly value: unknown;

  constructor(
    field: EarthMarsMissionInputField,
    code: EarthMarsMissionInputErrorCode,
    value: unknown,
    message: string
  ) {
    super(message);
    this.name = "EarthMarsMissionInputError";
    this.field = field;
    this.code = code;
    this.value = value;
  }
}

export interface EarthMarsMissionInput {
  departureEpochTtSeconds: number;
  timeOfFlightSeconds: number;
  earthParkingAltitudeMeters?: number;
  marsParkingAltitudeMeters?: number;
  sampleCount?: number;
  prograde?: boolean;
}

export interface ParkingOrbitMetrics {
  altitudeMeters: number;
  radiusMeters: number;
  circularSpeedMetersPerSecond: number;
  hyperbolicPeriapsisSpeedMetersPerSecond: number;
}

export interface DepartureHyperbolaGeometry {
  eccentricity: number;
  betaRadians: number;
  outboundAsymptoteDirection: Vector3;
  periapsisRadialDirection: Vector3;
  periapsisTangentialDirection: Vector3;
  planeNormalDirection: Vector3;
}

export interface EarthMarsMissionTrajectorySample extends KinematicState {
  ttSecondsSinceJ2000: number;
}

export interface EarthMarsMissionPlan {
  kind: "earth-mars-patched-conic";
  departureEpochTtSeconds: number;
  arrivalEpochTtSeconds: number;
  timeOfFlightSeconds: number;
  departure: {
    body: "earth";
    bodyState: KinematicState;
    hyperbolicExcessVelocity: Vector3;
    hyperbolicExcessSpeedMetersPerSecond: number;
    c3SquareMetersPerSquareSecond: number;
    c3SquareKilometersPerSquareSecond: number;
    parkingOrbit: ParkingOrbitMetrics;
    hyperbola: DepartureHyperbolaGeometry;
  };
  arrival: {
    body: "mars";
    bodyState: KinematicState;
    hyperbolicExcessVelocity: Vector3;
    hyperbolicExcessSpeedMetersPerSecond: number;
    parkingOrbit: ParkingOrbitMetrics;
  };
  lambert: {
    centralBody: "sun";
    prograde: boolean;
    departureVelocity: Vector3;
    arrivalVelocity: Vector3;
    transferAngleRadians: number;
    iterations: number;
    timeOfFlightResidualSeconds: number;
  };
  deltaV: {
    earthInjectionMetersPerSecond: number;
    marsCaptureMetersPerSecond: number;
    totalMetersPerSecond: number;
  };
  /** Absolute analytical-ephemeris state in the selected Earth parking orbit. */
  departureParkingStateAbsolute: KinematicState;
  /** Same periapsis position immediately after the tangential injection impulse. */
  departurePostInjectionStateAbsolute: KinematicState;
  trajectorySamples: EarthMarsMissionTrajectorySample[];
  provenance: {
    frame: string;
    units: "SI";
    ephemeris: string;
    transfer: string;
    parkingOrbits: string;
  };
  assumptions: string[];
}

interface NormalizedInput {
  departureEpochTtSeconds: number;
  timeOfFlightSeconds: number;
  earthParkingAltitudeMeters: number;
  marsParkingAltitudeMeters: number;
  sampleCount: number;
  prograde: boolean;
}

function inputError(
  field: EarthMarsMissionInputField,
  code: EarthMarsMissionInputErrorCode,
  value: unknown,
  message: string
): never {
  throw new EarthMarsMissionInputError(field, code, value, message);
}

function requireFinite(field: EarthMarsMissionInputField, value: number): number {
  if (!Number.isFinite(value)) {
    inputError(field, "not_finite", value, `${field} must be finite`);
  }
  return value;
}

function requireInRange(field: EarthMarsMissionInputField, value: number, minimum: number, maximum: number): number {
  requireFinite(field, value);
  if (value < minimum || value > maximum) {
    inputError(field, "out_of_range", value, `${field} must be between ${minimum} and ${maximum}`);
  }
  return value;
}

function normalizeInput(input: EarthMarsMissionInput): NormalizedInput {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    inputError("input", "invalid_type", input, "Earth-to-Mars mission input must be an object");
  }

  const sampleCount = input.sampleCount ?? DEFAULT_SAMPLE_COUNT;
  requireFinite("sampleCount", sampleCount);
  if (!Number.isInteger(sampleCount)) {
    inputError("sampleCount", "not_integer", sampleCount, "sampleCount must be an integer");
  }

  const prograde = input.prograde ?? true;
  if (typeof prograde !== "boolean") {
    inputError("prograde", "invalid_type", prograde, "prograde must be a boolean");
  }

  return {
    departureEpochTtSeconds: requireInRange(
      "departureEpochTtSeconds",
      input.departureEpochTtSeconds,
      EARTH_MARS_MISSION_LIMITS.minDepartureEpochTtSeconds,
      EARTH_MARS_MISSION_LIMITS.maxDepartureEpochTtSeconds
    ),
    timeOfFlightSeconds: requireInRange(
      "timeOfFlightSeconds",
      input.timeOfFlightSeconds,
      EARTH_MARS_MISSION_LIMITS.minTimeOfFlightSeconds,
      EARTH_MARS_MISSION_LIMITS.maxTimeOfFlightSeconds
    ),
    earthParkingAltitudeMeters: requireInRange(
      "earthParkingAltitudeMeters",
      input.earthParkingAltitudeMeters ?? DEFAULT_EARTH_PARKING_ALTITUDE_METERS,
      EARTH_MARS_MISSION_LIMITS.minEarthParkingAltitudeMeters,
      EARTH_MARS_MISSION_LIMITS.maxEarthParkingAltitudeMeters
    ),
    marsParkingAltitudeMeters: requireInRange(
      "marsParkingAltitudeMeters",
      input.marsParkingAltitudeMeters ?? DEFAULT_MARS_PARKING_ALTITUDE_METERS,
      EARTH_MARS_MISSION_LIMITS.minMarsParkingAltitudeMeters,
      EARTH_MARS_MISSION_LIMITS.maxMarsParkingAltitudeMeters
    ),
    sampleCount: requireInRange(
      "sampleCount",
      sampleCount,
      EARTH_MARS_MISSION_LIMITS.minSampleCount,
      EARTH_MARS_MISSION_LIMITS.maxSampleCount
    ),
    prograde
  };
}

function parkingOrbitMetrics(
  body: "earth" | "mars",
  altitudeMeters: number,
  hyperbolicExcessSpeedMetersPerSecond: number
): ParkingOrbitMetrics {
  const constants = CELESTIAL_BODIES[body];
  const radiusMeters = constants.radius + altitudeMeters;
  const circularSpeedMetersPerSecond = Math.sqrt(constants.mu / radiusMeters);
  const hyperbolicPeriapsisSpeedMetersPerSecond = Math.sqrt(
    hyperbolicExcessSpeedMetersPerSecond ** 2 + (2 * constants.mu) / radiusMeters
  );

  return {
    altitudeMeters,
    radiusMeters,
    circularSpeedMetersPerSecond,
    hyperbolicPeriapsisSpeedMetersPerSecond
  };
}

function selectNearlyEclipticPlaneNormal(asymptoteDirection: Vector3): Vector3 {
  const eclipticNorth: Vector3 = { x: 0, y: 0, z: 1 };
  const projectedNorth = subtract(eclipticNorth, scale(asymptoteDirection, dot(eclipticNorth, asymptoteDirection)));
  if (magnitude(projectedNorth) > 1e-8) {
    return normalize(projectedNorth);
  }

  const fallbackNorth: Vector3 = { x: 0, y: 1, z: 0 };
  return normalize(subtract(fallbackNorth, scale(asymptoteDirection, dot(fallbackNorth, asymptoteDirection))));
}

function rotateAroundAxis(vector: Vector3, axisUnit: Vector3, angleRadians: number): Vector3 {
  const cosine = Math.cos(angleRadians);
  const sine = Math.sin(angleRadians);
  return add(
    add(scale(vector, cosine), scale(cross(axisUnit, vector), sine)),
    scale(axisUnit, dot(axisUnit, vector) * (1 - cosine))
  );
}

function buildDepartureStates(
  earthState: KinematicState,
  hyperbolicExcessVelocity: Vector3,
  parkingOrbit: ParkingOrbitMetrics
): {
  geometry: DepartureHyperbolaGeometry;
  parkingStateAbsolute: KinematicState;
  postInjectionStateAbsolute: KinematicState;
} {
  const earthMu = CELESTIAL_BODIES.earth.mu;
  const hyperbolicExcessSpeed = magnitude(hyperbolicExcessVelocity);
  const outboundAsymptoteDirection = normalize(hyperbolicExcessVelocity);
  const eccentricity = 1 + (parkingOrbit.radiusMeters * hyperbolicExcessSpeed ** 2) / earthMu;
  const betaRadians = Math.asin(1 / eccentricity);
  const trueAnomalyAtInfinity = Math.PI / 2 + betaRadians;
  const planeNormalDirection = selectNearlyEclipticPlaneNormal(outboundAsymptoteDirection);
  const periapsisRadialDirection = normalize(
    rotateAroundAxis(outboundAsymptoteDirection, planeNormalDirection, -trueAnomalyAtInfinity)
  );
  const periapsisTangentialDirection = normalize(cross(planeNormalDirection, periapsisRadialDirection));
  const absolutePeriapsisPosition = add(
    earthState.position,
    scale(periapsisRadialDirection, parkingOrbit.radiusMeters)
  );

  return {
    geometry: {
      eccentricity,
      betaRadians,
      outboundAsymptoteDirection,
      periapsisRadialDirection,
      periapsisTangentialDirection,
      planeNormalDirection
    },
    parkingStateAbsolute: {
      position: absolutePeriapsisPosition,
      velocity: add(earthState.velocity, scale(periapsisTangentialDirection, parkingOrbit.circularSpeedMetersPerSecond))
    },
    postInjectionStateAbsolute: {
      position: absolutePeriapsisPosition,
      velocity: add(
        earthState.velocity,
        scale(periapsisTangentialDirection, parkingOrbit.hyperbolicPeriapsisSpeedMetersPerSecond)
      )
    }
  };
}

function initialUniversalAnomaly(
  position: Vector3,
  velocity: Vector3,
  elapsedSeconds: number,
  gravitationalParameter: number,
  reciprocalSemiMajorAxis: number
): number {
  const rootMu = Math.sqrt(gravitationalParameter);
  const radius = magnitude(position);
  if (reciprocalSemiMajorAxis > 1e-10) {
    return rootMu * elapsedSeconds * reciprocalSemiMajorAxis;
  }

  if (reciprocalSemiMajorAxis < -1e-10) {
    const radialDot = dot(position, velocity);
    const logarithmArgument =
      (-2 * gravitationalParameter * reciprocalSemiMajorAxis * elapsedSeconds) /
      (radialDot +
        Math.sqrt(-gravitationalParameter / reciprocalSemiMajorAxis) * (1 - radius * reciprocalSemiMajorAxis));
    if (Number.isFinite(logarithmArgument) && logarithmArgument > 0) {
      return Math.sqrt(-1 / reciprocalSemiMajorAxis) * Math.log(logarithmArgument);
    }
  }

  return (rootMu * elapsedSeconds) / radius;
}

function propagateTwoBodyUniversal(
  initialState: KinematicState,
  elapsedSeconds: number,
  gravitationalParameter: number
): KinematicState {
  if (elapsedSeconds === 0) {
    return {
      position: { ...initialState.position },
      velocity: { ...initialState.velocity }
    };
  }

  const initialRadius = magnitude(initialState.position);
  const initialSpeedSquared = dot(initialState.velocity, initialState.velocity);
  const radialVelocity = dot(initialState.position, initialState.velocity) / initialRadius;
  const reciprocalSemiMajorAxis = 2 / initialRadius - initialSpeedSquared / gravitationalParameter;
  const rootMu = Math.sqrt(gravitationalParameter);
  let anomaly = initialUniversalAnomaly(
    initialState.position,
    initialState.velocity,
    elapsedSeconds,
    gravitationalParameter,
    reciprocalSemiMajorAxis
  );

  let converged = false;
  for (let iteration = 0; iteration < 80; iteration += 1) {
    const z = reciprocalSemiMajorAxis * anomaly * anomaly;
    const c = stumpffC(z);
    const s = stumpffS(z);
    const timeEquation =
      (initialRadius * radialVelocity * anomaly * anomaly * c) / rootMu +
      (1 - reciprocalSemiMajorAxis * initialRadius) * anomaly * anomaly * anomaly * s +
      initialRadius * anomaly -
      rootMu * elapsedSeconds;
    const derivative =
      (initialRadius * radialVelocity * anomaly * (1 - z * s)) / rootMu +
      (1 - reciprocalSemiMajorAxis * initialRadius) * anomaly * anomaly * c +
      initialRadius;
    const correction = timeEquation / derivative;
    anomaly -= correction;
    if (Math.abs(correction) <= 1e-7) {
      converged = true;
      break;
    }
  }

  if (!converged || !Number.isFinite(anomaly)) {
    throw new Error("Earth-to-Mars trajectory sampling failed to converge");
  }

  const z = reciprocalSemiMajorAxis * anomaly * anomaly;
  const c = stumpffC(z);
  const s = stumpffS(z);
  const f = 1 - (anomaly * anomaly * c) / initialRadius;
  const g = elapsedSeconds - (anomaly * anomaly * anomaly * s) / rootMu;
  const position = add(scale(initialState.position, f), scale(initialState.velocity, g));
  const radius = magnitude(position);
  const fDot = (rootMu * anomaly * (z * s - 1)) / (radius * initialRadius);
  const gDot = 1 - (anomaly * anomaly * c) / radius;
  const velocity = add(scale(initialState.position, fDot), scale(initialState.velocity, gDot));

  return { position, velocity };
}

function sampleLambertTrajectory(
  departureEpochTtSeconds: number,
  timeOfFlightSeconds: number,
  departureState: KinematicState,
  sampleCount: number
): EarthMarsMissionTrajectorySample[] {
  const samples: EarthMarsMissionTrajectorySample[] = [];
  for (let index = 0; index < sampleCount; index += 1) {
    const elapsedSeconds = (timeOfFlightSeconds * index) / (sampleCount - 1);
    const state = propagateTwoBodyUniversal(departureState, elapsedSeconds, CELESTIAL_BODIES.sun.mu);
    samples.push({
      ttSecondsSinceJ2000: departureEpochTtSeconds + elapsedSeconds,
      ...state
    });
  }
  return samples;
}

/**
 * Plans a zero-revolution Earth-to-Mars transfer using a Sun-centered Lambert
 * leg plus Earth/Mars two-body parking-orbit patches. All numerical values are
 * SI and all absolute states share the analytical ephemeris' J2000 ecliptic axes.
 */
export function planEarthMarsMission(input: EarthMarsMissionInput): EarthMarsMissionPlan {
  const normalized = normalizeInput(input);
  const arrivalEpochTtSeconds = normalized.departureEpochTtSeconds + normalized.timeOfFlightSeconds;
  const earthState = getBodyStateAtTt("earth", normalized.departureEpochTtSeconds);
  const marsState = getBodyStateAtTt("mars", arrivalEpochTtSeconds);
  const lambertSolution = solveLambertTransfer(
    earthState.position,
    marsState.position,
    normalized.timeOfFlightSeconds,
    CELESTIAL_BODIES.sun.mu,
    {
      prograde: normalized.prograde,
      toleranceSeconds: 1e-3
    }
  );

  const departureHyperbolicExcessVelocity = subtract(lambertSolution.departureVelocity, earthState.velocity);
  const arrivalHyperbolicExcessVelocity = subtract(lambertSolution.arrivalVelocity, marsState.velocity);
  const departureHyperbolicExcessSpeed = magnitude(departureHyperbolicExcessVelocity);
  const arrivalHyperbolicExcessSpeed = magnitude(arrivalHyperbolicExcessVelocity);
  const earthParkingOrbit = parkingOrbitMetrics(
    "earth",
    normalized.earthParkingAltitudeMeters,
    departureHyperbolicExcessSpeed
  );
  const marsParkingOrbit = parkingOrbitMetrics(
    "mars",
    normalized.marsParkingAltitudeMeters,
    arrivalHyperbolicExcessSpeed
  );
  const earthInjectionDeltaV =
    earthParkingOrbit.hyperbolicPeriapsisSpeedMetersPerSecond - earthParkingOrbit.circularSpeedMetersPerSecond;
  const marsCaptureDeltaV =
    marsParkingOrbit.hyperbolicPeriapsisSpeedMetersPerSecond - marsParkingOrbit.circularSpeedMetersPerSecond;
  const departureStates = buildDepartureStates(earthState, departureHyperbolicExcessVelocity, earthParkingOrbit);
  const trajectorySamples = sampleLambertTrajectory(
    normalized.departureEpochTtSeconds,
    normalized.timeOfFlightSeconds,
    {
      position: earthState.position,
      velocity: lambertSolution.departureVelocity
    },
    normalized.sampleCount
  );
  const c3SquareMetersPerSquareSecond = departureHyperbolicExcessSpeed ** 2;

  return {
    kind: "earth-mars-patched-conic",
    departureEpochTtSeconds: normalized.departureEpochTtSeconds,
    arrivalEpochTtSeconds,
    timeOfFlightSeconds: normalized.timeOfFlightSeconds,
    departure: {
      body: "earth",
      bodyState: earthState,
      hyperbolicExcessVelocity: departureHyperbolicExcessVelocity,
      hyperbolicExcessSpeedMetersPerSecond: departureHyperbolicExcessSpeed,
      c3SquareMetersPerSquareSecond,
      c3SquareKilometersPerSquareSecond: c3SquareMetersPerSquareSecond / 1_000_000,
      parkingOrbit: earthParkingOrbit,
      hyperbola: departureStates.geometry
    },
    arrival: {
      body: "mars",
      bodyState: marsState,
      hyperbolicExcessVelocity: arrivalHyperbolicExcessVelocity,
      hyperbolicExcessSpeedMetersPerSecond: arrivalHyperbolicExcessSpeed,
      parkingOrbit: marsParkingOrbit
    },
    lambert: {
      centralBody: "sun",
      prograde: normalized.prograde,
      departureVelocity: lambertSolution.departureVelocity,
      arrivalVelocity: lambertSolution.arrivalVelocity,
      transferAngleRadians: lambertSolution.transferAngleRadians,
      iterations: lambertSolution.iterations,
      timeOfFlightResidualSeconds: lambertSolution.timeOfFlightResidualSeconds
    },
    deltaV: {
      earthInjectionMetersPerSecond: earthInjectionDeltaV,
      marsCaptureMetersPerSecond: marsCaptureDeltaV,
      totalMetersPerSecond: earthInjectionDeltaV + marsCaptureDeltaV
    },
    departureParkingStateAbsolute: departureStates.parkingStateAbsolute,
    departurePostInjectionStateAbsolute: departureStates.postInjectionStateAbsolute,
    trajectorySamples,
    provenance: {
      frame: "Sun-centered J2000 ecliptic inertial axes",
      units: "SI",
      ephemeris: "Sparks low-order analytical Kepler ephemeris with modelled body-center correction",
      transfer: "Sparks zero-revolution universal-variable Lambert solver with Sun point-mass gravity",
      parkingOrbits: "Circular two-body parking orbits with instantaneous tangential patched-conic impulses"
    },
    assumptions: [
      "Patched-conic model: the heliocentric leg and each planet-centered parking orbit are solved independently.",
      "The departure and capture maneuvers are instantaneous and tangential at parking-orbit periapsis.",
      "The analytical Earth and Mars body-center states are suitable for design studies, not precision navigation.",
      "The sampled planned trajectory includes Sun point-mass gravity only; perturbations and correction maneuvers are excluded."
    ]
  };
}

import type { BodyId } from "../constants/planetaryConstants.js";
import { STANDARD_GRAVITY } from "../dynamics/forces.js";
import type { PropulsionCommand } from "../dynamics/types.js";
import { cross, dot, magnitude, normalize, scale, subtract, type Vector3 } from "../math/vector3.js";
import type { KinematicState } from "../types/kinematics.js";
import { solveLambertTransfer, type LambertSolverOptions } from "./lambertSolver.js";

export interface BurnNode {
  name: string;
  ttSecondsSinceJ2000: number;
  deltaVInertial: Vector3;
  deltaVMagnitude: number;
}

export interface BurnPlan {
  burns: readonly BurnNode[];
}

export interface HohmannPhaseAssessment {
  transferTimeSeconds: number;
  requiredPhaseAngleRadians: number;
  currentPhaseAngleRadians: number;
  /** Signed shortest difference: current phase minus required phase, in (-pi, pi]. */
  phaseAngleErrorRadians: number;
  phaseToleranceRadians: number;
  /** True only when the phase error is within phaseToleranceRadians. */
  isPhaseAligned: boolean;
}

export interface HohmannTransferPlan extends HohmannPhaseAssessment {
  strategy: "hohmann-coplanar";
  centralBodyId: BodyId;
  totalDeltaV: number;
  burns: [BurnNode, BurnNode];
}

export interface HohmannPlannerOptions {
  phaseToleranceRadians?: number;
  circularityRelativeTolerance?: number;
  coplanarityToleranceRadians?: number;
}

export interface LambertTransferPlan {
  strategy: "lambert-universal-variable";
  centralBodyId: BodyId;
  transferTimeSeconds: number;
  totalDeltaV: number;
  solverIterations: number;
  timeOfFlightResidualSeconds: number;
  transferAngleRadians: number;
  burns: [BurnNode, BurnNode];
}

export interface HohmannTransferInput {
  centralBodyId: BodyId;
  startTime: number;
  departureStateRelativeToCentral: KinematicState;
  targetStateRelativeToCentral: KinematicState;
}

export interface HohmannTransferFromAbsoluteInput {
  centralBodyId: BodyId;
  startTime: number;
  centralBodyState: KinematicState;
  departureAbsoluteState: KinematicState;
  targetAbsoluteState: KinematicState;
}

export interface LambertTransferFromAbsoluteInput {
  centralBodyId: BodyId;
  startTime: number;
  transferTimeSeconds: number;
  centralBodyDepartureState: KinematicState;
  centralBodyArrivalState?: KinematicState;
  departureAbsoluteState: KinematicState;
  targetArrivalAbsoluteState: KinematicState;
  solver?: LambertSolverOptions;
}

export interface BurnCommandConfig {
  thrustNewtons: number;
  ispSeconds: number;
  initialMassKilograms: number;
  maxBurnDurationSeconds?: number;
}

export interface ImpulsiveBurnCommandConfig {
  ispSeconds?: number;
}

const TWO_PI = 2 * Math.PI;
const DEFAULT_HOHMANN_PHASE_TOLERANCE_RADIANS = Math.PI / 180;
const DEFAULT_HOHMANN_CIRCULARITY_RELATIVE_TOLERANCE = 0.01;
const DEFAULT_HOHMANN_COPLANARITY_TOLERANCE_RADIANS = Math.PI / 180;

type NormalizedHohmannPlannerOptions = Required<HohmannPlannerOptions>;

/** Normalize a finite angle to [0, 2*pi). */
export function normalizeAngleRadians(angleRadians: number): number {
  return ((angleRadians % TWO_PI) + TWO_PI) % TWO_PI;
}

/** Return actual minus reference as the shortest signed angle in (-pi, pi]. */
export function shortestAngularDifferenceRadians(actualAngleRadians: number, referenceAngleRadians: number): number {
  const difference = normalizeAngleRadians(actualAngleRadians - referenceAngleRadians + Math.PI) - Math.PI;
  return difference === -Math.PI ? Math.PI : difference;
}

function assertFiniteVector(name: string, vector: Vector3): void {
  if (!vector || !Number.isFinite(vector.x) || !Number.isFinite(vector.y) || !Number.isFinite(vector.z)) {
    throw new Error(`${name} must contain finite x, y, and z components`);
  }
}

function assertFiniteState(name: string, state: KinematicState): void {
  if (!state) {
    throw new Error(`${name} must be provided`);
  }
  assertFiniteVector(`${name} position`, state.position);
  assertFiniteVector(`${name} velocity`, state.velocity);
}

function normalizeHohmannOptions(options: HohmannPlannerOptions): NormalizedHohmannPlannerOptions {
  if (!options || typeof options !== "object") {
    throw new Error("Hohmann planner options must be an object");
  }

  const normalized = {
    phaseToleranceRadians: options.phaseToleranceRadians ?? DEFAULT_HOHMANN_PHASE_TOLERANCE_RADIANS,
    circularityRelativeTolerance:
      options.circularityRelativeTolerance ?? DEFAULT_HOHMANN_CIRCULARITY_RELATIVE_TOLERANCE,
    coplanarityToleranceRadians: options.coplanarityToleranceRadians ?? DEFAULT_HOHMANN_COPLANARITY_TOLERANCE_RADIANS
  };

  if (
    !Number.isFinite(normalized.phaseToleranceRadians) ||
    normalized.phaseToleranceRadians < 0 ||
    normalized.phaseToleranceRadians > Math.PI
  ) {
    throw new Error("phaseToleranceRadians must be finite and between 0 and pi");
  }
  if (
    !Number.isFinite(normalized.circularityRelativeTolerance) ||
    normalized.circularityRelativeTolerance < 0 ||
    normalized.circularityRelativeTolerance > 1
  ) {
    throw new Error("circularityRelativeTolerance must be finite and between 0 and 1");
  }
  if (
    !Number.isFinite(normalized.coplanarityToleranceRadians) ||
    normalized.coplanarityToleranceRadians < 0 ||
    normalized.coplanarityToleranceRadians > Math.PI
  ) {
    throw new Error("coplanarityToleranceRadians must be finite and between 0 and pi");
  }

  return normalized;
}

function validateHohmannAssumptions(
  input: HohmannTransferInput,
  centralMu: number,
  options: NormalizedHohmannPlannerOptions
): void {
  if (!Number.isFinite(centralMu) || centralMu <= 0) {
    throw new Error("centralMu must be finite and positive for Hohmann planning");
  }
  if (!Number.isFinite(input.startTime)) {
    throw new Error("startTime must be finite for Hohmann planning");
  }

  const states = [
    ["departure", input.departureStateRelativeToCentral],
    ["target", input.targetStateRelativeToCentral]
  ] as const;
  const orbitNormals: Vector3[] = [];

  for (const [label, state] of states) {
    assertFiniteVector(`${label} position`, state.position);
    assertFiniteVector(`${label} velocity`, state.velocity);
    const radius = magnitude(state.position);
    const speed = magnitude(state.velocity);
    if (radius <= 0 || speed <= 0) {
      throw new Error(`${label} state must have non-zero position and velocity`);
    }

    const expectedCircularSpeed = Math.sqrt(centralMu / radius);
    const speedRelativeError = Math.abs(speed - expectedCircularSpeed) / expectedCircularSpeed;
    const radialVelocityFraction = Math.abs(dot(state.position, state.velocity)) / (radius * speed);
    if (
      speedRelativeError > options.circularityRelativeTolerance ||
      radialVelocityFraction > options.circularityRelativeTolerance
    ) {
      throw new Error(
        `${label} state must describe a circular orbit within relative tolerance ${options.circularityRelativeTolerance}; speed error=${speedRelativeError}, radial fraction=${radialVelocityFraction}`
      );
    }

    orbitNormals.push(normalize(cross(state.position, state.velocity)));
  }

  const normalDot = Math.max(-1, Math.min(1, dot(orbitNormals[0], orbitNormals[1])));
  const planeAngle = Math.acos(normalDot);
  if (planeAngle > options.coplanarityToleranceRadians) {
    throw new Error(
      `Hohmann departure and target orbits must be coplanar and travel in the same direction within ${options.coplanarityToleranceRadians} radians; plane angle=${planeAngle}`
    );
  }
}

function assertValidFiniteBurn(burn: BurnNode, index: number): void {
  const label = burn.name || `burn at index ${index}`;
  if (!Number.isFinite(burn.ttSecondsSinceJ2000)) {
    throw new Error(`${label} ttSecondsSinceJ2000 must be finite`);
  }
  assertFiniteVector(`${label} deltaVInertial`, burn.deltaVInertial);
  if (!Number.isFinite(burn.deltaVMagnitude) || burn.deltaVMagnitude < 0) {
    throw new Error(`${label} deltaVMagnitude must be finite and non-negative`);
  }

  const vectorMagnitude = magnitude(burn.deltaVInertial);
  const consistencyTolerance = Math.max(1e-9, 1e-9 * Math.max(vectorMagnitude, burn.deltaVMagnitude));
  if (Math.abs(vectorMagnitude - burn.deltaVMagnitude) > consistencyTolerance) {
    throw new Error(`${label} deltaVInertial magnitude must match deltaVMagnitude within ${consistencyTolerance} m/s`);
  }
}

function toRelativeState(absoluteState: KinematicState, centralState: KinematicState): KinematicState {
  return {
    position: subtract(absoluteState.position, centralState.position),
    velocity: subtract(absoluteState.velocity, centralState.velocity)
  };
}

function tangentialUnitVector(state: KinematicState): Vector3 {
  const radialUnit = normalize(state.position);
  const radialComponentMagnitude = dot(state.velocity, radialUnit);
  const radialVelocity = scale(radialUnit, radialComponentMagnitude);
  const tangentialVelocity = subtract(state.velocity, radialVelocity);
  const tangentialUnit = normalize(tangentialVelocity);

  if (magnitude(tangentialUnit) === 0) {
    throw new Error("Cannot determine tangential direction for maneuver planning");
  }

  return tangentialUnit;
}

export function assessHohmannTransferPhase(
  input: HohmannTransferInput,
  centralMu: number,
  options: HohmannPlannerOptions = {}
): HohmannPhaseAssessment {
  const normalizedOptions = normalizeHohmannOptions(options);
  validateHohmannAssumptions(input, centralMu, normalizedOptions);
  const r1 = magnitude(input.departureStateRelativeToCentral.position);
  const r2 = magnitude(input.targetStateRelativeToCentral.position);
  const transferSemiMajorAxis = (r1 + r2) / 2;
  const transferTimeSeconds = Math.PI * Math.sqrt(Math.pow(transferSemiMajorAxis, 3) / centralMu);
  const targetMeanMotion = Math.sqrt(centralMu / Math.pow(r2, 3));
  const requiredPhaseAngleRadians = normalizeAngleRadians(Math.PI - targetMeanMotion * transferTimeSeconds);

  const departureNormal = normalize(
    cross(input.departureStateRelativeToCentral.position, input.departureStateRelativeToCentral.velocity)
  );
  const departureRadial = normalize(input.departureStateRelativeToCentral.position);
  const targetRadial = normalize(input.targetStateRelativeToCentral.position);
  const currentPhaseAngleRadians = normalizeAngleRadians(
    Math.atan2(dot(departureNormal, cross(departureRadial, targetRadial)), dot(departureRadial, targetRadial))
  );
  const phaseAngleErrorRadians = shortestAngularDifferenceRadians(currentPhaseAngleRadians, requiredPhaseAngleRadians);
  const phaseToleranceRadians = normalizedOptions.phaseToleranceRadians;

  return {
    transferTimeSeconds,
    requiredPhaseAngleRadians,
    currentPhaseAngleRadians,
    phaseAngleErrorRadians,
    phaseToleranceRadians,
    isPhaseAligned: Math.abs(phaseAngleErrorRadians) <= phaseToleranceRadians
  };
}

export function planHohmannTransfer(
  input: HohmannTransferInput,
  centralMu: number,
  options: HohmannPlannerOptions = {}
): HohmannTransferPlan {
  const r1 = magnitude(input.departureStateRelativeToCentral.position);
  const r2 = magnitude(input.targetStateRelativeToCentral.position);

  if (r1 <= 0 || r2 <= 0) {
    throw new Error("Orbital radii must be positive");
  }

  const phaseAssessment = assessHohmannTransferPhase(input, centralMu, options);
  const transferSemiMajorAxis = (r1 + r2) / 2;
  const transferTimeSeconds = phaseAssessment.transferTimeSeconds;

  const vCircular1 = Math.sqrt(centralMu / r1);
  const vCircular2 = Math.sqrt(centralMu / r2);
  const vTransferPeriapsis = Math.sqrt(centralMu * (2 / r1 - 1 / transferSemiMajorAxis));
  const vTransferApoapsis = Math.sqrt(centralMu * (2 / r2 - 1 / transferSemiMajorAxis));

  const deltaV1 = vTransferPeriapsis - vCircular1;
  const deltaV2 = vCircular2 - vTransferApoapsis;

  const departureDirection = tangentialUnitVector(input.departureStateRelativeToCentral);
  const transferPlaneNormal = normalize(
    cross(input.departureStateRelativeToCentral.position, input.departureStateRelativeToCentral.velocity)
  );
  const theoreticalArrivalRadial = scale(normalize(input.departureStateRelativeToCentral.position), -1);
  const theoreticalArrivalDirection = normalize(cross(transferPlaneNormal, theoreticalArrivalRadial));

  const burn1: BurnNode = {
    name: "transfer-injection",
    ttSecondsSinceJ2000: input.startTime,
    deltaVMagnitude: Math.abs(deltaV1),
    deltaVInertial: scale(departureDirection, deltaV1)
  };

  const burn2: BurnNode = {
    name: "circularization",
    ttSecondsSinceJ2000: input.startTime + transferTimeSeconds,
    deltaVMagnitude: Math.abs(deltaV2),
    deltaVInertial: scale(theoreticalArrivalDirection, deltaV2)
  };

  return {
    strategy: "hohmann-coplanar",
    centralBodyId: input.centralBodyId,
    transferTimeSeconds,
    requiredPhaseAngleRadians: phaseAssessment.requiredPhaseAngleRadians,
    currentPhaseAngleRadians: phaseAssessment.currentPhaseAngleRadians,
    phaseAngleErrorRadians: phaseAssessment.phaseAngleErrorRadians,
    phaseToleranceRadians: phaseAssessment.phaseToleranceRadians,
    isPhaseAligned: phaseAssessment.isPhaseAligned,
    totalDeltaV: Math.abs(deltaV1) + Math.abs(deltaV2),
    burns: [burn1, burn2]
  };
}

export function planHohmannTransferFromAbsoluteStates(
  input: HohmannTransferFromAbsoluteInput,
  centralMu: number,
  options: HohmannPlannerOptions = {}
): HohmannTransferPlan {
  return planHohmannTransfer(
    {
      centralBodyId: input.centralBodyId,
      startTime: input.startTime,
      departureStateRelativeToCentral: toRelativeState(input.departureAbsoluteState, input.centralBodyState),
      targetStateRelativeToCentral: toRelativeState(input.targetAbsoluteState, input.centralBodyState)
    },
    centralMu,
    options
  );
}

export function planLambertTransferFromAbsoluteStates(
  input: LambertTransferFromAbsoluteInput,
  centralMu: number
): LambertTransferPlan {
  if (!Number.isFinite(input.startTime)) {
    throw new Error("startTime must be finite");
  }
  if (!Number.isFinite(input.transferTimeSeconds) || input.transferTimeSeconds <= 0) {
    throw new Error("transferTimeSeconds must be finite and positive");
  }

  assertFiniteState("centralBodyDepartureState", input.centralBodyDepartureState);
  if (input.centralBodyArrivalState) {
    assertFiniteState("centralBodyArrivalState", input.centralBodyArrivalState);
  }
  assertFiniteState("departureAbsoluteState", input.departureAbsoluteState);
  assertFiniteState("targetArrivalAbsoluteState", input.targetArrivalAbsoluteState);

  const departureRelative = toRelativeState(input.departureAbsoluteState, input.centralBodyDepartureState);
  const arrivalCentralState = input.centralBodyArrivalState ?? input.centralBodyDepartureState;
  const arrivalRelative = toRelativeState(input.targetArrivalAbsoluteState, arrivalCentralState);

  const solution = solveLambertTransfer(
    departureRelative.position,
    arrivalRelative.position,
    input.transferTimeSeconds,
    centralMu,
    input.solver
  );

  const departureDeltaV = subtract(solution.departureVelocity, departureRelative.velocity);
  const arrivalDeltaV = subtract(arrivalRelative.velocity, solution.arrivalVelocity);

  const departureBurn: BurnNode = {
    name: "lambert-departure",
    ttSecondsSinceJ2000: input.startTime,
    deltaVInertial: departureDeltaV,
    deltaVMagnitude: magnitude(departureDeltaV)
  };

  const arrivalBurn: BurnNode = {
    name: "lambert-arrival-match",
    ttSecondsSinceJ2000: input.startTime + input.transferTimeSeconds,
    deltaVInertial: arrivalDeltaV,
    deltaVMagnitude: magnitude(arrivalDeltaV)
  };

  if (!Number.isFinite(arrivalBurn.ttSecondsSinceJ2000)) {
    throw new Error("Lambert arrival burn time must be finite");
  }

  return {
    strategy: "lambert-universal-variable",
    centralBodyId: input.centralBodyId,
    transferTimeSeconds: input.transferTimeSeconds,
    totalDeltaV: departureBurn.deltaVMagnitude + arrivalBurn.deltaVMagnitude,
    solverIterations: solution.iterations,
    timeOfFlightResidualSeconds: solution.timeOfFlightResidualSeconds,
    transferAngleRadians: solution.transferAngleRadians,
    burns: [departureBurn, arrivalBurn]
  };
}

function burnDurationFromTsiolkovsky(
  deltaV: number,
  thrustNewtons: number,
  ispSeconds: number,
  initialMass: number
): { durationSeconds: number; finalMass: number } {
  if (deltaV <= 0) {
    return { durationSeconds: 0, finalMass: initialMass };
  }

  const massFlowRate = thrustNewtons / (ispSeconds * STANDARD_GRAVITY);
  const finalMass = initialMass / Math.exp(deltaV / (ispSeconds * STANDARD_GRAVITY));
  const propellantMass = Math.max(0, initialMass - finalMass);
  const durationSeconds = propellantMass / massFlowRate;

  return { durationSeconds, finalMass };
}

export function convertBurnNodesToPropulsionCommands(
  burns: readonly BurnNode[],
  config: BurnCommandConfig
): PropulsionCommand[] {
  if (!Number.isFinite(config.thrustNewtons) || config.thrustNewtons <= 0) {
    throw new Error("thrustNewtons must be finite and positive");
  }
  if (!Number.isFinite(config.ispSeconds) || config.ispSeconds <= 0) {
    throw new Error("ispSeconds must be finite and positive");
  }
  if (!Number.isFinite(config.initialMassKilograms) || config.initialMassKilograms <= 0) {
    throw new Error("initialMassKilograms must be finite and positive");
  }
  if (
    config.maxBurnDurationSeconds !== undefined &&
    (!Number.isFinite(config.maxBurnDurationSeconds) || config.maxBurnDurationSeconds <= 0)
  ) {
    throw new Error("maxBurnDurationSeconds must be finite and positive when provided");
  }

  let currentMass = config.initialMassKilograms;
  const massFlowRate = config.thrustNewtons / (config.ispSeconds * STANDARD_GRAVITY);
  if (!Number.isFinite(massFlowRate) || massFlowRate <= 0) {
    throw new Error("thrustNewtons and ispSeconds produce a non-finite mass flow rate");
  }

  return burns.map((burn, index) => {
    assertValidFiniteBurn(burn, index);
    if (!Number.isFinite(currentMass) || currentMass <= 0) {
      throw new Error(`Insufficient modeled mass before ${burn.name || `burn at index ${index}`}`);
    }

    const burnAnalysis = burnDurationFromTsiolkovsky(
      burn.deltaVMagnitude,
      config.thrustNewtons,
      config.ispSeconds,
      currentMass
    );

    const duration =
      config.maxBurnDurationSeconds === undefined
        ? burnAnalysis.durationSeconds
        : Math.min(config.maxBurnDurationSeconds, burnAnalysis.durationSeconds);
    currentMass = Math.max(0, currentMass - massFlowRate * duration);

    const direction = normalize(burn.deltaVInertial);
    const endTime = burn.ttSecondsSinceJ2000 + duration;
    if (!Number.isFinite(endTime)) {
      throw new Error(`${burn.name || `burn at index ${index}`} end time must be finite`);
    }

    return {
      startTime: burn.ttSecondsSinceJ2000,
      endTime,
      mode: "thrust" as const,
      magnitude: config.thrustNewtons,
      ispSeconds: config.ispSeconds,
      directionInertial: direction
    };
  });
}

export function convertBurnPlanToPropulsionCommands(plan: BurnPlan, config: BurnCommandConfig): PropulsionCommand[] {
  return convertBurnNodesToPropulsionCommands(plan.burns, config);
}

export function convertBurnNodesToImpulsiveCommands(
  burns: readonly BurnNode[],
  config: ImpulsiveBurnCommandConfig = {}
): PropulsionCommand[] {
  return burns.map((burn) => {
    const direction = normalize(burn.deltaVInertial);
    return {
      startTime: burn.ttSecondsSinceJ2000,
      endTime: burn.ttSecondsSinceJ2000,
      mode: "impulse" as const,
      magnitude: burn.deltaVMagnitude,
      ispSeconds: config.ispSeconds,
      directionInertial: direction
    };
  });
}

export function convertBurnPlanToImpulsiveCommands(
  plan: BurnPlan,
  config: ImpulsiveBurnCommandConfig = {}
): PropulsionCommand[] {
  return convertBurnNodesToImpulsiveCommands(plan.burns, config);
}

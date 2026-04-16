import type { BodyId } from "../constants/planetaryConstants.js";
import { STANDARD_GRAVITY } from "../dynamics/forces.js";
import type { PropulsionCommand } from "../dynamics/types.js";
import {
  dot,
  magnitude,
  normalize,
  scale,
  subtract,
  type Vector3
} from "../math/vector3.js";
import type { KinematicState } from "../types/kinematics.js";
import {
  solveLambertTransfer,
  type LambertSolverOptions
} from "./lambertSolver.js";

export interface BurnNode {
  name: string;
  ttSecondsSinceJ2000: number;
  deltaVInertial: Vector3;
  deltaVMagnitude: number;
}

export interface BurnPlan {
  burns: readonly BurnNode[];
}

export interface HohmannTransferPlan {
  strategy: "hohmann-coplanar";
  centralBodyId: BodyId;
  transferTimeSeconds: number;
  requiredPhaseAngleRadians: number;
  totalDeltaV: number;
  burns: [BurnNode, BurnNode];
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

export function planHohmannTransfer(input: HohmannTransferInput, centralMu: number): HohmannTransferPlan {
  const r1 = magnitude(input.departureStateRelativeToCentral.position);
  const r2 = magnitude(input.targetStateRelativeToCentral.position);

  if (r1 <= 0 || r2 <= 0) {
    throw new Error("Orbital radii must be positive");
  }

  const transferSemiMajorAxis = (r1 + r2) / 2;
  const transferTimeSeconds = Math.PI * Math.sqrt(Math.pow(transferSemiMajorAxis, 3) / centralMu);

  const vCircular1 = Math.sqrt(centralMu / r1);
  const vCircular2 = Math.sqrt(centralMu / r2);
  const vTransferPeriapsis = Math.sqrt(centralMu * (2 / r1 - 1 / transferSemiMajorAxis));
  const vTransferApoapsis = Math.sqrt(centralMu * (2 / r2 - 1 / transferSemiMajorAxis));

  const deltaV1 = vTransferPeriapsis - vCircular1;
  const deltaV2 = vCircular2 - vTransferApoapsis;

  const departureDirection = tangentialUnitVector(input.departureStateRelativeToCentral);
  const targetDirection = tangentialUnitVector(input.targetStateRelativeToCentral);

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
    deltaVInertial: scale(targetDirection, deltaV2)
  };

  const targetMeanMotion = Math.sqrt(centralMu / Math.pow(r2, 3));
  const requiredPhaseAngleRadians = Math.PI - targetMeanMotion * transferTimeSeconds;

  return {
    strategy: "hohmann-coplanar",
    centralBodyId: input.centralBodyId,
    transferTimeSeconds,
    requiredPhaseAngleRadians,
    totalDeltaV: Math.abs(deltaV1) + Math.abs(deltaV2),
    burns: [burn1, burn2]
  };
}

export function planHohmannTransferFromAbsoluteStates(
  input: HohmannTransferFromAbsoluteInput,
  centralMu: number
): HohmannTransferPlan {
  return planHohmannTransfer(
    {
      centralBodyId: input.centralBodyId,
      startTime: input.startTime,
      departureStateRelativeToCentral: toRelativeState(input.departureAbsoluteState, input.centralBodyState),
      targetStateRelativeToCentral: toRelativeState(input.targetAbsoluteState, input.centralBodyState)
    },
    centralMu
  );
}

export function planLambertTransferFromAbsoluteStates(
  input: LambertTransferFromAbsoluteInput,
  centralMu: number
): LambertTransferPlan {
  if (input.transferTimeSeconds <= 0) {
    throw new Error("transferTimeSeconds must be positive");
  }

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
  if (config.thrustNewtons <= 0) {
    throw new Error("thrustNewtons must be positive");
  }
  if (config.ispSeconds <= 0) {
    throw new Error("ispSeconds must be positive");
  }
  if (config.initialMassKilograms <= 0) {
    throw new Error("initialMassKilograms must be positive");
  }

  let currentMass = config.initialMassKilograms;

  return burns.map((burn) => {
    const burnAnalysis = burnDurationFromTsiolkovsky(
      burn.deltaVMagnitude,
      config.thrustNewtons,
      config.ispSeconds,
      currentMass
    );
    currentMass = burnAnalysis.finalMass;

    const uncappedDuration = Math.max(1, burnAnalysis.durationSeconds);
    const duration = config.maxBurnDurationSeconds
      ? Math.min(config.maxBurnDurationSeconds, uncappedDuration)
      : uncappedDuration;

    const direction = normalize(burn.deltaVInertial);

    return {
      startTime: burn.ttSecondsSinceJ2000,
      endTime: burn.ttSecondsSinceJ2000 + duration,
      mode: "thrust" as const,
      magnitude: config.thrustNewtons,
      ispSeconds: config.ispSeconds,
      directionInertial: direction
    };
  });
}

export function convertBurnPlanToPropulsionCommands(
  plan: BurnPlan,
  config: BurnCommandConfig
): PropulsionCommand[] {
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
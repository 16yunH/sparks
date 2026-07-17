import type { BodyId } from "../constants/planetaryConstants.js";
import type { Vector3 } from "../math/vector3.js";
import type { KinematicState } from "../types/kinematics.js";

export interface SpacecraftState extends KinematicState {
  mass: number;
}

export interface SimulationState {
  ttSecondsSinceJ2000: number;
  spacecraft: SpacecraftState;
}

interface PropulsionCommandBase {
  startTime: number;
  endTime: number;
  directionInertial: Vector3;
}

export interface ThrustCommand extends PropulsionCommandBase {
  mode: "thrust";
  /** Applied thrust in newtons. */
  magnitude: number;
  /** Effective exhaust specific impulse in seconds; required for mass flow. */
  ispSeconds: number;
}

export interface AccelerationCommand extends PropulsionCommandBase {
  mode: "acceleration";
  /** Prescribed inertial acceleration in metres per second squared. */
  magnitude: number;
  /** Optional specific impulse; when omitted the prescribed acceleration does not consume mass. */
  ispSeconds?: number;
}

export interface ImpulseCommand extends PropulsionCommandBase {
  mode: "impulse";
  /** Instantaneous delta-v in metres per second. */
  magnitude: number;
  /** Optional specific impulse; when omitted the impulse does not change mass. */
  ispSeconds?: number;
}

export type PropulsionCommand = ThrustCommand | AccelerationCommand | ImpulseCommand;
export type PropulsionMode = PropulsionCommand["mode"];

export type BodyStateProvider = (
  ttSecondsSinceJ2000: number,
  bodyIds: readonly BodyId[]
) => Partial<Record<BodyId, KinematicState>>;

/**
 * Coordinate-frame contract for translational dynamics.
 *
 * A body-centered provider must express every state relative to the selected
 * origin body. An inertial provider must express all states in one inertial
 * frame, such as the solar-system barycentric frame.
 */
export type DynamicsReferenceFrame = { kind: "body-centered"; originBodyId: BodyId } | { kind: "inertial" };

export interface IntegratorTuning {
  absTolerance: number;
  relTolerance: number;
  minStepSeconds: number;
  maxStepSeconds: number;
  initialStepSeconds?: number;
}

export interface SimulatorOptions {
  gravitationalBodies: BodyId[];
  /** Defaults to a Sun-centered translating frame, matching the built-in analytical ephemeris. */
  referenceFrame?: DynamicsReferenceFrame;
  includeJ2?: boolean;
  /** Pole directions in the body-state provider's coordinate axes. Required for custom providers when J2 is enabled. */
  j2PoleDirections?: Partial<Record<BodyId, Vector3>>;
  integrator?: Partial<IntegratorTuning>;
  bodyStateProvider?: BodyStateProvider;
}

export interface TrajectoryPoint {
  ttSecondsSinceJ2000: number;
  spacecraft: SpacecraftState;
}

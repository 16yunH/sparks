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

export type PropulsionMode = "thrust" | "acceleration" | "impulse";

export interface PropulsionCommand {
  startTime: number;
  endTime: number;
  directionInertial: Vector3;
  mode: PropulsionMode;
  magnitude: number;
  ispSeconds?: number;
}

export type BodyStateProvider = (
  ttSecondsSinceJ2000: number,
  bodyIds: readonly BodyId[]
) => Record<BodyId, KinematicState>;

export interface IntegratorTuning {
  absTolerance: number;
  relTolerance: number;
  minStepSeconds: number;
  maxStepSeconds: number;
  initialStepSeconds?: number;
}

export interface SimulatorOptions {
  gravitationalBodies: BodyId[];
  includeJ2?: boolean;
  integrator?: Partial<IntegratorTuning>;
  bodyStateProvider?: BodyStateProvider;
}

export interface TrajectoryPoint {
  ttSecondsSinceJ2000: number;
  spacecraft: SpacecraftState;
}
import { CELESTIAL_BODIES, type BodyId } from "../constants/planetaryConstants.js";
import {
  add,
  magnitude as vectorMagnitude,
  normalize,
  scale,
  subtract,
  ZERO_VECTOR,
  type Vector3
} from "../math/vector3.js";
import type { KinematicState } from "../types/kinematics.js";
import type { PropulsionCommand, SpacecraftState } from "./types.js";

export const STANDARD_GRAVITY = 9.80665;

export interface ThrustResult {
  acceleration: Vector3;
  massFlowRate: number;
}

export function computePointMassGravityAcceleration(
  spacecraftPosition: Vector3,
  bodyStates: Record<BodyId, KinematicState>,
  bodyIds: readonly BodyId[]
): Vector3 {
  let acceleration = ZERO_VECTOR;

  for (const bodyId of bodyIds) {
    const bodyState = bodyStates[bodyId];
    if (!bodyState) {
      continue;
    }

    const delta = subtract(bodyState.position, spacecraftPosition);
    const rSquared = delta.x * delta.x + delta.y * delta.y + delta.z * delta.z;
    if (rSquared === 0) {
      continue;
    }

    const invR = 1 / Math.sqrt(rSquared);
    const factor = CELESTIAL_BODIES[bodyId].mu * invR * invR * invR;
    acceleration = add(acceleration, scale(delta, factor));
  }

  return acceleration;
}

export function computeJ2AccelerationContribution(
  spacecraftPosition: Vector3,
  bodyState: KinematicState,
  bodyId: BodyId
): Vector3 {
  const body = CELESTIAL_BODIES[bodyId];
  if (!body.j2) {
    return ZERO_VECTOR;
  }

  const relative = subtract(spacecraftPosition, bodyState.position);
  const rSquared = relative.x * relative.x + relative.y * relative.y + relative.z * relative.z;
  if (rSquared === 0) {
    return ZERO_VECTOR;
  }

  const r = Math.sqrt(rSquared);
  const zSquaredOverRSquared = (relative.z * relative.z) / rSquared;
  const factor = (1.5 * body.j2 * body.mu * body.radius * body.radius) / Math.pow(r, 5);

  return {
    x: factor * relative.x * (5 * zSquaredOverRSquared - 1),
    y: factor * relative.y * (5 * zSquaredOverRSquared - 1),
    z: factor * relative.z * (5 * zSquaredOverRSquared - 3)
  };
}

export function computeThrustAcceleration(
  spacecraftState: SpacecraftState,
  activeCommand: PropulsionCommand | undefined
): ThrustResult {
  if (!activeCommand || spacecraftState.mass <= 0) {
    return { acceleration: ZERO_VECTOR, massFlowRate: 0 };
  }

  if (activeCommand.mode === "impulse") {
    return { acceleration: ZERO_VECTOR, massFlowRate: 0 };
  }

  const direction = normalize(activeCommand.directionInertial);
  if (vectorMagnitude(direction) === 0) {
    return { acceleration: ZERO_VECTOR, massFlowRate: 0 };
  }

  if (activeCommand.mode === "thrust") {
    const thrustNewtons = Math.max(0, activeCommand.magnitude);
    const acceleration = scale(direction, thrustNewtons / spacecraftState.mass);
    const isp = activeCommand.ispSeconds ?? 300;
    const massFlowRate = thrustNewtons > 0 ? -(thrustNewtons / (isp * STANDARD_GRAVITY)) : 0;

    return { acceleration, massFlowRate };
  }

  const accelerationMagnitude = Math.max(0, activeCommand.magnitude);
  const acceleration = scale(direction, accelerationMagnitude);
  if (!activeCommand.ispSeconds) {
    return { acceleration, massFlowRate: 0 };
  }

  const equivalentThrust = spacecraftState.mass * accelerationMagnitude;
  const massFlowRate = -(equivalentThrust / (activeCommand.ispSeconds * STANDARD_GRAVITY));
  return { acceleration, massFlowRate };
}
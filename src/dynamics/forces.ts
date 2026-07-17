import { CELESTIAL_BODIES, type BodyId } from "../constants/planetaryConstants.js";
import {
  add,
  dot,
  magnitude as vectorMagnitude,
  normalize,
  scale,
  subtract,
  ZERO_VECTOR,
  type Vector3
} from "../math/vector3.js";
import type { KinematicState } from "../types/kinematics.js";
import type { DynamicsReferenceFrame, PropulsionCommand, SpacecraftState } from "./types.js";

export const STANDARD_GRAVITY = 9.80665;

export interface ThrustResult {
  acceleration: Vector3;
  massFlowRate: number;
}

export function computePointMassGravityAcceleration(
  spacecraftPosition: Vector3,
  bodyStates: Partial<Record<BodyId, KinematicState>>,
  bodyIds: readonly BodyId[],
  referenceFrame: DynamicsReferenceFrame = { kind: "body-centered", originBodyId: "sun" }
): Vector3 {
  let acceleration = ZERO_VECTOR;
  const originPosition =
    referenceFrame.kind === "body-centered"
      ? (bodyStates[referenceFrame.originBodyId]?.position ?? ZERO_VECTOR)
      : ZERO_VECTOR;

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

    if (referenceFrame.kind === "body-centered" && bodyId !== referenceFrame.originBodyId) {
      const originToBody = subtract(bodyState.position, originPosition);
      const originDistanceSquared =
        originToBody.x * originToBody.x + originToBody.y * originToBody.y + originToBody.z * originToBody.z;
      if (originDistanceSquared > 0) {
        const inverseOriginDistance = 1 / Math.sqrt(originDistanceSquared);
        const originFactor =
          CELESTIAL_BODIES[bodyId].mu * inverseOriginDistance * inverseOriginDistance * inverseOriginDistance;
        acceleration = add(acceleration, scale(originToBody, -originFactor));
      }
    }
  }

  return acceleration;
}

export function computeJ2AccelerationContribution(
  spacecraftPosition: Vector3,
  bodyState: KinematicState,
  bodyId: BodyId,
  poleDirection: Vector3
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
  const poleUnit = normalize(poleDirection);
  const axialDistance = dot(relative, poleUnit);
  const axialDistanceSquaredOverRSquared = (axialDistance * axialDistance) / rSquared;
  const factor = (1.5 * body.j2 * body.mu * body.radius * body.radius) / Math.pow(r, 5);
  const radialTerm = scale(relative, 5 * axialDistanceSquaredOverRSquared - 1);
  const axialTerm = scale(poleUnit, 2 * axialDistance);

  return scale(subtract(radialTerm, axialTerm), factor);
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
    const massFlowRate = thrustNewtons > 0 ? -(thrustNewtons / (activeCommand.ispSeconds * STANDARD_GRAVITY)) : 0;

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

import type { SpacecraftState, TrajectoryPoint } from "../../../src/dynamics/types.js";

function interpolate(left: number, right: number, alpha: number): number {
  return left + (right - left) * alpha;
}

function interpolateSpacecraftState(left: SpacecraftState, right: SpacecraftState, alpha: number): SpacecraftState {
  return {
    position: {
      x: interpolate(left.position.x, right.position.x, alpha),
      y: interpolate(left.position.y, right.position.y, alpha),
      z: interpolate(left.position.z, right.position.z, alpha)
    },
    velocity: {
      x: interpolate(left.velocity.x, right.velocity.x, alpha),
      y: interpolate(left.velocity.y, right.velocity.y, alpha),
      z: interpolate(left.velocity.z, right.velocity.z, alpha)
    },
    mass: interpolate(left.mass, right.mass, alpha)
  };
}

export function sampleTrajectoryAtTime(
  trajectory: readonly TrajectoryPoint[],
  ttSecondsSinceJ2000: number
): SpacecraftState | null {
  if (trajectory.length === 0 || !Number.isFinite(ttSecondsSinceJ2000)) {
    return null;
  }

  const first = trajectory[0];
  const last = trajectory[trajectory.length - 1];
  if (ttSecondsSinceJ2000 < first.ttSecondsSinceJ2000 || ttSecondsSinceJ2000 > last.ttSecondsSinceJ2000) {
    return null;
  }

  if (ttSecondsSinceJ2000 === first.ttSecondsSinceJ2000) {
    return first.spacecraft;
  }
  if (ttSecondsSinceJ2000 === last.ttSecondsSinceJ2000) {
    return last.spacecraft;
  }

  let lowerIndex = 0;
  let upperIndex = trajectory.length - 1;
  while (upperIndex - lowerIndex > 1) {
    const middleIndex = Math.floor((lowerIndex + upperIndex) / 2);
    if (trajectory[middleIndex].ttSecondsSinceJ2000 <= ttSecondsSinceJ2000) {
      lowerIndex = middleIndex;
    } else {
      upperIndex = middleIndex;
    }
  }

  const left = trajectory[lowerIndex];
  const right = trajectory[upperIndex];
  const duration = right.ttSecondsSinceJ2000 - left.ttSecondsSinceJ2000;
  if (duration <= 0) {
    return null;
  }

  const alpha = (ttSecondsSinceJ2000 - left.ttSecondsSinceJ2000) / duration;
  return interpolateSpacecraftState(left.spacecraft, right.spacecraft, alpha);
}

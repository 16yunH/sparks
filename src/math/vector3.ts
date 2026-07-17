export interface Vector3 {
  x: number;
  y: number;
  z: number;
}

export const ZERO_VECTOR: Vector3 = { x: 0, y: 0, z: 0 };

export function add(a: Vector3, b: Vector3): Vector3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function subtract(a: Vector3, b: Vector3): Vector3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scale(a: Vector3, factor: number): Vector3 {
  return { x: a.x * factor, y: a.y * factor, z: a.z * factor };
}

export function dot(a: Vector3, b: Vector3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross(a: Vector3, b: Vector3): Vector3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x
  };
}

export function magnitudeSquared(a: Vector3): number {
  return dot(a, a);
}

export function magnitude(a: Vector3): number {
  return Math.sqrt(magnitudeSquared(a));
}

export function distance(a: Vector3, b: Vector3): number {
  return magnitude(subtract(a, b));
}

export function normalize(a: Vector3): Vector3 {
  const length = magnitude(a);
  if (length === 0) {
    return ZERO_VECTOR;
  }

  return scale(a, 1 / length);
}

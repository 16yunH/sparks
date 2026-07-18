/** Numerically stable Stumpff C function used by universal-variable solvers. */
export function stumpffC(z: number): number {
  if (z > 1e-8) {
    const root = Math.sqrt(z);
    return (1 - Math.cos(root)) / z;
  }
  if (z < -1e-8) {
    const root = Math.sqrt(-z);
    return (Math.cosh(root) - 1) / -z;
  }
  return 0.5 - z / 24 + (z * z) / 720 - (z * z * z) / 40_320;
}

/** Numerically stable Stumpff S function used by universal-variable solvers. */
export function stumpffS(z: number): number {
  if (z > 1e-8) {
    const root = Math.sqrt(z);
    return (root - Math.sin(root)) / (root * root * root);
  }
  if (z < -1e-8) {
    const root = Math.sqrt(-z);
    return (Math.sinh(root) - root) / (root * root * root);
  }
  return 1 / 6 - z / 120 + (z * z) / 5_040 - (z * z * z) / 362_880;
}

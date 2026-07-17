import { cross, dot, magnitude, scale, subtract, type Vector3 } from "../math/vector3.js";

export interface LambertSolverOptions {
  prograde?: boolean;
  maxIterations?: number;
  toleranceSeconds?: number;
  minZ?: number;
  maxZ?: number;
}

export interface LambertSolution {
  departureVelocity: Vector3;
  arrivalVelocity: Vector3;
  transferAngleRadians: number;
  iterations: number;
  timeOfFlightResidualSeconds: number;
}

interface GeometryTerms {
  r1Magnitude: number;
  r2Magnitude: number;
  transferAngle: number;
  aTerm: number;
}

interface TransferEvaluation {
  timeOfFlightSeconds: number;
  y: number;
  c: number;
  s: number;
}

const TWO_PI = 2 * Math.PI;
const DEFAULT_MIN_Z = -16 * Math.PI * Math.PI;
const DEFAULT_MAX_Z = 16 * Math.PI * Math.PI;

function assertFiniteVector(name: string, vector: Vector3): void {
  if (!vector || !Number.isFinite(vector.x) || !Number.isFinite(vector.y) || !Number.isFinite(vector.z)) {
    throw new Error(`${name} must contain finite x, y, and z components`);
  }
}

function normalizeOptions(options: LambertSolverOptions): Required<LambertSolverOptions> {
  if (!options || typeof options !== "object") {
    throw new Error("Lambert solver options must be an object");
  }

  const normalized = {
    prograde: options.prograde ?? true,
    maxIterations: options.maxIterations ?? 120,
    toleranceSeconds: options.toleranceSeconds ?? 1e-6,
    minZ: options.minZ ?? DEFAULT_MIN_Z,
    maxZ: options.maxZ ?? DEFAULT_MAX_Z
  };

  if (typeof normalized.prograde !== "boolean") {
    throw new Error("prograde must be a boolean");
  }
  if (!Number.isInteger(normalized.maxIterations) || normalized.maxIterations <= 0) {
    throw new Error("maxIterations must be a positive integer");
  }
  if (!Number.isFinite(normalized.toleranceSeconds) || normalized.toleranceSeconds <= 0) {
    throw new Error("toleranceSeconds must be finite and positive");
  }
  if (!Number.isFinite(normalized.minZ)) {
    throw new Error("minZ must be finite");
  }
  if (!Number.isFinite(normalized.maxZ)) {
    throw new Error("maxZ must be finite");
  }
  if (normalized.minZ >= normalized.maxZ) {
    throw new Error("minZ must be less than maxZ");
  }

  return normalized;
}

function clamp(value: number, lower: number, upper: number): number {
  return Math.max(lower, Math.min(upper, value));
}

function stumpffC(z: number): number {
  if (z > 1e-10) {
    const sqrtZ = Math.sqrt(z);
    return (1 - Math.cos(sqrtZ)) / z;
  }

  if (z < -1e-10) {
    const sqrtNegZ = Math.sqrt(-z);
    return (Math.cosh(sqrtNegZ) - 1) / -z;
  }

  return 0.5;
}

function stumpffS(z: number): number {
  if (z > 1e-10) {
    const sqrtZ = Math.sqrt(z);
    return (sqrtZ - Math.sin(sqrtZ)) / (sqrtZ * sqrtZ * sqrtZ);
  }

  if (z < -1e-10) {
    const sqrtNegZ = Math.sqrt(-z);
    return (Math.sinh(sqrtNegZ) - sqrtNegZ) / (sqrtNegZ * sqrtNegZ * sqrtNegZ);
  }

  return 1 / 6;
}

function computeTransferAngle(r1: Vector3, r2: Vector3, prograde: boolean): number {
  const r1Magnitude = magnitude(r1);
  const r2Magnitude = magnitude(r2);
  const cosine = clamp(dot(r1, r2) / (r1Magnitude * r2Magnitude), -1, 1);
  const shortAngle = Math.acos(cosine);
  const normal = cross(r1, r2);

  if (prograde) {
    return normal.z >= 0 ? shortAngle : TWO_PI - shortAngle;
  }

  return normal.z < 0 ? shortAngle : TWO_PI - shortAngle;
}

function buildGeometryTerms(r1: Vector3, r2: Vector3, prograde: boolean): GeometryTerms {
  const r1Magnitude = magnitude(r1);
  const r2Magnitude = magnitude(r2);

  if (r1Magnitude <= 0 || r2Magnitude <= 0) {
    throw new Error("Lambert solver requires non-zero position vectors");
  }

  const transferAngle = computeTransferAngle(r1, r2, prograde);
  const cosine = Math.cos(transferAngle);
  const sine = Math.sin(transferAngle);

  const denominator = 1 - cosine;
  if (Math.abs(denominator) < 1e-12) {
    throw new Error("Lambert solver singularity: transfer angle is near zero");
  }

  const aTerm = sine * Math.sqrt((r1Magnitude * r2Magnitude) / denominator);
  if (!Number.isFinite(aTerm) || Math.abs(aTerm) < 1e-12) {
    throw new Error("Lambert solver could not construct A term");
  }

  return {
    r1Magnitude,
    r2Magnitude,
    transferAngle,
    aTerm
  };
}

function evaluateTransferForZ(z: number, terms: GeometryTerms, centralMu: number): TransferEvaluation | null {
  const c = stumpffC(z);
  if (c <= 0) {
    return null;
  }

  const s = stumpffS(z);
  const y = terms.r1Magnitude + terms.r2Magnitude + (terms.aTerm * (z * s - 1)) / Math.sqrt(c);

  if (y <= 0) {
    return null;
  }

  const x = Math.sqrt(y / c);
  const timeOfFlightSeconds = (x * x * x * s + terms.aTerm * Math.sqrt(y)) / Math.sqrt(centralMu);

  if (!Number.isFinite(timeOfFlightSeconds) || timeOfFlightSeconds <= 0) {
    return null;
  }

  return {
    timeOfFlightSeconds,
    y,
    c,
    s
  };
}

function solveZParameter(
  timeOfFlightSeconds: number,
  terms: GeometryTerms,
  centralMu: number,
  options: Required<Pick<LambertSolverOptions, "maxIterations" | "toleranceSeconds" | "minZ" | "maxZ">>
): { z: number; evaluation: TransferEvaluation; iterations: number } {
  const timeResidual = (z: number): number | null => {
    const evaluation = evaluateTransferForZ(z, terms, centralMu);
    if (!evaluation) {
      return null;
    }

    return evaluation.timeOfFlightSeconds - timeOfFlightSeconds;
  };

  let z = 0;
  for (let iteration = 0; iteration < options.maxIterations; iteration += 1) {
    const evaluation = evaluateTransferForZ(z, terms, centralMu);
    if (evaluation) {
      const residual = evaluation.timeOfFlightSeconds - timeOfFlightSeconds;
      if (Math.abs(residual) <= options.toleranceSeconds) {
        return { z, evaluation, iterations: iteration + 1 };
      }

      const h = 1e-4;
      const leftResidual = timeResidual(z - h);
      const rightResidual = timeResidual(z + h);
      if (leftResidual !== null && rightResidual !== null) {
        const derivative = (rightResidual - leftResidual) / (2 * h);
        if (Number.isFinite(derivative) && Math.abs(derivative) > 1e-9) {
          z = clamp(z - residual / derivative, options.minZ, options.maxZ);
          continue;
        }
      }

      z = clamp(z + (residual > 0 ? -0.2 : 0.2), options.minZ, options.maxZ);
      continue;
    }

    z = clamp(z + 0.3, options.minZ, options.maxZ);
  }

  type Sample = { z: number; residual: number; evaluation: TransferEvaluation };
  const samples: Sample[] = [];
  const scanSteps = 700;

  for (let index = 0; index <= scanSteps; index += 1) {
    const scanZ = options.minZ + ((options.maxZ - options.minZ) * index) / scanSteps;
    const evaluation = evaluateTransferForZ(scanZ, terms, centralMu);
    if (!evaluation) {
      continue;
    }

    const residual = evaluation.timeOfFlightSeconds - timeOfFlightSeconds;
    if (Math.abs(residual) <= options.toleranceSeconds) {
      return {
        z: scanZ,
        evaluation,
        iterations: options.maxIterations + index + 1
      };
    }

    samples.push({ z: scanZ, residual, evaluation });
  }

  if (samples.length < 2) {
    throw new Error("Lambert solver could not find enough valid z samples");
  }

  let bracketLower: Sample | null = null;
  let bracketUpper: Sample | null = null;

  for (let index = 0; index < samples.length - 1; index += 1) {
    const current = samples[index];
    const next = samples[index + 1];

    if (current.residual === 0) {
      return {
        z: current.z,
        evaluation: current.evaluation,
        iterations: options.maxIterations + scanSteps + index + 1
      };
    }

    if (current.residual * next.residual < 0) {
      bracketLower = current;
      bracketUpper = next;
      break;
    }
  }

  if (!bracketLower || !bracketUpper) {
    const nearest = samples.reduce((best, sample) =>
      Math.abs(sample.residual) < Math.abs(best.residual) ? sample : best
    );

    throw new Error(
      `Lambert solver could not bracket a solution in the configured z range; nearest residual was ${nearest.residual} seconds`
    );
  }

  let lower = bracketLower;
  let upper = bracketUpper;
  for (let iteration = 0; iteration < options.maxIterations; iteration += 1) {
    const midZ = (lower.z + upper.z) / 2;
    const midEvaluation = evaluateTransferForZ(midZ, terms, centralMu);
    if (!midEvaluation) {
      lower = { ...lower, z: midZ };
      continue;
    }

    const midResidual = midEvaluation.timeOfFlightSeconds - timeOfFlightSeconds;
    if (Math.abs(midResidual) <= options.toleranceSeconds) {
      return {
        z: midZ,
        evaluation: midEvaluation,
        iterations: options.maxIterations * 2 + iteration + 1
      };
    }

    if (lower.residual * midResidual <= 0) {
      upper = {
        z: midZ,
        residual: midResidual,
        evaluation: midEvaluation
      };
    } else {
      lower = {
        z: midZ,
        residual: midResidual,
        evaluation: midEvaluation
      };
    }
  }

  const fallback = Math.abs(lower.residual) < Math.abs(upper.residual) ? lower : upper;
  throw new Error(
    `Lambert solver failed to converge within ${options.maxIterations} bisection iterations; nearest residual was ${fallback.residual} seconds`
  );
}

export function solveLambertTransfer(
  departurePosition: Vector3,
  arrivalPosition: Vector3,
  timeOfFlightSeconds: number,
  centralMu: number,
  options: LambertSolverOptions = {}
): LambertSolution {
  assertFiniteVector("departurePosition", departurePosition);
  assertFiniteVector("arrivalPosition", arrivalPosition);

  if (!Number.isFinite(timeOfFlightSeconds) || timeOfFlightSeconds <= 0) {
    throw new Error("Lambert solver time of flight must be finite and positive");
  }

  if (!Number.isFinite(centralMu) || centralMu <= 0) {
    throw new Error("Lambert solver central gravitational parameter must be finite and positive");
  }

  const normalizedOptions = normalizeOptions(options);

  const terms = buildGeometryTerms(departurePosition, arrivalPosition, normalizedOptions.prograde);
  const solved = solveZParameter(timeOfFlightSeconds, terms, centralMu, normalizedOptions);
  const y = solved.evaluation.y;

  const f = 1 - y / terms.r1Magnitude;
  const g = (terms.aTerm * Math.sqrt(y)) / Math.sqrt(centralMu);
  const gDot = 1 - y / terms.r2Magnitude;

  if (Math.abs(g) < 1e-10) {
    throw new Error("Lambert solver produced singular g term");
  }

  const departureVelocity = scale(subtract(arrivalPosition, scale(departurePosition, f)), 1 / g);

  const arrivalVelocity = scale(subtract(scale(arrivalPosition, gDot), departurePosition), 1 / g);

  const timeOfFlightResidualSeconds = solved.evaluation.timeOfFlightSeconds - timeOfFlightSeconds;
  if (
    !Number.isFinite(timeOfFlightResidualSeconds) ||
    Math.abs(timeOfFlightResidualSeconds) > normalizedOptions.toleranceSeconds
  ) {
    throw new Error(
      `Lambert solver residual ${timeOfFlightResidualSeconds} seconds exceeds tolerance ${normalizedOptions.toleranceSeconds} seconds`
    );
  }

  return {
    departureVelocity,
    arrivalVelocity,
    transferAngleRadians: terms.transferAngle,
    iterations: solved.iterations,
    timeOfFlightResidualSeconds
  };
}

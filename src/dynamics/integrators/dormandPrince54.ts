export type ODESystem = (time: number, state: readonly number[]) => number[];

export interface DormandPrinceOptions {
  absTolerance?: number;
  relTolerance?: number;
  minStepSeconds?: number;
  maxStepSeconds?: number;
  initialStepSeconds?: number;
  maxIterations?: number;
}

export interface IntegratorStats {
  acceptedSteps: number;
  rejectedSteps: number;
  iterations: number;
}

export interface IntegratorResult {
  state: number[];
  stats: IntegratorStats;
}

const DEFAULT_ABS_TOLERANCE = 1e-6;
const DEFAULT_REL_TOLERANCE = 1e-9;
const DEFAULT_MIN_STEP_SECONDS = 1e-4;
const DEFAULT_MAX_STEP_SECONDS = 300;
const DEFAULT_MAX_ITERATIONS = 500_000;

const SAFETY = 0.9;
const MIN_FACTOR = 0.2;
const MAX_FACTOR = 5;

function linearCombination(base: readonly number[], step: number, terms: Array<[readonly number[], number]>): number[] {
  return base.map((baseValue, index) => {
    let value = baseValue;
    for (const [vector, coefficient] of terms) {
      value += step * coefficient * vector[index];
    }
    return value;
  });
}

function computeErrorNorm(
  baseState: readonly number[],
  highOrderState: readonly number[],
  lowOrderState: readonly number[],
  absTolerance: number,
  relTolerance: number
): number {
  let squaredSum = 0;

  for (let index = 0; index < baseState.length; index += 1) {
    const scale = absTolerance + relTolerance * Math.max(Math.abs(baseState[index]), Math.abs(highOrderState[index]));
    const ratio = (highOrderState[index] - lowOrderState[index]) / scale;
    squaredSum += ratio * ratio;
  }

  return Math.sqrt(squaredSum / baseState.length);
}

export function integrateDormandPrince54(
  tStart: number,
  tEnd: number,
  initialState: readonly number[],
  system: ODESystem,
  options: DormandPrinceOptions = {}
): IntegratorResult {
  const direction = Math.sign(tEnd - tStart);
  if (direction === 0) {
    return {
      state: [...initialState],
      stats: { acceptedSteps: 0, rejectedSteps: 0, iterations: 0 }
    };
  }

  const absTolerance = options.absTolerance ?? DEFAULT_ABS_TOLERANCE;
  const relTolerance = options.relTolerance ?? DEFAULT_REL_TOLERANCE;
  const minStepMagnitude = options.minStepSeconds ?? DEFAULT_MIN_STEP_SECONDS;
  const maxStepMagnitude = options.maxStepSeconds ?? DEFAULT_MAX_STEP_SECONDS;
  const maxIterations = options.maxIterations ?? DEFAULT_MAX_ITERATIONS;

  let t = tStart;
  let state = [...initialState];
  const defaultStep = Math.max(minStepMagnitude, Math.min(maxStepMagnitude, Math.abs(tEnd - tStart) / 100));
  let step = direction * (options.initialStepSeconds ?? defaultStep);

  let acceptedSteps = 0;
  let rejectedSteps = 0;
  let iterations = 0;

  while (direction * (tEnd - t) > 0) {
    iterations += 1;
    if (iterations > maxIterations) {
      throw new Error("Dormand-Prince integration exceeded max iterations");
    }

    if (direction * (t + step - tEnd) > 0) {
      step = tEnd - t;
    }

    const k1 = system(t, state);
    const k2 = system(t + step * (1 / 5), linearCombination(state, step, [[k1, 1 / 5]]));
    const k3 = system(t + step * (3 / 10), linearCombination(state, step, [[k1, 3 / 40], [k2, 9 / 40]]));
    const k4 = system(
      t + step * (4 / 5),
      linearCombination(state, step, [
        [k1, 44 / 45],
        [k2, -56 / 15],
        [k3, 32 / 9]
      ])
    );
    const k5 = system(
      t + step * (8 / 9),
      linearCombination(state, step, [
        [k1, 19372 / 6561],
        [k2, -25360 / 2187],
        [k3, 64448 / 6561],
        [k4, -212 / 729]
      ])
    );
    const k6 = system(
      t + step,
      linearCombination(state, step, [
        [k1, 9017 / 3168],
        [k2, -355 / 33],
        [k3, 46732 / 5247],
        [k4, 49 / 176],
        [k5, -5103 / 18656]
      ])
    );
    const k7 = system(
      t + step,
      linearCombination(state, step, [
        [k1, 35 / 384],
        [k3, 500 / 1113],
        [k4, 125 / 192],
        [k5, -2187 / 6784],
        [k6, 11 / 84]
      ])
    );

    const highOrderState = linearCombination(state, step, [
      [k1, 35 / 384],
      [k3, 500 / 1113],
      [k4, 125 / 192],
      [k5, -2187 / 6784],
      [k6, 11 / 84]
    ]);

    const lowOrderState = linearCombination(state, step, [
      [k1, 5179 / 57600],
      [k3, 7571 / 16695],
      [k4, 393 / 640],
      [k5, -92097 / 339200],
      [k6, 187 / 2100],
      [k7, 1 / 40]
    ]);

    const errorNorm = computeErrorNorm(state, highOrderState, lowOrderState, absTolerance, relTolerance);
    if (errorNorm <= 1) {
      state = highOrderState;
      t += step;
      acceptedSteps += 1;
    } else {
      rejectedSteps += 1;
    }

    const factor =
      errorNorm === 0
        ? MAX_FACTOR
        : Math.max(MIN_FACTOR, Math.min(MAX_FACTOR, SAFETY * Math.pow(errorNorm, -1 / 5)));
    const nextStepMagnitude = Math.min(maxStepMagnitude, Math.max(minStepMagnitude, Math.abs(step) * factor));
    step = direction * nextStepMagnitude;

    if (Math.abs(step) <= minStepMagnitude && errorNorm > 1) {
      throw new Error("Dormand-Prince integration could not meet tolerance with minimum step size");
    }
  }

  return {
    state,
    stats: { acceptedSteps, rejectedSteps, iterations }
  };
}
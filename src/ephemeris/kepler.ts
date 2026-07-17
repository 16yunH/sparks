import type { BodyId } from "../constants/planetaryConstants.js";
import type { KinematicState } from "../types/kinematics.js";

export interface OrbitalElements {
  centralBodyId: BodyId;
  semiMajorAxis: number;
  eccentricity: number;
  inclination: number;
  longitudeOfAscendingNode: number;
  argumentOfPeriapsis: number;
  meanAnomalyAtEpoch: number;
  epochTtSeconds: number;
}

function normalizeAngleRadians(angleRadians: number): number {
  const wrapped = angleRadians % (2 * Math.PI);
  return wrapped >= 0 ? wrapped : wrapped + 2 * Math.PI;
}

export function solveKeplerEquation(
  meanAnomaly: number,
  eccentricity: number,
  tolerance = 1e-12,
  maxIterations = 24
): number {
  let eccentricAnomaly = eccentricity < 0.8 ? meanAnomaly : Math.PI;
  const targetMeanAnomaly = normalizeAngleRadians(meanAnomaly);

  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    const f = eccentricAnomaly - eccentricity * Math.sin(eccentricAnomaly) - targetMeanAnomaly;
    const derivative = 1 - eccentricity * Math.cos(eccentricAnomaly);
    const delta = f / derivative;
    eccentricAnomaly -= delta;

    if (Math.abs(delta) <= tolerance) {
      return eccentricAnomaly;
    }
  }

  return eccentricAnomaly;
}

export function propagateOrbitalState(
  elements: OrbitalElements,
  ttSecondsSinceJ2000: number,
  centralMu: number
): KinematicState {
  const deltaT = ttSecondsSinceJ2000 - elements.epochTtSeconds;
  const meanMotion = Math.sqrt(centralMu / Math.pow(elements.semiMajorAxis, 3));
  const meanAnomaly = normalizeAngleRadians(elements.meanAnomalyAtEpoch + meanMotion * deltaT);

  const eccentricAnomaly = solveKeplerEquation(meanAnomaly, elements.eccentricity);
  const cosE = Math.cos(eccentricAnomaly);
  const sinE = Math.sin(eccentricAnomaly);
  const oneMinusESquared = 1 - elements.eccentricity * elements.eccentricity;

  const radius = elements.semiMajorAxis * (1 - elements.eccentricity * cosE);
  const xPerifocal = elements.semiMajorAxis * (cosE - elements.eccentricity);
  const yPerifocal = elements.semiMajorAxis * Math.sqrt(oneMinusESquared) * sinE;
  const velocityFactor = Math.sqrt(centralMu * elements.semiMajorAxis) / radius;
  const vxPerifocal = -velocityFactor * sinE;
  const vyPerifocal = velocityFactor * Math.sqrt(oneMinusESquared) * cosE;

  const cosO = Math.cos(elements.longitudeOfAscendingNode);
  const sinO = Math.sin(elements.longitudeOfAscendingNode);
  const cosI = Math.cos(elements.inclination);
  const sinI = Math.sin(elements.inclination);
  const cosW = Math.cos(elements.argumentOfPeriapsis);
  const sinW = Math.sin(elements.argumentOfPeriapsis);

  const m11 = cosO * cosW - sinO * sinW * cosI;
  const m12 = -cosO * sinW - sinO * cosW * cosI;
  const m21 = sinO * cosW + cosO * sinW * cosI;
  const m22 = -sinO * sinW + cosO * cosW * cosI;
  const m31 = sinW * sinI;
  const m32 = cosW * sinI;

  return {
    position: {
      x: m11 * xPerifocal + m12 * yPerifocal,
      y: m21 * xPerifocal + m22 * yPerifocal,
      z: m31 * xPerifocal + m32 * yPerifocal
    },
    velocity: {
      x: m11 * vxPerifocal + m12 * vyPerifocal,
      y: m21 * vxPerifocal + m22 * vyPerifocal,
      z: m31 * vxPerifocal + m32 * vyPerifocal
    }
  };
}

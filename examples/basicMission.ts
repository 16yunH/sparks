import {
  CELESTIAL_BODIES,
  DEFAULT_SIMULATION_BODIES,
  TrajectoryPredictor,
  SolarSystemSimulator,
  getBodyStateAtTt,
  magnitude,
  normalize,
  utcDateToTtSecondsSinceJ2000,
  type PropulsionCommand,
  type SimulationState
} from "../src/index.js";

const epochUtc = new Date("2026-04-16T00:00:00Z");
const epochTtSeconds = utcDateToTtSecondsSinceJ2000(epochUtc);
const earthState = getBodyStateAtTt("earth", epochTtSeconds);

const parkingAltitudeMeters = 400_000;
const parkingOrbitRadius = CELESTIAL_BODIES.earth.radius + parkingAltitudeMeters;
const circularSpeed = Math.sqrt(CELESTIAL_BODIES.earth.mu / parkingOrbitRadius);

const initialState: SimulationState = {
  ttSecondsSinceJ2000: epochTtSeconds,
  spacecraft: {
    position: {
      x: earthState.position.x + parkingOrbitRadius,
      y: earthState.position.y,
      z: earthState.position.z
    },
    velocity: {
      x: earthState.velocity.x,
      y: earthState.velocity.y + circularSpeed,
      z: earthState.velocity.z
    },
    mass: 12_000
  }
};

const burnDirection = normalize(earthState.velocity);
const commands: PropulsionCommand[] = [
  {
    startTime: epochTtSeconds + 600,
    endTime: epochTtSeconds + 900,
    mode: "thrust",
    magnitude: 20_000,
    ispSeconds: 320,
    directionInertial: burnDirection
  }
];

const simulator = new SolarSystemSimulator({
  gravitationalBodies: DEFAULT_SIMULATION_BODIES,
  includeJ2: true
});

const predictor = new TrajectoryPredictor(simulator);
const prediction = predictor.predictSync({
  initialState,
  commands,
  horizonSeconds: 2 * 86400,
  sampleIntervalSeconds: 600
});

const finalPoint = prediction.trajectory[prediction.trajectory.length - 1];
const heliocentricDistanceAu = magnitude(finalPoint.spacecraft.position) / 149_597_870_700;

console.log("Sparks basic mission sample");
console.log("Epoch UTC:", epochUtc.toISOString());
console.log("Samples:", prediction.trajectory.length);
console.log("Final mass (kg):", finalPoint.spacecraft.mass.toFixed(2));
console.log("Final heliocentric distance (AU):", heliocentricDistanceAu.toFixed(6));

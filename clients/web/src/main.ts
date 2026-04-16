import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  ASTRONOMICAL_UNIT_METERS,
  CELESTIAL_BODIES
} from "../../../src/constants/planetaryConstants.js";
import { SolarSystemSimulator } from "../../../src/dynamics/simulator.js";
import type {
  PropulsionCommand,
  SimulationState,
  TrajectoryPoint
} from "../../../src/dynamics/types.js";
import { getBodyStateAtTt } from "../../../src/ephemeris/planetEphemeris.js";
import { magnitude, normalize } from "../../../src/math/vector3.js";
import {
  convertBurnPlanToPropulsionCommands,
  planHohmannTransferFromAbsoluteStates,
  planLambertTransferFromAbsoluteStates
} from "../../../src/planner/maneuverPlanner.js";
import { TrajectoryPredictor } from "../../../src/predictor/trajectoryPredictor.js";
import {
  ttSecondsSinceJ2000ToUtcDate,
  utcDateToTtSecondsSinceJ2000
} from "../../../src/time/timeScales.js";

const SCENE_UNITS_PER_AU = 120;

const canvas = document.getElementById("viewport") as HTMLCanvasElement;

const playPauseButton = document.getElementById("playPauseButton") as HTMLButtonElement;
const jumpEpochButton = document.getElementById("jumpEpochButton") as HTMLButtonElement;
const epochInput = document.getElementById("epochInput") as HTMLInputElement;
const warpSelect = document.getElementById("warpSelect") as HTMLSelectElement;
const telemetry = document.getElementById("telemetry") as HTMLDivElement;
const planEarthMarsButton = document.getElementById("planEarthMarsButton") as HTMLButtonElement;
const planLambertButton = document.getElementById("planLambertButton") as HTMLButtonElement;
const clearPlanButton = document.getElementById("clearPlanButton") as HTMLButtonElement;
const planStatus = document.getElementById("planStatus") as HTMLDivElement;
const manualBurnEnabled = document.getElementById("manualBurnEnabled") as HTMLInputElement;
const manualAccel = document.getElementById("manualAccel") as HTMLInputElement;
const manualAngle = document.getElementById("manualAngle") as HTMLInputElement;
const manualAccelValue = document.getElementById("manualAccelValue") as HTMLSpanElement;
const manualAngleValue = document.getElementById("manualAngleValue") as HTMLSpanElement;
const lambertDays = document.getElementById("lambertDays") as HTMLInputElement;
const lambertDaysValue = document.getElementById("lambertDaysValue") as HTMLSpanElement;
const lambertRetrograde = document.getElementById("lambertRetrograde") as HTMLInputElement;
const lambertDirectionValue = document.getElementById("lambertDirectionValue") as HTMLSpanElement;

let running = true;
let warpFactor = Number.parseFloat(warpSelect.value);
let plannedCommands: PropulsionCommand[] = [];
let prediction: TrajectoryPoint[] = [];
let predictionRefreshAt = Number.NEGATIVE_INFINITY;
let bodyOrbitRefreshAt = Number.NEGATIVE_INFINITY;

const simulator = new SolarSystemSimulator({
  gravitationalBodies: ["sun", "earth", "mars"]
});
const predictor = new TrajectoryPredictor(simulator);

function buildInitialState(epochUtc: Date): SimulationState {
  const ttSecondsSinceJ2000 = utcDateToTtSecondsSinceJ2000(epochUtc);
  const earthState = getBodyStateAtTt("earth", ttSecondsSinceJ2000);
  const radius = CELESTIAL_BODIES.earth.radius + 450_000;
  const circularSpeed = Math.sqrt(CELESTIAL_BODIES.earth.mu / radius);

  return {
    ttSecondsSinceJ2000,
    spacecraft: {
      position: {
        x: earthState.position.x + radius,
        y: earthState.position.y,
        z: earthState.position.z
      },
      velocity: {
        x: earthState.velocity.x,
        y: earthState.velocity.y + circularSpeed,
        z: earthState.velocity.z
      },
      mass: 13_000
    }
  };
}

let simState = buildInitialState(new Date("2026-04-16T00:00:00Z"));

function toDatetimeLocalValue(date: Date): string {
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

function toSceneScale(meters: number): number {
  return (meters / ASTRONOMICAL_UNIT_METERS) * SCENE_UNITS_PER_AU;
}

function setMeshFromState(mesh: THREE.Object3D, statePosition: { x: number; y: number; z: number }) {
  mesh.position.set(
    toSceneScale(statePosition.x),
    toSceneScale(statePosition.y),
    toSceneScale(statePosition.z)
  );
}

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(52, 1, 0.1, 5000);
camera.position.set(0, -250, 190);

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(0x000000, 0);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 10;
controls.maxDistance = 1200;

const ambient = new THREE.AmbientLight(0x8ec5ff, 0.42);
scene.add(ambient);

const sunlight = new THREE.PointLight(0xffdf95, 1.8, 0, 2);
sunlight.position.set(0, 0, 0);
scene.add(sunlight);

function createBodyMesh(radius: number, color: number, emissive = 0x000000): THREE.Mesh {
  const geometry = new THREE.SphereGeometry(radius, 24, 16);
  const material = new THREE.MeshStandardMaterial({
    color,
    emissive,
    metalness: 0.08,
    roughness: 0.74
  });
  return new THREE.Mesh(geometry, material);
}

const sunMesh = createBodyMesh(0.85, 0xffd27b, 0xff8c29);
const earthMesh = createBodyMesh(0.17, 0x6ba7ff);
const marsMesh = createBodyMesh(0.14, 0xff8a57);
const spacecraftMesh = createBodyMesh(0.075, 0x57ffd4);

scene.add(sunMesh, earthMesh, marsMesh, spacecraftMesh);

function createOrbitLine(color: number, opacity: number): THREE.Line {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3));
  const material = new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity
  });
  return new THREE.Line(geometry, material);
}

const earthOrbitLine = createOrbitLine(0x7cb4ff, 0.35);
const marsOrbitLine = createOrbitLine(0xff9a6b, 0.35);
const predictionLine = createOrbitLine(0xf6b73c, 0.95);
scene.add(earthOrbitLine, marsOrbitLine, predictionLine);

function buildStarsCloud(): THREE.Points {
  const starsCount = 1800;
  const positions = new Float32Array(starsCount * 3);
  for (let index = 0; index < starsCount; index += 1) {
    const radius = 1000 + Math.random() * 1400;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);

    positions[index * 3 + 0] = radius * Math.sin(phi) * Math.cos(theta);
    positions[index * 3 + 1] = radius * Math.sin(phi) * Math.sin(theta);
    positions[index * 3 + 2] = radius * Math.cos(phi);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color: 0xb8daf8,
    size: 1.25,
    sizeAttenuation: false,
    transparent: true,
    opacity: 0.68
  });

  return new THREE.Points(geometry, material);
}

scene.add(buildStarsCloud());

function updateViewportSize() {
  const width = Math.max(1, canvas.clientWidth);
  const height = Math.max(1, canvas.clientHeight);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}

function updateOrbitLine(line: THREE.Line, bodyId: "earth" | "mars", periodDays: number) {
  const steps = 460;
  const positions = new Float32Array((steps + 1) * 3);
  const anchorT = simState.ttSecondsSinceJ2000;

  for (let step = 0; step <= steps; step += 1) {
    const t = anchorT + (step / steps) * periodDays * 86400;
    const bodyState = getBodyStateAtTt(bodyId, t);

    positions[step * 3 + 0] = toSceneScale(bodyState.position.x);
    positions[step * 3 + 1] = toSceneScale(bodyState.position.y);
    positions[step * 3 + 2] = toSceneScale(bodyState.position.z);
  }

  line.geometry.dispose();
  line.geometry = new THREE.BufferGeometry();
  line.geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
}

function updatePredictionLine() {
  if (prediction.length < 2) {
    predictionLine.visible = false;
    return;
  }

  predictionLine.visible = true;
  const positions = new Float32Array(prediction.length * 3);
  for (let index = 0; index < prediction.length; index += 1) {
    const sample = prediction[index].spacecraft.position;
    positions[index * 3 + 0] = toSceneScale(sample.x);
    positions[index * 3 + 1] = toSceneScale(sample.y);
    positions[index * 3 + 2] = toSceneScale(sample.z);
  }

  predictionLine.geometry.dispose();
  predictionLine.geometry = new THREE.BufferGeometry();
  predictionLine.geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
}

function refreshBodyMeshes() {
  const sunState = getBodyStateAtTt("sun", simState.ttSecondsSinceJ2000);
  const earthState = getBodyStateAtTt("earth", simState.ttSecondsSinceJ2000);
  const marsState = getBodyStateAtTt("mars", simState.ttSecondsSinceJ2000);

  setMeshFromState(sunMesh, sunState.position);
  setMeshFromState(earthMesh, earthState.position);
  setMeshFromState(marsMesh, marsState.position);
  setMeshFromState(spacecraftMesh, simState.spacecraft.position);
}

function rebuildPrediction() {
  const lambertWindowSeconds = Number.parseFloat(lambertDays.value) * 86400;
  const horizonSeconds = Math.max(60 * 86400, lambertWindowSeconds + 20 * 86400);

  const result = predictor.predictSync({
    initialState: simState,
    commands: plannedCommands,
    horizonSeconds,
    sampleIntervalSeconds: 6 * 3600
  });

  prediction = result.trajectory;
  predictionRefreshAt = simState.ttSecondsSinceJ2000 + 6 * 3600;
  updatePredictionLine();
}

function refreshBodyOrbits() {
  updateOrbitLine(earthOrbitLine, "earth", 365.25);
  updateOrbitLine(marsOrbitLine, "mars", 687);
  bodyOrbitRefreshAt = simState.ttSecondsSinceJ2000 + 12 * 3600;
}

function refreshManualReadouts() {
  manualAccelValue.textContent = Number.parseFloat(manualAccel.value).toFixed(2);
  manualAngleValue.textContent = `${Math.round(Number.parseFloat(manualAngle.value))}°`;
}

function refreshLambertReadouts() {
  const transferDays = Math.round(Number.parseFloat(lambertDays.value));
  lambertDaysValue.textContent = `${transferDays} d`;
  lambertDirectionValue.textContent = lambertRetrograde.checked ? "retrograde" : "prograde";
}

function buildManualBurnCommand(stepSeconds: number): PropulsionCommand[] {
  if (!manualBurnEnabled.checked) {
    return [];
  }

  const acceleration = Number.parseFloat(manualAccel.value);
  if (!Number.isFinite(acceleration) || acceleration <= 0) {
    return [];
  }

  const angle = (Number.parseFloat(manualAngle.value) * Math.PI) / 180;
  return [
    {
      startTime: simState.ttSecondsSinceJ2000,
      endTime: simState.ttSecondsSinceJ2000 + stepSeconds,
      mode: "acceleration",
      magnitude: acceleration,
      directionInertial: {
        x: Math.cos(angle),
        y: Math.sin(angle),
        z: 0
      }
    }
  ];
}

function rebuildPredictionSoon() {
  predictionRefreshAt = Number.NEGATIVE_INFINITY;
}

function planEarthMarsTransferHohmann() {
  const departureTime = simState.ttSecondsSinceJ2000 + 120;
  const spacecraftDeparture = simulator.simulateToTime(simState, departureTime, plannedCommands).spacecraft;
  const sunState = getBodyStateAtTt("sun", departureTime);
  const marsState = getBodyStateAtTt("mars", departureTime);

  const plan = planHohmannTransferFromAbsoluteStates(
    {
      centralBodyId: "sun",
      startTime: departureTime,
      centralBodyState: sunState,
      departureAbsoluteState: {
        position: spacecraftDeparture.position,
        velocity: spacecraftDeparture.velocity
      },
      targetAbsoluteState: marsState
    },
    CELESTIAL_BODIES.sun.mu
  );

  const commands = convertBurnPlanToPropulsionCommands(plan, {
    thrustNewtons: 90_000,
    ispSeconds: 350,
    initialMassKilograms: simState.spacecraft.mass,
    maxBurnDurationSeconds: 1800
  });

  plannedCommands = [...plannedCommands, ...commands].sort((a, b) => a.startTime - b.startTime);
  planStatus.textContent = `Hohmann 已加入: total dV ${(plan.totalDeltaV / 1000).toFixed(2)} km/s, transfer ${(plan.transferTimeSeconds / 86400).toFixed(1)} d`;
  rebuildPredictionSoon();
}

function planEarthMarsTransferLambert() {
  const transferDays = Number.parseFloat(lambertDays.value);
  const transferSeconds = transferDays * 86400;
  const departureTime = simState.ttSecondsSinceJ2000 + 120;
  const arrivalTime = departureTime + transferSeconds;

  const spacecraftDeparture = simulator.simulateToTime(simState, departureTime, plannedCommands).spacecraft;
  const sunDeparture = getBodyStateAtTt("sun", departureTime);
  const sunArrival = getBodyStateAtTt("sun", arrivalTime);
  const marsArrival = getBodyStateAtTt("mars", arrivalTime);

  const plan = planLambertTransferFromAbsoluteStates(
    {
      centralBodyId: "sun",
      startTime: departureTime,
      transferTimeSeconds: transferSeconds,
      centralBodyDepartureState: sunDeparture,
      centralBodyArrivalState: sunArrival,
      departureAbsoluteState: {
        position: spacecraftDeparture.position,
        velocity: spacecraftDeparture.velocity
      },
      targetArrivalAbsoluteState: {
        position: marsArrival.position,
        velocity: marsArrival.velocity
      },
      solver: {
        prograde: !lambertRetrograde.checked,
        toleranceSeconds: 1e-4
      }
    },
    CELESTIAL_BODIES.sun.mu
  );

  const commands = convertBurnPlanToPropulsionCommands(plan, {
    thrustNewtons: 90_000,
    ispSeconds: 350,
    initialMassKilograms: simState.spacecraft.mass,
    maxBurnDurationSeconds: 1800
  });

  plannedCommands = [...plannedCommands, ...commands].sort((a, b) => a.startTime - b.startTime);

  planStatus.textContent = `Lambert 已加入: total dV ${(plan.totalDeltaV / 1000).toFixed(2)} km/s, transfer ${(transferSeconds / 86400).toFixed(1)} d, iter ${plan.solverIterations}`;
  rebuildPredictionSoon();
}

function updateTelemetry() {
  const earthState = getBodyStateAtTt("earth", simState.ttSecondsSinceJ2000);
  const marsState = getBodyStateAtTt("mars", simState.ttSecondsSinceJ2000);
  const heliocentricDistanceAu = magnitude(simState.spacecraft.position) / ASTRONOMICAL_UNIT_METERS;
  const speed = magnitude(simState.spacecraft.velocity);

  const toEarthKm =
    magnitude({
      x: simState.spacecraft.position.x - earthState.position.x,
      y: simState.spacecraft.position.y - earthState.position.y,
      z: simState.spacecraft.position.z - earthState.position.z
    }) / 1000;

  const toMarsKm =
    magnitude({
      x: simState.spacecraft.position.x - marsState.position.x,
      y: simState.spacecraft.position.y - marsState.position.y,
      z: simState.spacecraft.position.z - marsState.position.z
    }) / 1000;

  const prograde = normalize(simState.spacecraft.velocity);

  telemetry.innerHTML = [
    `UTC: ${ttSecondsSinceJ2000ToUtcDate(simState.ttSecondsSinceJ2000).toISOString()}`,
    `Warp: ${warpFactor.toFixed(0)}x`,
    `Mass: ${simState.spacecraft.mass.toFixed(1)} kg`,
    `Heliocentric distance: ${heliocentricDistanceAu.toFixed(5)} AU`,
    `Speed: ${speed.toFixed(2)} m/s`,
    `Distance to Earth: ${toEarthKm.toFixed(0)} km`,
    `Distance to Mars: ${toMarsKm.toFixed(0)} km`,
    `Prograde vector: [${prograde.x.toFixed(3)}, ${prograde.y.toFixed(3)}, ${prograde.z.toFixed(3)}]`,
    `Planned burns: ${plannedCommands.length}`
  ]
    .map((line) => `<div>${line}</div>`)
    .join("");
}

let previousFrameTimestamp = performance.now();
function animationFrame(timestamp: number) {
  const deltaRealSeconds = Math.min(0.3, (timestamp - previousFrameTimestamp) / 1000);
  previousFrameTimestamp = timestamp;

  if (running) {
    const simStepSeconds = deltaRealSeconds * warpFactor;
    const manualCommands = buildManualBurnCommand(simStepSeconds);
    const activeCommands = [...plannedCommands, ...manualCommands];
    const nextTime = simState.ttSecondsSinceJ2000 + simStepSeconds;

    simState = simulator.simulateToTime(simState, nextTime, activeCommands);
    plannedCommands = plannedCommands.filter((command) => command.endTime > simState.ttSecondsSinceJ2000 - 1);
  }

  if (simState.ttSecondsSinceJ2000 >= predictionRefreshAt) {
    rebuildPrediction();
  }

  if (simState.ttSecondsSinceJ2000 >= bodyOrbitRefreshAt) {
    refreshBodyOrbits();
  }

  refreshBodyMeshes();
  updateTelemetry();
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(animationFrame);
}

playPauseButton.addEventListener("click", () => {
  running = !running;
  playPauseButton.textContent = running ? "暂停" : "继续";
});

jumpEpochButton.addEventListener("click", () => {
  const selectedValue = epochInput.value;
  if (!selectedValue) {
    return;
  }

  const nextDate = new Date(selectedValue);
  if (Number.isNaN(nextDate.getTime())) {
    return;
  }

  simState = buildInitialState(nextDate);
  plannedCommands = [];
  planStatus.textContent = "已跳转时刻并重置飞行器状态";
  rebuildPredictionSoon();
  bodyOrbitRefreshAt = Number.NEGATIVE_INFINITY;
});

warpSelect.addEventListener("change", () => {
  warpFactor = Number.parseFloat(warpSelect.value);
});

planEarthMarsButton.addEventListener("click", () => {
  planEarthMarsTransferHohmann();
});

planLambertButton.addEventListener("click", () => {
  planEarthMarsTransferLambert();
});

clearPlanButton.addEventListener("click", () => {
  plannedCommands = [];
  planStatus.textContent = "已清空计划机动";
  rebuildPredictionSoon();
});

manualAccel.addEventListener("input", refreshManualReadouts);
manualAngle.addEventListener("input", refreshManualReadouts);
manualBurnEnabled.addEventListener("change", rebuildPredictionSoon);
lambertDays.addEventListener("input", () => {
  refreshLambertReadouts();
  rebuildPredictionSoon();
});
lambertRetrograde.addEventListener("change", refreshLambertReadouts);

window.addEventListener("resize", () => {
  updateViewportSize();
});

epochInput.value = toDatetimeLocalValue(ttSecondsSinceJ2000ToUtcDate(simState.ttSecondsSinceJ2000));
refreshManualReadouts();
refreshLambertReadouts();
updateViewportSize();
refreshBodyOrbits();
rebuildPrediction();
refreshBodyMeshes();
updateTelemetry();
requestAnimationFrame(animationFrame);
import { CELESTIAL_BODIES } from "../../../src/constants/planetaryConstants.js";
import { SolarSystemSimulator } from "../../../src/dynamics/simulator.js";
import type {
  PropulsionCommand,
  SimulationState,
  TrajectoryPoint
} from "../../../src/dynamics/types.js";
import { getBodyStateAtTt } from "../../../src/ephemeris/planetEphemeris.js";
import { magnitude } from "../../../src/math/vector3.js";
import {
  convertBurnPlanToPropulsionCommands,
  planHohmannTransferFromAbsoluteStates
} from "../../../src/planner/maneuverPlanner.js";
import { TrajectoryPredictor } from "../../../src/predictor/trajectoryPredictor.js";
import {
  ttSecondsSinceJ2000ToUtcDate,
  utcDateToTtSecondsSinceJ2000
} from "../../../src/time/timeScales.js";

const ASTRONOMICAL_UNIT_METERS = 149_597_870_700;

const canvas = document.getElementById("viewport") as HTMLCanvasElement;
const ctx = canvas.getContext("2d");
if (!ctx) {
  throw new Error("Unable to initialize 2D drawing context");
}

const playPauseButton = document.getElementById("playPauseButton") as HTMLButtonElement;
const jumpEpochButton = document.getElementById("jumpEpochButton") as HTMLButtonElement;
const epochInput = document.getElementById("epochInput") as HTMLInputElement;
const warpSelect = document.getElementById("warpSelect") as HTMLSelectElement;
const telemetry = document.getElementById("telemetry") as HTMLDivElement;
const planEarthMarsButton = document.getElementById("planEarthMarsButton") as HTMLButtonElement;
const clearPlanButton = document.getElementById("clearPlanButton") as HTMLButtonElement;
const planStatus = document.getElementById("planStatus") as HTMLDivElement;
const manualBurnEnabled = document.getElementById("manualBurnEnabled") as HTMLInputElement;
const manualAccel = document.getElementById("manualAccel") as HTMLInputElement;
const manualAngle = document.getElementById("manualAngle") as HTMLInputElement;
const manualAccelValue = document.getElementById("manualAccelValue") as HTMLSpanElement;
const manualAngleValue = document.getElementById("manualAngleValue") as HTMLSpanElement;

let running = true;
let warpFactor = Number.parseFloat(warpSelect.value);
let plannedCommands: PropulsionCommand[] = [];
let prediction: TrajectoryPoint[] = [];
let predictionRefreshAt = Number.NEGATIVE_INFINITY;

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

function resizeCanvas() {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  canvas.width = Math.max(1, Math.floor(width * ratio));
  canvas.height = Math.max(1, Math.floor(height * ratio));
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
}

function toCanvasPosition(positionMeters: { x: number; y: number }, scalePixelsPerAu: number) {
  const centerX = canvas.clientWidth / 2;
  const centerY = canvas.clientHeight / 2;
  return {
    x: centerX + (positionMeters.x / ASTRONOMICAL_UNIT_METERS) * scalePixelsPerAu,
    y: centerY - (positionMeters.y / ASTRONOMICAL_UNIT_METERS) * scalePixelsPerAu
  };
}

function drawBodyOrbit(sampleBody: "earth" | "mars", color: string, periodDays: number, scalePixelsPerAu: number) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();

  const steps = 240;
  const start = simState.ttSecondsSinceJ2000;
  for (let step = 0; step <= steps; step += 1) {
    const t = start + (step / steps) * periodDays * 86400;
    const state = getBodyStateAtTt(sampleBody, t);
    const point = toCanvasPosition(state.position, scalePixelsPerAu);

    if (step === 0) {
      ctx.moveTo(point.x, point.y);
    } else {
      ctx.lineTo(point.x, point.y);
    }
  }

  ctx.stroke();
}

function rebuildPrediction() {
  const result = predictor.predictSync({
    initialState: simState,
    commands: plannedCommands,
    horizonSeconds: 45 * 86400,
    sampleIntervalSeconds: 3 * 3600
  });

  prediction = result.trajectory;
  predictionRefreshAt = simState.ttSecondsSinceJ2000 + 6 * 3600;
}

function updateTelemetry() {
  const earthState = getBodyStateAtTt("earth", simState.ttSecondsSinceJ2000);
  const marsState = getBodyStateAtTt("mars", simState.ttSecondsSinceJ2000);
  const heliocentricDistanceAu = magnitude(simState.spacecraft.position) / ASTRONOMICAL_UNIT_METERS;
  const speed = magnitude(simState.spacecraft.velocity);
  const earthDistanceKm = magnitude({
    x: simState.spacecraft.position.x - earthState.position.x,
    y: simState.spacecraft.position.y - earthState.position.y,
    z: simState.spacecraft.position.z - earthState.position.z
  }) / 1000;
  const marsDistanceKm = magnitude({
    x: simState.spacecraft.position.x - marsState.position.x,
    y: simState.spacecraft.position.y - marsState.position.y,
    z: simState.spacecraft.position.z - marsState.position.z
  }) / 1000;

  telemetry.innerHTML = [
    `UTC: ${ttSecondsSinceJ2000ToUtcDate(simState.ttSecondsSinceJ2000).toISOString()}`,
    `Warp: ${warpFactor.toFixed(0)}x`,
    `Spacecraft mass: ${simState.spacecraft.mass.toFixed(1)} kg`,
    `Heliocentric distance: ${heliocentricDistanceAu.toFixed(5)} AU`,
    `Speed: ${speed.toFixed(2)} m/s`,
    `Distance to Earth: ${earthDistanceKm.toFixed(0)} km`,
    `Distance to Mars: ${marsDistanceKm.toFixed(0)} km`,
    `Planned burns: ${plannedCommands.length}`
  ]
    .map((line) => `<div>${line}</div>`)
    .join("");
}

function drawScene() {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;

  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, "#03111e");
  gradient.addColorStop(1, "#0b1f30");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  const marsState = getBodyStateAtTt("mars", simState.ttSecondsSinceJ2000);
  const farthestAu = Math.max(
    1.9,
    magnitude(simState.spacecraft.position) / ASTRONOMICAL_UNIT_METERS,
    magnitude(marsState.position) / ASTRONOMICAL_UNIT_METERS
  );
  const scalePixelsPerAu = (Math.min(width, height) * 0.42) / farthestAu;

  drawBodyOrbit("earth", "rgba(95, 170, 255, 0.45)", 365.25, scalePixelsPerAu);
  drawBodyOrbit("mars", "rgba(255, 122, 71, 0.45)", 687, scalePixelsPerAu);

  if (prediction.length > 1) {
    ctx.beginPath();
    ctx.strokeStyle = "rgba(246, 183, 60, 0.8)";
    ctx.lineWidth = 1.8;
    for (let index = 0; index < prediction.length; index += 1) {
      const point = toCanvasPosition(prediction[index].spacecraft.position, scalePixelsPerAu);
      if (index === 0) {
        ctx.moveTo(point.x, point.y);
      } else {
        ctx.lineTo(point.x, point.y);
      }
    }
    ctx.stroke();
  }

  const sun = toCanvasPosition({ x: 0, y: 0 }, scalePixelsPerAu);
  ctx.fillStyle = "#ffd37a";
  ctx.beginPath();
  ctx.arc(sun.x, sun.y, 7, 0, Math.PI * 2);
  ctx.fill();

  const earthPoint = toCanvasPosition(getBodyStateAtTt("earth", simState.ttSecondsSinceJ2000).position, scalePixelsPerAu);
  const marsPoint = toCanvasPosition(marsState.position, scalePixelsPerAu);
  const spacecraftPoint = toCanvasPosition(simState.spacecraft.position, scalePixelsPerAu);

  ctx.fillStyle = "#86bfff";
  ctx.beginPath();
  ctx.arc(earthPoint.x, earthPoint.y, 4.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#ff8f57";
  ctx.beginPath();
  ctx.arc(marsPoint.x, marsPoint.y, 4.8, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#59ffd0";
  ctx.beginPath();
  ctx.arc(spacecraftPoint.x, spacecraftPoint.y, 3.2, 0, Math.PI * 2);
  ctx.fill();
}

function refreshManualReadouts() {
  manualAccelValue.textContent = Number.parseFloat(manualAccel.value).toFixed(2);
  manualAngleValue.textContent = `${Math.round(Number.parseFloat(manualAngle.value))}°`;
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

function planEarthMarsTransfer() {
  const sunState = getBodyStateAtTt("sun", simState.ttSecondsSinceJ2000);
  const marsState = getBodyStateAtTt("mars", simState.ttSecondsSinceJ2000);

  const plan = planHohmannTransferFromAbsoluteStates(
    {
      centralBodyId: "sun",
      startTime: simState.ttSecondsSinceJ2000 + 300,
      centralBodyState: sunState,
      departureAbsoluteState: {
        position: simState.spacecraft.position,
        velocity: simState.spacecraft.velocity
      },
      targetAbsoluteState: marsState
    },
    CELESTIAL_BODIES.sun.mu
  );

  const commands = convertBurnPlanToPropulsionCommands(plan, {
    thrustNewtons: 90_000,
    ispSeconds: 350,
    initialMassKilograms: simState.spacecraft.mass,
    maxBurnDurationSeconds: 1600
  });

  plannedCommands = [...plannedCommands, ...commands].sort((a, b) => a.startTime - b.startTime);
  planStatus.textContent = `已加入地火机动: total dV ${(plan.totalDeltaV / 1000).toFixed(2)} km/s, transfer ${(plan.transferTimeSeconds / 86400).toFixed(1)} d`;
  rebuildPredictionSoon();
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

  drawScene();
  updateTelemetry();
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
});

warpSelect.addEventListener("change", () => {
  warpFactor = Number.parseFloat(warpSelect.value);
});

planEarthMarsButton.addEventListener("click", () => {
  planEarthMarsTransfer();
});

clearPlanButton.addEventListener("click", () => {
  plannedCommands = [];
  planStatus.textContent = "已清空计划机动";
  rebuildPredictionSoon();
});

manualAccel.addEventListener("input", refreshManualReadouts);
manualAngle.addEventListener("input", refreshManualReadouts);
manualBurnEnabled.addEventListener("change", rebuildPredictionSoon);

window.addEventListener("resize", resizeCanvas);

epochInput.value = toDatetimeLocalValue(ttSecondsSinceJ2000ToUtcDate(simState.ttSecondsSinceJ2000));
refreshManualReadouts();
resizeCanvas();
rebuildPrediction();
updateTelemetry();
requestAnimationFrame(animationFrame);
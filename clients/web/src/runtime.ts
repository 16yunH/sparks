import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  ASTRONOMICAL_UNIT_METERS,
  CELESTIAL_BODIES,
  type BodyId
} from "../../../src/constants/planetaryConstants.js";
import { SolarSystemSimulator } from "../../../src/dynamics/simulator.js";
import type {
  PropulsionCommand,
  SimulationState,
  TrajectoryPoint
} from "../../../src/dynamics/types.js";
import { getBodyStateAtTt } from "../../../src/ephemeris/planetEphemeris.js";
import { magnitude, normalize, type Vector3 } from "../../../src/math/vector3.js";
import {
  convertBurnPlanToImpulsiveCommands,
  planHohmannTransferFromAbsoluteStates,
  planLambertTransferFromAbsoluteStates
} from "../../../src/planner/maneuverPlanner.js";
import {
  ttSecondsSinceJ2000ToUtcDate,
  utcDateToTtSecondsSinceJ2000
} from "../../../src/time/timeScales.js";

const SCENE_UNITS_PER_AU = 120;
const MIN_NODE_DELTA_V = 5;
const MAX_NODE_DELTA_V = 25000;
const TIME_DRAG_SECONDS_PER_PIXEL = 240;
const VECTOR_YAW_RADIANS_PER_PIXEL = 0.006;
const VECTOR_Z_PER_PIXEL = 0.003;
const DELTA_V_PER_PIXEL = 12;
const MIN_SPACECRAFT_VISUAL_OFFSET = 1.4;

const PLANET_RENDER_CONFIG: Array<{ id: BodyId; radius: number; color: number }> = [
  { id: "mercury", radius: 0.64, color: 0xc7b08d },
  { id: "venus", radius: 0.78, color: 0xd9b972 },
  { id: "earth", radius: 0.84, color: 0x6ba7ff },
  { id: "mars", radius: 0.72, color: 0xff8a57 },
  { id: "jupiter", radius: 1.36, color: 0xdcb17f },
  { id: "saturn", radius: 1.22, color: 0xd7c99f },
  { id: "uranus", radius: 1.02, color: 0x8ce5f3 },
  { id: "neptune", radius: 1.0, color: 0x6b8dff }
];

interface WorkerPredictRequest {
  type: "predict";
  requestId: number;
  initialState: SimulationState;
  commands: PropulsionCommand[];
  horizonSeconds: number;
  sampleIntervalSeconds: number;
}

interface WorkerPredictResult {
  type: "result";
  requestId: number;
  trajectory: TrajectoryPoint[];
}

interface WorkerPredictError {
  type: "error";
  requestId: number;
  error: string;
}

type WorkerPredictResponse = WorkerPredictResult | WorkerPredictError;

type ManeuverSource = "hohmann" | "lambert";

interface ManeuverNode {
  id: string;
  label: string;
  source: ManeuverSource;
  startTime: number;
  magnitude: number;
  ispSeconds: number;
  directionInertial: Vector3;
  style: {
    anchorColor: number;
    handleColor: number;
  };
}

interface ManeuverNodeVisual {
  nodeId: string;
  anchor: THREE.Mesh;
  vectorHandle: THREE.Mesh;
  vectorLine: THREE.Line;
}

interface DragState {
  pointerId: number;
  nodeId: string;
  mode: "time" | "vector";
  startClientX: number;
  startClientY: number;
  initialStartTime: number;
  initialDirection: Vector3;
  initialMagnitude: number;
}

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

const simulator = new SolarSystemSimulator({
  gravitationalBodies: ["sun", "earth", "mars"]
});

const predictionWorker = new Worker(new URL("./trajectoryPredictor.worker.ts", import.meta.url), {
  type: "module"
});

window.addEventListener("beforeunload", () => {
  predictionWorker.terminate();
});

function clamp(value: number, lower: number, upper: number): number {
  return Math.max(lower, Math.min(upper, value));
}

function cloneVector(vector: Vector3): Vector3 {
  return { x: vector.x, y: vector.y, z: vector.z };
}

function cloneSimulationState(state: SimulationState): SimulationState {
  return {
    ttSecondsSinceJ2000: state.ttSecondsSinceJ2000,
    spacecraft: {
      position: cloneVector(state.spacecraft.position),
      velocity: cloneVector(state.spacecraft.velocity),
      mass: state.spacecraft.mass
    }
  };
}

function cloneCommand(command: PropulsionCommand): PropulsionCommand {
  return {
    startTime: command.startTime,
    endTime: command.endTime,
    mode: command.mode,
    magnitude: command.magnitude,
    ispSeconds: command.ispSeconds,
    directionInertial: cloneVector(command.directionInertial)
  };
}

function normalizeDirection(vector: Vector3): Vector3 {
  const normalized = normalize(vector);
  const vectorMagnitude = magnitude(normalized);
  if (vectorMagnitude === 0) {
    return { x: 1, y: 0, z: 0 };
  }

  return normalized;
}

function rotateVectorAroundZ(vector: Vector3, radians: number): Vector3 {
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  return {
    x: vector.x * cosine - vector.y * sine,
    y: vector.x * sine + vector.y * cosine,
    z: vector.z
  };
}

let running = true;
let warpFactor = Number.parseFloat(warpSelect.value);
let maneuverNodes: ManeuverNode[] = [];
let plannedCommands: PropulsionCommand[] = [];
let prediction: TrajectoryPoint[] = [];
let predictionRefreshAt = Number.NEGATIVE_INFINITY;
let bodyOrbitRefreshAt = Number.NEGATIVE_INFINITY;
let nextNodeId = 1;

let predictionRequestSequence = 0;
let latestAppliedPredictionRequestId = 0;
let predictionInFlight = false;
let queuedPredictionPayload: WorkerPredictRequest | null = null;

let dragState: DragState | null = null;
let lastDragMutationTimestamp = 0;
let maneuverVisualRefreshPending = false;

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

function setMeshFromState(mesh: THREE.Object3D, statePosition: Vector3) {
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

function createBodyMesh(
  radius: number,
  color: number,
  emissive = 0x000000,
  unlit = false
): THREE.Mesh {
  const geometry = new THREE.SphereGeometry(radius, 24, 16);
  const material = unlit
    ? new THREE.MeshBasicMaterial({ color })
    : new THREE.MeshStandardMaterial({
        color,
        emissive,
        metalness: 0.08,
        roughness: 0.74
      });
  return new THREE.Mesh(geometry, material);
}

const sunMesh = createBodyMesh(0.85, 0xffd27b, 0xff8c29);
const spacecraftMesh = createBodyMesh(0.62, 0x57ffd4, 0x57ffd4, true);

const planetMeshes = new Map<BodyId, THREE.Mesh>();
for (const config of PLANET_RENDER_CONFIG) {
  const mesh = createBodyMesh(config.radius, config.color, 0x000000, true);
  planetMeshes.set(config.id, mesh);
  scene.add(mesh);
}

scene.add(sunMesh, spacecraftMesh);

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

const maneuverNodeGroup = new THREE.Group();
scene.add(maneuverNodeGroup);

const maneuverAnchorGeometry = new THREE.SphereGeometry(0.32, 18, 14);
const maneuverHandleGeometry = new THREE.SphereGeometry(0.2, 16, 12);

const maneuverNodeVisuals = new Map<string, ManeuverNodeVisual>();
const maneuverInteractiveObjects: THREE.Object3D[] = [];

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

function toSceneVector(position: Vector3): THREE.Vector3 {
  return new THREE.Vector3(
    toSceneScale(position.x),
    toSceneScale(position.y),
    toSceneScale(position.z)
  );
}

function getVisibleSpacecraftPosition(
  spacecraftPosition: Vector3,
  earthPosition: Vector3
): THREE.Vector3 {
  const spacecraftScene = toSceneVector(spacecraftPosition);
  const earthScene = toSceneVector(earthPosition);

  const delta = spacecraftScene.clone().sub(earthScene);
  if (delta.length() >= MIN_SPACECRAFT_VISUAL_OFFSET) {
    return spacecraftScene;
  }

  const direction = delta.lengthSq() > 1e-12 ? delta.normalize() : new THREE.Vector3(1, 0, 0);
  return earthScene.add(direction.multiplyScalar(MIN_SPACECRAFT_VISUAL_OFFSET));
}

function refreshBodyMeshes() {
  const sunState = getBodyStateAtTt("sun", simState.ttSecondsSinceJ2000);
  const earthState = getBodyStateAtTt("earth", simState.ttSecondsSinceJ2000);

  setMeshFromState(sunMesh, sunState.position);

  for (const [bodyId, mesh] of planetMeshes.entries()) {
    const bodyState = getBodyStateAtTt(bodyId, simState.ttSecondsSinceJ2000);
    setMeshFromState(mesh, bodyState.position);
  }

  const visibleSpacecraftPosition = getVisibleSpacecraftPosition(
    simState.spacecraft.position,
    earthState.position
  );
  spacecraftMesh.position.copy(visibleSpacecraftPosition);
}

function refreshBodyOrbits() {
  updateOrbitLine(earthOrbitLine, "earth", 365.25);
  updateOrbitLine(marsOrbitLine, "mars", 687);
  bodyOrbitRefreshAt = simState.ttSecondsSinceJ2000 + 12 * 3600;
}

function commandFromNode(node: ManeuverNode): PropulsionCommand {
  return {
    startTime: node.startTime,
    endTime: node.startTime,
    mode: "impulse",
    magnitude: node.magnitude,
    ispSeconds: node.ispSeconds,
    directionInertial: normalizeDirection(node.directionInertial)
  };
}

function syncPlannedCommandsFromNodes() {
  plannedCommands = maneuverNodes
    .map((node) => commandFromNode(node))
    .sort((left, right) => left.startTime - right.startTime);
}

function createManeuverNodeFromCommand(
  command: PropulsionCommand,
  label: string,
  source: ManeuverSource,
  style: { anchorColor: number; handleColor: number }
): ManeuverNode {
  return {
    id: `node-${nextNodeId++}`,
    label,
    source,
    startTime: command.startTime,
    magnitude: command.magnitude,
    ispSeconds: command.ispSeconds ?? 320,
    directionInertial: normalizeDirection(command.directionInertial),
    style
  };
}

function appendManeuverNodesFromCommands(commands: PropulsionCommand[], source: ManeuverSource, prefix: string) {
  const style =
    source === "lambert"
      ? { anchorColor: 0xff72cf, handleColor: 0x93f9ff }
      : { anchorColor: 0xf6b73c, handleColor: 0x57ffd4 };

  const nodes = commands.map((command, index) =>
    createManeuverNodeFromCommand(command, `${prefix}-${index + 1}`, source, style)
  );

  maneuverNodes = [...maneuverNodes, ...nodes].sort((left, right) => left.startTime - right.startTime);
  syncPlannedCommandsFromNodes();
  scheduleManeuverVisualRefresh();
  requestPrediction("append-maneuver");
}

function clearManeuverNodeVisuals() {
  for (const visual of maneuverNodeVisuals.values()) {
    maneuverNodeGroup.remove(visual.anchor, visual.vectorHandle, visual.vectorLine);

    visual.anchor.geometry.dispose();
    (visual.anchor.material as THREE.Material).dispose();

    visual.vectorHandle.geometry.dispose();
    (visual.vectorHandle.material as THREE.Material).dispose();

    visual.vectorLine.geometry.dispose();
    (visual.vectorLine.material as THREE.Material).dispose();
  }

  maneuverNodeVisuals.clear();
  maneuverInteractiveObjects.length = 0;
}

function refreshManeuverNodeVisuals() {
  clearManeuverNodeVisuals();

  if (maneuverNodes.length === 0) {
    return;
  }

  const sortedNodes = [...maneuverNodes].sort((left, right) => left.startTime - right.startTime);
  let probeState = cloneSimulationState(simState);

  for (const node of sortedNodes) {
    if (node.startTime <= simState.ttSecondsSinceJ2000 + 1) {
      continue;
    }

    probeState = simulator.simulateToTime(probeState, node.startTime, plannedCommands);
    const spacecraftAtNode = probeState.spacecraft;
    const earthAtNode = getBodyStateAtTt("earth", node.startTime);
    const anchorPosition = getVisibleSpacecraftPosition(
      spacecraftAtNode.position,
      earthAtNode.position
    );

    const anchor = new THREE.Mesh(
      maneuverAnchorGeometry,
      new THREE.MeshStandardMaterial({
        color: node.style.anchorColor,
        emissive: node.style.anchorColor,
        emissiveIntensity: 0.2,
        roughness: 0.45,
        metalness: 0.2
      })
    );
    anchor.position.copy(anchorPosition);
    anchor.userData = {
      nodeId: node.id,
      dragRole: "time"
    };

    const nodeDirection = normalizeDirection(node.directionInertial);
    const handleDistance = clamp(node.magnitude / 3500, 1.1, 4.5);
    const handlePosition = new THREE.Vector3(
      anchorPosition.x + nodeDirection.x * handleDistance,
      anchorPosition.y + nodeDirection.y * handleDistance,
      anchorPosition.z + nodeDirection.z * handleDistance
    );

    const vectorHandle = new THREE.Mesh(
      maneuverHandleGeometry,
      new THREE.MeshStandardMaterial({
        color: node.style.handleColor,
        emissive: node.style.handleColor,
        emissiveIntensity: 0.2,
        roughness: 0.38,
        metalness: 0.25
      })
    );
    vectorHandle.position.copy(handlePosition);
    vectorHandle.userData = {
      nodeId: node.id,
      dragRole: "vector"
    };

    const vectorLineGeometry = new THREE.BufferGeometry().setFromPoints([
      anchorPosition,
      handlePosition
    ]);
    const vectorLine = new THREE.Line(
      vectorLineGeometry,
      new THREE.LineBasicMaterial({
        color: node.style.handleColor,
        transparent: true,
        opacity: 0.84
      })
    );

    maneuverNodeGroup.add(anchor, vectorHandle, vectorLine);
    maneuverInteractiveObjects.push(anchor, vectorHandle);

    maneuverNodeVisuals.set(node.id, {
      nodeId: node.id,
      anchor,
      vectorHandle,
      vectorLine
    });
  }
}

function scheduleManeuverVisualRefresh() {
  if (maneuverVisualRefreshPending) {
    return;
  }

  maneuverVisualRefreshPending = true;
  requestAnimationFrame(() => {
    maneuverVisualRefreshPending = false;
    refreshManeuverNodeVisuals();
  });
}

function buildPredictionRequestPayload(): WorkerPredictRequest {
  const lambertWindowSeconds = Number.parseFloat(lambertDays.value) * 86400;
  const horizonSeconds = Math.max(60 * 86400, lambertWindowSeconds + 20 * 86400);

  return {
    type: "predict",
    requestId: ++predictionRequestSequence,
    initialState: cloneSimulationState(simState),
    commands: plannedCommands.map((command) => cloneCommand(command)),
    horizonSeconds,
    sampleIntervalSeconds: 3600
  };
}

function dispatchPrediction(payload: WorkerPredictRequest) {
  predictionInFlight = true;
  predictionWorker.postMessage(payload);
}

function requestPrediction(_reason: string) {
  const payload = buildPredictionRequestPayload();
  if (predictionInFlight) {
    queuedPredictionPayload = payload;
    return;
  }

  dispatchPrediction(payload);
  predictionRefreshAt = simState.ttSecondsSinceJ2000 + 4 * 3600;
}

predictionWorker.addEventListener("message", (event: MessageEvent<WorkerPredictResponse>) => {
  const message = event.data;
  predictionInFlight = false;

  if (message.type === "result") {
    if (message.requestId >= latestAppliedPredictionRequestId) {
      latestAppliedPredictionRequestId = message.requestId;
      prediction = message.trajectory;
      updatePredictionLine();
      scheduleManeuverVisualRefresh();
    }
  } else {
    planStatus.textContent = `轨迹预测失败: ${message.error}`;
  }

  if (queuedPredictionPayload) {
    const queued = queuedPredictionPayload;
    queuedPredictionPayload = null;
    dispatchPrediction(queued);
    predictionRefreshAt = simState.ttSecondsSinceJ2000 + 4 * 3600;
  }
});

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

function pruneExpiredManeuverNodes() {
  const before = maneuverNodes.length;
  maneuverNodes = maneuverNodes.filter((node) => node.startTime > simState.ttSecondsSinceJ2000 - 1);

  if (before !== maneuverNodes.length) {
    syncPlannedCommandsFromNodes();
    scheduleManeuverVisualRefresh();
    requestPrediction("prune-expired-nodes");
  }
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

  const commands = convertBurnPlanToImpulsiveCommands(plan, {
    ispSeconds: 350
  });

  appendManeuverNodesFromCommands(commands, "hohmann", "H");
  planStatus.textContent = `Hohmann 已加入: dV ${(plan.totalDeltaV / 1000).toFixed(2)} km/s, 脉冲机动节点可拖拽编辑`;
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

  const commands = convertBurnPlanToImpulsiveCommands(plan, {
    ispSeconds: 350
  });

  appendManeuverNodesFromCommands(commands, "lambert", "L");
  planStatus.textContent = `Lambert 已加入: dV ${(plan.totalDeltaV / 1000).toFixed(2)} km/s, 脉冲节点可拖动修正时刻与方向`;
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
    `Maneuver nodes: ${maneuverNodes.length}`,
    `Prediction source: Web Worker`
  ]
    .map((line) => `<div>${line}</div>`)
    .join("");
}

function setPointerFromEvent(pointer: THREE.Vector2, event: PointerEvent): void {
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
}

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

function findNodeById(nodeId: string): ManeuverNode | undefined {
  return maneuverNodes.find((node) => node.id === nodeId);
}

canvas.addEventListener("pointerdown", (event) => {
  setPointerFromEvent(pointer, event);
  raycaster.setFromCamera(pointer, camera);

  const hits = raycaster.intersectObjects(maneuverInteractiveObjects, false);
  const firstHit = hits[0];
  if (!firstHit) {
    return;
  }

  const dragRole = firstHit.object.userData.dragRole as "time" | "vector" | undefined;
  const nodeId = firstHit.object.userData.nodeId as string | undefined;
  if (!dragRole || !nodeId) {
    return;
  }

  const node = findNodeById(nodeId);
  if (!node) {
    return;
  }

  dragState = {
    pointerId: event.pointerId,
    nodeId,
    mode: dragRole,
    startClientX: event.clientX,
    startClientY: event.clientY,
    initialStartTime: node.startTime,
    initialDirection: cloneVector(node.directionInertial),
    initialMagnitude: node.magnitude
  };

  controls.enabled = false;
  canvas.style.cursor = "grabbing";
  canvas.setPointerCapture(event.pointerId);
  planStatus.textContent =
    dragRole === "time"
      ? `编辑 ${node.label}: 左右拖动调整点火时刻`
      : `编辑 ${node.label}: 左右旋转方向，上下调节脉冲 Δv`;
});

canvas.addEventListener("pointermove", (event) => {
  if (!dragState) {
    setPointerFromEvent(pointer, event);
    raycaster.setFromCamera(pointer, camera);
    const hoverHit = raycaster.intersectObjects(maneuverInteractiveObjects, false)[0];
    canvas.style.cursor = hoverHit ? "pointer" : "default";
    return;
  }

  if (event.pointerId !== dragState.pointerId) {
    return;
  }

  const now = performance.now();
  if (now - lastDragMutationTimestamp < 40) {
    return;
  }
  lastDragMutationTimestamp = now;

  const node = findNodeById(dragState.nodeId);
  if (!node) {
    return;
  }

  const deltaX = event.clientX - dragState.startClientX;
  const deltaY = event.clientY - dragState.startClientY;

  if (dragState.mode === "time") {
    node.startTime = Math.max(
      simState.ttSecondsSinceJ2000 + 30,
      dragState.initialStartTime + deltaX * TIME_DRAG_SECONDS_PER_PIXEL
    );

    const utcIso = ttSecondsSinceJ2000ToUtcDate(node.startTime).toISOString();
    planStatus.textContent = `${node.label} 时刻: ${utcIso}`;
  } else {
    const rotated = rotateVectorAroundZ(dragState.initialDirection, deltaX * VECTOR_YAW_RADIANS_PER_PIXEL);
    const adjustedZ = clamp(dragState.initialDirection.z - deltaY * VECTOR_Z_PER_PIXEL, -0.95, 0.95);
    const planarMagnitude = Math.sqrt(Math.max(0, rotated.x * rotated.x + rotated.y * rotated.y));

    const normalizedPlanar = planarMagnitude > 0 ? { x: rotated.x / planarMagnitude, y: rotated.y / planarMagnitude } : { x: 1, y: 0 };
    const xyScale = Math.sqrt(1 - adjustedZ * adjustedZ);

    node.directionInertial = normalizeDirection({
      x: normalizedPlanar.x * xyScale,
      y: normalizedPlanar.y * xyScale,
      z: adjustedZ
    });

    node.magnitude = clamp(
      dragState.initialMagnitude - deltaY * DELTA_V_PER_PIXEL,
      MIN_NODE_DELTA_V,
      MAX_NODE_DELTA_V
    );

    planStatus.textContent = `${node.label} 脉冲 Δv: ${node.magnitude.toFixed(0)} m/s, 方向已更新`;
  }

  syncPlannedCommandsFromNodes();
  scheduleManeuverVisualRefresh();
  requestPrediction("drag-node-edit");
});

function stopDrag(pointerId: number) {
  if (!dragState || dragState.pointerId !== pointerId) {
    return;
  }

  dragState = null;
  controls.enabled = true;
  canvas.style.cursor = "default";
  try {
    canvas.releasePointerCapture(pointerId);
  } catch {
    // ignore capture release errors
  }

  requestPrediction("drag-stop");
  scheduleManeuverVisualRefresh();
}

canvas.addEventListener("pointerup", (event) => {
  stopDrag(event.pointerId);
});

canvas.addEventListener("pointercancel", (event) => {
  stopDrag(event.pointerId);
});

canvas.addEventListener("pointerleave", (event) => {
  stopDrag(event.pointerId);
});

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
    pruneExpiredManeuverNodes();
  }

  if (simState.ttSecondsSinceJ2000 >= predictionRefreshAt) {
    requestPrediction("periodic-refresh");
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
  maneuverNodes = [];
  syncPlannedCommandsFromNodes();
  planStatus.textContent = "已跳转时刻并重置飞行器状态";
  bodyOrbitRefreshAt = Number.NEGATIVE_INFINITY;
  scheduleManeuverVisualRefresh();
  requestPrediction("jump-epoch");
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
  maneuverNodes = [];
  syncPlannedCommandsFromNodes();
  scheduleManeuverVisualRefresh();
  requestPrediction("clear-plan");
  planStatus.textContent = "已清空计划机动";
});

manualAccel.addEventListener("input", refreshManualReadouts);
manualAngle.addEventListener("input", refreshManualReadouts);
manualBurnEnabled.addEventListener("change", () => {
  requestPrediction("toggle-manual-burn");
});
lambertDays.addEventListener("input", () => {
  refreshLambertReadouts();
  requestPrediction("update-lambert-window");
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
scheduleManeuverVisualRefresh();
requestPrediction("initial-load");
refreshBodyMeshes();
updateTelemetry();
requestAnimationFrame(animationFrame);
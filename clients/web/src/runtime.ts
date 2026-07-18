import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { ASTRONOMICAL_UNIT_METERS, CELESTIAL_BODIES, type BodyId } from "../../../src/constants/planetaryConstants.js";
import { SolarSystemSimulator } from "../../../src/dynamics/simulator.js";
import type { PropulsionCommand, SimulationState, TrajectoryPoint } from "../../../src/dynamics/types.js";
import { getBodyStateAtTt } from "../../../src/ephemeris/planetEphemeris.js";
import { distance, magnitude, normalize, scale, subtract, type Vector3 } from "../../../src/math/vector3.js";
import {
  createDefaultMissionDocument,
  encodeMissionDocument,
  parseMissionDocumentJson,
  type MissionDocumentV1,
  type MissionManeuverV1
} from "../../../src/mission/missionDocument.js";
import { MissionSession } from "../../../src/mission/missionSession.js";
import { planHohmannTransferFromAbsoluteStates } from "../../../src/planner/maneuverPlanner.js";
import {
  EARTH_MARS_MISSION_LIMITS,
  planEarthMarsMission,
  type EarthMarsMissionPlan
} from "../../../src/planner/earthMarsMission.js";
import { ttSecondsSinceJ2000ToUtcDate, utcDateToTtSecondsSinceJ2000 } from "../../../src/time/timeScales.js";
import { searchClosestHohmannWindow } from "./hohmannWindow.js";
import {
  createLatestPredictionCoordinator,
  type PredictionRequestInput,
  type PredictionWorkerPort
} from "./latestPredictionCoordinator.js";
import {
  commandsFromManeuverNodes,
  isManeuverAtMissionEpoch,
  normalizeManeuverDirection,
  type ManeuverNode
} from "./maneuverNodes.js";
import type { WorkerPredictResponse, WorkerSeekRequest, WorkerSeekResponse } from "./predictionProtocol.js";
import { resolveTtSecondsFromDatetimeLocalInput, toDatetimeLocalValue } from "./timeInputs.js";
import { sampleTrajectoryAtTime } from "./trajectorySampling.js";

const SCENE_UNITS_PER_AU = 120;
const MIN_NODE_DELTA_V = 5;
const MAX_NODE_DELTA_V = 25000;
const TIME_DRAG_SECONDS_PER_PIXEL = 240;
const VECTOR_YAW_RADIANS_PER_PIXEL = 0.006;
const VECTOR_Z_PER_PIXEL = 0.003;
const DELTA_V_PER_PIXEL = 12;
const MIN_SPACECRAFT_VISUAL_OFFSET = 1.4;
const HOHMANN_WINDOW_SEARCH_DAYS = 900;
const HOHMANN_WINDOW_STEP_SECONDS = 86400;
const HOHMANN_PHASE_TOLERANCE_RADIANS = (2 * Math.PI) / 180;
const DAY_SECONDS = 86_400;
const MIN_TRANSFER_DAYS = EARTH_MARS_MISSION_LIMITS.minTimeOfFlightSeconds / DAY_SECONDS;
const MAX_TRANSFER_DAYS = EARTH_MARS_MISSION_LIMITS.maxTimeOfFlightSeconds / DAY_SECONDS;
const STANDARD_GRAVITY_METERS_PER_SECOND_SQUARED = 9.80665;
const LOCAL_DRAFT_KEY = "sparks.mission-workbench.v0.2.draft.v2";
const MAX_MISSION_FILE_BYTES = 1_000_000;
const MARS_DESIGN_SOI_KILOMETERS = 577_000;
const MAX_TOASTS = 3;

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

interface MissionMetrics {
  totalDeltaVMetersPerSecond: number;
  finalMassKilograms: number;
  c3SquareKilometersPerSquareSecond: number;
  arrivalVInfinityMetersPerSecond: number;
  arrivalCaptureBudgetMetersPerSecond: number;
  arrivalCaptureIspSeconds: number;
  missDistanceKilometers?: number;
}

interface MissionEvent {
  id: string;
  title: string;
  detail: string;
  ttSecondsSinceJ2000: number;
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
const missionNameInput = document.getElementById("missionNameInput") as HTMLInputElement;
const originSelect = document.getElementById("originSelect") as HTMLSelectElement;
const targetSelect = document.getElementById("targetSelect") as HTMLSelectElement;
const departureAltitudeInput = document.getElementById("departureAltitudeInput") as HTMLInputElement;
const arrivalAltitudeInput = document.getElementById("arrivalAltitudeInput") as HTMLInputElement;
const wetMassInput = document.getElementById("wetMassInput") as HTMLInputElement;
const dryMassInput = document.getElementById("dryMassInput") as HTMLInputElement;
const ispInput = document.getElementById("ispInput") as HTMLInputElement;
const transferDaysInput = document.getElementById("transferDaysInput") as HTMLInputElement;
lambertDays.min = String(MIN_TRANSFER_DAYS);
lambertDays.max = String(MAX_TRANSFER_DAYS);
transferDaysInput.min = String(MIN_TRANSFER_DAYS);
transferDaysInput.max = String(MAX_TRANSFER_DAYS);
const newMissionButton = document.getElementById("newMissionButton") as HTMLButtonElement;
const importMissionButton = document.getElementById("importMissionButton") as HTMLButtonElement;
const importMissionInput = document.getElementById("importMissionInput") as HTMLInputElement;
const exportMissionButton = document.getElementById("exportMissionButton") as HTMLButtonElement;
const undoButton = document.getElementById("undoButton") as HTMLButtonElement;
const redoButton = document.getElementById("redoButton") as HTMLButtonElement;
const documentState = document.getElementById("documentState") as HTMLDivElement;
const saveState = document.getElementById("saveState") as HTMLSpanElement;
const sceneLoading = document.getElementById("sceneLoading") as HTMLDivElement;
const metricTotalDeltaV = document.getElementById("metricTotalDeltaV") as HTMLSpanElement;
const metricFinalMass = document.getElementById("metricFinalMass") as HTMLSpanElement;
const metricC3 = document.getElementById("metricC3") as HTMLSpanElement;
const metricArrivalVInfinity = document.getElementById("metricArrivalVInfinity") as HTMLSpanElement;
const metricMissDistance = document.getElementById("metricMissDistance") as HTMLSpanElement;
const metricStatus = document.getElementById("metricStatus") as HTMLSpanElement;
const eventTimeline = document.getElementById("eventTimeline") as HTMLOListElement;
const eventCount = document.getElementById("eventCount") as HTMLSpanElement;
const maneuverNodeList = document.getElementById("maneuverNodeList") as HTMLDivElement;
const addManeuverNodeButton = document.getElementById("addManeuverNodeButton") as HTMLButtonElement;
const maneuverInspector = document.getElementById("maneuverInspector") as HTMLFormElement;
const selectedNodeName = document.getElementById("selectedNodeName") as HTMLSpanElement;
const nodeTimeInput = document.getElementById("nodeTimeInput") as HTMLInputElement;
const nodeDeltaVInput = document.getElementById("nodeDeltaVInput") as HTMLInputElement;
const nodeIspInput = document.getElementById("nodeIspInput") as HTMLInputElement;
const nodeDirectionX = document.getElementById("nodeDirectionX") as HTMLInputElement;
const nodeDirectionY = document.getElementById("nodeDirectionY") as HTMLInputElement;
const nodeDirectionZ = document.getElementById("nodeDirectionZ") as HTMLInputElement;
const deleteManeuverNodeButton = document.getElementById("deleteManeuverNodeButton") as HTMLButtonElement;
const missionTimeline = document.getElementById("missionTimeline") as HTMLInputElement;
const timelineStartLabel = document.getElementById("timelineStartLabel") as HTMLSpanElement;
const timelineCurrentLabel = document.getElementById("timelineCurrentLabel") as HTMLSpanElement;
const timelineEndLabel = document.getElementById("timelineEndLabel") as HTMLSpanElement;
const timelineMarkers = document.getElementById("timelineMarkers") as HTMLDivElement;
const simulationClock = document.getElementById("simulationClock") as HTMLSpanElement;
const toastRegion = document.getElementById("toastRegion") as HTMLDivElement;

let simulator = new SolarSystemSimulator({
  gravitationalBodies: ["sun", "earth", "mars"]
});

const predictionWorker = new Worker(new URL("./trajectoryPredictor.worker.ts", import.meta.url), {
  type: "module"
});
const timelineSeekWorker = new Worker(new URL("./trajectoryPredictor.worker.ts", import.meta.url), {
  type: "module"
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
    ...command,
    directionInertial: cloneVector(command.directionInertial)
  };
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
let plannedTrajectory: EarthMarsMissionPlan["trajectorySamples"] = [];
let latestMissionPlan: EarthMarsMissionPlan | null = null;
let latestMissionMetrics: MissionMetrics | null = null;
let selectedNodeId: string | null = null;
let predictionSourceRequestId = 0;
let latestPredictionRequestId = 0;
let latestTimelineSeekRequestId = 0;
let timelineSeekPredictionContextId = 0;
let bodyOrbitRefreshAt = Number.NEGATIVE_INFINITY;
let nextNodeId = 1;

let dragState: DragState | null = null;
let lastDragMutationTimestamp = 0;
let maneuverVisualRefreshPending = false;

const predictionWorkerPort: PredictionWorkerPort = {
  postMessage(request) {
    predictionWorker.postMessage(request);
  },
  subscribe(handlers) {
    const handleMessage = (event: MessageEvent<WorkerPredictResponse>) => handlers.onMessage(event.data);
    const handleError = () => handlers.onFatalError();
    predictionWorker.addEventListener("message", handleMessage);
    predictionWorker.addEventListener("error", handleError);
    return () => {
      predictionWorker.removeEventListener("message", handleMessage);
      predictionWorker.removeEventListener("error", handleError);
    };
  }
};

const predictionCoordinator = createLatestPredictionCoordinator(predictionWorkerPort, {
  onPending(requestId) {
    latestPredictionRequestId = requestId;
    if (latestMissionMetrics !== null) {
      delete latestMissionMetrics.missDistanceKilometers;
      updateMetricsDashboard();
    }
  },
  onResult(message) {
    prediction = message.trajectory;
    predictionSourceRequestId = message.requestId;
    updatePredictionLine();
    scheduleManeuverVisualRefresh();
    updateLambertPropagationValidation();
    sceneLoading.classList.add("is-hidden");
  },
  onError(message) {
    setPlanStatus(`轨迹预测失败: ${message.error}`, true);
    sceneLoading.classList.add("is-hidden");
  },
  onFatalError() {
    setPlanStatus("轨迹预测 Worker 已停止，请刷新页面重试", true);
    sceneLoading.classList.add("is-hidden");
  }
});

window.addEventListener("beforeunload", () => {
  predictionCoordinator.dispose();
  predictionWorker.terminate();
  timelineSeekWorker.terminate();
});

timelineSeekWorker.addEventListener("message", (event: MessageEvent<WorkerSeekResponse>) => {
  const message = event.data;
  if (
    message.requestId !== latestTimelineSeekRequestId ||
    timelineSeekPredictionContextId !== latestPredictionRequestId
  ) {
    return;
  }
  if (message.type === "seek-error") {
    setPlanStatus(`时间线跳转失败: ${message.error}`, true);
    return;
  }
  simState = cloneSimulationState(message.state);
  bodyOrbitRefreshAt = Number.NEGATIVE_INFINITY;
  updateTimelineReadout();
  scheduleManeuverVisualRefresh();
  setPlanStatus(`已跳转到 ${ttSecondsSinceJ2000ToUtcDate(message.state.ttSecondsSinceJ2000).toISOString()}`);
});

timelineSeekWorker.addEventListener("error", () => {
  setPlanStatus("时间线传播 Worker 已停止，请刷新页面重试", true);
});

function loadInitialMissionDocument(): MissionDocumentV1 {
  const storedDraft = window.localStorage.getItem(LOCAL_DRAFT_KEY);
  if (storedDraft === null) {
    return createDefaultMissionDocument();
  }
  try {
    const document = parseMissionDocumentJson(storedDraft);
    recreatePersistedEarthMarsPlan(document);
    return document;
  } catch (error) {
    console.warn("Ignoring invalid Sparks local draft", error);
    window.localStorage.removeItem(LOCAL_DRAFT_KEY);
    return createDefaultMissionDocument();
  }
}

const missionSession = new MissionSession(loadInitialMissionDocument());

function buildInitialState(
  epochUtc: Date,
  parkingAltitudeMeters = missionSession.document.departure.parkingAltitudeMeters,
  massKilograms = missionSession.document.spacecraft.initialMassKilograms
): SimulationState {
  const ttSecondsSinceJ2000 = utcDateToTtSecondsSinceJ2000(epochUtc);
  const earthState = getBodyStateAtTt("earth", ttSecondsSinceJ2000);
  const radius = CELESTIAL_BODIES.earth.radius + parkingAltitudeMeters;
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
      mass: massKilograms
    }
  };
}

let simState = buildInitialState(ttSecondsSinceJ2000ToUtcDate(missionSession.document.epoch.ttSecondsSinceJ2000));
let missionInitialState = cloneSimulationState(simState);

function readMissionEpochFromUi(): number {
  const currentEpoch = missionSession.document.epoch.ttSecondsSinceJ2000;
  return resolveTtSecondsFromDatetimeLocalInput(epochInput.value, currentEpoch, "出发 Epoch");
}

function readFiniteInput(input: HTMLInputElement, label: string): number {
  const value = Number.parseFloat(input.value);
  if (!Number.isFinite(value)) {
    throw new Error(`${label} 必须是有效数字`);
  }
  return value;
}

function formatCompactNumber(value: number, maximumFractionDigits = 2): string {
  return new Intl.NumberFormat("zh-CN", {
    maximumFractionDigits,
    minimumFractionDigits: 0
  }).format(value);
}

function formatMissionElapsed(seconds: number): string {
  const bounded = Math.max(0, Math.round(seconds));
  const days = Math.floor(bounded / DAY_SECONDS);
  const hours = Math.floor((bounded % DAY_SECONDS) / 3600);
  const minutes = Math.floor((bounded % 3600) / 60);
  const remainingSeconds = bounded % 60;
  return `T+${String(days).padStart(3, "0")}:${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}

function setPlanStatus(message: string, isError = false): void {
  planStatus.textContent = message;
  planStatus.classList.toggle("is-error", isError);
}

function showToast(message: string, isError = false): void {
  const toast = document.createElement("div");
  toast.className = `toast${isError ? " is-error" : ""}`;
  toast.textContent = message;
  toastRegion.append(toast);
  while (toastRegion.childElementCount > MAX_TOASTS) {
    toastRegion.firstElementChild?.remove();
  }
  window.setTimeout(() => toast.remove(), 3_600);
}

function maneuverDocumentToNode(maneuver: MissionManeuverV1): ManeuverNode {
  const deltaVMagnitude = magnitude(maneuver.deltaVInertial);
  return {
    id: maneuver.id,
    label: maneuver.name,
    source: "lambert",
    startTime: maneuver.startTime,
    magnitude: deltaVMagnitude,
    ispSeconds: maneuver.ispSeconds,
    directionInertial: deltaVMagnitude > 0 ? normalizeManeuverDirection(maneuver.deltaVInertial) : { x: 1, y: 0, z: 0 },
    style: { anchorColor: 0xff72cf, handleColor: 0x93f9ff }
  };
}

function maneuverNodeToDocument(node: ManeuverNode): MissionManeuverV1 {
  return {
    id: node.id,
    name: node.label,
    startTime: node.startTime,
    deltaVInertial: scale(normalizeManeuverDirection(node.directionInertial), node.magnitude),
    ispSeconds: node.ispSeconds
  };
}

function deriveNextNodeId(nodes: readonly ManeuverNode[]): number {
  return (
    nodes.reduce((maximum, node) => {
      const match = /^node-(\d+)$/.exec(node.id);
      return match ? Math.max(maximum, Number.parseInt(match[1], 10)) : maximum;
    }, 0) + 1
  );
}

function applyMissionDocumentToUi(documentValue: MissionDocumentV1): void {
  missionNameInput.value = documentValue.name;
  originSelect.value = documentValue.departure.bodyId;
  targetSelect.value = documentValue.arrival.bodyId;
  epochInput.value = toDatetimeLocalValue(ttSecondsSinceJ2000ToUtcDate(documentValue.epoch.ttSecondsSinceJ2000));
  departureAltitudeInput.value = String(documentValue.departure.parkingAltitudeMeters / 1000);
  arrivalAltitudeInput.value = String(documentValue.arrival.captureAltitudeMeters / 1000);
  wetMassInput.value = String(documentValue.spacecraft.initialMassKilograms);
  dryMassInput.value = String(documentValue.spacecraft.dryMassKilograms);
  ispInput.value = String(documentValue.spacecraft.ispSeconds);
  lambertRetrograde.checked = !documentValue.planning.prograde;
  const transferDays = documentValue.propagation.horizonSeconds / DAY_SECONDS;
  lambertDays.value = String(transferDays);
  transferDaysInput.value = String(transferDays);
  maneuverNodes = documentValue.maneuvers
    .map(maneuverDocumentToNode)
    .sort((left, right) => left.startTime - right.startTime);
  nextNodeId = deriveNextNodeId(maneuverNodes);
  if (selectedNodeId !== null && !maneuverNodes.some((node) => node.id === selectedNodeId)) {
    selectedNodeId = null;
  }
  refreshLambertReadouts();
  syncPlannedCommandsFromNodes();
  renderManeuverNodeList();
  renderManeuverInspector();
  renderMissionEvents();
  updateTimelineMarkers();
  updateHistoryButtons();
}

function updateDocumentStateLabel(): void {
  documentState.classList.toggle("is-dirty", missionSession.isDirty);
  documentState.classList.remove("is-error");
  saveState.textContent = missionSession.isDirty ? "有未保存修改" : "已保存本地草稿";
}

function persistMissionDraft(): void {
  try {
    window.localStorage.setItem(LOCAL_DRAFT_KEY, encodeMissionDocument(missionSession.document));
    missionSession.markClean();
    updateDocumentStateLabel();
  } catch (error) {
    documentState.classList.add("is-error");
    saveState.textContent = "本地草稿保存失败";
    console.warn("Failed to persist Sparks mission draft", error);
  }
}

function updateHistoryButtons(): void {
  undoButton.disabled = !missionSession.canUndo;
  redoButton.disabled = !missionSession.canRedo;
  updateDocumentStateLabel();
}

function updateMissionDocumentFromUi(includeManeuvers = true): boolean {
  const epochTtSecondsSinceJ2000 = readMissionEpochFromUi();
  const departureAltitudeKilometers = readFiniteInput(departureAltitudeInput, "地球泊车轨道高度");
  const arrivalAltitudeKilometers = readFiniteInput(arrivalAltitudeInput, "火星目标轨道高度");
  const initialMassKilograms = readFiniteInput(wetMassInput, "湿质量");
  const dryMassKilograms = readFiniteInput(dryMassInput, "干质量");
  const ispSeconds = readFiniteInput(ispInput, "比冲");
  const transferDays = readFiniteInput(transferDaysInput, "飞行时间");

  const changed = missionSession.update((draft) => {
    draft.name = missionNameInput.value.trim() || "Untitled Earth to Mars Mission";
    draft.epoch.ttSecondsSinceJ2000 = epochTtSecondsSinceJ2000;
    draft.departure.bodyId = originSelect.value as BodyId;
    draft.departure.parkingAltitudeMeters = departureAltitudeKilometers * 1000;
    draft.arrival.bodyId = targetSelect.value as BodyId;
    draft.arrival.captureAltitudeMeters = arrivalAltitudeKilometers * 1000;
    draft.spacecraft.initialMassKilograms = initialMassKilograms;
    draft.spacecraft.dryMassKilograms = dryMassKilograms;
    draft.spacecraft.ispSeconds = ispSeconds;
    draft.planning.prograde = !lambertRetrograde.checked;
    draft.propagation.horizonSeconds = transferDays * DAY_SECONDS;
    if (includeManeuvers) {
      draft.maneuvers = maneuverNodes.map(maneuverNodeToDocument);
    }
  });

  if (changed) {
    persistMissionDraft();
    updateHistoryButtons();
  }
  return changed;
}

function recreatePersistedEarthMarsPlan(document: MissionDocumentV1): EarthMarsMissionPlan | null {
  const injection = document.maneuvers.find((maneuver) => maneuver.id === "earth-injection");
  if (injection === undefined) {
    return null;
  }
  if (!isManeuverAtMissionEpoch(injection.startTime, document.epoch.ttSecondsSinceJ2000)) {
    throw new Error("earth-injection must remain at the mission Epoch");
  }
  return planEarthMarsMission({
    departureEpochTtSeconds: document.epoch.ttSecondsSinceJ2000,
    timeOfFlightSeconds: document.propagation.horizonSeconds,
    earthParkingAltitudeMeters: document.departure.parkingAltitudeMeters,
    marsParkingAltitudeMeters: document.arrival.captureAltitudeMeters,
    sampleCount: 161,
    prograde: document.planning.prograde
  });
}

function buildMissionStartState(
  document: MissionDocumentV1,
  plan: EarthMarsMissionPlan | null,
  nodes: readonly ManeuverNode[]
): SimulationState {
  const baseline =
    plan === null
      ? buildInitialState(
          ttSecondsSinceJ2000ToUtcDate(document.epoch.ttSecondsSinceJ2000),
          document.departure.parkingAltitudeMeters,
          document.spacecraft.initialMassKilograms
        )
      : {
          ttSecondsSinceJ2000: document.epoch.ttSecondsSinceJ2000,
          spacecraft: {
            position: { ...plan.departureParkingStateAbsolute.position },
            velocity: { ...plan.departureParkingStateAbsolute.velocity },
            mass: document.spacecraft.initialMassKilograms
          }
        };
  const epochNodes = nodes.filter((node) =>
    isManeuverAtMissionEpoch(node.startTime, document.epoch.ttSecondsSinceJ2000)
  );
  const velocity = epochNodes.reduce((currentVelocity, node) => {
    const deltaV = scale(normalizeManeuverDirection(node.directionInertial), node.magnitude);
    return {
      x: currentVelocity.x + deltaV.x,
      y: currentVelocity.y + deltaV.y,
      z: currentVelocity.z + deltaV.z
    };
  }, baseline.spacecraft.velocity);
  return {
    ttSecondsSinceJ2000: document.epoch.ttSecondsSinceJ2000,
    spacecraft: {
      position: { ...baseline.spacecraft.position },
      velocity,
      mass: calculateFinalMass(document.spacecraft.initialMassKilograms, epochNodes)
    }
  };
}

function restoreSessionDocument(): void {
  const documentValue = missionSession.document;
  simulator = new SolarSystemSimulator({
    gravitationalBodies: documentValue.propagation.gravitationalBodies,
    includeJ2: documentValue.propagation.includeJ2
  });
  applyMissionDocumentToUi(documentValue);
  const restoredPlan = recreatePersistedEarthMarsPlan(documentValue);

  if (restoredPlan !== null) {
    latestMissionPlan = restoredPlan;
    plannedTrajectory = latestMissionPlan.trajectorySamples;
    latestMissionMetrics = {
      totalDeltaVMetersPerSecond:
        maneuverNodes.reduce((sum, node) => sum + node.magnitude, 0) +
        latestMissionPlan.deltaV.marsCaptureMetersPerSecond,
      finalMassKilograms: calculateMassAfterDeltaV(
        calculateFinalMass(documentValue.spacecraft.initialMassKilograms, maneuverNodes),
        latestMissionPlan.deltaV.marsCaptureMetersPerSecond,
        documentValue.spacecraft.ispSeconds
      ),
      c3SquareKilometersPerSquareSecond: latestMissionPlan.departure.c3SquareKilometersPerSquareSecond,
      arrivalVInfinityMetersPerSecond: latestMissionPlan.arrival.hyperbolicExcessSpeedMetersPerSecond,
      arrivalCaptureBudgetMetersPerSecond: latestMissionPlan.deltaV.marsCaptureMetersPerSecond,
      arrivalCaptureIspSeconds: documentValue.spacecraft.ispSeconds
    };
  } else {
    latestMissionPlan = null;
    latestMissionMetrics = null;
    plannedTrajectory = [];
  }
  simState = buildMissionStartState(documentValue, latestMissionPlan, maneuverNodes);
  updatePlannedTrajectoryLine();
  missionInitialState = cloneSimulationState(simState);
  updateMetricsDashboard();
  renderMissionEvents();
  updateTimelineMarkers();
  updateTimelineReadout();
  scheduleManeuverVisualRefresh();
  requestPrediction();
  persistMissionDraft();
}

function toSceneScale(meters: number): number {
  return (meters / ASTRONOMICAL_UNIT_METERS) * SCENE_UNITS_PER_AU;
}

function setMeshFromState(mesh: THREE.Object3D, statePosition: Vector3) {
  mesh.position.set(toSceneScale(statePosition.x), toSceneScale(statePosition.y), toSceneScale(statePosition.z));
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

function createBodyMesh(radius: number, color: number, emissive = 0x000000, unlit = false): THREE.Mesh {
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
const plannedTrajectoryLine = new THREE.Line(
  new THREE.BufferGeometry(),
  new THREE.LineDashedMaterial({
    color: 0x5ce0e6,
    transparent: true,
    opacity: 0.78,
    dashSize: 1.8,
    gapSize: 1.1
  })
);
const predictionLine = createOrbitLine(0xf6b73c, 0.95);
scene.add(earthOrbitLine, marsOrbitLine, plannedTrajectoryLine, predictionLine);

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

function updatePlannedTrajectoryLine(): void {
  if (plannedTrajectory.length < 2) {
    plannedTrajectoryLine.visible = false;
    return;
  }

  const positions = new Float32Array(plannedTrajectory.length * 3);
  for (const [index, sample] of plannedTrajectory.entries()) {
    positions[index * 3 + 0] = toSceneScale(sample.position.x);
    positions[index * 3 + 1] = toSceneScale(sample.position.y);
    positions[index * 3 + 2] = toSceneScale(sample.position.z);
  }
  plannedTrajectoryLine.geometry.dispose();
  plannedTrajectoryLine.geometry = new THREE.BufferGeometry();
  plannedTrajectoryLine.geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  plannedTrajectoryLine.computeLineDistances();
  plannedTrajectoryLine.visible = true;
}

function toSceneVector(position: Vector3): THREE.Vector3 {
  return new THREE.Vector3(toSceneScale(position.x), toSceneScale(position.y), toSceneScale(position.z));
}

function getVisibleSpacecraftPosition(spacecraftPosition: Vector3, earthPosition: Vector3): THREE.Vector3 {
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

  const visibleSpacecraftPosition = getVisibleSpacecraftPosition(simState.spacecraft.position, earthState.position);
  spacecraftMesh.position.copy(visibleSpacecraftPosition);
}

function refreshBodyOrbits() {
  updateOrbitLine(earthOrbitLine, "earth", 365.25);
  updateOrbitLine(marsOrbitLine, "mars", 687);
  bodyOrbitRefreshAt = simState.ttSecondsSinceJ2000 + 12 * 3600;
}

function syncPlannedCommandsFromNodes() {
  // Command/document changes invalidate a pending seek independently of the
  // prediction Worker, which may already be in a failed state.
  latestTimelineSeekRequestId += 1;
  const missionEpoch = missionSession.document.epoch.ttSecondsSinceJ2000;
  plannedCommands = commandsFromManeuverNodes(
    maneuverNodes.filter((node) => !isManeuverAtMissionEpoch(node.startTime, missionEpoch))
  );
}

function calculateMassAfterDeltaV(
  initialMassKilograms: number,
  deltaVMetersPerSecond: number,
  ispSeconds: number
): number {
  return (
    initialMassKilograms * Math.exp(-deltaVMetersPerSecond / (ispSeconds * STANDARD_GRAVITY_METERS_PER_SECOND_SQUARED))
  );
}

function calculateFinalMass(initialMassKilograms: number, nodes: readonly ManeuverNode[]): number {
  return nodes.reduce(
    (massKilograms, node) => calculateMassAfterDeltaV(massKilograms, node.magnitude, node.ispSeconds),
    initialMassKilograms
  );
}

function updateMetricsDashboard(): void {
  if (latestMissionMetrics === null) {
    metricTotalDeltaV.textContent = "—";
    metricFinalMass.textContent = "—";
    metricC3.textContent = "—";
    metricArrivalVInfinity.textContent = "—";
    metricMissDistance.textContent = "—";
    metricStatus.textContent = "DRAFT";
    metricStatus.className = "health-badge";
    return;
  }

  const totalDeltaV =
    maneuverNodes.reduce((sum, node) => sum + node.magnitude, 0) +
    latestMissionMetrics.arrivalCaptureBudgetMetersPerSecond;
  const initialMass = missionSession.document.spacecraft.initialMassKilograms;
  const finalMass = calculateMassAfterDeltaV(
    calculateFinalMass(initialMass, maneuverNodes),
    latestMissionMetrics.arrivalCaptureBudgetMetersPerSecond,
    latestMissionMetrics.arrivalCaptureIspSeconds
  );
  latestMissionMetrics.totalDeltaVMetersPerSecond = totalDeltaV;
  latestMissionMetrics.finalMassKilograms = finalMass;

  metricTotalDeltaV.textContent = formatCompactNumber(totalDeltaV / 1000, 3);
  metricFinalMass.textContent = formatCompactNumber(finalMass, 0);
  metricC3.textContent = formatCompactNumber(latestMissionMetrics.c3SquareKilometersPerSquareSecond, 2);
  metricArrivalVInfinity.textContent = formatCompactNumber(
    latestMissionMetrics.arrivalVInfinityMetersPerSecond / 1000,
    3
  );
  metricMissDistance.textContent =
    latestMissionMetrics.missDistanceKilometers === undefined
      ? "计算中…"
      : formatCompactNumber(latestMissionMetrics.missDistanceKilometers, 0);

  const dryMass = missionSession.document.spacecraft.dryMassKilograms;
  const hasEnoughPropellant = finalMass >= dryMass;
  const reachesMarsSphereOfInfluence =
    latestMissionMetrics.missDistanceKilometers !== undefined &&
    latestMissionMetrics.missDistanceKilometers <= MARS_DESIGN_SOI_KILOMETERS;
  metricStatus.textContent = !hasEnoughPropellant
    ? "MASS FAIL"
    : latestMissionMetrics.missDistanceKilometers === undefined
      ? "VALIDATING"
      : reachesMarsSphereOfInfluence
        ? "SOI REACHED"
        : "NEEDS TCM";
  metricStatus.className = `health-badge ${hasEnoughPropellant && reachesMarsSphereOfInfluence ? "is-valid" : "is-warning"}`;
}

function createEventItem(event: MissionEvent, missionStartTime: number): HTMLLIElement {
  const item = document.createElement("li");
  item.className = "event-item";
  const marker = document.createElement("span");
  marker.className = "event-marker";
  const copy = document.createElement("div");
  copy.className = "event-copy";
  const title = document.createElement("strong");
  title.textContent = event.title;
  const detail = document.createElement("span");
  detail.textContent = event.detail;
  copy.append(title, detail);
  const time = document.createElement("time");
  time.className = "event-time";
  time.dateTime = ttSecondsSinceJ2000ToUtcDate(event.ttSecondsSinceJ2000).toISOString();
  time.textContent = formatMissionElapsed(event.ttSecondsSinceJ2000 - missionStartTime);
  item.append(marker, copy, time);
  return item;
}

function buildMissionEvents(): MissionEvent[] {
  const mission = missionSession.document;
  const missionStartTime = mission.epoch.ttSecondsSinceJ2000;
  const missionEndTime = missionStartTime + mission.propagation.horizonSeconds;
  const events: MissionEvent[] = [
    {
      id: "departure",
      title: latestMissionPlan === null ? "地球泊车轨道" : "地球逃逸注入",
      detail:
        latestMissionPlan === null
          ? `${formatCompactNumber(mission.departure.parkingAltitudeMeters / 1000, 0)} km LEO`
          : `C3 ${formatCompactNumber(latestMissionPlan.departure.c3SquareKilometersPerSquareSecond, 2)} km²/s²`,
      ttSecondsSinceJ2000: missionStartTime
    }
  ];

  const interiorNodes = maneuverNodes.filter(
    (node) => node.startTime > missionStartTime + 1 && node.startTime < missionEndTime - 1
  );
  for (const node of interiorNodes) {
    events.push({
      id: node.id,
      title: node.label,
      detail: `Δv ${formatCompactNumber(node.magnitude, 1)} m/s`,
      ttSecondsSinceJ2000: node.startTime
    });
  }

  events.push({
    id: "arrival",
    title: latestMissionPlan === null ? "火星到达" : "火星捕获预算（不执行）",
    detail:
      latestMissionPlan === null
        ? `${formatCompactNumber(mission.arrival.captureAltitudeMeters / 1000, 0)} km 目标轨道`
        : `预算 Δv ${formatCompactNumber(latestMissionPlan.deltaV.marsCaptureMetersPerSecond / 1000, 3)} km/s · v∞ ${formatCompactNumber(latestMissionPlan.arrival.hyperbolicExcessSpeedMetersPerSecond / 1000, 3)} km/s`,
    ttSecondsSinceJ2000: missionEndTime
  });
  return events.sort((left, right) => left.ttSecondsSinceJ2000 - right.ttSecondsSinceJ2000);
}

function renderMissionEvents(): void {
  const events = buildMissionEvents();
  eventTimeline.replaceChildren(
    ...events.map((event) => createEventItem(event, missionSession.document.epoch.ttSecondsSinceJ2000))
  );
  eventCount.textContent = String(events.length);
}

function renderManeuverNodeList(): void {
  if (maneuverNodes.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "暂无机动节点";
    maneuverNodeList.replaceChildren(empty);
    return;
  }

  const buttons = [...maneuverNodes]
    .sort((left, right) => left.startTime - right.startTime)
    .map((node) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `maneuver-row${selectedNodeId === node.id ? " is-selected" : ""}`;
      button.dataset.nodeId = node.id;
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", String(selectedNodeId === node.id));
      const color = document.createElement("span");
      color.className = "maneuver-color";
      const copy = document.createElement("span");
      copy.className = "maneuver-copy";
      const name = document.createElement("strong");
      name.textContent = node.label;
      const time = document.createElement("span");
      time.textContent = ttSecondsSinceJ2000ToUtcDate(node.startTime).toISOString().slice(0, 16).replace("T", " ");
      copy.append(name, time);
      const deltaV = document.createElement("span");
      deltaV.className = "maneuver-dv";
      deltaV.textContent = `${formatCompactNumber(node.magnitude, 1)} m/s`;
      button.append(color, copy, deltaV);
      button.addEventListener("click", () => {
        selectedNodeId = node.id;
        renderManeuverNodeList();
        renderManeuverInspector();
      });
      return button;
    });
  maneuverNodeList.replaceChildren(...buttons);
}

function renderManeuverInspector(): void {
  const node = selectedNodeId === null ? undefined : findNodeById(selectedNodeId);
  maneuverInspector.hidden = node === undefined;
  if (node === undefined) {
    return;
  }
  selectedNodeName.textContent = node.label;
  nodeTimeInput.value = toDatetimeLocalValue(ttSecondsSinceJ2000ToUtcDate(node.startTime));
  nodeTimeInput.readOnly = node.id === "earth-injection";
  nodeTimeInput.title = node.id === "earth-injection" ? "地球逃逸注入固定在任务 Epoch" : "";
  nodeDeltaVInput.value = node.magnitude.toFixed(3);
  nodeIspInput.value = node.ispSeconds.toFixed(1);
  nodeDirectionX.value = node.directionInertial.x.toFixed(6);
  nodeDirectionY.value = node.directionInertial.y.toFixed(6);
  nodeDirectionZ.value = node.directionInertial.z.toFixed(6);
}

function updateTimelineMarkers(): void {
  const mission = missionSession.document;
  const missionStart = mission.epoch.ttSecondsSinceJ2000;
  const duration = mission.propagation.horizonSeconds;
  const markers = maneuverNodes.map((node) => {
    const marker = document.createElement("span");
    marker.className = "timeline-marker";
    const fraction = clamp((node.startTime - missionStart) / duration, 0, 1);
    marker.style.left = `calc(${fraction * 100}% - 1px)`;
    return marker;
  });
  timelineMarkers.replaceChildren(...markers);
}

function updateTimelineReadout(): void {
  const mission = missionSession.document;
  const missionStart = mission.epoch.ttSecondsSinceJ2000;
  const missionEnd = missionStart + mission.propagation.horizonSeconds;
  const fraction = clamp((simState.ttSecondsSinceJ2000 - missionStart) / mission.propagation.horizonSeconds, 0, 1);
  missionTimeline.value = String(Math.round(fraction * Number(missionTimeline.max)));
  timelineStartLabel.textContent = ttSecondsSinceJ2000ToUtcDate(missionStart).toISOString().slice(0, 10);
  timelineEndLabel.textContent = ttSecondsSinceJ2000ToUtcDate(missionEnd).toISOString().slice(0, 10);
  timelineCurrentLabel.textContent = formatMissionElapsed(simState.ttSecondsSinceJ2000 - missionStart);
  simulationClock.textContent = ttSecondsSinceJ2000ToUtcDate(simState.ttSecondsSinceJ2000)
    .toISOString()
    .replace("T", " ")
    .slice(0, 19);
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

  if (predictionSourceRequestId !== latestPredictionRequestId) {
    return;
  }

  const sortedNodes = [...maneuverNodes].sort((left, right) => left.startTime - right.startTime);

  for (const node of sortedNodes) {
    if (node.startTime <= simState.ttSecondsSinceJ2000 + 1) {
      continue;
    }

    const spacecraftAtNode = sampleTrajectoryAtTime(prediction, node.startTime);
    if (!spacecraftAtNode) {
      continue;
    }
    const earthAtNode = getBodyStateAtTt("earth", node.startTime);
    const anchorPosition = getVisibleSpacecraftPosition(spacecraftAtNode.position, earthAtNode.position);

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

    const nodeDirection = normalizeManeuverDirection(node.directionInertial);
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

    const vectorLineGeometry = new THREE.BufferGeometry().setFromPoints([anchorPosition, handlePosition]);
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

function crossedManeuverVisibilityBoundary(previousTime: number, currentTime: number): boolean {
  const previousCutoff = previousTime + 1;
  const currentCutoff = currentTime + 1;
  return maneuverNodes.some((node) => node.startTime > previousCutoff && node.startTime <= currentCutoff);
}

function updateLambertPropagationValidation() {
  if (latestMissionPlan === null || latestMissionMetrics === null) {
    return;
  }

  const predictedArrival = sampleTrajectoryAtTime(prediction, latestMissionPlan.arrivalEpochTtSeconds);
  if (!predictedArrival) {
    return;
  }

  const marsArrival = getBodyStateAtTt("mars", latestMissionPlan.arrivalEpochTtSeconds);
  const missDistanceKilometers = distance(predictedArrival.position, marsArrival.position) / 1000;
  latestMissionMetrics.missDistanceKilometers = missDistanceKilometers;
  updateMetricsDashboard();
}

function buildPredictionRequestInput(): PredictionRequestInput {
  const propagation = missionSession.document.propagation;

  return {
    initialState: cloneSimulationState(missionInitialState),
    commands: plannedCommands.map((command) => cloneCommand(command)),
    gravitationalBodies: [...propagation.gravitationalBodies],
    includeJ2: propagation.includeJ2,
    horizonSeconds: propagation.horizonSeconds,
    sampleIntervalSeconds: propagation.sampleIntervalSeconds
  };
}

function requestPrediction() {
  try {
    predictionCoordinator.request(buildPredictionRequestInput());
  } catch (error) {
    setPlanStatus(`轨迹预测不可用: ${error instanceof Error ? error.message : String(error)}`, true);
  }
}

function requestTimelineSeek(targetTtSecondsSinceJ2000: number): void {
  const propagation = missionSession.document.propagation;
  const request: WorkerSeekRequest = {
    type: "seek",
    requestId: ++latestTimelineSeekRequestId,
    initialState: cloneSimulationState(missionInitialState),
    commands: plannedCommands.map((command) => cloneCommand(command)),
    gravitationalBodies: [...propagation.gravitationalBodies],
    includeJ2: propagation.includeJ2,
    targetTtSecondsSinceJ2000
  };
  timelineSeekPredictionContextId = latestPredictionRequestId;
  try {
    timelineSeekWorker.postMessage(request);
    setPlanStatus("正在后台传播到所选时间点…");
  } catch (error) {
    setPlanStatus(`时间线跳转失败: ${error instanceof Error ? error.message : String(error)}`, true);
  }
}

function refreshManualReadouts() {
  manualAccelValue.textContent = Number.parseFloat(manualAccel.value).toFixed(2);
  manualAngleValue.textContent = `${Math.round(Number.parseFloat(manualAngle.value))}°`;
}

function refreshLambertReadouts() {
  const transferDays = Math.round(Number.parseFloat(lambertDays.value));
  lambertDaysValue.textContent = `${transferDays} d`;
  lambertDirectionValue.textContent = lambertRetrograde.checked ? "RETROGRADE" : "PROGRADE";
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

function planEarthMarsTransferHohmann() {
  const startTime = simState.ttSecondsSinceJ2000 + 120;
  const plannerOptions = {
    phaseToleranceRadians: HOHMANN_PHASE_TOLERANCE_RADIANS,
    circularityRelativeTolerance: 0.15,
    coplanarityToleranceRadians: (5 * Math.PI) / 180
  };

  const assessAtTime = (departureTime: number) => {
    const sunState = getBodyStateAtTt("sun", departureTime);
    return planHohmannTransferFromAbsoluteStates(
      {
        centralBodyId: "sun",
        startTime: departureTime,
        centralBodyState: sunState,
        departureAbsoluteState: getBodyStateAtTt("earth", departureTime),
        targetAbsoluteState: getBodyStateAtTt("mars", departureTime)
      },
      CELESTIAL_BODIES.sun.mu,
      plannerOptions
    );
  };

  const bestPlan = searchClosestHohmannWindow(
    {
      startTime,
      searchDurationSeconds: HOHMANN_WINDOW_SEARCH_DAYS * HOHMANN_WINDOW_STEP_SECONDS,
      stepSeconds: HOHMANN_WINDOW_STEP_SECONDS
    },
    assessAtTime
  ).assessment;

  const windowUtc = ttSecondsSinceJ2000ToUtcDate(bestPlan.burns[0].ttSecondsSinceJ2000).toISOString();
  const phaseErrorDegrees = (bestPlan.phaseAngleErrorRadians * 180) / Math.PI;
  const alignment = bestPlan.isPhaseAligned ? "窗口已对齐" : "最接近窗口仍超出容差";
  setPlanStatus(
    `Hohmann 理论估算（未加入机动）: ${alignment}, ${windowUtc}, 相位误差 ${phaseErrorDegrees.toFixed(2)}°, dV ${(bestPlan.totalDeltaV / 1000).toFixed(2)} km/s；请使用任务求解器生成可传播节点`
  );
}

function planEarthMarsTransferLambert() {
  const departureEpochTtSeconds = readMissionEpochFromUi();
  const transferDays = readFiniteInput(transferDaysInput, "飞行时间");
  const transferSeconds = transferDays * DAY_SECONDS;
  const earthParkingAltitudeMeters = readFiniteInput(departureAltitudeInput, "地球泊车轨道高度") * 1000;
  const marsParkingAltitudeMeters = readFiniteInput(arrivalAltitudeInput, "火星目标轨道高度") * 1000;
  const initialMassKilograms = readFiniteInput(wetMassInput, "湿质量");
  const ispSeconds = readFiniteInput(ispInput, "比冲");

  setPlanStatus("正在求解 Lambert 转移与行星停车轨道补丁…");
  const plan = planEarthMarsMission({
    departureEpochTtSeconds,
    timeOfFlightSeconds: transferSeconds,
    earthParkingAltitudeMeters,
    marsParkingAltitudeMeters,
    sampleCount: 161,
    prograde: !lambertRetrograde.checked
  });

  const injectionDeltaV = subtract(
    plan.departurePostInjectionStateAbsolute.velocity,
    plan.departureParkingStateAbsolute.velocity
  );
  maneuverNodes = [
    {
      id: "earth-injection",
      label: "TMI · 地球逃逸注入",
      source: "lambert",
      startTime: plan.departureEpochTtSeconds,
      magnitude: plan.deltaV.earthInjectionMetersPerSecond,
      ispSeconds,
      directionInertial: normalizeManeuverDirection(injectionDeltaV),
      style: { anchorColor: 0xffbd52, handleColor: 0x5ce0e6 }
    }
  ];
  nextNodeId = 1;

  updateMissionDocumentFromUi(true);
  latestMissionPlan = plan;
  plannedTrajectory = plan.trajectorySamples;
  updatePlannedTrajectoryLine();

  simState = buildMissionStartState(missionSession.document, plan, maneuverNodes);
  missionInitialState = cloneSimulationState(simState);
  latestMissionMetrics = {
    totalDeltaVMetersPerSecond: plan.deltaV.totalMetersPerSecond,
    finalMassKilograms: calculateMassAfterDeltaV(
      calculateFinalMass(initialMassKilograms, maneuverNodes),
      plan.deltaV.marsCaptureMetersPerSecond,
      ispSeconds
    ),
    c3SquareKilometersPerSquareSecond: plan.departure.c3SquareKilometersPerSquareSecond,
    arrivalVInfinityMetersPerSecond: plan.arrival.hyperbolicExcessSpeedMetersPerSecond,
    arrivalCaptureBudgetMetersPerSecond: plan.deltaV.marsCaptureMetersPerSecond,
    arrivalCaptureIspSeconds: ispSeconds
  };
  selectedNodeId = "earth-injection";
  syncPlannedCommandsFromNodes();
  renderManeuverNodeList();
  renderManeuverInspector();
  renderMissionEvents();
  updateTimelineMarkers();
  updateTimelineReadout();
  updateMetricsDashboard();
  scheduleManeuverVisualRefresh();
  requestPrediction();
  setPlanStatus(
    `方案已生成：注入 ${(plan.deltaV.earthInjectionMetersPerSecond / 1000).toFixed(2)} km/s；捕获预算 ${(plan.deltaV.marsCaptureMetersPerSecond / 1000).toFixed(2)} km/s 不作为传播指令执行。青色为计划轨迹，黄色为 N-body 传播。`
  );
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
  if (node.id === "earth-injection" && dragRole === "time") {
    selectedNodeId = nodeId;
    renderManeuverNodeList();
    renderManeuverInspector();
    setPlanStatus("地球逃逸注入固定在任务 Epoch；修改 Epoch 会使当前方案失效", true);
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
  selectedNodeId = nodeId;
  renderManeuverNodeList();
  renderManeuverInspector();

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
    const mission = missionSession.document;
    node.startTime = Math.max(
      mission.epoch.ttSecondsSinceJ2000,
      Math.min(
        mission.epoch.ttSecondsSinceJ2000 + mission.propagation.horizonSeconds,
        dragState.initialStartTime + deltaX * TIME_DRAG_SECONDS_PER_PIXEL
      )
    );

    const utcIso = ttSecondsSinceJ2000ToUtcDate(node.startTime).toISOString();
    planStatus.textContent = `${node.label} 时刻: ${utcIso}`;
  } else {
    const rotated = rotateVectorAroundZ(dragState.initialDirection, deltaX * VECTOR_YAW_RADIANS_PER_PIXEL);
    const adjustedZ = clamp(dragState.initialDirection.z - deltaY * VECTOR_Z_PER_PIXEL, -0.95, 0.95);
    const planarMagnitude = Math.sqrt(Math.max(0, rotated.x * rotated.x + rotated.y * rotated.y));

    const normalizedPlanar =
      planarMagnitude > 0 ? { x: rotated.x / planarMagnitude, y: rotated.y / planarMagnitude } : { x: 1, y: 0 };
    const xyScale = Math.sqrt(1 - adjustedZ * adjustedZ);

    node.directionInertial = normalizeManeuverDirection({
      x: normalizedPlanar.x * xyScale,
      y: normalizedPlanar.y * xyScale,
      z: adjustedZ
    });

    node.magnitude = clamp(dragState.initialMagnitude - deltaY * DELTA_V_PER_PIXEL, MIN_NODE_DELTA_V, MAX_NODE_DELTA_V);

    planStatus.textContent = `${node.label} 脉冲 Δv: ${node.magnitude.toFixed(0)} m/s, 方向已更新`;
  }

  syncPlannedCommandsFromNodes();
  scheduleManeuverVisualRefresh();
  requestPrediction();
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

  applyNodeMutation("节点拖拽修改已保存");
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
  const deltaRealSeconds = clamp((timestamp - previousFrameTimestamp) / 1000, 0, 0.3);
  previousFrameTimestamp = timestamp;

  if (running) {
    const simStepSeconds = deltaRealSeconds * warpFactor;
    const manualCommands = buildManualBurnCommand(simStepSeconds);
    const activeCommands = [...plannedCommands, ...manualCommands];
    const previousSimulationTime = simState.ttSecondsSinceJ2000;
    const nextTime = simState.ttSecondsSinceJ2000 + simStepSeconds;

    simState = simulator.simulateToTime(simState, nextTime, activeCommands);
    if (crossedManeuverVisibilityBoundary(previousSimulationTime, simState.ttSecondsSinceJ2000)) {
      scheduleManeuverVisualRefresh();
    }
    const missionEnd =
      missionSession.document.epoch.ttSecondsSinceJ2000 + missionSession.document.propagation.horizonSeconds;
    if (simState.ttSecondsSinceJ2000 >= missionEnd) {
      running = false;
      playPauseButton.textContent = "▶";
      playPauseButton.setAttribute("aria-label", "继续仿真");
    }
  }

  if (simState.ttSecondsSinceJ2000 >= bodyOrbitRefreshAt) {
    refreshBodyOrbits();
  }

  refreshBodyMeshes();
  updateTelemetry();
  updateTimelineReadout();
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(animationFrame);
}

playPauseButton.addEventListener("click", () => {
  // A late seek result must not overwrite a simulation that the user has
  // explicitly resumed.
  latestTimelineSeekRequestId += 1;
  running = !running;
  playPauseButton.textContent = running ? "Ⅱ" : "▶";
  playPauseButton.setAttribute("aria-label", running ? "暂停仿真" : "继续仿真");
});

function clearSolvedMissionArtifacts(): void {
  latestMissionPlan = null;
  latestMissionMetrics = null;
  plannedTrajectory = [];
  selectedNodeId = null;
  updatePlannedTrajectoryLine();
  updateMetricsDashboard();
}

function resetSimulationAtMissionStartForNodes(): void {
  const mission = missionSession.document;
  simState = buildMissionStartState(mission, latestMissionPlan, maneuverNodes);
  missionInitialState = cloneSimulationState(simState);
  updateTimelineReadout();
}

function commitParameterChange(invalidateTrajectory: boolean): void {
  const previousNodes = maneuverNodes;
  if (invalidateTrajectory) {
    maneuverNodes = [];
  }
  try {
    updateMissionDocumentFromUi(true);
    if (invalidateTrajectory) {
      clearSolvedMissionArtifacts();
    }
    syncPlannedCommandsFromNodes();
    resetSimulationAtMissionStartForNodes();
    renderManeuverNodeList();
    renderManeuverInspector();
    renderMissionEvents();
    updateTimelineMarkers();
    scheduleManeuverVisualRefresh();
    requestPrediction();
    updateMetricsDashboard();
    setPlanStatus(invalidateTrajectory ? "任务参数已更新，请重新生成任务方案" : "任务文档已更新");
  } catch (error) {
    maneuverNodes = previousNodes;
    applyMissionDocumentToUi(missionSession.document);
    setPlanStatus(error instanceof Error ? error.message : String(error), true);
  }
}

function applyNodeMutation(message: string): void {
  try {
    updateMissionDocumentFromUi(true);
    syncPlannedCommandsFromNodes();
    resetSimulationAtMissionStartForNodes();
    renderManeuverNodeList();
    renderManeuverInspector();
    renderMissionEvents();
    updateTimelineMarkers();
    updateMetricsDashboard();
    scheduleManeuverVisualRefresh();
    requestPrediction();
    setPlanStatus(message);
  } catch (error) {
    applyMissionDocumentToUi(missionSession.document);
    setPlanStatus(error instanceof Error ? error.message : String(error), true);
  }
}

jumpEpochButton.addEventListener("click", () => {
  commitParameterChange(true);
  restoreSessionDocument();
  bodyOrbitRefreshAt = Number.NEGATIVE_INFINITY;
  setPlanStatus("已跳转 Epoch，并将飞行器重置到地球泊车轨道");
});

warpSelect.addEventListener("change", () => {
  warpFactor = Number.parseFloat(warpSelect.value);
});

planEarthMarsButton.addEventListener("click", () => {
  try {
    planEarthMarsTransferHohmann();
  } catch (error) {
    setPlanStatus(`Hohmann 条件评估失败: ${error instanceof Error ? error.message : String(error)}`, true);
  }
});

planLambertButton.addEventListener("click", () => {
  try {
    planEarthMarsTransferLambert();
  } catch (error) {
    applyMissionDocumentToUi(missionSession.document);
    setPlanStatus(`任务规划失败: ${error instanceof Error ? error.message : String(error)}`, true);
  }
});

clearPlanButton.addEventListener("click", () => {
  if (maneuverNodes.length === 0) {
    return;
  }
  maneuverNodes = [];
  clearSolvedMissionArtifacts();
  applyNodeMutation("已清空计划机动；可通过撤销恢复");
});

addManeuverNodeButton.addEventListener("click", () => {
  const mission = missionSession.document;
  const missionStart = mission.epoch.ttSecondsSinceJ2000;
  const missionEnd = missionStart + mission.propagation.horizonSeconds;
  const candidateTime = Math.max(simState.ttSecondsSinceJ2000 + DAY_SECONDS, missionStart + DAY_SECONDS);
  const startTime = clamp(candidateTime, missionStart, missionEnd);
  const id = `node-${nextNodeId}`;
  nextNodeId += 1;
  maneuverNodes.push({
    id,
    label: `TCM-${nextNodeId - 1}`,
    source: "lambert",
    startTime,
    magnitude: 10,
    ispSeconds: mission.spacecraft.ispSeconds,
    directionInertial: normalizeManeuverDirection(simState.spacecraft.velocity),
    style: { anchorColor: 0xff72cf, handleColor: 0x93f9ff }
  });
  maneuverNodes.sort((left, right) => left.startTime - right.startTime);
  selectedNodeId = id;
  applyNodeMutation("已新增 10 m/s 轨道修正节点");
});

maneuverInspector.addEventListener("submit", (event) => {
  event.preventDefault();
  const node = selectedNodeId === null ? undefined : findNodeById(selectedNodeId);
  if (node === undefined) {
    return;
  }

  try {
    const startTime = resolveTtSecondsFromDatetimeLocalInput(nodeTimeInput.value, node.startTime, "节点时刻");
    const mission = missionSession.document;
    const missionEnd = mission.epoch.ttSecondsSinceJ2000 + mission.propagation.horizonSeconds;
    if (startTime < mission.epoch.ttSecondsSinceJ2000 || startTime > missionEnd) {
      throw new Error("节点时刻必须位于任务传播区间内");
    }
    if (node.id === "earth-injection" && !isManeuverAtMissionEpoch(startTime, mission.epoch.ttSecondsSinceJ2000)) {
      throw new Error("地球逃逸注入必须保持在任务 Epoch；请修改 Epoch 后重新生成方案");
    }
    const magnitudeMetersPerSecond = readFiniteInput(nodeDeltaVInput, "节点 Δv");
    const ispSeconds = readFiniteInput(nodeIspInput, "节点比冲");
    if (magnitudeMetersPerSecond < 0 || magnitudeMetersPerSecond > MAX_NODE_DELTA_V) {
      throw new Error(`节点 Δv 必须在 0–${MAX_NODE_DELTA_V} m/s 之间`);
    }
    if (ispSeconds <= 0) {
      throw new Error("节点比冲必须大于 0");
    }
    node.startTime = startTime;
    node.magnitude = magnitudeMetersPerSecond;
    node.ispSeconds = ispSeconds;
    node.directionInertial = normalizeManeuverDirection({
      x: readFiniteInput(nodeDirectionX, "方向 X"),
      y: readFiniteInput(nodeDirectionY, "方向 Y"),
      z: readFiniteInput(nodeDirectionZ, "方向 Z")
    });
    maneuverNodes.sort((left, right) => left.startTime - right.startTime);
    applyNodeMutation(`${node.label} 的数值参数已更新`);
  } catch (error) {
    setPlanStatus(error instanceof Error ? error.message : String(error), true);
  }
});

deleteManeuverNodeButton.addEventListener("click", () => {
  if (selectedNodeId === null) {
    return;
  }
  const deletedNode = findNodeById(selectedNodeId);
  maneuverNodes = maneuverNodes.filter((node) => node.id !== selectedNodeId);
  selectedNodeId = null;
  if (deletedNode?.id === "earth-injection") {
    clearSolvedMissionArtifacts();
  }
  applyNodeMutation(`${deletedNode?.label ?? "机动节点"} 已删除`);
});

newMissionButton.addEventListener("click", () => {
  missionSession.replace(createDefaultMissionDocument());
  lambertRetrograde.checked = false;
  restoreSessionDocument();
  setPlanStatus("已创建新的 Earth → Mars v0.2 任务");
  showToast("新任务已创建，可使用撤销恢复上一份任务");
});

importMissionButton.addEventListener("click", () => importMissionInput.click());
importMissionInput.addEventListener("change", () => {
  const file = importMissionInput.files?.[0];
  importMissionInput.value = "";
  if (file === undefined) {
    return;
  }
  if (file.size > MAX_MISSION_FILE_BYTES) {
    const message = "任务文件不能超过 1 MB";
    setPlanStatus(`导入失败: ${message}`, true);
    showToast(`导入失败: ${message}`, true);
    return;
  }
  void file
    .text()
    .then((contents) => {
      const imported = parseMissionDocumentJson(contents);
      if (imported.departure.bodyId !== "earth" || imported.arrival.bodyId !== "mars") {
        throw new Error("Mission Workbench v0.2 当前仅支持 Earth → Mars 任务文档");
      }
      // Recreate any persisted generated plan before replacing the live
      // session so a planning failure cannot leave a half-applied import.
      recreatePersistedEarthMarsPlan(imported);
      missionSession.replace(imported);
      restoreSessionDocument();
      setPlanStatus(`已导入 ${imported.name}`);
      showToast(`已导入 ${imported.name}`);
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      setPlanStatus(`导入失败: ${message}`, true);
      showToast(`导入失败: ${message}`, true);
    });
});

exportMissionButton.addEventListener("click", () => {
  try {
    updateMissionDocumentFromUi(true);
    const encoded = encodeMissionDocument(missionSession.document);
    const blobUrl = URL.createObjectURL(new Blob([encoded], { type: "application/json" }));
    const link = document.createElement("a");
    const safeName = missionSession.document.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    link.href = blobUrl;
    link.download = `${safeName || "sparks-mission"}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 0);
    showToast("任务 JSON 已导出");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setPlanStatus(`导出失败: ${message}`, true);
    showToast(`导出失败: ${message}`, true);
  }
});

function undoMissionChange(): void {
  if (!missionSession.undo()) {
    return;
  }
  restoreSessionDocument();
  setPlanStatus("已撤销上一步任务修改");
}

function redoMissionChange(): void {
  if (!missionSession.redo()) {
    return;
  }
  restoreSessionDocument();
  setPlanStatus("已重做任务修改");
}

undoButton.addEventListener("click", undoMissionChange);
redoButton.addEventListener("click", redoMissionChange);

window.addEventListener("keydown", (event) => {
  const modifier = event.metaKey || event.ctrlKey;
  if (!modifier || event.key.toLowerCase() !== "z") {
    return;
  }
  const target = event.target;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  ) {
    return;
  }
  event.preventDefault();
  if (event.shiftKey) {
    redoMissionChange();
  } else {
    undoMissionChange();
  }
});

missionTimeline.addEventListener("input", () => {
  const mission = missionSession.document;
  const fraction = Number.parseFloat(missionTimeline.value) / Number.parseFloat(missionTimeline.max);
  timelineCurrentLabel.textContent = formatMissionElapsed(fraction * mission.propagation.horizonSeconds);
});

missionTimeline.addEventListener("change", () => {
  const mission = missionSession.document;
  const fraction = Number.parseFloat(missionTimeline.value) / Number.parseFloat(missionTimeline.max);
  const targetTime = mission.epoch.ttSecondsSinceJ2000 + fraction * mission.propagation.horizonSeconds;
  running = false;
  playPauseButton.textContent = "▶";
  playPauseButton.setAttribute("aria-label", "继续仿真");
  requestTimelineSeek(targetTime);
});

manualAccel.addEventListener("input", refreshManualReadouts);
manualAngle.addEventListener("input", refreshManualReadouts);
manualBurnEnabled.addEventListener("change", () => {
  setPlanStatus(
    manualBurnEnabled.checked
      ? "手动推进已启用：仅影响当前实时沙盒，不进入后台预测、任务文档或时间线"
      : "手动推进已关闭"
  );
});
lambertDays.addEventListener("input", () => {
  transferDaysInput.value = lambertDays.value;
  refreshLambertReadouts();
});
lambertDays.addEventListener("change", () => commitParameterChange(true));
transferDaysInput.addEventListener("input", () => {
  const numericValue = Number.parseFloat(transferDaysInput.value);
  if (Number.isFinite(numericValue)) {
    lambertDays.value = String(clamp(numericValue, Number(lambertDays.min), Number(lambertDays.max)));
    refreshLambertReadouts();
  }
});
transferDaysInput.addEventListener("change", () => commitParameterChange(true));
lambertRetrograde.addEventListener("change", () => {
  refreshLambertReadouts();
  commitParameterChange(true);
});

for (const input of [epochInput, departureAltitudeInput, arrivalAltitudeInput, ispInput]) {
  input.addEventListener("change", () => commitParameterChange(true));
}
for (const input of [missionNameInput, wetMassInput, dryMassInput]) {
  input.addEventListener("change", () => commitParameterChange(false));
}

window.addEventListener("resize", () => {
  updateViewportSize();
});

applyMissionDocumentToUi(missionSession.document);
refreshManualReadouts();
refreshLambertReadouts();
updateViewportSize();
refreshBodyOrbits();
restoreSessionDocument();
refreshBodyMeshes();
updateTelemetry();
updateTimelineReadout();
requestAnimationFrame(animationFrame);

import type { ImpulseCommand, PropulsionCommand } from "../../../src/dynamics/types.js";
import { magnitude, normalize, type Vector3 } from "../../../src/math/vector3.js";

export type ManeuverSource = "lambert";

export interface ManeuverNodeStyle {
  anchorColor: number;
  handleColor: number;
}

export interface ManeuverNode {
  id: string;
  label: string;
  source: ManeuverSource;
  startTime: number;
  magnitude: number;
  ispSeconds: number;
  directionInertial: Vector3;
  style: ManeuverNodeStyle;
}

export interface ManeuverNodeBatchOptions {
  source: ManeuverSource;
  prefix: string;
  firstNodeId: number;
}

export interface ManeuverNodeBatch {
  nodes: ManeuverNode[];
  nextNodeId: number;
}

const DEFAULT_IMPULSE_ISP_SECONDS = 320;
export const MISSION_EPOCH_NODE_TOLERANCE_SECONDS = 1e-6;

const LAMBERT_NODE_STYLE: ManeuverNodeStyle = { anchorColor: 0xff72cf, handleColor: 0x93f9ff };

function assertFinite(name: string, value: number): void {
  if (!Number.isFinite(value)) {
    throw new Error(`${name} must be finite`);
  }
}

export function normalizeManeuverDirection(vector: Vector3): Vector3 {
  assertFinite("directionInertial.x", vector.x);
  assertFinite("directionInertial.y", vector.y);
  assertFinite("directionInertial.z", vector.z);

  if (magnitude(vector) === 0) {
    return { x: 1, y: 0, z: 0 };
  }

  return normalize(vector);
}

/** Returns true when a UI maneuver should be folded into the mission's post-event initial state. */
export function isManeuverAtMissionEpoch(startTime: number, missionEpoch: number): boolean {
  return Math.abs(startTime - missionEpoch) <= MISSION_EPOCH_NODE_TOLERANCE_SECONDS;
}

function assertValidImpulseCommand(command: PropulsionCommand): asserts command is ImpulseCommand {
  if (command.mode !== "impulse") {
    throw new Error("Maneuver nodes can only be created from impulse commands");
  }
  assertFinite("impulse startTime", command.startTime);
  assertFinite("impulse endTime", command.endTime);
  if (command.startTime !== command.endTime) {
    throw new Error("Impulse command startTime and endTime must match");
  }
  assertFinite("impulse magnitude", command.magnitude);
  if (command.magnitude < 0) {
    throw new Error("Impulse magnitude must be non-negative");
  }
  if (command.ispSeconds !== undefined && (!Number.isFinite(command.ispSeconds) || command.ispSeconds <= 0)) {
    throw new Error("Impulse ispSeconds must be finite and positive when provided");
  }
}

function assertValidNode(node: ManeuverNode): void {
  assertFinite("maneuver node startTime", node.startTime);
  assertFinite("maneuver node magnitude", node.magnitude);
  if (node.magnitude < 0) {
    throw new Error("Maneuver node magnitude must be non-negative");
  }
  if (!Number.isFinite(node.ispSeconds) || node.ispSeconds <= 0) {
    throw new Error("Maneuver node ispSeconds must be finite and positive");
  }
}

export function commandFromManeuverNode(node: ManeuverNode): ImpulseCommand {
  assertValidNode(node);
  return {
    startTime: node.startTime,
    endTime: node.startTime,
    mode: "impulse",
    magnitude: node.magnitude,
    ispSeconds: node.ispSeconds,
    directionInertial: normalizeManeuverDirection(node.directionInertial)
  };
}

export function commandsFromManeuverNodes(nodes: readonly ManeuverNode[]): ImpulseCommand[] {
  return nodes.map((node) => commandFromManeuverNode(node)).sort((left, right) => left.startTime - right.startTime);
}

export function createManeuverNodesFromCommands(
  commands: readonly PropulsionCommand[],
  options: ManeuverNodeBatchOptions
): ManeuverNodeBatch {
  if (!Number.isSafeInteger(options.firstNodeId) || options.firstNodeId < 1) {
    throw new Error("firstNodeId must be a positive safe integer");
  }
  if (options.prefix.length === 0) {
    throw new Error("Maneuver node prefix must not be empty");
  }

  const nodes = commands.map((command, index) => {
    assertValidImpulseCommand(command);
    const ispSeconds = command.ispSeconds ?? DEFAULT_IMPULSE_ISP_SECONDS;
    return {
      id: `node-${options.firstNodeId + index}`,
      label: `${options.prefix}-${index + 1}`,
      source: options.source,
      startTime: command.startTime,
      magnitude: command.magnitude,
      ispSeconds,
      directionInertial: normalizeManeuverDirection(command.directionInertial),
      style: { ...LAMBERT_NODE_STYLE }
    };
  });

  return {
    nodes,
    nextNodeId: options.firstNodeId + nodes.length
  };
}

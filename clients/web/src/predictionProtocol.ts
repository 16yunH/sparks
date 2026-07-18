import type { BodyId } from "../../../src/constants/planetaryConstants.js";
import type { PropulsionCommand, SimulationState, TrajectoryPoint } from "../../../src/dynamics/types.js";

export interface WorkerPredictRequest {
  type: "predict";
  requestId: number;
  initialState: SimulationState;
  commands: PropulsionCommand[];
  gravitationalBodies: BodyId[];
  includeJ2: boolean;
  horizonSeconds: number;
  sampleIntervalSeconds: number;
}

export interface WorkerPredictResult {
  type: "result";
  requestId: number;
  trajectory: TrajectoryPoint[];
}

export interface WorkerPredictError {
  type: "error";
  requestId: number;
  error: string;
}

export type WorkerPredictResponse = WorkerPredictResult | WorkerPredictError;

export interface WorkerSeekRequest {
  type: "seek";
  requestId: number;
  initialState: SimulationState;
  commands: PropulsionCommand[];
  gravitationalBodies: BodyId[];
  includeJ2: boolean;
  targetTtSecondsSinceJ2000: number;
}

export interface WorkerSeekResult {
  type: "seek-result";
  requestId: number;
  state: SimulationState;
}

export interface WorkerSeekError {
  type: "seek-error";
  requestId: number;
  error: string;
}

export type WorkerSeekResponse = WorkerSeekResult | WorkerSeekError;
export type TrajectoryWorkerRequest = WorkerPredictRequest | WorkerSeekRequest;
export type TrajectoryWorkerResponse = WorkerPredictResponse | WorkerSeekResponse;

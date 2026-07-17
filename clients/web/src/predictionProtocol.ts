import type { PropulsionCommand, SimulationState, TrajectoryPoint } from "../../../src/dynamics/types.js";

export interface WorkerPredictRequest {
  type: "predict";
  requestId: number;
  initialState: SimulationState;
  commands: PropulsionCommand[];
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

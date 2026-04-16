import { SolarSystemSimulator } from "../dynamics/simulator.js";
import type {
  PropulsionCommand,
  SimulationState,
  TrajectoryPoint
} from "../dynamics/types.js";

export interface PredictionRequest {
  initialState: SimulationState;
  commands: readonly PropulsionCommand[];
  horizonSeconds: number;
  sampleIntervalSeconds: number;
}

export interface PredictionResult {
  startedGeneration: number;
  currentGeneration: number;
  stale: boolean;
  trajectory: TrajectoryPoint[];
}

export class TrajectoryPredictor {
  private generation = 0;

  constructor(private readonly simulator: SolarSystemSimulator) {}

  invalidate(): number {
    this.generation += 1;
    return this.generation;
  }

  predictSync(request: PredictionRequest): PredictionResult {
    const startedGeneration = this.generation;
    const trajectory = this.simulator.simulateTrajectory(
      request.initialState,
      request.horizonSeconds,
      request.sampleIntervalSeconds,
      request.commands
    );

    return {
      startedGeneration,
      currentGeneration: this.generation,
      stale: startedGeneration !== this.generation,
      trajectory
    };
  }

  async predictAsync(request: PredictionRequest): Promise<PredictionResult> {
    const startedGeneration = this.generation;
    await Promise.resolve();

    const trajectory = this.simulator.simulateTrajectory(
      request.initialState,
      request.horizonSeconds,
      request.sampleIntervalSeconds,
      request.commands
    );

    return {
      startedGeneration,
      currentGeneration: this.generation,
      stale: startedGeneration !== this.generation,
      trajectory
    };
  }
}
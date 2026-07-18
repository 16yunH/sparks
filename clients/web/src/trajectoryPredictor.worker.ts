import { SolarSystemSimulator } from "../../../src/dynamics/simulator.js";
import type {
  TrajectoryWorkerRequest,
  TrajectoryWorkerResponse,
  WorkerPredictError,
  WorkerPredictResult,
  WorkerSeekError,
  WorkerSeekResult
} from "./predictionProtocol.js";

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.addEventListener("message", (event: MessageEvent<TrajectoryWorkerRequest>) => {
  const message = event.data;

  try {
    const simulator = new SolarSystemSimulator({
      gravitationalBodies: message.gravitationalBodies,
      includeJ2: message.includeJ2
    });
    if (message.type === "seek") {
      const response: WorkerSeekResult = {
        type: "seek-result",
        requestId: message.requestId,
        state: simulator.simulateToTime(message.initialState, message.targetTtSecondsSinceJ2000, message.commands)
      };
      scope.postMessage(response satisfies TrajectoryWorkerResponse);
      return;
    }
    const trajectory = simulator.simulateTrajectory(
      message.initialState,
      message.horizonSeconds,
      message.sampleIntervalSeconds,
      message.commands
    );

    const response: WorkerPredictResult = {
      type: "result",
      requestId: message.requestId,
      trajectory
    };
    scope.postMessage(response satisfies TrajectoryWorkerResponse);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    const response: WorkerPredictError | WorkerSeekError =
      message.type === "predict"
        ? { type: "error", requestId: message.requestId, error: errorMessage }
        : { type: "seek-error", requestId: message.requestId, error: errorMessage };
    scope.postMessage(response satisfies TrajectoryWorkerResponse);
  }
});

export {};

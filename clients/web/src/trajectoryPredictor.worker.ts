import { SolarSystemSimulator } from "../../../src/dynamics/simulator.js";
import type {
  WorkerPredictError,
  WorkerPredictRequest,
  WorkerPredictResponse,
  WorkerPredictResult
} from "./predictionProtocol.js";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const simulator = new SolarSystemSimulator({
  gravitationalBodies: ["sun", "earth", "mars"]
});

scope.addEventListener("message", (event: MessageEvent<WorkerPredictRequest>) => {
  const message = event.data;
  if (message.type !== "predict") {
    return;
  }

  try {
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
    scope.postMessage(response satisfies WorkerPredictResponse);
  } catch (error) {
    const response: WorkerPredictError = {
      type: "error",
      requestId: message.requestId,
      error: error instanceof Error ? error.message : String(error)
    };
    scope.postMessage(response satisfies WorkerPredictResponse);
  }
});

export {};

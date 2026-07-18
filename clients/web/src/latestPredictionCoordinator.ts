import type {
  WorkerPredictError,
  WorkerPredictRequest,
  WorkerPredictResponse,
  WorkerPredictResult
} from "./predictionProtocol.js";

export type PredictionRequestInput = Omit<WorkerPredictRequest, "type" | "requestId">;

export interface PredictionWorkerPortHandlers {
  onMessage(response: WorkerPredictResponse): void;
  onFatalError(): void;
}

export interface PredictionWorkerPort {
  postMessage(request: WorkerPredictRequest): void;
  subscribe(handlers: PredictionWorkerPortHandlers): () => void;
}

export interface LatestPredictionCallbacks {
  onPending(requestId: number): void;
  onResult(result: WorkerPredictResult): void;
  onError(error: WorkerPredictError): void;
  onFatalError(): void;
}

export interface LatestPredictionCoordinator {
  request(input: PredictionRequestInput): number;
  dispose(): void;
}

/**
 * Serializes Worker requests while retaining only the newest queued input.
 * Responses are delivered only when they still represent the latest request.
 */
export function createLatestPredictionCoordinator(
  worker: PredictionWorkerPort,
  callbacks: LatestPredictionCallbacks
): LatestPredictionCoordinator {
  let latestRequestId = 0;
  let activeRequestId: number | null = null;
  let queuedRequest: WorkerPredictRequest | null = null;
  let disposed = false;
  let failed = false;

  const transitionToFailed = (): void => {
    if (disposed || failed) {
      return;
    }
    failed = true;
    activeRequestId = null;
    queuedRequest = null;
    callbacks.onFatalError();
  };

  const dispatch = (request: WorkerPredictRequest): void => {
    activeRequestId = request.requestId;
    try {
      worker.postMessage(request);
    } catch {
      transitionToFailed();
    }
  };

  const dispatchQueued = (): void => {
    if (queuedRequest === null) {
      return;
    }
    const request = queuedRequest;
    queuedRequest = null;
    dispatch(request);
  };

  const unsubscribe = worker.subscribe({
    onMessage(response) {
      if (disposed || response.requestId !== activeRequestId) {
        return;
      }
      activeRequestId = null;
      if (response.requestId === latestRequestId) {
        if (response.type === "result") {
          callbacks.onResult(response);
        } else {
          callbacks.onError(response);
        }
      }
      dispatchQueued();
    },
    onFatalError() {
      transitionToFailed();
    }
  });

  return {
    request(input) {
      if (disposed || failed) {
        throw new Error("Prediction coordinator is not available");
      }
      const request: WorkerPredictRequest = {
        ...input,
        type: "predict",
        requestId: ++latestRequestId
      };
      callbacks.onPending(request.requestId);
      if (activeRequestId === null) {
        dispatch(request);
      } else {
        queuedRequest = request;
      }
      return request.requestId;
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      activeRequestId = null;
      queuedRequest = null;
      unsubscribe();
    }
  };
}

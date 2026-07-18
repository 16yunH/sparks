import { describe, expect, it } from "vitest";
import {
  createLatestPredictionCoordinator,
  type PredictionRequestInput,
  type PredictionWorkerPort,
  type PredictionWorkerPortHandlers
} from "../clients/web/src/latestPredictionCoordinator.js";
import type { WorkerPredictRequest, WorkerPredictResponse } from "../clients/web/src/predictionProtocol.js";

class FakePredictionWorker implements PredictionWorkerPort {
  readonly sent: WorkerPredictRequest[] = [];
  unsubscribed = false;
  throwOnPost = false;
  private handlers: PredictionWorkerPortHandlers | null = null;

  postMessage(request: WorkerPredictRequest): void {
    if (this.throwOnPost) {
      throw new Error("structured clone failed");
    }
    this.sent.push(request);
  }

  subscribe(handlers: PredictionWorkerPortHandlers): () => void {
    this.handlers = handlers;
    return () => {
      this.unsubscribed = true;
      this.handlers = null;
    };
  }

  respond(response: WorkerPredictResponse): void {
    this.handlers?.onMessage(response);
  }

  fail(): void {
    this.handlers?.onFatalError();
  }
}

function predictionInput(horizonSeconds: number): PredictionRequestInput {
  return {
    initialState: {
      ttSecondsSinceJ2000: 0,
      spacecraft: {
        position: { x: 1, y: 2, z: 3 },
        velocity: { x: 4, y: 5, z: 6 },
        mass: 100
      }
    },
    commands: [],
    gravitationalBodies: ["sun"],
    includeJ2: false,
    horizonSeconds,
    sampleIntervalSeconds: 1
  };
}

function emptyResult(requestId: number): WorkerPredictResponse {
  return { type: "result", requestId, trajectory: [] };
}

describe("latest prediction coordinator", () => {
  it("delivers only C when A, B, and C are requested while A is active", () => {
    const worker = new FakePredictionWorker();
    const pending: number[] = [];
    const delivered: number[] = [];
    const coordinator = createLatestPredictionCoordinator(worker, {
      onPending: (requestId) => pending.push(requestId),
      onResult: (result) => delivered.push(result.requestId),
      onError: () => undefined,
      onFatalError: () => undefined
    });

    coordinator.request(predictionInput(1));
    coordinator.request(predictionInput(2));
    coordinator.request(predictionInput(3));
    expect(worker.sent.map((request) => request.requestId)).toEqual([1]);

    worker.respond(emptyResult(1));
    expect(worker.sent.map((request) => request.requestId)).toEqual([1, 3]);
    expect(delivered).toEqual([]);

    worker.respond(emptyResult(3));
    expect(pending).toEqual([1, 2, 3]);
    expect(delivered).toEqual([3]);
  });

  it("does not surface a stale error over a newer queued request", () => {
    const worker = new FakePredictionWorker();
    const delivered: number[] = [];
    const errors: number[] = [];
    const coordinator = createLatestPredictionCoordinator(worker, {
      onPending: () => undefined,
      onResult: (result) => delivered.push(result.requestId),
      onError: (error) => errors.push(error.requestId),
      onFatalError: () => undefined
    });

    coordinator.request(predictionInput(1));
    coordinator.request(predictionInput(2));
    worker.respond({ type: "error", requestId: 1, error: "stale" });
    worker.respond(emptyResult(2));

    expect(errors).toEqual([]);
    expect(delivered).toEqual([2]);
  });

  it("reports fatal failure once and detaches cleanly on dispose", () => {
    const worker = new FakePredictionWorker();
    let fatalErrors = 0;
    const coordinator = createLatestPredictionCoordinator(worker, {
      onPending: () => undefined,
      onResult: () => undefined,
      onError: () => undefined,
      onFatalError: () => {
        fatalErrors += 1;
      }
    });

    coordinator.request(predictionInput(1));
    worker.fail();
    worker.fail();
    expect(fatalErrors).toBe(1);
    expect(() => coordinator.request(predictionInput(2))).toThrow(/not available/i);

    coordinator.dispose();
    expect(worker.unsubscribed).toBe(true);
    worker.respond(emptyResult(1));
    expect(fatalErrors).toBe(1);
  });

  it("transitions atomically to failed when postMessage throws synchronously", () => {
    const worker = new FakePredictionWorker();
    worker.throwOnPost = true;
    let fatalErrors = 0;
    const coordinator = createLatestPredictionCoordinator(worker, {
      onPending: () => undefined,
      onResult: () => undefined,
      onError: () => undefined,
      onFatalError: () => {
        fatalErrors += 1;
      }
    });

    coordinator.request(predictionInput(1));
    expect(fatalErrors).toBe(1);
    expect(worker.sent).toEqual([]);
    expect(() => coordinator.request(predictionInput(2))).toThrow(/not available/i);
  });
});

import { decodeMissionDocument, encodeMissionDocument, type MissionDocumentV1 } from "./missionDocument.js";

export interface MissionSessionOptions {
  /** Maximum number of documents retained in each direction. Defaults to 100. */
  historyLimit?: number;
}

export type MissionUpdate = (draft: MissionDocumentV1) => void;

const DEFAULT_HISTORY_LIMIT = 100;

function cloneDocument(document: MissionDocumentV1): MissionDocumentV1 {
  return decodeMissionDocument(document);
}

export class MissionSession {
  private currentDocument: MissionDocumentV1;
  private cleanEncoding: string;
  private readonly historyLimit: number;
  private readonly undoStack: MissionDocumentV1[] = [];
  private readonly redoStack: MissionDocumentV1[] = [];

  constructor(initialDocument: unknown, options: MissionSessionOptions = {}) {
    const historyLimit = options.historyLimit ?? DEFAULT_HISTORY_LIMIT;
    if (!Number.isSafeInteger(historyLimit) || historyLimit <= 0) {
      throw new Error("Mission session historyLimit must be a positive safe integer");
    }
    this.historyLimit = historyLimit;
    this.currentDocument = decodeMissionDocument(initialDocument);
    this.cleanEncoding = encodeMissionDocument(this.currentDocument);
  }

  get document(): MissionDocumentV1 {
    return cloneDocument(this.currentDocument);
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get isDirty(): boolean {
    return encodeMissionDocument(this.currentDocument) !== this.cleanEncoding;
  }

  update(update: MissionUpdate): boolean {
    if (typeof update !== "function") {
      throw new Error("Mission session update must be a function");
    }
    const draft = cloneDocument(this.currentDocument);
    update(draft);
    return this.replace(draft);
  }

  replace(document: unknown): boolean {
    const next = decodeMissionDocument(document);
    if (encodeMissionDocument(next) === encodeMissionDocument(this.currentDocument)) {
      return false;
    }
    this.pushWithLimit(this.undoStack, this.currentDocument);
    this.currentDocument = next;
    this.redoStack.length = 0;
    return true;
  }

  undo(): boolean {
    const previous = this.undoStack.pop();
    if (previous === undefined) {
      return false;
    }
    this.pushWithLimit(this.redoStack, this.currentDocument);
    this.currentDocument = previous;
    return true;
  }

  redo(): boolean {
    const next = this.redoStack.pop();
    if (next === undefined) {
      return false;
    }
    this.pushWithLimit(this.undoStack, this.currentDocument);
    this.currentDocument = next;
    return true;
  }

  markClean(): void {
    this.cleanEncoding = encodeMissionDocument(this.currentDocument);
  }

  private pushWithLimit(stack: MissionDocumentV1[], document: MissionDocumentV1): void {
    stack.push(cloneDocument(document));
    if (stack.length > this.historyLimit) {
      stack.shift();
    }
  }
}

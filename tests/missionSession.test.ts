import { describe, expect, it } from "vitest";
import { createDefaultMissionDocument } from "../src/mission/missionDocument.js";
import { MissionSession } from "../src/mission/missionSession.js";

describe("mission session", () => {
  it("updates a mission and restores it with undo and redo", () => {
    const session = new MissionSession(createDefaultMissionDocument());

    expect(session.isDirty).toBe(false);
    expect(session.canUndo).toBe(false);
    expect(session.canRedo).toBe(false);

    expect(
      session.update((draft) => {
        draft.name = "Edited mission";
      })
    ).toBe(true);
    expect(session.document.name).toBe("Edited mission");
    expect(session.isDirty).toBe(true);
    expect(session.canUndo).toBe(true);

    expect(session.undo()).toBe(true);
    expect(session.document.name).toBe("Earth to Mars Mission");
    expect(session.isDirty).toBe(false);
    expect(session.canRedo).toBe(true);

    expect(session.redo()).toBe(true);
    expect(session.document.name).toBe("Edited mission");
    expect(session.isDirty).toBe(true);
  });

  it("caps undo history and clears redo only after a real replacement", () => {
    const session = new MissionSession(createDefaultMissionDocument(), { historyLimit: 2 });
    for (const name of ["First", "Second", "Third"]) {
      session.update((draft) => {
        draft.name = name;
      });
    }

    expect(session.undo()).toBe(true);
    expect(session.document.name).toBe("Second");
    expect(session.undo()).toBe(true);
    expect(session.document.name).toBe("First");
    expect(session.undo()).toBe(false);

    expect(session.update(() => undefined)).toBe(false);
    expect(session.canRedo).toBe(true);
    session.update((draft) => {
      draft.name = "New branch";
    });
    expect(session.canRedo).toBe(false);
  });

  it("tracks an explicit clean point independently of history", () => {
    const session = new MissionSession(createDefaultMissionDocument());
    session.update((draft) => {
      draft.name = "Saved name";
    });
    session.markClean();

    expect(session.isDirty).toBe(false);
    session.update((draft) => {
      draft.spacecraft.initialMassKilograms = 14_000;
    });
    expect(session.isDirty).toBe(true);
    session.undo();
    expect(session.isDirty).toBe(false);
  });

  it("isolates session history from caller-owned objects and failed edits", () => {
    const initial = createDefaultMissionDocument();
    const session = new MissionSession(initial);
    initial.name = "Mutated outside";
    const exposed = session.document;
    exposed.name = "Also outside";

    expect(session.document.name).toBe("Earth to Mars Mission");
    expect(() =>
      session.update((draft) => {
        draft.spacecraft.initialMassKilograms = -1;
      })
    ).toThrow(/initialMassKilograms.*greater than zero/i);
    expect(session.document.spacecraft.initialMassKilograms).toBe(13_000);
    expect(session.canUndo).toBe(false);
  });

  it("rejects invalid history limits and exposes empty-history operations as no-ops", () => {
    expect(() => new MissionSession(createDefaultMissionDocument(), { historyLimit: 0 })).toThrow(
      /historyLimit.*positive safe integer/i
    );

    const session = new MissionSession(createDefaultMissionDocument());
    expect(session.undo()).toBe(false);
    expect(session.redo()).toBe(false);
    expect(session.replace(createDefaultMissionDocument())).toBe(false);
  });
});

/**
 * Regression tests for the autosave race (product review bug 3.3).
 *
 * The old editor set the phase straight to "saved" when its request
 * resolved, so a document change landing during the flight was silently
 * marked saved and never sent until the next edit. The machine below
 * tracks dirtyDuringFlight and re-enters "dirty" on settle — the editor's
 * debounce effect then schedules the follow-up save.
 */
import { describe, expect, it } from "vitest";
import { initialAutosaveState, transitionAutosave, type AutosaveState } from "@/lib/autosave";

/** Folds events through the machine, returning the final state. */
function run(events: Parameters<typeof transitionAutosave>[1][]): AutosaveState {
  return events.reduce(transitionAutosave, initialAutosaveState);
}

describe("autosave state machine", () => {
  it("a change during flight re-queues the save on success", () => {
    const final = run([
      { type: "change" },
      { type: "save-start" },
      { type: "change" }, // user typed while the request was in flight
      { type: "save-success", at: 1000 },
    ]);
    expect(final.phase).toBe("dirty");
    expect(final.dirtyDuringFlight).toBe(false);
    expect(final.lastSavedAt).toBe(1000);
  });

  it("a change during flight re-queues the save on failure", () => {
    const final = run([
      { type: "change" },
      { type: "save-start" },
      { type: "change" },
      { type: "save-failed" },
    ]);
    // Newer edits were never sent — retry, not a dead "error" state.
    expect(final.phase).toBe("dirty");
  });

  it("a clean save reports saved and records the time", () => {
    const final = run([{ type: "change" }, { type: "save-start" }, { type: "save-success", at: 2000 }]);
    expect(final.phase).toBe("saved");
    expect(final.lastSavedAt).toBe(2000);
  });

  it("a failure without in-flight changes reports error", () => {
    const final = run([{ type: "change" }, { type: "save-start" }, { type: "save-failed" }]);
    expect(final.phase).toBe("error");
    expect(final.lastSavedAt).toBeNull();
  });

  it("changes outside a flight go straight to dirty", () => {
    expect(run([{ type: "change" }]).phase).toBe("dirty");
  });

  it("reset keeps the last-saved time (plan-limit wall)", () => {
    const final = run([
      { type: "change" },
      { type: "save-start" },
      { type: "save-success", at: 3000 },
      { type: "change" },
      { type: "save-start" },
      { type: "reset" },
    ]);
    expect(final.phase).toBe("idle");
    expect(final.lastSavedAt).toBe(3000);
  });

  it("several changes during one flight collapse into a single re-save", () => {
    const final = run([
      { type: "change" },
      { type: "save-start" },
      { type: "change" },
      { type: "change" },
      { type: "change" },
      { type: "save-success", at: 4000 },
    ]);
    expect(final.phase).toBe("dirty");
    expect(final.lastSavedAt).toBe(4000);
  });
});

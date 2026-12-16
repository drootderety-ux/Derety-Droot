/**
 * Autosave state machine (FR-13, bug 3.3). Pure and framework-free so the
 * dirty-during-flight race is unit-testable: a document change that lands
 * while a save request is in flight must re-queue the save when the request
 * settles — the editor must never report "saved" while newer edits exist
 * only in memory.
 *
 * The editor dispatches these events; the phase drives the debounce effect
 * (only "dirty" schedules a save) and the status indicator.
 */

export type AutosavePhase = "idle" | "dirty" | "saving" | "saved" | "error";

export type AutosaveEvent =
  | { type: "change" }
  | { type: "save-start" }
  | { type: "save-success"; at: number }
  | { type: "save-failed" }
  /** Back to idle without an error (e.g. the plan-limit wall took over). */
  | { type: "reset" };

export interface AutosaveState {
  phase: AutosavePhase;
  /** A change landed while a save was in flight; re-save on settle. */
  dirtyDuringFlight: boolean;
  /** Timestamp of the last successful server save. */
  lastSavedAt: number | null;
}

export const initialAutosaveState: AutosaveState = {
  phase: "idle",
  dirtyDuringFlight: false,
  lastSavedAt: null,
};

export function transitionAutosave(state: AutosaveState, event: AutosaveEvent): AutosaveState {
  switch (event.type) {
    case "change":
      if (state.phase === "saving") {
        return { ...state, dirtyDuringFlight: true };
      }
      return { ...state, phase: "dirty", dirtyDuringFlight: false };
    case "save-start":
      return { ...state, phase: "saving", dirtyDuringFlight: false };
    case "save-success": {
      // A save did reach the server, so lastSavedAt moves even when another
      // pass is already needed; the phase re-queues that pass.
      return {
        phase: state.dirtyDuringFlight ? "dirty" : "saved",
        dirtyDuringFlight: false,
        lastSavedAt: event.at,
      };
    }
    case "save-failed": {
      if (state.dirtyDuringFlight) {
        // Newer edits exist that were never sent — go back to "dirty" so the
        // debounce schedules another attempt instead of stalling on "error".
        return { ...state, phase: "dirty", dirtyDuringFlight: false };
      }
      return { ...state, phase: "error", dirtyDuringFlight: false };
    }
    case "reset":
      return { ...initialAutosaveState, lastSavedAt: state.lastSavedAt };
  }
}

/**
 * Tests for the local draft backup (bug 3.3): the editor mirrors unsaved
 * documents into localStorage and restores them after a failed save or a
 * dead tab. A corrupt payload must read as absent, never crash the editor.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();

// The module touches window.localStorage; provide a minimal stub.
vi.stubGlobal("window", {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  },
});

const { saveDraftLocally, loadLocalDraft, clearLocalDraft } = await import("@/lib/quote-draft-backup");

beforeEach(() => {
  store.clear();
});

describe("quote draft backup", () => {
  it("round-trips a draft per document key", () => {
    saveDraftLocally("quote-1", { title: "A" });
    saveDraftLocally(null, { title: "new draft" });
    expect(loadLocalDraft<{ title: string }>("quote-1")?.doc.title).toBe("A");
    expect(loadLocalDraft<{ title: string }>(null)?.doc.title).toBe("new draft");
    expect(loadLocalDraft("quote-2")).toBeNull();
  });

  it("clearLocalDraft removes the copy", () => {
    saveDraftLocally("quote-1", { title: "A" });
    clearLocalDraft("quote-1");
    expect(loadLocalDraft("quote-1")).toBeNull();
  });

  it("reads a corrupt payload as absent", () => {
    store.set("quickquote:draft:quote-1", "{not json");
    expect(loadLocalDraft("quote-1")).toBeNull();
    store.set("quickquote:draft:quote-1", JSON.stringify({ doc: {} })); // no savedAt
    expect(loadLocalDraft("quote-1")).toBeNull();
  });
});

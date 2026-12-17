/**
 * Local draft backup for the quote editor (bug 3.3). While the user types,
 * the editor mirrors the current document into localStorage; if a save
 * fails or the tab dies before the server accepts the draft, the editor
 * offers the local copy back on next load. Keys are scoped per document so
 * two drafts never overwrite each other.
 */

const KEY_PREFIX = "quickquote:draft:";

function keyFor(quoteId: string | null): string {
  return `${KEY_PREFIX}${quoteId ?? "new"}`;
}

export function saveDraftLocally(quoteId: string | null, doc: unknown): void {
  try {
    window.localStorage.setItem(keyFor(quoteId), JSON.stringify({ savedAt: Date.now(), doc }));
  } catch {
    // Storage can be full or disabled (private mode); the local backup is
    // best-effort and must never break editing.
  }
}

export function clearLocalDraft(quoteId: string | null): void {
  try {
    window.localStorage.removeItem(keyFor(quoteId));
  } catch {
    // Same best-effort contract as saveDraftLocally.
  }
}

/** Returns the locally backed-up document, or null when there is none. */
export function loadLocalDraft<T>(quoteId: string | null): { savedAt: number; doc: T } | null {
  try {
    const raw = window.localStorage.getItem(keyFor(quoteId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: unknown; doc?: unknown };
    if (typeof parsed.savedAt !== "number" || parsed.doc === undefined) return null;
    return { savedAt: parsed.savedAt, doc: parsed.doc as T };
  } catch {
    // Corrupt payload — treat as absent rather than crashing the editor.
    return null;
  }
}

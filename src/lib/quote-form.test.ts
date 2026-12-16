/**
 * QQ-004: the publish gate behind Share and the editor's PDF export —
 * a save that is not server-confirmed must run first. Pure rule extracted
 * from quote-editor.tsx so the regression stays testable.
 */
import { describe, expect, it } from "vitest";
import { shouldSaveBeforePublish } from "./quote-form";

describe("shouldSaveBeforePublish (QQ-004)", () => {
  it("forces a save for every non-confirmed state", () => {
    expect(shouldSaveBeforePublish("dirty")).toBe(true);
    expect(shouldSaveBeforePublish("error")).toBe(true);
    expect(shouldSaveBeforePublish("idle")).toBe(true);
    // A save in flight may have raced a further edit (revision 3.3) —
    // not confirmed, save again.
    expect(shouldSaveBeforePublish("saving")).toBe(true);
  });

  it("lets a server-confirmed save publish directly", () => {
    expect(shouldSaveBeforePublish("saved")).toBe(false);
  });
});

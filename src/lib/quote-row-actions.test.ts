import { describe, expect, it } from "vitest";
import { availableRowActions } from "./quote-row-actions";

describe("availableRowActions", () => {
  it("offers edit for drafts, plus share, pdf and delete", () => {
    expect(availableRowActions("DRAFT")).toEqual(["edit", "share", "pdf", "delete"]);
  });

  it("never offers edit or reopen for sent documents", () => {
    expect(availableRowActions("SENT")).toEqual(["share", "pdf", "delete"]);
  });

  it("offers reopen only for decided documents", () => {
    expect(availableRowActions("APPROVED")).toEqual(["share", "pdf", "reopen", "delete"]);
    expect(availableRowActions("REJECTED")).toEqual(["share", "pdf", "reopen", "delete"]);
  });
});

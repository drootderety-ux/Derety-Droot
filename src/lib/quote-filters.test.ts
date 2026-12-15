import { describe, expect, it } from "vitest";
import { parseQuoteListQuery, quoteListQueryString } from "./quote-filters";

function query(raw: string): URLSearchParams {
  return new URLSearchParams(raw);
}

describe("parseQuoteListQuery", () => {
  it("applies defaults to an empty query", () => {
    expect(parseQuoteListQuery(query(""))).toEqual({
      statuses: [],
      search: "",
      sort: "createdAt",
      sortDir: "desc",
      page: 1,
      month: null,
    });
  });

  it("parses a multi-select status filter, dropping unknowns and duplicates", () => {
    const parsed = parseQuoteListQuery(query("status=SENT,APPROVED,SENT,BOGUS,approved"));
    expect(parsed.statuses).toEqual(["SENT", "APPROVED"]);
  });

  it("clamps the page to at least 1", () => {
    expect(parseQuoteListQuery(query("page=0")).page).toBe(1);
    expect(parseQuoteListQuery(query("page=-3")).page).toBe(1);
    expect(parseQuoteListQuery(query("page=abc")).page).toBe(1);
    expect(parseQuoteListQuery(query("page=4")).page).toBe(4);
  });

  it("accepts only known sort keys and directions", () => {
    expect(parseQuoteListQuery(query("sort=total")).sort).toBe("total");
    expect(parseQuoteListQuery(query("sort=hacked")).sort).toBe("createdAt");
    expect(parseQuoteListQuery(query("sortDir=asc")).sortDir).toBe("asc");
    expect(parseQuoteListQuery(query("sortDir=up")).sortDir).toBe("desc");
  });

  it("validates the month filter", () => {
    expect(parseQuoteListQuery(query("month=2026-12")).month).toBe("2026-12");
    expect(parseQuoteListQuery(query("month=2026-13")).month).toBeNull();
    expect(parseQuoteListQuery(query("month=2026-1'")).month).toBeNull();
  });

  it("trims the search string", () => {
    expect(parseQuoteListQuery(query("search=  QT-2026-001  ")).search).toBe("QT-2026-001");
  });
});

describe("quoteListQueryString", () => {
  it("omits values equal to the defaults", () => {
    expect(
      quoteListQueryString({ statuses: ["SENT"], search: "roof", sort: "createdAt", sortDir: "desc", page: 1, month: null })
    ).toBe("status=SENT&search=roof");
  });

  it("round-trips through the parser", () => {
    const original = {
      statuses: ["APPROVED", "REJECTED"] as import("./quote-filters").QuoteStatus[],
      search: "a b",
      sort: "total" as import("./quote-filters").QuoteSortKey,
      sortDir: "asc" as const,
      page: 2,
      month: "2026-11",
    };
    const parsed = parseQuoteListQuery(query(quoteListQueryString(original)));
    expect(parsed).toEqual(original);
  });
});

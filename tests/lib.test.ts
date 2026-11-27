import { describe, expect, it } from "vitest";
import { parseArrearsSort, parseMinDays, sortArrears } from "@/lib/arrears-sort";
import { businessDate } from "@/lib/clock";
import { formatNaira, parseNairaToKobo } from "@/lib/money";
import { namedRanges, whichNamedRange } from "@/lib/periods";
import { formatPhone, normalizePhone } from "@/lib/phone";

describe("business date", () => {
  it("rolls over at midnight in Lagos, not UTC", () => {
    expect(businessDate(new Date("2026-11-09T22:59:59Z"))).toBe("2026-11-09");
    expect(businessDate(new Date("2026-11-09T23:00:00Z"))).toBe("2026-11-10");
  });
});

describe("money", () => {
  it.each([
    ["12000", 1_200_000],
    ["12,000", 1_200_000],
    ["₦15,000.50", 1_500_050],
    ["0.1", 10],
    ["19.99", 1999],
  ])("parses %s without floating-point error", (input, kobo) => {
    expect(parseNairaToKobo(input)).toBe(kobo);
  });

  it.each(["", "abc", "12.345", "-5", "1e5"])("rejects %s", (input) => {
    expect(parseNairaToKobo(input)).toBeNull();
  });

  it("formats kobo as naira", () => {
    expect(formatNaira(1_200_000)).toBe("₦12,000");
    expect(formatNaira(1_500_050)).toBe("₦15,000.50");
  });
});

describe("phone numbers", () => {
  it.each(["08031234567", "0803 123 4567", "+2348031234567", "2348031234567", "8031234567"])(
    "normalises %s",
    (input) => expect(normalizePhone(input)).toBe("+2348031234567"),
  );

  it.each(["", "12345", "05031234567", "0803123456", "phone"])("rejects %s", (input) => {
    expect(normalizePhone(input)).toBeNull();
  });

  it("formats for display", () => {
    expect(formatPhone("+2348031234567")).toBe("0803 123 4567");
  });
});


describe("named periods", () => {
  it("runs weeks Monday to Sunday and months to their last day, up to today", () => {
    // Wednesday 27 Nov 2030.
    expect(namedRanges("2030-11-27")).toEqual({
      today: { from: "2030-11-27", to: "2030-11-27" },
      yesterday: { from: "2030-11-26", to: "2030-11-26" },
      week: { from: "2030-11-25", to: "2030-11-27" },
      "last-week": { from: "2030-11-18", to: "2030-11-24" },
      month: { from: "2030-11-01", to: "2030-11-27" },
      "last-month": { from: "2030-10-01", to: "2030-10-31" },
    });
  });

  it("crosses the year, and takes Sunday as the end of the week", () => {
    const sunday = namedRanges("2031-01-05");
    expect(sunday.week).toEqual({ from: "2030-12-30", to: "2031-01-05" });
    expect(sunday["last-month"]).toEqual({ from: "2030-12-01", to: "2030-12-31" });
    expect(namedRanges("2032-03-01")["last-month"]).toEqual({ from: "2032-02-01", to: "2032-02-29" });
  });

  it("finds the chip for an address, preferring Today on a Monday or the 1st", () => {
    expect(whichNamedRange({ from: "2030-11-25", to: "2030-11-27" }, "2030-11-27")).toBe("week");
    expect(whichNamedRange({ from: "2030-12-02", to: "2030-12-02" }, "2030-12-02")).toBe("today");
    expect(whichNamedRange({ from: "2030-11-20", to: "2030-11-22" }, "2030-11-27")).toBeNull();
  });
});

describe("sorting unpaid balances", () => {
  const rows = [
    { name: "bello", days: 3, owed: 45_000, oldest: "2030-11-10", newest: "2030-11-12" },
    { name: "Aliyu", days: 3, owed: 36_000, oldest: "2030-11-08", newest: "2030-11-20" },
    { name: "Musa", days: 7, owed: 84_000, oldest: "2030-11-12", newest: "2030-11-18" },
    { name: "Chika", days: 1, owed: 90_000, oldest: "2030-11-01", newest: "2030-11-01" },
  ];
  const names = (sort: string) => sortArrears(rows, parseArrearsSort(sort)).map((row) => row.name);

  it("orders by each choice, breaking ties", () => {
    expect(names("days")).toEqual(["Musa", "Aliyu", "bello", "Chika"]);
    expect(names("owed")).toEqual(["Chika", "Musa", "bello", "Aliyu"]);
    expect(names("oldest")).toEqual(["Chika", "Aliyu", "bello", "Musa"]);
    expect(names("newest")).toEqual(["Aliyu", "Musa", "bello", "Chika"]);
    expect(names("name")).toEqual(["Aliyu", "bello", "Chika", "Musa"]);
  });

  it("falls back to most days for anything not offered, and leaves the rows as they were", () => {
    expect(names("anything")).toEqual(names("days"));
    expect(rows[0]!.name).toBe("bello");
    expect([parseMinDays("5"), parseMinDays("3"), parseMinDays("4"), parseMinDays(undefined)]).toEqual([5, 3, null, null]);
  });
});

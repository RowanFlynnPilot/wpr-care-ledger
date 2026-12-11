// How state names print. pipeline/tests/test_digest.py pins the same
// cases for digest.py's smart_title(), which builds the tip sheet's text
// and links: the two must never drift apart (they had: digest.py lacked
// four of these capitals until 2026-10-28).
import { expect, test } from "@playwright/test";
import { smartTitle } from "../src/ledger.js";

export const CASES = [
  ["WATERFORD AT COLBY (THE)", "The Waterford at Colby"],
  ["COTTAGES MEMORY CARE THE", "The Cottages Memory Care"],
  ["KSMS OUR HOUSE LLC", "KSMS Our House LLC"],
  ["NCHC ADULT CRISIS STABILIZATION FACILITY", "NCHC Adult Crisis Stabilization Facility"],
  ["BEST PLACE TO BE INC WR2", "Best Place to Be Inc. WR2"],
  ["ST JOSEPH RESIDENCE INC", "St Joseph Residence Inc."],
  ["PAISERS OAKHAVEN S&C LLC BLDG II", "Paisers Oakhaven S&C LLC Bldg II"],
  ["TERRA OR DARRIN SCHNEIDER", "Terra or Darrin Schneider"],
  ["OSL SP Operating LLC", "OSL SP Operating LLC"],
  ["ALZHEIMER'S CARE CENTER OF MCKINLEY", "Alzheimer's Care Center of McKinley"],
];

test("state names print as the ledger means them", () => {
  for (const [raw, printed] of CASES) expect(smartTitle(raw), raw).toBe(printed);
});

// The tour sheet's questions come from the record and judge nothing.
import { tourQuestions } from "../src/ledger.js";

test("tour questions follow the record", () => {
  const survey = (date, cats, extra = {}) => ({
    exit_date: date, hasEnforcement: !!extra.enf,
    enr: { sanctions: extra.sanctions || [], substantiated: extra.sub || 0,
      citations: cats.map((c) => ({ category: c, title: `${c} rule.`, repeat: extra.repeat })) },
  });
  const cited = { surveys: [survey("2026-03-01", ["Medications", "Resident rights"], { enf: true, sub: 2, repeat: true }),
    survey("2024-05-01", ["Medications"])], fineTotal: 1500, siblings: [], probationary: false };
  const q = tourQuestions(cited, {}, "July 12, 2023");
  expect(q[0].why).toContain("one enforcement action");
  expect(q[0].why).toContain("$1,500");
  expect(q.some((x) => x.why.includes("substantiated two complaints"))).toBe(true);
  expect(q.some((x) => x.why.includes("repeats"))).toBe(true);
  expect(q.find((x) => x.why.includes("medications")).why).toContain("2024 and 2026");

  const clean = tourQuestions({ surveys: [survey("2025-01-01", [])], fineTotal: 0, siblings: [], probationary: false }, {}, "Oct. 7, 2023");
  expect(clean).toHaveLength(1);
  expect(clean[0].why).toContain("no enforcement action");

  const flip = tourQuestions({ surveys: [], fineTotal: 0, siblings: ["9"], probationary: true },
    { 9: { name: "OLD HOME", corporate_name: "OLD LLC", closed: true, date_closed: "2025-02-17" } }, "it was licensed Feb. 17, 2025");
  expect(flip[0].why).toContain("since it was licensed Feb. 17, 2025");
  expect(flip[1].why).toContain("Old Home (Old LLC), operated at this address until Feb. 17, 2025");
});

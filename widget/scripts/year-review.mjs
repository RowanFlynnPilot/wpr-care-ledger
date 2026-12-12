// One year of the ledger in figures, for a year-end story, from the same
// shape() the widget uses, beside the year before:
//   cd widget; npm run year            (the year of the latest update)
//   cd widget; npm run year -- 2025
// An inspection belongs to the year it ended. Every county's archive
// reaches back to 2023, so 2024 onward are whole years; the current year
// runs to the latest update and is still filling in (the state posts
// inspections weeks after they end, enforcement letters later still).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { addressCase, addressKey, fmtDate, fmtNum, licensedOn, shape, smartTitle, titleCase } from "../src/ledger.js";

const data = join(dirname(dirname(dirname(fileURLToPath(import.meta.url)))), "data");
const read = (name) => JSON.parse(readFileSync(join(data, name), "utf8"));
const db = shape(read("facilities.json"), read("surveys.json"), read("enrichment.json"),
  read("wayback.json"), read("geocodes.json"));

const year = process.argv[2] || db.lastUpdated.slice(0, 4);
if (!/^\d{4}$/.test(year)) throw new Error(`not a year: ${year}`);
const prev = String(year - 1);
const F = db.facilities;
const all = F.flatMap((f) => f.surveys.map((s) => ({ f, s })));
const inYear = (y) => all.filter(({ s }) => s.exit_date.startsWith(y));
const sum = (xs, fn) => xs.reduce((n, x) => n + fn(x), 0);
const money = (n) => `$${fmtNum(n)}`;
const has = (s, label) => s.enr.sanctions.includes(label);
const name = (f) => `${smartTitle(f.name)} (${titleCase(f.city)}, ${f.license})`;

const measures = [
  ["Inspections", (R) => R.length],
  ["Led to an enforcement action", (R) => R.filter(({ s }) => s.hasEnforcement).length],
  ["Facilities with an enforcement action", (R) => new Set(R.filter(({ s }) => s.hasEnforcement).map(({ f }) => f.license)).size],
  ["Fines assessed", (R) => money(sum(R, ({ s }) => s.enr.fine || 0))],
  ["Complaints substantiated", (R) => sum(R, ({ s }) => s.enr.substantiated)],
  ["Citations", (R) => sum(R, ({ s }) => s.enr.citations.length)],
  ["Repeat deficiencies (so called by the inspector)", (R) => sum(R, ({ s }) => s.enr.citations.filter((c) => c.repeat).length)],
  ["Admissions bans (new)", (R) => R.filter(({ s }) => has(s, "Admissions ban")).length],
  ["Admissions bans extended", (R) => R.filter(({ s }) => has(s, "Admissions ban extended")).length],
  ["Revocations", (R) => R.filter(({ s }) => has(s, "Revocation")).length],
];

const Y = inYear(year);
const P = inYear(prev);
const out = [];
const row = (...cells) => out.push(`| ${cells.join(" | ")} |`);
const current = year === db.lastUpdated.slice(0, 4);

out.push(`# The Care Ledger: ${year} in figures`, "");
out.push(`Data as of ${fmtDate(db.lastUpdated)}. An inspection counts in the year it ended.` +
  (current ? ` ${year} runs to that date and is still filling in: the state posts inspections weeks after they end, and enforcement letters later.` : ""), "");
if (prev < "2024") out.push(`${prev} is a partial year: the archives begin in July and October 2023.`, "");
row("", year, prev);
row("---", "--:", "--:");
for (const [label, fn] of measures) row(label, fn(Y), fn(P));

out.push("", `## By county, ${year}`, "");
row("County", "Inspections", "Enforcement actions", "Facilities with one", "Fines assessed");
row("---", "--:", "--:", "--:", "--:");
for (const c of db.counties) {
  const R = Y.filter(({ f }) => f.county === c);
  row(titleCase(c), R.length, R.filter(({ s }) => s.hasEnforcement).length,
    new Set(R.filter(({ s }) => s.hasEnforcement).map(({ f }) => f.license)).size, money(sum(R, ({ s }) => s.enr.fine || 0)));
}

out.push("", `## Largest forfeitures, ${year}`, "");
for (const { f, s } of Y.filter(({ s }) => s.enr.fine).sort((a, b) => b.s.enr.fine - a.s.enr.fine).slice(0, 10)) {
  out.push(`- ${money(s.enr.fine)}${has(s, "Accruing forfeiture") ? " (accruing, so far)" : ""}: ${name(f)}, inspection ended ${fmtDate(s.exit_date)}${s.revision ? " — the state later replaced this document; figure is the current version's" : ""}`);
}

out.push("", `## Facilities with the most enforcement actions, ${year}`, "");
const byFacility = new Map();
for (const { f, s } of Y) if (s.hasEnforcement) byFacility.set(f, (byFacility.get(f) || 0) + 1);
for (const [f, n] of [...byFacility].sort((a, b) => b[1] - a[1]).slice(0, 10)) {
  if (n > 1) out.push(`- ${n}: ${name(f)}${f.closed ? `, closed ${fmtDate(f.date_closed) || "(no date)"}` : ""}`);
}

out.push("", `## Operators, ${year} (two or more facilities in the ledger)`, "");
row("Operator", "Facilities", "Enforcement actions", "Fines assessed");
row("---", "--:", "--:", "--:");
const ops = new Map();
for (const { f, s } of Y) {
  if (!s.hasEnforcement || !(db.operatorCounts[f.operatorKey] > 1)) continue;
  const o = ops.get(f.operatorKey) || { n: 0, fines: 0, name: f.corporate_name };
  ops.set(f.operatorKey, { ...o, n: o.n + 1, fines: o.fines + (s.enr.fine || 0) });
}
for (const [op, o] of [...ops].sort((a, b) => b[1].n - a[1].n).slice(0, 10)) {
  row(smartTitle(o.name), db.operatorCounts[op], o.n, money(o.fines));
}

out.push("", `## What inspectors cited, ${year}`, "");
row("Category", "Facilities cited", "Citations", "Called a repeat");
row("---", "--:", "--:", "--:");
const cats = new Map();
for (const { f, s } of Y) {
  for (const c of s.enr.citations) {
    const k = cats.get(c.category) || { f: new Set(), n: 0, r: 0 };
    k.f.add(f.license); k.n++; k.r += c.repeat ? 1 : 0;
    cats.set(c.category, k);
  }
}
for (const [cat, k] of [...cats].sort((a, b) => b[1].f.size - a[1].f.size)) row(cat, k.f.size, k.n, k.r);

out.push("", `## The roster, ${year}`, "");
const closed = F.filter((f) => (f.date_closed || "").startsWith(year)).sort((a, b) => a.date_closed.localeCompare(b.date_closed));
out.push(`Closed in ${year}: ${closed.length}`, "");
for (const f of closed) {
  out.push(`- ${fmtDate(f.date_closed)}: ${name(f)} — ${f.enforcementCount} enforcement ${f.enforcementCount === 1 ? "action" : "actions"} on record`);
}
const opened = F.filter((f) => licensedOn(f).startsWith(year)).sort((a, b) => licensedOn(a).localeCompare(licensedOn(b)));
out.push("", `First licensed in ${year}: ${opened.length}`, "");
for (const f of opened) {
  const before = F.filter((o) => o !== f && o.closed && addressKey(o) === addressKey(f));
  out.push(`- ${fmtDate(licensedOn(f))}: ${name(f)}` +
    before.map((o) => ` — **same address (${addressCase(f.address)}) as ${name(o)}, closed ${fmtDate(o.date_closed) || "(no date)"}, ${o.enforcementCount} enforcement ${o.enforcementCount === 1 ? "action" : "actions"}**`).join(""));
}

out.push("", "## What the state stopped showing", "");
const heldY = all.filter(({ s }) => (s.expired_on || "").startsWith(year));
out.push(`- Records the state stopped listing in ${year} (dated by the run that saw it): ${heldY.length}, ${heldY.filter(({ s }) => s.hasEnforcement).length} with an enforcement action`);
// Seven records aged off during the July-October 2026 outage; the run that
// would have dated them never ran, so they belong to no year here.
const undated = all.filter(({ s }) => s.expired_from_state && !s.expired_on);
if (undated.length) out.push(`- Plus ${undated.length} held ${undated.length === 1 ? "record" : "records"} with no recorded date (aged off between July and October 2026), ${undated.filter(({ s }) => s.hasEnforcement).length} with an enforcement action`);
const unlisted = F.filter((f) => (f.unlisted_on || "").startsWith(year));
out.push(`- Closed facilities that left the state's search in ${year}: ${unlisted.length}${unlisted.length ? ` (${unlisted.map(name).join("; ")})` : ""}`);
const revised = all.filter(({ s }) => s.revision && s.revision.posted.startsWith(year));
out.push(`- Inspections whose documents the state replaced in ${year}: ${revised.length}${revised.length ? ` (${revised.map(({ f, s }) => `${name(f)}, ${fmtDate(s.exit_date)}`).join("; ")})` : ""}`);

out.push("", "Before quoting: fines are the amounts the letters assess (accruing ones so far; some are later reduced). " +
  "Complaint and repeat counts are read from the reports' own words. Verify any figure you print against its document.");
console.log(out.join("\n"));

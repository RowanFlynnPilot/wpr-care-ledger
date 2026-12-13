// Static page per facility, for search engines and sharing: the widget is
// one script-built page, invisible to someone searching a facility's name.
// Runs after `vite build` (postbuild) and writes into dist/:
//   facility/<name>-<license>/index.html   one record, plain HTML
//   facility/index.html                    every facility, by county
//   sitemap.xml
// Labels, fines and document kinds come from src/ledger.js — the widget's
// own shape() — so a page can never disagree with the ledger.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { close as closePagefind, createIndex } from "pagefind";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DOC_LABELS, SANCTION_LABELS, SUPPORT_URL, TIP_URL, TYPE_FULL, revisionChanges, citeSummary, repeatSummary, tourQuestions, TOUR_BASICS, facilitySlug as slug, operatorSlug, fmtDate, fmtNum, locatorSvg, nearbyOf, shape,
  smartTitle, surveyLabel, titleCase, waybackDate, windowStartOf, apNum, andList, licensedOn, unlistedNote, statusLabel, addressCase, sinceArchive,
} from "../src/ledger.js";

// The published address. Change here if the ledger moves to a custom domain.
const SITE = "https://rowanflynnpilot.github.io/wpr-care-ledger/";

const widget = dirname(dirname(fileURLToPath(import.meta.url)));
const dist = join(widget, "dist");
const read = (name) => JSON.parse(readFileSync(join(widget, "..", "data", name), "utf8"));
const db = shape(read("facilities.json"), read("surveys.json"), read("enrichment.json"), read("wayback.json"), read("geocodes.json"));
const basemap = read("basemap.json");
const narratives = read("narratives.json"); // the report search's text, from enrich.py

// Every report the search indexes (below), one per inspection with a
// statement of deficiency, latest version. The address is the record's
// identity in the index: date and type, as the ledger keys surveys (two
// inspections at 410107 ended June 1, 2026; by date alone, one vanished).
const reports = db.facilities.flatMap((f) =>
  f.surveys.flatMap((s) => {
    const sod = s.docs.find((d) => d.kind === "sod");
    const content = sod && narratives[sod.path];
    if (!content) return [];
    const type = s.survey_type.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    return [{ f, s, sod, content, url: `facility/${slug(f)}/#${s.exit_date}-${type}-${sod.column}` }];
  })
);
if (new Set(reports.map((r) => r.url)).size !== reports.length) {
  throw new Error("two reports share a search-index address; one would be dropped");
}

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const plural = (n, one, many) => `${fmtNum(n)} ${n === 1 ? one : many}`;

// Self-hosted brand faces, as Vite emitted them (names are content-hashed).
const assets = readdirSync(join(dist, "assets"));
const font = (prefix) => assets.find((a) => a.startsWith(prefix) && a.endsWith(".woff2"));
const faces = [
  ["Oswald", font("oswald-latin-wght-normal"), "200 700"],
  ["Merriweather", font("merriweather-latin-400-normal"), "400"],
  ["Merriweather", font("merriweather-latin-700-normal"), "700"],
]
  .filter(([, file]) => file)
  .map(([family, file, weight]) =>
    `@font-face{font-family:"${family}";src:url(../../assets/${file}) format("woff2");font-weight:${weight};font-display:swap}`)
  .join("");

const css = `${faces}
:root{--ink:#111;--soft:#444;--muted:#6c6c6c;--teal:#2a655d;--red:#b32d2e;--sepia:#7d582f;--sepia-wash:#f1e8d8;--line:#e0e0e0}
*{box-sizing:border-box}body{margin:0;background:#fff;color:var(--ink);font:15px/1.65 Merriweather,Georgia,serif}
main{max-width:860px;margin:0 auto;padding:20px 16px 40px}
a{color:var(--teal)}
.flag{display:flex;align-items:center;gap:12px;padding-bottom:10px}
.flag img.seal{width:44px;height:44px}.flag .wm{height:17px;width:auto;display:block}
.flag p{margin:4px 0 0;font:700 15px/1.2 Oswald,"Helvetica Neue",Arial,sans-serif;letter-spacing:.06em;text-transform:uppercase}
.flag p a{color:inherit;text-decoration:none}
.flag a{display:inline-block;padding:4px 0}
.rule{border-top:4px solid var(--ink);border-bottom:1px solid var(--ink);height:3px;margin-bottom:18px}
h1{font:700 clamp(26px,5vw,38px)/1.08 Oswald,"Helvetica Neue",Arial,sans-serif;text-transform:uppercase;letter-spacing:.01em;margin:0 0 6px}
h2{font:700 12px/1.3 Oswald,"Helvetica Neue",Arial,sans-serif;letter-spacing:.14em;text-transform:uppercase;border-bottom:1px solid var(--ink);padding-bottom:6px;margin:28px 0 12px}
.meta,.mono{font-family:"JetBrains Mono",ui-monospace,monospace;font-size:12.5px;color:var(--muted)}
.lede{font-size:16px;margin:14px 0}
.open{display:inline-block;font:600 13px/1 Oswald,"Helvetica Neue",Arial,sans-serif;letter-spacing:.08em;text-transform:uppercase;background:var(--ink);color:#fff;padding:10px 14px;text-decoration:none}
dl.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px 24px;margin:0}
dl.facts dt{font:600 10.5px/1.4 Oswald,"Helvetica Neue",Arial,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:var(--muted)}
dl.facts dd{margin:0}
ol.timeline{list-style:none;margin:0;padding:0}
ol.timeline li{display:grid;grid-template-columns:110px 1fr;gap:4px 16px;padding:12px 0;border-bottom:1px solid var(--line)}
ol.timeline li.held{border-left:3px solid var(--sepia);padding-left:10px;background:linear-gradient(90deg,var(--sepia-wash),transparent 70%)}
.type{font:600 15px/1.35 Oswald,"Helvetica Neue",Arial,sans-serif}
.fine,.sanction,.enf{color:var(--red);font-weight:700}
.held-note{color:var(--sepia);font-size:13px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.revised{font-size:13px;color:var(--soft);border-left:2px dashed var(--ink);padding-left:8px;margin:4px 0}
.cites{font-size:13px;color:var(--soft)}
ul.near{margin:0;padding-left:18px}
h3{font:600 15px/1.3 Oswald,"Helvetica Neue",Arial,sans-serif;text-transform:uppercase;letter-spacing:.04em;margin:22px 0 10px}
dl.dict{grid-template-columns:1fr}dl.dict dd{color:var(--soft);font-size:14px}ul.near li{margin:4px 0}
.locator{margin:18px 0 0}.locator svg{display:block;max-width:100%;height:auto}.locator figcaption{margin-top:4px}
.docs{font-size:13px}.docs a{display:inline-block;padding:4px 0;margin-right:12px}
footer{margin-top:32px;border-top:1px solid var(--ink);padding-top:12px;font-size:12.5px;color:var(--soft)}
footer a.support{font-weight:700}
@media (max-width:560px){ol.timeline li{grid-template-columns:1fr}}`;

// Atom feeds of enforcement actions: the ledger's and each county's, so a
// reader or a newsroom can follow new ones without email or a server.
const LEDGER_FEED = { path: "feed.xml", title: "The Care Ledger: new enforcement actions" };
const countyFeed = (county) => ({
  path: `feed/${county.toLowerCase()}.xml`,
  title: `The Care Ledger: new enforcement actions in ${titleCase(county)} County`,
});

function page({ title, description, path, body, feed, image = "og-card.png", imageAlt, head = "" }) {
  const url = SITE + path;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Wausau Pilot &amp; Review">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(SITE + image)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
${imageAlt ? `<meta property="og:image:alt" content="${esc(imageAlt)}">` : ""}
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="../../brand/wpr-typewriter-32.png">
${feed ? `<link rel="alternate" type="application/atom+xml" title="${esc(feed.title)}" href="${esc(SITE + feed.path)}">` : ""}
<script src="${SITE}analytics.js" defer></script>
<style>${css}</style>${head}
</head>
<body>
<main>
<header class="flag">
  <img class="seal" src="../../brand/wpr-seal-88.webp" alt="" width="44" height="44">
  <div>
    <a href="https://wausaupilotandreview.com/"><img class="wm" src="../../brand/wpr-wordmark-266.webp" alt="Wausau Pilot &amp; Review" width="133" height="17"></a>
    <p><a href="${SITE}">The Care Ledger</a></p>
  </div>
</header>
<div class="rule"></div>
${body}
<footer>
  <p>Records from the Wisconsin Department of Health Services Division of Quality Assurance, which shows only three years of inspection history. The Care Ledger checks the state's records every Monday and keeps them after the state stops showing them. Updated ${esc(fmtDate(db.lastUpdated))}. <a href="${SITE}about/">How the Care Ledger works</a>. Not affiliated with or endorsed by DHS. Questions or corrections: <a href="mailto:editor@wausaupilotandreview.com">editor@wausaupilotandreview.com</a>.</p>
  <p>The Care Ledger is free, with no paywall, because readers support Wausau Pilot &amp; Review's reporting. <a class="support" href="${esc(SUPPORT_URL)}">Support this work</a></p>
  <p><a href="https://wausaupilotandreview.com/">Wausau Pilot &amp; Review</a> · 715-301-5539</p>
</footer>
</main>
</body>
</html>
`;
}

function facilityPage(f) {
  const name = smartTitle(f.name);
  const city = titleCase(f.city);
  const county = titleCase(f.county);
  const type = TYPE_FULL[f.typeAbbr] || f.typeAbbr;
  // Dated from when the county's archive begins, not the first record:
  // "since" a facility's first inspection would imply nothing came before.
  const since = fmtDate(windowStartOf(db.countyStart[f.county]));
  const record = f.surveys.length
    ? `${plural(f.surveys.length, "state inspection", "state inspections")} and ` +
      (f.enforcementCount
        ? plural(f.enforcementCount, "enforcement action", "enforcement actions")
        : "no enforcement actions") +
      (f.fineTotal ? ` ($${fmtNum(f.fineTotal)} in fines assessed)` : "") +
      ` on record since ${since}`
    : `no state inspection records since ${since}` +
      (licensedOn(f) ? ` (licensed ${fmtDate(licensedOn(f))})` : "");
  const article = /^[aeiou]/i.test(type) ? "an" : "a";
  const description = `${name}, ${article} ${type.toLowerCase()} in ${city}, ${county} County, Wisconsin: ${record}. Every report and enforcement letter, kept by Wausau Pilot & Review.`;

  const surveys = f.surveys
    .map((s) => {
      const sanctions = s.enr.sanctions.filter((x) => SANCTION_LABELS[x]).map((x) => SANCTION_LABELS[x]);
      const docs = s.docs
        .map((d) =>
          `<a href="../../${esc(d.path)}">${esc(DOC_LABELS[d.kind])} (PDF)</a>` +
          (d.copy ? `<a class="mono" href="${esc(d.copy)}">archive.org copy<span class="sr"> of the ${esc(DOC_LABELS[d.kind].toLowerCase())}</span></a>` : "") +
          (d.gone ? `<span class="held-note">no longer on the state's site since ${esc(fmtDate(d.gone))}; kept here</span>` : ""))
        .join("");
      return `<li${s.expired_from_state ? ' class="held"' : ""}>
  <span class="mono">${esc(fmtDate(s.exit_date))}</span>
  <div>
    <div class="type">${esc(surveyLabel(s.survey_type))}${s.enr.fine ? ` <span class="fine">$${fmtNum(s.enr.fine)} forfeiture${s.enr.sanctions.includes("Accruing forfeiture") ? " (accruing)" : ""}</span>` : ""}</div>
    ${sanctions.length ? `<div class="sanction">${esc(sanctions.join(" · "))}</div>` : ""}
    ${s.enr.substantiated || s.enr.citations.length ? `<div class="cites">${s.enr.substantiated ? `<strong>${s.enr.substantiated === 1 ? "Complaint substantiated" : `${apNum(s.enr.substantiated)} complaints substantiated`}</strong>` : ""}${s.enr.substantiated && s.enr.citations.length ? " · " : ""}${s.enr.citations.length ? `Cited: ${esc(citeSummary(s.enr.citations))}` : ""}</div>` : ""}
    ${repeatSummary(s.enr.citations) ? `<div class="cites"><strong>Repeat ${s.enr.citations.filter((c) => c.repeat).length === 1 ? "deficiency" : "deficiencies"}:</strong> ${esc(repeatSummary(s.enr.citations))}</div>` : ""}
    ${s.expired_from_state ? `<div class="held-note">Held in the ledger — no longer listed in the state's Provider Search; last listed ${esc(fmtDate(s.last_seen))}.</div>` : ""}
    ${s.revision ? `<div class="revised"><strong>Revised by the state</strong>: the state replaced ${s.docs.filter((d) => d.original).length > 1 ? "these documents" : "this document"} on its site on ${esc(fmtDate(s.revision.posted))}${revisionChanges(s.revision) ? `: ${esc(revisionChanges(s.revision))}` : ""}. Figures shown are from the current version. Originals, kept here: ${s.docs.filter((d) => d.original).map((d) => `<a href="../../${esc(d.original)}">original ${esc(DOC_LABELS[d.kind].toLowerCase())} (PDF)</a>`).join(" · ")}</div>` : ""}
    ${docs ? `<div class="docs">${docs}</div>` : ""}
  </div>
</li>`;
    })
    .join("\n");

  const facts = [
    ["Facility type", type],
    ["Address", `${addressCase(f.address)}, ${city} ${f.zip}`],
    ["County", `<a href="../../county/${countySlug(f.county)}/">${esc(county)}</a>`, true],
    ["License", f.license],
    ["Status", statusLabel(f.licensure_status)],
    operatorOf(f)
      ? ["Operator", `<a href="../../operator/${operatorOf(f).slug}/">${esc(operatorOf(f).name)}</a> · ${operatorOf(f).facilities.length} facilities`, true]
      : ["Operator", f.corporate_name ? smartTitle(f.corporate_name) : "—"],
    ["Capacity", f.capacity ? `${f.capacity} beds` : "—"],
    ...(licensedOn(f) ? [["Licensed", fmtDate(licensedOn(f))]] : []),
    ...(f.date_closed ? [["Closed", fmtDate(f.date_closed)]] : []),
    ...(unlistedNote(f) ? [["State listing", unlistedNote(f)]] : []),
  ]
    .map(([k, v, html]) => `<div><dt>${esc(k)}</dt><dd>${html ? v : esc(v)}</dd></div>`)
    .join("");

  return page({
    title: `${name} (${city}) inspection and enforcement records | The Care Ledger`,
    description,
    path: `facility/${slug(f)}/`,
    feed: { path: `facility/${slug(f)}/feed.xml`, title: `${name}: new on this facility's record` },
    // Its own share card (scripts/facility-cards.py draws it from `cards`).
    image: `og/${slug(f)}.png`,
    imageAlt: `${name}, ${city}: ${record}.`,
    body: `<article>
<h1>${esc(name)}</h1>
<p class="meta">${esc(f.typeAbbr)} · ${esc(city)}, ${esc(county)} County · license ${esc(f.license)}${f.closed ? " · closed" : ""}</p>
<p class="lede">${esc(name)} has ${esc(record)}${f.heldCount ? `, including ${plural(f.heldCount, "record", "records")} the state no longer lists` : ""}.</p>
<p><a class="open" href="${SITE}#lic=${esc(f.license)}">Open in the interactive Care Ledger</a>${f.closed ? "" : ` &nbsp; <a href="tour/">Questions to ask on a tour (printable)</a>`}</p>
<h2>Facility</h2>
<dl class="facts">${facts}</dl>
${f.point ? `<figure class="locator">${locatorSvg(basemap, f, 260)}<figcaption class="mono">${esc(county)} County, among the nine counties in the ledger. Location from the state roster's address, placed by the U.S. Census Bureau's geocoder.</figcaption></figure>` : ""}
${f.pageCopy ? `<p class="mono">State's page for this facility, <a href="${esc(f.pageCopy)}">as archived ${esc(fmtDate(waybackDate(f.pageCopy)))}</a> by the Internet Archive.</p>` : ""}
${nearbyList(f)}
<h2>Inspection history</h2>
${surveys ? `<ol class="timeline">\n${surveys}\n</ol>` : `<p>No inspection records since ${esc(since)}.</p>`}
<h2 id="follow">Follow this facility</h2>
<p>New inspections, enforcement actions and changes in what the state lists appear in <a href="feed.xml">this facility's feed</a> after each Monday update. Add its address to a feed reader, or to a service that turns a feed into email, to hear about them without checking back: <span class="mono">${esc(SITE)}facility/${esc(slug(f))}/feed.xml</span></p>
<p>Know something about this facility? <a href="${esc(TIP_URL)}">Tell Wausau Pilot &amp; Review's reporters</a></p>
<p class="mono"><a href="../">All ${db.facilities.length} facilities</a></p>
</article>`,
  });
}

// "Questions to ask on a tour": one printable sheet per operating facility,
// facility/<slug>/tour/, its questions built from that facility's record
// (tourQuestions() in ledger.js) with room to write the answers.
function tourPage(f) {
  const name = smartTitle(f.name);
  const city = titleCase(f.city);
  // A license newer than the county's archive has no record before it.
  const start = windowStartOf(db.countyStart[f.county]);
  const since = licensedOn(f) > start ? `it was licensed ${fmtDate(licensedOn(f))}` : fmtDate(start);
  const questions = tourQuestions(f, db.byLicense, since);
  const item = (why, ask) => `<li>${why ? `<p class="why">${esc(why)}</p>` : ""}<p class="ask">${esc(ask)}</p><div class="write" aria-hidden="true"></div></li>`;
  const head = `<style>
.tour{list-style:none;margin:0;padding:0}
.tour li{padding:12px 0 4px;border-top:1px solid var(--line);break-inside:avoid}
.tour .why{margin:0 0 2px;font-size:13.5px;color:var(--soft)}
.tour .ask{margin:0;font-weight:700;font-size:16px}
.tour .write{height:34px;border-bottom:1px solid #9a9a9a;margin:0 0 6px}
.print{font:600 13px/1 Oswald,"Helvetica Neue",Arial,sans-serif;letter-spacing:.08em;text-transform:uppercase;background:#fff;color:var(--ink);border:1px solid var(--ink);padding:9px 14px;cursor:pointer;margin-left:8px}
@media print{.noprint,footer p:nth-child(n+2){display:none}main{padding:0}.tour .write{height:44px}a{color:inherit;text-decoration:none}}
</style>`;
  return page({
    title: `Questions to ask on a tour of ${name} (${city}) | The Care Ledger`,
    description: `A printable sheet of questions to ask when visiting ${name} in ${city}, Wisconsin, built from its state inspection record.`,
    path: `facility/${slug(f)}/tour/`,
    feed: countyFeed(f.county),
    image: `og/${slug(f)}.png`,
    head,
    body: `<article>
<h1>Questions to ask on a tour</h1>
<p class="meta">${esc(name)} · ${esc(addressCase(f.address))}, ${esc(city)} · ${esc(TYPE_FULL[f.typeAbbr] || f.typeAbbr)}${f.capacity ? ` · ${esc(f.capacity)} beds` : ""}</p>
<p class="lede">A sheet to take with you. The first questions come from this facility's state inspection record as of ${esc(fmtDate(db.lastUpdated))}; the rest are worth asking anywhere.</p>
<p class="noprint"><a class="open" href="../">See the full record</a><button class="print" type="button" onclick="window.print()">Print this sheet</button></p>
<h2>From this facility's record</h2>
<ol class="tour">
${questions.map((q) => item(q.why, q.ask)).join("\n")}
</ol>
<h2>Worth asking anywhere</h2>
<ol class="tour">
${TOUR_BASICS.map((q) => item("", q)).join("\n")}
</ol>
<p class="mono">A citation is what the state found at the time; the problem may since have been corrected, which is what the questions ask. This sheet is not a rating. Records: Wisconsin Division of Quality Assurance, kept by Wausau Pilot &amp; Review's Care Ledger, ${esc(SITE.replace(/^https:\/\//, ""))}facility/${esc(slug(f))}/</p>
</article>`,
  }).replaceAll("../../", "../../../");
}

// The nearest operating facilities, linked: for a family comparing
// options, and so every facility page leads to its neighbors.
function nearbyList(f) {
  const near = nearbyOf(db.facilities, f);
  if (!near.length) return "";
  const items = near
    .map(({ f: o, miles }) =>
      `<li><a href="../${slug(o)}/">${esc(smartTitle(o.name))}</a> <span class="meta">${esc(titleCase(o.city))} · ${miles.toFixed(1)} miles${o.enforcementCount ? ` · <span class="enf">${plural(o.enforcementCount, "enforcement action", "enforcement actions")}</span>` : ""}</span></li>`)
    .join("\n");
  return `<h2>Nearest operating facilities</h2>
<ul class="near">
${items}
</ul>
<p class="mono">Straight-line distance, within 15 miles.</p>`;
}

// "How the Care Ledger works": methodology, limits and a data dictionary,
// in plain HTML, every count from the data it describes.
const FACILITY_COLUMNS = [
  ["license", "State license number. Keep it as text: spreadsheets drop its leading zeros."],
  ["facility", "Facility name, as the state's roster spells it."],
  ["type", "Adult family home, community-based residential facility or residential care apartment complex."],
  ["address, city, zip, county", "From the state's roster."],
  ["latitude, longitude", "Where the U.S. Census Bureau's geocoder placed the address; blank when it couldn't place it within the facility's county."],
  ["license_status", "Regular, probationary (Wisconsin's first-year license, not a penalty) or closed."],
  ["closed, date_closed", "Whether, and when, the license closed."],
  ["operator, licensee", "The corporate operator and licensee the roster names."],
  ["capacity", "Licensed beds or units."],
  ["inspections", "Inspection records the ledger holds for the facility."],
  ["enforcement_actions", "Inspections that led to an enforcement letter (Notice and Order)."],
  ["fines_assessed", "Total forfeitures the letters assess, in dollars; see \"What the figures mean.\""],
  ["records_no_longer_listed_by_state", "Inspection records the state's search no longer lists, held here."],
  ["latest_inspection", "Date the most recent inspection ended."],
  ["ledger_record, facility_page, state_page_archived", "Links: the record in the ledger, its own page, and the Internet Archive's copy of the state's page."],
];
const SURVEY_COLUMNS = [
  ["license, facility, county", "As above."],
  ["exit_date", "The last day inspectors were on site."],
  ["survey_type", "The state's inspection type codes, joined by \"/\" (SURVEY = standard survey, COMPLAINT, SELF REPORT, VV = follow-up visit, DESK REVIEW)."],
  ["enforcement_action", "Whether the inspection led to an enforcement letter."],
  ["fine_assessed, fine_accruing", "The letter's forfeiture, and whether it was still accruing (the amount so far)."],
  ["sanctions", "Orders in the letter: admissions ban (or its extension), revocation, forfeiture, order to comply and others."],
  ["complaints_substantiated", "From the inspection report's own first-page summary."],
  ["citation_categories, cited_rules", "Each rule cited (code and title) and its plain-English category."],
  ["repeat_deficiencies", "The cited rules the inspector's report calls a repeat of an earlier citation. Marked only where the report says so."],
  ["no_longer_listed_by_state, state_last_listed", "Whether the state's search still lists the record, and when it last did."],
  ["documents, archive_org_copies", "Links to the archived PDFs and to the Internet Archive's checked copies."],
  ["revised_by_state_on, original_fine", "When the state replaced a document on its site, and the fine before it did."],
];

function aboutPage() {
  const wayback = read("wayback.json");
  const S = db.facilities.flatMap((f) => f.surveys);
  const files = new Set();
  for (const s of S) for (const d of s.docs) {
    files.add(d.path);
    if (d.original) files.add(d.original);
  }
  const copies = [...files].filter((p) => wayback.documents[p]).length;
  // Originals the state replaced are no longer served by design; the rest
  // are checked every week (documents_gone marks any that stop).
  const originals = S.flatMap((s) => s.docs).filter((d) => d.original).length;
  const goneCount = S.flatMap((s) => s.docs).filter((d) => d.gone).length;
  const stillServed = files.size - originals - goneCount;
  const held = S.filter((s) => s.expired_from_state).length;
  // Closed facilities the search dropped whole, newer records and all.
  const unlisted = db.facilities.filter((f) => unlistedNote(f));
  // Their records the three-year window alone would still show.
  const windowStart = windowStartOf(db.lastUpdated);
  const unlistedRecords = unlisted.flatMap((f) => f.surveys).filter((s) => s.exit_date >= windowStart).length;
  // Each left about two years after closing (last listed within a month of
  // the anniversary)? Then say so; it is the ledger's observation, not a rule.
  const twoYears = unlisted.length > 1 && unlisted.every((f) => {
    const days = (Date.parse(f.last_seen) - Date.parse(f.date_closed)) / 86400e3;
    return f.date_closed && Math.abs(days - 730) <= 31;
  });
  const placed = db.facilities.filter((f) => f.point).length;
  const searchable = reports.length;
  const revised = S.filter((s) => s.revision).length;
  const counties = db.counties.map(titleCase);
  const dictionary = (rows) =>
    `<dl class="facts dict">${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`;

  const html = page({
    title: "How the Care Ledger works | The Care Ledger",
    description: `Where the Care Ledger's records come from, what its figures mean, its limits, and how to use its data: state inspection and enforcement records for ${db.facilities.length} assisted living facilities in central Wisconsin.`,
    path: "about/",
    feed: LEDGER_FEED,
    body: `<article>
<h1>How the Care Ledger works</h1>
<p class="lede">The Care Ledger keeps every state inspection report and enforcement letter for the ${db.facilities.length} state-regulated assisted living facilities in ${esc(counties.slice(0, -1).join(", "))} and ${esc(counties.at(-1))} counties, and keeps them after Wisconsin stops listing them. It is a project of Wausau Pilot &amp; Review. Updated ${esc(fmtDate(db.lastUpdated))}.</p>
<p><a class="open" href="${SITE}">Search the Care Ledger</a></p>

<h2>Where the records come from</h2>
<p>The Wisconsin Department of Health Services' Division of Quality Assurance posts inspection records in its online Provider Search, which it updates on Sundays. The ledger checks that search every Monday. For each facility it records the license details on the state's roster and every inspection the state lists, and it downloads each document: the statement of deficiency (the inspection report), any enforcement letter and the plan of correction.</p>
<p>It covers adult family homes of three or four beds, community-based residential facilities and residential care apartment complexes. Nursing homes, which are regulated separately, are not included. Closed facilities stay in the ledger.</p>

<h2>What "held in the ledger" means</h2>
<p><a href="${SITE}explainer/how-a-record-disappears/">See it happen to one facility's record, step by step.</a></p>
<p>The state's search shows about three years of inspections. When a record drops out of that window, the ledger keeps it and marks it "held in the ledger." That is not the same as deletion: each week the ledger checks every document's address on the state's server, and ${stillServed === files.size - originals ? `as of ${esc(fmtDate(db.lastUpdated))} every one was still there` : `as of ${esc(fmtDate(db.lastUpdated))}, ${goneCount} ${goneCount === 1 ? "is" : "are"} no longer served (each marked in its record)`}, including the documents of records the search no longer lists. For a family using the state's search, though, that history can't be found. ${held} records are held so far.</p>
${unlisted.length ? `<p>Age is not the only way out. The search lists closed facilities, but not indefinitely: ${apNum(unlisted.length)} closed ${unlisted.length === 1 ? "facility has" : "facilities have"} dropped out of it entirely${unlistedRecords ? `, and with ${unlisted.length === 1 ? "it" : "them"} ${apNum(unlistedRecords)} inspection ${unlistedRecords === 1 ? "record" : "records"} still inside the three-year window` : ""} (${andList(unlisted.map((f) => `<a href="${SITE}facility/${slug(f)}/">${esc(smartTitle(f.name))}</a>, closed ${esc(fmtDate(f.date_closed))}`))}). ${twoYears ? "Each left about two years after it closed. " : ""}The ledger keeps those too, and the facility's record notes when the state last listed it.</p>` : ""}

<h2>How far back it goes</h2>
<p>Each county's archive starts with what the state's search showed the first time the ledger looked, so the records go back ${esc(sinceArchive(db.countyStart, db.counties).replace(/^since /, "to "))}. Earlier history is not included: a facility with no records listed has none since then, not none ever.</p>

<h2>What the figures mean</h2>
<ul>
<li><strong>Enforcement action:</strong> an inspection that led to a Notice and Order letter from the state.</li>
<li><strong>Fines:</strong> the forfeiture each letter assesses. A facility that pays on time and doesn't appeal can pay 35% less, so the money collected may be lower. An accruing forfeiture grows each day until the facility complies; the ledger shows the amount so far.</li>
<li><strong>Complaints substantiated:</strong> from each inspection report's own summary on its first page.</li>
<li><strong>Orders not to admit new residents:</strong> a later letter that keeps an earlier ban in place is labeled "extended," not counted as a new ban.</li>
<li><strong>Citations:</strong> each rule cited in an inspection report, grouped into nine plain-English categories by the rule's subject. A facility counts once per category however often it was cited.</li>
</ul>
<p>Fines, orders, citations and complaint counts are read from the documents by software. The fines were checked against every forfeiture letter in October 2026. Read the documents before relying on a figure; every one is linked.</p>

<h2>When the state changes a record</h2>
<p>Each week the ledger also checks every document it holds against the state's current file. If the state replaces a document at the same address, the ledger keeps the original, archives the new version and says what changed; its figures come from the newest version. The state has replaced documents on ${revised} ${revised === 1 ? "inspection" : "inspections"} so far.</p>

<h2>Copies at the Internet Archive</h2>
<p>Each document and each facility's page on the state's site is also captured by the Internet Archive's Wayback Machine, directly from the state's server, so anyone can check what the state published without taking our word for it. A copy is listed only after it is checked: a document's copy must match the ledger's file byte for byte. ${copies} of the ${files.size} archived files have a checked copy; originals the state later replaced have none, because the state no longer serves them.</p>

<h2>Searching what inspectors wrote</h2>
<p>The ledger's Reports view searches the findings in ${fmtNum(searchable)} statements of deficiency, the latest version of each. The text is read from the state's PDFs; the form's repeated headers and each quoted regulation are left out, so a search finds what inspectors observed rather than the wording of a rule (each citation keeps its rule number and title). Enforcement letters and plans of correction are not searched. A match means the words appear in a report, not that the event happened at that facility: "fall" also matches "fall risk," and a report can describe something that happened elsewhere. Read the excerpt and the report before drawing a conclusion.</p>

<h2>Maps and distances</h2>
<p>Locations are the state roster's addresses as placed by the U.S. Census Bureau's geocoder, and a location must fall in the facility's own county. ${placed} of ${db.facilities.length} facilities are on the map; the others are named under it. Distances between facilities are straight-line miles.</p>

<h2>What the site counts about visits</h2>
<p>The Care Ledger counts visits with Google Analytics, in Wausau Pilot &amp; Review's own account, to learn which pages and features people use. It is set up without cookies and without advertising features, it records that a search or a click happened but never what was typed, and it stays off entirely for a browser that sends a Do Not Track or Global Privacy Control signal. Nothing about you is needed to use the ledger, and nothing you look up is tied to you.</p>

<h2>Limits</h2>
<ul>
<li>Names, addresses and operators are the state roster's. The operator named may differ from a facility's owner.</li>
<li>An inspection record is not the whole story. A facility with no recent inspections has not necessarily been problem-free, and one citation can be minor. Read the documents, and call the facility and the state with questions.</li>
<li>The ledger depends on the state's search. When the state replaces it with its planned Wisconsin Provider Finder, the records already here stay.</li>
</ul>

<h2>Using the data</h2>
<p>In the ledger, "Download as CSV" exports exactly the facilities in view, one row per facility or one per inspection. The underlying files are public in the project's <a href="https://github.com/RowanFlynnPilot/wpr-care-ledger">GitHub repository</a> (folder <span class="mono">data/</span>), along with every archived document. New enforcement actions are also published as feeds: <a href="${SITE}${LEDGER_FEED.path}">all ${apNum(db.counties.length)} counties</a> or <a href="${SITE}facility/">by county</a>.</p>
<h3>Facilities CSV</h3>
${dictionary(FACILITY_COLUMNS)}
<h3>Inspections CSV</h3>
${dictionary(SURVEY_COLUMNS)}

<h2>Corrections</h2>
<p>Questions, corrections and tips: <a href="mailto:editor@wausaupilotandreview.com">editor@wausaupilotandreview.com</a>. The Care Ledger is not affiliated with or endorsed by the Wisconsin Department of Health Services.</p>
</article>`,
  });
  return html.replaceAll("../../", "../");
}

function indexPage() {
  const byCounty = {};
  for (const f of db.facilities) (byCounty[f.county] ||= []).push(f);
  const sections = Object.keys(byCounty)
    .sort()
    .map((c) => {
      const items = byCounty[c]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((f) =>
          `<li><a href="${slug(f)}/">${esc(smartTitle(f.name))}</a> <span class="meta">${esc(titleCase(f.city))}${f.enforcementCount ? ` · <span class="enf">${plural(f.enforcementCount, "enforcement action", "enforcement actions")}</span>` : ""}${f.closed ? " · closed" : ""}</span></li>`)
        .join("\n");
      return `<h2><a href="../county/${countySlug(c)}/">${esc(titleCase(c))} County</a></h2>\n<ul>\n${items}\n</ul>`;
    })
    .join("\n");
  const html = page({
    title: "Assisted living facilities in central Wisconsin: inspection records | The Care Ledger",
    description: `State inspection and enforcement records for ${db.facilities.length} assisted living facilities in Marathon County and the eight counties around it, kept by Wausau Pilot & Review.`,
    path: "facility/",
    feed: LEDGER_FEED,
    body: `<h1>Every facility in The Care Ledger</h1>
<p class="lede">Every inspection report and enforcement letter since 2023 for the ${db.facilities.length} state-regulated assisted living facilities in ${apNum(db.counties.length)} central Wisconsin counties. <a href="${SITE}">Search them in the interactive ledger</a>, or see them <a href="../operator/">by operator</a>.</p>
<p class="mono">Follow new enforcement actions by RSS: <a href="${SITE}${LEDGER_FEED.path}">all ${apNum(db.counties.length)} counties</a> · ${db.counties.map((c) => `<a href="${SITE}${countyFeed(c).path}">${esc(titleCase(c))}</a>`).join(" · ")}</p>
${sections}`,
  });
  // One level shallower than a facility page: fix the relative asset paths.
  return html.replaceAll("../../", "../");
}

// ------------------------------------------------- operator and county pages
// The same records grouped two more ways a person searches for them: by
// who runs the facility and by county. Plain HTML like the facility pages.

// Operators the roster gives two or more facilities, by slug (which merges
// spelling variants of one corporate name).
const operators = new Map();
for (const f of db.facilities) {
  if (!f.corporate_name) continue;
  const key = operatorSlug(f.corporate_name);
  if (!operators.has(key)) operators.set(key, { slug: key, name: smartTitle(f.corporate_name), facilities: [] });
  operators.get(key).facilities.push(f);
}
for (const [key, o] of operators) if (o.facilities.length < 2) operators.delete(key);
const operatorOf = (f) => (f.corporate_name ? operators.get(operatorSlug(f.corporate_name)) : null);
const countySlug = (c) => c.toLowerCase().replace(/[^a-z]+/g, "-");

const totals = (list) => ({
  operating: list.filter((f) => !f.closed).length,
  inspections: list.reduce((n, f) => n + f.surveys.length, 0),
  withAction: list.filter((f) => f.enforcementCount).length,
  actions: list.reduce((n, f) => n + f.enforcementCount, 0),
  fines: list.reduce((n, f) => n + f.fineTotal, 0),
});

// One facility as a list row, linked to its page (two levels up from an
// operator or county page).
const facilityItem = (f, place) =>
  `<li><a href="../../facility/${slug(f)}/">${esc(smartTitle(f.name))}</a> <span class="meta">${esc(place(f))} · ${esc(f.typeAbbr)}${f.capacity ? ` · ${esc(f.capacity)} beds` : ""} · ${plural(f.surveys.length, "inspection", "inspections")}${f.enforcementCount ? ` · <span class="enf">${plural(f.enforcementCount, "enforcement action", "enforcement actions")}${f.fineTotal ? `, $${fmtNum(f.fineTotal)}` : ""}</span>` : ""}${f.closed ? ` · closed${f.date_closed ? ` ${esc(fmtDate(f.date_closed))}` : ""}` : ""}</span></li>`;

// Enforcement actions across a set of facilities, newest first, each with
// its letter.
function actionList(list, limit) {
  const rows = list
    .flatMap((f) => f.surveys.filter((s) => s.hasEnforcement).map((s) => ({ f, s })))
    .sort((a, b) => b.s.exit_date.localeCompare(a.s.exit_date));
  const items = rows.slice(0, limit).map(({ f, s }) => {
    const letter = s.docs.find((d) => d.kind === "enforcement");
    const sanctions = s.enr.sanctions.filter((x) => SANCTION_LABELS[x]).map((x) => SANCTION_LABELS[x]);
    return `<li><span class="mono">${esc(fmtDate(s.exit_date))}</span> <a href="../../facility/${slug(f)}/">${esc(smartTitle(f.name))}</a>, ${esc(titleCase(f.city))}: ${esc(surveyLabel(s.survey_type).toLowerCase())}${s.enr.fine ? ` · <span class="fine">$${fmtNum(s.enr.fine)} forfeiture${s.enr.sanctions.includes("Accruing forfeiture") ? " (accruing)" : ""}</span>` : ""}${sanctions.length ? ` · <span class="sanction">${esc(sanctions.join(" · "))}</span>` : ""} · <a href="../../${esc(letter.path)}">enforcement action (PDF)</a>${s.expired_from_state ? ` <span class="held-note">held in the ledger</span>` : ""}</li>`;
  });
  return { total: rows.length, html: `<ul class="near">\n${items.join("\n")}\n</ul>` };
}

function operatorPage(o) {
  const t = totals(o.facilities);
  const counties = [...new Set(o.facilities.map((f) => f.county))].sort().map(titleCase);
  const n = o.facilities.length;
  const record =
    `${t.inspections ? plural(t.inspections, "state inspection", "state inspections") : "no state inspections"} and ` +
    (t.actions ? plural(t.actions, "enforcement action", "enforcement actions") : "no enforcement actions") +
    (t.fines ? ` ($${fmtNum(t.fines)} in fines assessed)` : "") +
    ` on record ${sinceArchive(db.countyStart, [...new Set(o.facilities.map((f) => f.county))].sort())}`;
  const actions = actionList(o.facilities, 200);
  const sorted = [...o.facilities].sort((a, b) => a.name.localeCompare(b.name));
  return page({
    title: `${o.name}: inspection and enforcement records for ${n} facilities | The Care Ledger`,
    description: `${o.name} ${t.operating ? "is" : "was"} the operator of record for ${n} assisted living facilities in ${andList(counties)} ${counties.length === 1 ? "County" : "counties"}, Wisconsin: ${record}. Kept by Wausau Pilot & Review.`,
    path: `operator/${o.slug}/`,
    feed: LEDGER_FEED,
    body: `<article>
<h1>${esc(o.name)}</h1>
<p class="meta">Operator · ${n} facilities in the ledger${t.operating < n ? ` (${t.operating} operating)` : ""} · ${esc(andList(counties))} ${counties.length === 1 ? "County" : "counties"}</p>
<p class="lede">The state's roster names ${esc(o.name)} as the operator of ${apNum(n)} assisted living facilities${t.operating ? "" : `, ${n === 2 ? "both" : "all"} now closed,`} in the ${apNum(db.counties.length)} counties the ledger covers. Together they have ${esc(record)}. ${t.withAction === n ? `${n === 2 ? "Both" : `All ${apNum(n)}`} have at least one enforcement action.` : t.withAction ? `${apNum(t.withAction).replace(/^./, (c) => c.toUpperCase())} of the ${apNum(n)} ${t.withAction === 1 ? "has" : "have"} at least one enforcement action.` : ""}</p>
<p><a class="open" href="${SITE}#q=${encodeURIComponent(o.facilities[0].corporate_name)}">Open in the interactive Care Ledger</a></p>
<h2>Facilities</h2>
<ul class="near">
${sorted.map((f) => facilityItem(f, (x) => `${titleCase(x.city)}, ${titleCase(x.county)} County`)).join("\n")}
</ul>
${actions.total ? `<h2>Enforcement actions</h2>\n${actions.html}` : ""}
<h2>About this page</h2>
<p>An operator here is the corporate name on the state's roster. The ledger covers nine central Wisconsin counties only, so facilities the same operator runs elsewhere are not counted, and totals are not a ranking: a larger operator has more inspections. Fines are the amounts the state's letters assess; some are later reduced or appealed. <a href="${SITE}about/">How the Care Ledger works</a>.</p>
<p>Know something about these facilities? <a href="${esc(TIP_URL)}">Tell Wausau Pilot &amp; Review's reporters</a></p>
<p class="mono"><a href="../">All operators</a> · <a href="../../facility/">All ${db.facilities.length} facilities</a></p>
</article>`,
  });
}

function operatorIndexPage() {
  const rows = [...operators.values()]
    .sort((a, b) => b.facilities.length - a.facilities.length || a.name.localeCompare(b.name))
    .map((o) => {
      const t = totals(o.facilities);
      return `<li><a href="${o.slug}/">${esc(o.name)}</a> <span class="meta">${o.facilities.length} facilities${t.actions ? ` · <span class="enf">${plural(t.actions, "enforcement action", "enforcement actions")}${t.fines ? `, $${fmtNum(t.fines)}` : ""}</span>` : ""}</span></li>`;
    })
    .join("\n");
  return page({
    title: "Assisted living operators in central Wisconsin: inspection records | The Care Ledger",
    description: `Inspection and enforcement records for the ${operators.size} operators that run two or more assisted living facilities in Marathon County and the eight counties around it, kept by Wausau Pilot & Review.`,
    path: "operator/",
    feed: LEDGER_FEED,
    body: `<h1>Operators in The Care Ledger</h1>
<p class="lede">The ${operators.size} operators the state's roster names for two or more assisted living facilities in the ledger's ${apNum(db.counties.length)} counties, largest first. Counts cover those counties only and are not a ranking: a larger operator has more inspections.</p>
<ul class="near">
${rows}
</ul>
<p class="mono"><a href="../facility/">All ${db.facilities.length} facilities</a></p>`,
  }).replaceAll("../../", "../");
}

function countyPage(c) {
  const list = db.facilities.filter((f) => f.county === c).sort((a, b) => a.name.localeCompare(b.name));
  const t = totals(list);
  const name = titleCase(c);
  const since = fmtDate(windowStartOf(db.countyStart[c]));
  const share = Math.round((100 * t.withAction) / list.length);
  // Facilities cited at least once in each category, as the widget's chart counts.
  const cats = db.categories
    .map((cat) => [cat, list.filter((f) => f.categories.has(cat)).length])
    .filter(([, k]) => k)
    .sort((a, b) => b[1] - a[1]);
  const actions = actionList(list, 15);
  const ops = [...operators.values()].filter((o) => o.facilities.some((f) => f.county === c));
  return page({
    title: `${name} County assisted living: inspection and enforcement records | The Care Ledger`,
    description: `State inspection and enforcement records for the ${list.length} assisted living facilities in ${name} County, Wisconsin, since ${since}: ${plural(t.actions, "enforcement action", "enforcement actions")} at ${plural(t.withAction, "facility", "facilities")}${t.fines ? `, $${fmtNum(t.fines)} in fines assessed` : ""}. Kept by Wausau Pilot & Review.`,
    path: `county/${countySlug(c)}/`,
    feed: countyFeed(c),
    body: `<article>
<h1>${esc(name)} County assisted living</h1>
<p class="meta">${list.length} facilities in the ledger (${t.operating} operating) · records since ${esc(since)}</p>
<p class="lede">The ledger holds the state's inspection records since ${esc(since)} for the ${plural(list.length, "state-regulated assisted living facility", "state-regulated assisted living facilities")} in ${esc(name)} County: ${plural(t.inspections, "inspection", "inspections")} and ${plural(t.actions, "enforcement action", "enforcement actions")}${t.fines ? `, with $${fmtNum(t.fines)} in fines assessed` : ""}. ${t.withAction} of the ${list.length} facilities (${share}%) have at least one enforcement action.</p>
<p><a class="open" href="${SITE}#county=${esc(name)}">Open ${esc(name)} County in the interactive Care Ledger</a></p>
${cats.length ? `<h2>What inspectors cite</h2>
<ul class="near">
${cats.map(([cat, k]) => `<li>${esc(cat)} <span class="meta">${plural(k, "facility", "facilities")} cited at least once</span></li>`).join("\n")}
</ul>` : ""}
${actions.total ? `<h2>Latest enforcement actions</h2>\n${actions.html}${actions.total > 15 ? `\n<p class="mono">The 15 most recent of ${actions.total}. Each facility's page lists all of its own.</p>` : ""}` : ""}
<h2>Facilities</h2>
<ul class="near">
${list.map((f) => facilityItem(f, (x) => titleCase(x.city))).join("\n")}
</ul>
${ops.length ? `<h2>Operators with two or more facilities</h2>
<ul class="near">
${ops.sort((a, b) => a.name.localeCompare(b.name)).map((o) => `<li><a href="../../operator/${o.slug}/">${esc(o.name)}</a> <span class="meta">${o.facilities.filter((f) => f.county === c).length} here, ${o.facilities.length} in the ledger</span></li>`).join("\n")}
</ul>` : ""}
<p class="mono">Follow new enforcement actions in ${esc(name)} County by <a href="${SITE}${countyFeed(c).path}">RSS</a> · Other counties: ${db.counties.filter((x) => x !== c).map((x) => `<a href="../${countySlug(x)}/">${esc(titleCase(x))}</a>`).join(" · ")}</p>
<p>Know something about a facility here? <a href="${esc(TIP_URL)}">Tell Wausau Pilot &amp; Review's reporters</a></p>
</article>`,
  });
}

// ------------------------------------------------------------ the explainer
// "How a record disappears": one real facility's record, drawn from the
// data and told in steps as the reader scrolls — its inspections, its
// enforcement actions, its closure and the new license at its address,
// then the state's three-year window passing over it. Two lanes: what the
// state's search shows, what the ledger keeps. Every date and count is
// computed, so it stays true each Monday. Without JavaScript the steps
// read as plain text under the finished picture.
const STORY_LICENSE = "0016344"; // Acorn Hill, Mosinee

function explainerPage() {
  const f = db.byLicense[STORY_LICENSE];
  if (!f || !f.date_closed) throw new Error("the explainer's facility no longer fits its story");
  // The license that followed at the address: the open one, else the most
  // recently licensed (if it closes too, the story says so and still builds).
  const after = f.siblings.map((l) => db.byLicense[l]).filter(Boolean)
    .sort((a, b) => Number(a.closed) - Number(b.closed) || licensedOn(b).localeCompare(licensedOn(a)));
  const next = after[0];
  if (!next) throw new Error("the explainer's facility has no later license at its address");
  const name = smartTitle(f.name);
  const city = titleCase(f.city);
  const surveys = [...f.surveys].sort((a, b) => a.exit_date.localeCompare(b.exit_date));
  const actions = surveys.filter((s) => s.hasEnforcement);
  const fines = f.fineTotal;
  const substantiated = surveys.reduce((n, s) => n + (s.enr.substantiated || 0), 0);
  const held = surveys.filter((s) => s.expired_from_state);
  const listed = surveys.length - held.length;
  // Once the facility itself has left the search (expected about two years
  // after closing), the story's last step has happened: say so, and count
  // as "behind the three-year line" only what aged off before that.
  const gone = f.on_state_roster === false;
  const aged = held.filter((s) => !gone || !s.expired_on || s.expired_on < f.unlisted_on);
  // …and the three-year line stays where it stood that day: moving on, it
  // would shade inspections the story never saw age off.
  const windowStart = windowStartOf((gone && f.unlisted_on) || db.lastUpdated);
  const [cy, cm, cd] = f.date_closed.split("-").map(Number);
  const twoYears = `${cy + 2}-${String(cm).padStart(2, "0")}-${String(cd).padStart(2, "0")}`;
  const left = db.facilities.filter((o) => unlistedNote(o));

  // The picture: 400 x 236, time left to right.
  const W = 400, X0 = 16, X1 = 388;
  const t0 = Date.parse(`${surveys[0].exit_date.slice(0, 4)}-01-01`);
  const t1 = Date.parse(`${cy + 2}-12-31`);
  const x = (iso) => (X0 + ((Date.parse(iso) - t0) / (t1 - t0)) * (X1 - X0)).toFixed(1);
  const years = [];
  for (let y = new Date(t0).getUTCFullYear(); y <= cy + 2; y++) years.push(y);
  const LANE = { state: 62, ledger: 122, next: 182 };
  const dots = (lane, cls) =>
    surveys
      .map((s) => `<circle class="dot ${cls}${s.hasEnforcement ? " enf" : ""}${aged.includes(s) ? " aged" : ""}" cx="${x(s.exit_date)}" cy="${LANE[lane]}" r="${s.hasEnforcement ? 6 : 4.5}"/>`)
      .join("");
  const svg = `<svg id="story-svg" class="at1" viewBox="0 0 ${W} 236" role="img" aria-label="A timeline of ${esc(name)}'s ${surveys.length} inspections, ${actions.length} of them with enforcement actions, shown twice: as the state's search lists them and as the Care Ledger keeps them. The steps below describe it.">
<g class="axis">${years.map((y) => `<line x1="${x(`${y}-01-01`)}" y1="34" x2="${x(`${y}-01-01`)}" y2="206"/><text x="${(+x(`${y}-01-01`) + 3).toFixed(1)}" y="222">${y}</text>`).join("")}</g>
<rect class="g-window" x="${X0}" y="40" width="${(x(windowStart) - X0).toFixed(1)}" height="44"/>
<line class="g-window" x1="${x(windowStart)}" y1="36" x2="${x(windowStart)}" y2="88"/>
<text class="g-window lab" x="${(+x(windowStart) + 4).toFixed(1)}" y="46">${gone ? "the three-year line" : "three years ago"} ▸</text>
<text class="lane" x="${X0}" y="32">THE STATE'S SEARCH</text>
<line class="rail" x1="${X0}" y1="${LANE.state}" x2="${X1}" y2="${LANE.state}"/>
${dots("state", "st")}
<g class="g-closed"><line x1="${x(f.date_closed)}" y1="48" x2="${x(f.date_closed)}" y2="196"/><text class="lab" x="${(x(f.date_closed) - 4).toFixed(1)}" y="100" text-anchor="end">license closed</text></g>
<g class="g-ledger"><text class="lane sepia" x="${X0}" y="108">THE CARE LEDGER</text>
<line class="rail" x1="${X0}" y1="${LANE.ledger}" x2="${X1}" y2="${LANE.ledger}"/>
${dots("ledger", "kept")}</g>
<g class="g-next"><text class="lane" x="${(+x(f.date_closed) + 4).toFixed(1)}" y="168">NEW LICENSE, SAME ADDRESS</text>
<line class="rail" x1="${x(f.date_closed)}" y1="${LANE.next}" x2="${X1}" y2="${LANE.next}"/>
${next.surveys.map((s) => `<circle class="dot${s.hasEnforcement ? " enf" : ""}" cx="${x(s.exit_date)}" cy="${LANE.next}" r="${s.hasEnforcement ? 6 : 4.5}"/>`).join("")}</g>
<g class="g-gone"><line x1="${x(twoYears)}" y1="40" x2="${x(twoYears)}" y2="88"/><text class="lab" x="${(x(twoYears) - 4).toFixed(1)}" y="46" text-anchor="end">two years closed</text></g>
</svg>`;

  const steps = [
    [`One facility's public record`,
      `${name} is ${/^[aeiou]/i.test(TYPE_FULL[f.typeAbbr]) ? "an" : "a"} ${TYPE_FULL[f.typeAbbr].toLowerCase()} in ${city} with ${f.capacity} apartments. Each dot is a state inspection: ${apNum(surveys.length)} between ${fmtDate(surveys[0].exit_date)} and ${fmtDate(surveys.at(-1).exit_date)}. Wisconsin posts them in an online search any family can use.`],
    [`${apNum(actions.length).replace(/^./, (c) => c.toUpperCase())} ended in enforcement`,
      `The red dots are inspections after which the state took an enforcement action: orders to fix problems and ${fines ? `$${fmtNum(fines)} in fines` : "no fines"}. ${substantiated ? `${apNum(substantiated).replace(/^./, (c) => c.toUpperCase())} ${substantiated === 1 ? "complaint was" : "complaints were"} substantiated along the way.` : ""}`],
    [`The license closes. A new one opens.`,
      `On ${fmtDate(f.date_closed)}, the license held by ${smartTitle(f.corporate_name)} closed. ${licensedOn(next) === f.date_closed ? "The same day" : `On ${fmtDate(licensedOn(next))}`}, the state licensed ${smartTitle(next.corporate_name)} at the same address${next.capacity === f.capacity ? `, for the same ${f.capacity} apartments` : ""}, as ${smartTitle(next.name)}. The new license has ${next.enforcementCount ? plural(next.enforcementCount, "enforcement action", "enforcement actions") : "no enforcement actions"} on record so far${next.closed ? `, and has since closed too${next.date_closed ? ` (${fmtDate(next.date_closed)})` : ""}` : ""}. The old license's history stays with the old license.`],
    [`The state shows three years. Then it stops.`,
      `The state's search lists only the past three years of inspections, and the line moves forward every day. ${aged.length ? `${apNum(aged.length).replace(/^./, (c) => c.toUpperCase())} of ${name}'s inspections ${gone ? "had" : aged.length === 1 ? "has" : "have"} already passed behind it${gone ? " when the facility left the search" : ""}${aged.some((s) => s.hasEnforcement) ? `, ${aged.filter((s) => s.hasEnforcement).length === aged.length ? (aged.length === 1 ? "one that led to an enforcement action" : aged.length === 2 ? "both of which led to enforcement actions" : "all of which led to enforcement actions") : `${apNum(aged.filter((s) => s.hasEnforcement).length)} of which led to enforcement actions`}` : ""}. A family searching today will not find ${aged.length === 1 ? "it" : "them"}.` : "None of its inspections has passed behind it yet."} The documents still exist on the state's server, but nothing in the search points to them.`],
    [`The ledger keeps what the search drops`,
      `The Care Ledger reads the state's search every Monday and keeps every record it has ever seen. All ${apNum(surveys.length)} of ${name}'s inspections are here, with every report and enforcement letter, marked "held in the ledger" once the state stops listing them.`],
    [gone ? `Then the facility itself vanished` : `And a closed facility can vanish whole`,
      gone
        ? `Closed facilities do not stay in the state's search indefinitely. ${name} left it too: the state last listed it ${fmtDate(f.last_seen)}, about two years after its license closed, and the ${apNum(surveys.length - aged.length)} ${surveys.length - aged.length === 1 ? "inspection" : "inspections"} still listed went with it${left.length > 1 ? `. It is one of ${apNum(left.length)} closed facilities the ledger has watched leave that way` : ""}. Nothing about ${name}'s record can be found in the state's search now. All of it is here.`
        : `${left.length ? `Closed facilities do not stay in the state's search indefinitely. The ${apNum(left.length)} the ledger has watched leave each dropped out about two years after closing, however recent its records.` : "Closed facilities may not stay in the state's search indefinitely."} If ${name} follows, the ${apNum(listed)} ${listed === 1 ? "inspection" : "inspections"} the state still lists will leave its search around ${fmtDate(twoYears)}. That is the ledger's observation, not a rule the state has confirmed. Either way, the record stays here.`],
  ];

  const head = `<style>
.story-pic{position:sticky;top:0;background:#fff;padding:10px 0 8px;border-bottom:1px solid var(--line);z-index:1}
#story-svg{display:block;width:100%;height:auto;max-height:46vh}
#story-svg text{font:600 11px Oswald,"Helvetica Neue",Arial,sans-serif;letter-spacing:.06em;fill:var(--muted)}
#story-svg text.lane{fill:var(--ink)}#story-svg text.sepia{fill:var(--sepia)}#story-svg text.lab{font-weight:500;letter-spacing:.02em}
#story-svg .axis line{stroke:var(--line);stroke-width:1}
#story-svg .rail{stroke:#c9c9c9;stroke-width:1.5}
#story-svg .dot{fill:#6c6c6c;stroke:#fff;stroke-width:1.5;transition:fill .5s,opacity .6s}
#story-svg.at2 .dot.enf{fill:var(--red)}
#story-svg .g-closed line,#story-svg .g-gone line{stroke:var(--ink);stroke-width:1.5;stroke-dasharray:3 3}
#story-svg rect.g-window{fill:var(--sepia-wash)}#story-svg line.g-window{stroke:var(--sepia);stroke-width:1.5;stroke-dasharray:4 3}
#story-svg text.g-window{fill:var(--sepia)}
#story-svg .g-closed,#story-svg .g-next,#story-svg .g-window,#story-svg .g-ledger,#story-svg .g-gone{opacity:0;transition:opacity .6s}
#story-svg.at3 .g-closed,#story-svg.at3 .g-next,#story-svg.at4 .g-window,#story-svg.at5 .g-ledger,#story-svg.at6 .g-gone{opacity:1}
#story-svg.at4 .dot.st.aged,#story-svg.at6 .dot.st{opacity:.13}
#story-svg .dot.kept{stroke:var(--sepia-wash)}
.story-steps{list-style:none;margin:0;padding:0;counter-reset:step}
.story-steps li{min-height:62vh;padding:26px 0 10px 14px;counter-increment:step;border-left:3px solid transparent;transition:border-color .4s}
.story-steps li.on{border-left-color:var(--teal)}
.story-steps li::before{content:counter(step);font:700 12px/1 Oswald,sans-serif;letter-spacing:.14em;color:var(--muted)}
.story-steps h2{border:0;padding:0;margin:6px 0 8px;font-size:22px;letter-spacing:.01em;line-height:1.15}
.story-steps p{margin:0;font-size:16px;max-width:36em}
.story-steps li:last-child{min-height:34vh}
.no-js .story-steps li{min-height:0}
@media (prefers-reduced-motion:reduce){#story-svg *{transition:none!important}.story-steps li{transition:none}}
@media print{.story-pic{position:static}.story-steps li{min-height:0}}
</style>`;

  return page({
    title: "How a record disappears | The Care Ledger",
    description: `Wisconsin's public search shows three years of assisted living inspections, then stops. One facility's record, step by step: ${name} in ${city}, ${plural(surveys.length, "inspection", "inspections")}, ${plural(actions.length, "enforcement action", "enforcement actions")}, a closed license and a new one at the same address.`,
    path: "explainer/how-a-record-disappears/",
    feed: LEDGER_FEED,
    head,
    body: `<article class="no-js" id="story">
<h1>How a record disappears</h1>
<p class="lede">Wisconsin inspects every assisted living facility and posts what it finds. But its public search forgets. This is what that looks like for one real facility, from the state's own records as of ${esc(fmtDate(db.lastUpdated))}.</p>
<div class="story-pic">${svg}</div>
<ol class="story-steps">
${steps.map(([h, p], i) => `<li data-step="${i + 1}"><h2>${esc(h)}</h2><p>${esc(p)}</p></li>`).join("\n")}
</ol>
<h2>See the records</h2>
<p><a class="open" href="../../facility/${slug(f)}/">${esc(name)}: every report and letter</a></p>
<p><a href="../../facility/${slug(next)}/">${esc(smartTitle(next.name))}</a>, the license at the same address now · <a href="${SITE}">Look up any facility in the Care Ledger</a> · <a href="${SITE}about/">How the ledger works</a></p>
<p>Know something about a facility? <a href="${esc(TIP_URL)}">Tell Wausau Pilot &amp; Review's reporters</a></p>
</article>
<script>
(function () {
  var story = document.getElementById("story"), svg = document.getElementById("story-svg");
  var steps = [].slice.call(document.querySelectorAll(".story-steps li"));
  if (!("IntersectionObserver" in window)) { svg.setAttribute("class", "at1 at2 at3 at4 at5 at6"); return; }
  story.classList.remove("no-js");
  function show(n) {
    var c = []; for (var i = 1; i <= n; i++) c.push("at" + i);
    svg.setAttribute("class", c.join(" "));
    steps.forEach(function (li) { li.classList.toggle("on", +li.dataset.step === n); });
  }
  // The step crossing a line just below the picture drives it.
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) { if (e.isIntersecting) show(+e.target.dataset.step); });
  }, { rootMargin: "-55% 0px -44% 0px" });
  steps.forEach(function (li) { io.observe(li); });
  show(1);
})();
</script>`,
  }).replace('<svg id="story-svg" class="at1"', '<svg id="story-svg" class="at1 at2 at3 at4 at5 at6"');
}

let written = 0;
for (const f of db.facilities) {
  const dir = join(dist, "facility", slug(f));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), facilityPage(f));
  writeFileSync(join(dir, "feed.xml"), facilityFeed(f));
  if (!f.closed) {
    mkdirSync(join(dir, "tour"), { recursive: true });
    writeFileSync(join(dir, "tour", "index.html"), tourPage(f));
  }
  written++;
}

// What each facility's share card says, from the same shape() as its page,
// for scripts/facility-cards.py (Pillow) to draw into dist/og/<slug>.png.
mkdirSync(join(dist, "og"), { recursive: true });
writeFileSync(
  join(dist, "og", "cards.json"),
  JSON.stringify(
    db.facilities.map((f) => ({
      slug: slug(f),
      name: smartTitle(f.name),
      kind: TYPE_FULL[f.typeAbbr] || f.typeAbbr,
      place: `${titleCase(f.city)}, ${titleCase(f.county)} County`,
      inspections: f.surveys.length,
      enforcement: f.enforcementCount,
      fines: f.fineTotal,
      held: f.heldCount,
      closed: f.closed,
      since: fmtDate(windowStartOf(db.countyStart[f.county])),
    }))
  )
);
writeFileSync(join(dist, "facility", "index.html"), indexPage());
mkdirSync(join(dist, "about"), { recursive: true });
writeFileSync(join(dist, "about", "index.html"), aboutPage());
for (const o of operators.values()) {
  mkdirSync(join(dist, "operator", o.slug), { recursive: true });
  writeFileSync(join(dist, "operator", o.slug, "index.html"), operatorPage(o));
}
writeFileSync(join(dist, "operator", "index.html"), operatorIndexPage());
mkdirSync(join(dist, "explainer", "how-a-record-disappears"), { recursive: true });
writeFileSync(join(dist, "explainer", "how-a-record-disappears", "index.html"), explainerPage());
for (const c of db.counties) {
  mkdirSync(join(dist, "county", countySlug(c)), { recursive: true });
  writeFileSync(join(dist, "county", countySlug(c), "index.html"), countyPage(c));
}

// The ledger described as a schema.org Dataset on its main page, for
// Google Dataset Search, where researchers and reporters look for public
// records data. Written at build time so dateModified is the data's own.
const earliest = db.counties.map((c) => windowStartOf(db.countyStart[c])).sort()[0];
const dataset = {
  "@context": "https://schema.org",
  "@type": "Dataset",
  name: "The Care Ledger: Wisconsin assisted living inspection and enforcement records",
  description:
    `Every state inspection report, enforcement letter and plan of correction for the ${db.facilities.length} ` +
    `state-regulated assisted living facilities in Marathon, Clark, Langlade, Lincoln, Portage, Shawano, Taylor, ` +
    `Waupaca and Wood counties, Wisconsin, archived weekly from the Wisconsin Department of Health Services ` +
    `Division of Quality Assurance and kept after the state's three-year Provider Search window drops them.`,
  url: SITE,
  sameAs: "https://github.com/RowanFlynnPilot/wpr-care-ledger",
  creator: { "@type": "NewsMediaOrganization", name: "Wausau Pilot & Review", url: "https://wausaupilotandreview.com/" },
  isAccessibleForFree: true,
  temporalCoverage: `${earliest}/..`,
  spatialCoverage: { "@type": "Place", name: "Marathon County and eight neighboring counties, Wisconsin, USA" },
  dateModified: db.lastUpdated,
  distribution: ["facilities", "surveys", "enrichment"].map((name) => ({
    "@type": "DataDownload",
    encodingFormat: "application/json",
    contentUrl: `${SITE}data/${name}.json`,
  })),
};
const indexPath = join(dist, "index.html");
writeFileSync(
  indexPath,
  readFileSync(indexPath, "utf8").replace(
    "</head>",
    `<link rel="canonical" href="${SITE}" />\n` +
      `<link rel="alternate" type="application/atom+xml" title="${LEDGER_FEED.title}" href="${SITE}${LEDGER_FEED.path}" />\n` +
      `<script type="application/ld+json">${JSON.stringify(dataset).replace(/</g, "\\u003c")}</script>\n</head>`
  )
);

// Every enforcement action, dated by when the ledger first saw its letter
// (a Notice and Order often posts weeks after its inspection's report), so
// each week's new ones lead the feed. A county's first capture brought in
// its history at once; those keep that date, newest inspections first.
const actions = db.facilities
  .flatMap((f) =>
    f.surveys
      .filter((s) => s.hasEnforcement)
      .map((s) => {
        const letter = s.docs.find((d) => d.kind === "enforcement");
        return { f, s, letter, found: s.documents_first_seen?.[letter.column] || s.first_seen };
      })
  )
  .sort((a, b) => b.found.localeCompare(a.found) || b.s.exit_date.localeCompare(a.s.exit_date));

// ------------------------------------------------------ the weekly card
// What the latest Monday update added, for social posts and newsletters:
// social/week.json (drawn into week-square.png and week-wide.png by
// scripts/facility-cards.py), a ready caption, and social/ — a page for
// the newsroom with both images, the caption and the alt text. "New" is
// the feeds' rule: the ledger first saw the enforcement letter this run,
// and never a county's first capture. CARD_WEEK=YYYY-MM-DD redraws an
// earlier week (for testing; the published card is always the latest).
const week = process.env.CARD_WEEK || db.lastUpdated;
const settled = (f) => db.countyStart[f.county] < week;
const weekActions = actions.filter((a) => a.found === week && settled(a.f));
const weekCard = {
  week,
  label: fmtDate(week),
  actions: weekActions.map(({ f, s }) => ({
    name: smartTitle(f.name),
    city: titleCase(f.city),
    fine: s.enr.fine || 0,
    accruing: s.enr.sanctions.includes("Accruing forfeiture"),
    orders: s.enr.sanctions.filter((x) => SANCTION_LABELS[x]).map((x) => SANCTION_LABELS[x]),
  })),
  fines: weekActions.reduce((n, { s }) => n + (s.enr.fine || 0), 0),
  inspections: db.facilities.filter(settled).flatMap((f) => f.surveys).filter((s) => s.first_seen === week).length,
  stopped: db.facilities.flatMap((f) => f.surveys).filter((s) => s.expired_on === week).length,
  // Of those, the ones that left because their closed facility dropped out
  // of the search, whatever their age: the three-year window didn't do it.
  withClosed: db.facilities.filter((f) => f.unlisted_on === week).flatMap((f) => f.surveys).filter((s) => s.expired_on === week).length,
  total: actions.length,
  facilities: db.facilities.length,
};
{
  const n = weekCard.actions.length;
  const names = weekCard.actions.map((a) => `${a.name} (${a.city})`);
  const caption = n
    ? `New this week in the Care Ledger: the state posted ${apNum(n)} enforcement ${n === 1 ? "action" : "actions"} against ${n === 1 ? "an assisted living facility" : "assisted living facilities"} in central Wisconsin${weekCard.fines ? `, with $${fmtNum(weekCard.fines)} in fines` : ""}: ${andList(names.slice(0, 4))}${n > 4 ? ` and ${apNum(n - 4)} more` : ""}. Read each letter and look up any facility: ${SITE}`
    : weekCard.stopped
      ? `${apNum(weekCard.stopped).replace(/^./, (c) => c.toUpperCase())} assisted living inspection ${weekCard.stopped === 1 ? "record" : "records"} left Wisconsin's public search this week${weekCard.withClosed ? ". The state's search stops listing older inspections and, in time, closed facilities" : ": the state lists only three years"}. The Care Ledger keeps ${weekCard.stopped === 1 ? "it" : "them"}, with every report and enforcement letter for ${weekCard.facilities} facilities in nine central Wisconsin counties. No new enforcement actions were posted this week. Look up any facility: ${SITE}`
    : `No new enforcement actions were posted this week for assisted living in central Wisconsin. The Care Ledger keeps ${fmtNum(weekCard.total)} of them for ${weekCard.facilities} facilities in nine counties, including records the state no longer lists. Look up any facility: ${SITE}`;
  const alt = n
    ? `The Care Ledger, week of ${weekCard.label}: ${n} new enforcement ${n === 1 ? "action" : "actions"}. ${weekCard.actions.slice(0, 4).map((a) => `${a.name}, ${a.city}${a.fine ? `, $${fmtNum(a.fine)} forfeiture` : ""}`).join("; ")}.`
    : weekCard.stopped
      ? `The Care Ledger, week of ${weekCard.label}: ${weekCard.stopped} ${weekCard.stopped === 1 ? "record" : "records"} left the state's search, all kept in the Care Ledger. No new enforcement actions this week.`
      : `The Care Ledger, week of ${weekCard.label}: no new enforcement actions this week.`;
  mkdirSync(join(dist, "social"), { recursive: true });
  writeFileSync(join(dist, "social", "week.json"), JSON.stringify(weekCard));
  writeFileSync(join(dist, "social", "week.txt"), `${caption}\n\nAlt text: ${alt}\n`);
  writeFileSync(
    join(dist, "social", "index.html"),
    page({
      title: `This week's card, ${weekCard.label} | The Care Ledger`,
      description: "The Care Ledger's weekly social card, caption and alt text, redrawn after each Monday update.",
      path: "social/",
      feed: LEDGER_FEED,
      head: `<meta name="robots" content="noindex"><style>.cards img{display:block;max-width:100%;height:auto;border:1px solid var(--line);margin:8px 0 4px}pre{white-space:pre-wrap;font:14px/1.6 Merriweather,Georgia,serif;border:1px solid var(--line);padding:12px;margin:8px 0}</style>`,
      body: `<h1>This week's card</h1>
<p class="lede">For social posts and the newsletter, redrawn after every Monday update. Week of ${esc(weekCard.label)}: ${n ? plural(n, "new enforcement action", "new enforcement actions") : "no new enforcement actions"}, ${plural(weekCard.inspections, "new inspection report", "new inspection reports")}.</p>
<h2>Images</h2>
<div class="cards">
<img src="week-square.png" width="1080" height="1080" alt="${esc(alt)}">
<p class="mono"><a href="week-square.png" download>Square, 1080 × 1080</a> (Facebook, Instagram)</p>
<img src="week-wide.png" width="1200" height="630" alt="${esc(alt)}">
<p class="mono"><a href="week-wide.png" download>Wide, 1200 × 630</a> (link previews, newsletter)</p>
</div>
<h2>Caption</h2>
<pre>${esc(caption)}</pre>
<h2>Alt text</h2>
<pre>${esc(alt)}</pre>
<p class="mono">New means the state posted the enforcement letter since last Monday's update. Check each letter before posting: <a href="${SITE}feed.xml">the feed</a> links them newest first.</p>`,
    }).replaceAll("../../", "../")
  );
}

function atom(feed, items) {
  const stamp = (d) => `${d}T12:00:00Z`;
  const entries = items.slice(0, 50).map(({ f, s, letter, found }) => {
    const name = smartTitle(f.name);
    const fine = s.enr.fine
      ? `$${fmtNum(s.enr.fine)} forfeiture${s.enr.sanctions.includes("Accruing forfeiture") ? " (accruing)" : ""}`
      : "";
    const sanctions = s.enr.sanctions.filter((x) => SANCTION_LABELS[x]).map((x) => SANCTION_LABELS[x]);
    const summary = [
      `${surveyLabel(s.survey_type)} ended ${fmtDate(s.exit_date)}, ${titleCase(f.city)}, ${titleCase(f.county)} County.`,
      fine && `Assessed: ${fine}.`,
      sanctions.length && `${sanctions.join("; ")}.`,
      s.enr.citations.length && `Cited: ${citeSummary(s.enr.citations)}.`,
      `Enforcement letter: ${SITE}${letter.path}`,
    ]
      .filter(Boolean)
      .join(" ");
    return `<entry>
  <title>${esc(`${name}: enforcement action${fine ? `, ${fine}` : ""}`)}</title>
  <link href="${esc(`${SITE}facility/${slug(f)}/`)}"/>
  <id>${esc(`tag:rowanflynnpilot.github.io,2026:care-ledger/${s.id.replaceAll("|", "/")}`)}</id>
  <published>${stamp(found)}</published>
  <updated>${stamp(found)}</updated>
  <summary type="text">${esc(summary)}</summary>
</entry>`;
  });
  return atomDoc({
    ...feed,
    subtitle: "State enforcement actions against assisted living facilities, as Wausau Pilot & Review's Care Ledger finds them each week.",
    link: SITE,
    updated: items[0]?.found || db.lastUpdated,
    entries,
  });
}

function atomDoc({ title, subtitle, path, link, updated, entries }) {
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<title>${esc(title)}</title>
<subtitle>${esc(subtitle)}</subtitle>
<link rel="self" href="${esc(SITE + path)}"/>
<link href="${esc(link)}"/>
<id>${esc(SITE + path)}</id>
<updated>${updated}T12:00:00Z</updated>
<author><name>Wausau Pilot &amp; Review</name><uri>https://wausaupilotandreview.com/</uri></author>
${entries.join("\n")}
</feed>
`;
}

// Follow one facility: facility/<slug>/feed.xml lists everything the ledger
// has seen happen to its record, newest first by the day the ledger saw it
// — a new inspection, a document posted later (an enforcement letter often
// follows its report by weeks), a document the state replaced, a record or
// the facility itself leaving the state's search, a closure. A family with
// someone living there, or a reporter, subscribes once. Ids never change.
function facilityFeed(f) {
  const name = smartTitle(f.name);
  const page = `${SITE}facility/${slug(f)}/`;
  const tag = (s, part) => `tag:rowanflynnpilot.github.io,2026:care-ledger/${s.id.replaceAll("|", "/")}${part ? `/${part}` : ""}`;
  const fineOf = (s, fine = s.enr.fine) => (fine ? `$${fmtNum(fine)} forfeiture${s.enr.sanctions.includes("Accruing forfeiture") ? " (accruing)" : ""}` : "");
  // An entry says what the ledger saw that day. A record's figures come
  // from its documents' latest versions, so the first entry of a record
  // the state later rewrote gives the original forfeiture and links the
  // originals (the newer entry says what changed), and what a report found
  // is told with the report: on the first entry only if it came that day.
  const found = (s) => [
    s.enr.substantiated && (s.enr.substantiated === 1 ? "Complaint substantiated." : `${apNum(s.enr.substantiated).replace(/^./, (c) => c.toUpperCase())} complaints substantiated.`),
    s.enr.citations.length ? `Cited: ${citeSummary(s.enr.citations)}.` : "",
    repeatSummary(s.enr.citations) && `Called a repeat by the inspector: ${repeatSummary(s.enr.citations)}.`,
  ];
  const events = [];
  for (const s of f.surveys) {
    const what = `${surveyLabel(s.survey_type).toLowerCase()} that ended ${fmtDate(s.exit_date)}`;
    const late = (d) => (s.documents_first_seen?.[d.column] || s.first_seen) > s.first_seen;
    const withIt = s.docs.filter((d) => !late(d));
    const letter = withIt.some((d) => d.kind === "enforcement");
    const firstFine = fineOf(s, s.revision ? s.revision.was.fine : s.enr.fine);
    const told = (d) => (d.kind === "sod" && !s.revision ? found(s) : []);
    events.push({
      found: s.first_seen,
      order: s.exit_date,
      id: tag(s),
      title: `${name}: ${surveyLabel(s.survey_type).toLowerCase()}, ended ${fmtDate(s.exit_date)}${letter ? `, with an enforcement action${firstFine ? ` (${firstFine})` : ""}` : ""}`,
      summary: [
        ...withIt.flatMap(told),
        ...withIt.map((d) => `${DOC_LABELS[d.kind]}: ${SITE}${d.original || d.path}`),
        s.revision && withIt.length ? "The state later replaced these documents; a newer entry says what changed." : "",
      ].filter(Boolean).join(" ") || "The state lists this inspection with no documents.",
    });
    for (const d of s.docs.filter(late)) {
      events.push({
        found: s.documents_first_seen[d.column],
        order: s.exit_date,
        id: tag(s, d.column),
        title: `${name}: ${DOC_LABELS[d.kind].toLowerCase()} posted for the ${what}${d.kind === "enforcement" && firstFine ? ` (${firstFine})` : ""}`,
        summary: [...told(d), `${DOC_LABELS[d.kind]}: ${SITE}${d.original || d.path}`].filter(Boolean).join(" "),
      });
    }
    // One entry for each day the ledger found a replacement; what changed
    // (original to current) is told on the latest.
    const revisedOn = [...new Set(Object.values(s.revisions || {}).flat().map((r) => r.first_seen))].sort();
    for (const revised of revisedOn) {
      events.push({
        found: revised,
        order: s.exit_date,
        id: tag(s, `revised-${revised}`),
        title: `${name}: the state replaced documents for the ${what}`,
        summary: `${revised === revisedOn.at(-1) && revisionChanges(s.revision) ? `What changed: ${revisionChanges(s.revision)}. ` : ""}The originals are kept in the ledger.`,
      });
    }
    if (s.expired_from_state && s.expired_on) {
      events.push({
        found: s.expired_on,
        order: s.exit_date,
        id: tag(s, "no-longer-listed"),
        title: `${name}: the state's search no longer lists the ${what}`,
        summary: "The record and its documents are kept in the ledger.",
      });
    }
  }
  const own = (found, part, title, summary) =>
    found && events.push({ found, order: "9", id: `tag:rowanflynnpilot.github.io,2026:care-ledger/${f.license}/${part}`, title, summary });
  own(f.closed_seen, "closed", `${name}: the state's roster shows the license closed ${fmtDate(f.date_closed)}`, "Its inspection records stay in the ledger.");
  own(f.unlisted_on, "unlisted", `${name}: no longer listed in the state's Provider Search`, `The state last listed it ${fmtDate(f.last_seen)}. Its records are kept in the ledger.`);
  events.sort((a, b) => b.found.localeCompare(a.found) || b.order.localeCompare(a.order));
  return atomDoc({
    title: `${name} (${titleCase(f.city)}): state inspection records`,
    subtitle: `Everything new on this facility's record in Wausau Pilot & Review's Care Ledger: inspections, enforcement actions, and changes in what the state lists.`,
    path: `facility/${slug(f)}/feed.xml`,
    link: page,
    updated: events[0]?.found || f.first_seen,
    entries: events.slice(0, 50).map((e) => `<entry>
  <title>${esc(e.title)}</title>
  <link href="${esc(page)}"/>
  <id>${esc(e.id)}</id>
  <published>${e.found}T12:00:00Z</published>
  <updated>${e.found}T12:00:00Z</updated>
  <summary type="text">${esc(e.summary)}</summary>
</entry>`),
  });
}

writeFileSync(join(dist, LEDGER_FEED.path), atom(LEDGER_FEED, actions));
mkdirSync(join(dist, "feed"), { recursive: true });
for (const c of db.counties) {
  writeFileSync(join(dist, countyFeed(c).path), atom(countyFeed(c), actions.filter((a) => a.f.county === c)));
}

// A facility page's lastmod is the last day its record changed — a new
// inspection or document, a state revision, a record aging off, a document
// the state stopped serving — not every Monday: search engines learn to
// ignore a lastmod that is always today.
const changedOn = (f) =>
  [f.first_seen, f.closed_seen, f.unlisted_on, ...f.surveys.flatMap((s) => [
    s.first_seen, s.expired_on,
    ...Object.values(s.documents_first_seen || {}),
    ...Object.values(s.documents_gone || {}),
    ...Object.values(s.revisions || {}).flat().map((r) => r.first_seen),
  ])].filter(Boolean).sort().at(-1);
const entries = [
  [SITE, db.lastUpdated], [`${SITE}about/`, db.lastUpdated], [`${SITE}facility/`, db.lastUpdated],
  [`${SITE}explainer/how-a-record-disappears/`, db.lastUpdated],
  ...db.facilities.map((f) => [`${SITE}facility/${slug(f)}/`, changedOn(f)]),
  ...db.facilities.filter((f) => !f.closed).map((f) => [`${SITE}facility/${slug(f)}/tour/`, changedOn(f)]),
  [`${SITE}operator/`, db.lastUpdated],
  // A group page changes when any of its facilities' records does.
  ...[...operators.values()].map((o) => [`${SITE}operator/${o.slug}/`, o.facilities.map(changedOn).sort().at(-1)]),
  ...db.counties.map((c) => [`${SITE}county/${countySlug(c)}/`, db.facilities.filter((f) => f.county === c).map(changedOn).sort().at(-1)]),
];
const urls = entries.map(([u]) => u);
writeFileSync(
  join(dist, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    entries.map(([u, d]) => `  <url><loc>${esc(u)}</loc><lastmod>${d}</lastmod></url>`).join("\n") +
    "\n</urlset>\n"
);
console.log(`wrote ${written} facility pages, the facility index, and sitemap.xml (${urls.length} URLs)`);

// What inspectors wrote, searchable in the widget's Reports view: each
// statement of deficiency's findings (data/narratives.json, from enrich.py),
// latest version, in a Pagefind index — static files a reader's browser
// loads in slices as it searches, never the whole text. One record per
// report (`reports`, above); `lic` lets the widget narrow results to the
// facilities in view.
const { index } = await createIndex();
for (const { f, s, sod, content, url } of reports) {
  const { errors } = await index.addCustomRecord({
    url,
    content,
    language: "en",
    // Not `title`: Pagefind searches a record's title, and "resident"
    // matched 32 reports through names like Stone Crest Residence.
    meta: {
      facility: smartTitle(f.name),
      lic: f.license,
      city: titleCase(f.city),
      inspection: surveyLabel(s.survey_type),
      date: s.exit_date,
      pdf: sod.path,
    },
    filters: { lic: [f.license] },
    sort: { date: s.exit_date },
  });
  if (errors.length) throw new Error(`report index, ${sod.path}: ${errors.join("; ")}`);
}
await index.writeFiles({ outputPath: join(dist, "pagefind") });
await closePagefind();
// Pagefind keeps one record per address: every report must have arrived.
const { page_count } = JSON.parse(readFileSync(join(dist, "pagefind", "pagefind-entry.json"), "utf8")).languages.en;
if (page_count !== reports.length) {
  throw new Error(`report index holds ${page_count} of ${reports.length} reports`);
}
console.log(`indexed the text of ${reports.length} inspection reports`);

// Every word in the indexed text, most widely used first. Pagefind falls
// back to ever-shorter prefixes when a word isn't in its index
// ("xyzzyplugh" matched the "X" in "Administrator X" in 20 reports), so
// the widget searches only for words the reports contain, and suggests the
// nearest ones otherwise (`knownWord()` in App.jsx).
const df = new Map();
for (const { content } of reports) {
  for (const w of new Set(content.toLowerCase().match(/[a-z0-9]+/g))) df.set(w, (df.get(w) || 0) + 1);
}
writeFileSync(
  join(dist, "pagefind", "words.json"),
  JSON.stringify([...df].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([w]) => w))
);

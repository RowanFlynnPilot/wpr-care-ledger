# wpr-care-ledger

The Care Ledger — permanent archive of Wisconsin DQA oversight records for
every assisted living facility in Marathon County and the eight counties
around it (Clark, Langlade, Lincoln, Portage, Shawano, Taylor, Waupaca,
Wood). The state's Provider Search only shows the past three years;
enforcement history quietly ages off the public record. This repo archives
it forever.

## Philosophy

One correct path, no fallbacks, fail fast and loud, surgical changes, no
overengineering. Same rules as every other WPR repo.

## Architecture

Python scraper → GitHub Actions weekly cron → static JSON + PDF archive in
repo → React/Vite widget → GitHub Pages → WordPress iframe. The standard
WPR pattern. No database, no server, no external storage — Git *is* the
permanent archive (~40 MB initial, grows ~15–20 MB/year at county scale).

## Data source

WI DHS Division of Quality Assurance (DQA) Provider Search:
`https://www.forwardhealth.wi.gov/WIPortal/Subsystem/Public/DQAProviderSearch.aspx`

- Classic ASP.NET WebForms (VIEWSTATE + `__doPostBack`). Plain `requests`
  replay — no JavaScript engine, no proxies, no Playwright. Friendliest
  government target in the WPR portfolio.
- Updated weekly on **Sunday**. Cron runs Monday.
- Shows survey history from the **past three years only**. Everything the
  scraper has ever seen is retained here with `first_seen` / `last_seen` /
  `expired_from_state` flags. Rows never delete.
- Provider types covered: Adult Family Home (3–4 bed), Community Based
  Residential Facility, Residential Care Apartment Complex. Closed
  facilities included (`IndIncludeClosed`) — closures after enforcement are
  part of the story. Nursing homes are excluded (currently disabled in the
  tool during the state's CMS system transition, and out of scope).

### Counties

`COUNTIES` in `fetch.py` maps each county as the roster export spells it
(`MARATHON`) to its County-dropdown code (`2744`). Marathon since
2026-07-12; its eight neighbors since 2026-10-07 (211 facilities; Wood 70,
Portage 36, Clark 29, Waupaca 27, Shawano 25, Lincoln 12, Langlade 8,
Taylor 4). Each county is searched in its own session (the export and the
grid's viewstate belong to the session's latest search), and its roster
must contain only that county — a check that catches a wrong code. Each
county's archive starts at the state's window on its first capture, so a
county's first capture is never "new" (digest alerts, widget stamps).
**Never drop a county from the list:** its facilities would read as off
the roster and its records as aged off, when only the ledger stopped
looking. The results grid isn't paged despite the 50-row setting (Wood's
70 all list); if it ever pages, the missing-key check fails the run.

### The postback dance (documented so nobody rediscovers it)

1. GET `DQAProviderSearch.aspx`, POST county-change postback
   (`__EVENTTARGET = …$County`, e.g. Marathon = value `2744`) — server-side
   city-list population, required before search. Done per county.
2. POST search (`__EVENTTARGET = …$ButtonSearch`). `ResultsSortOrder` is
   **required** (`NAM_LEGAL`); omit it and you get a validation bounce.
   Response lands on `DqaProviderSearchResults.aspx` — all subsequent grid
   postbacks go to *that* URL, not the search page.
3. GET `DqaSearchResultsExport.aspx` in the same session → xlsx roster with
   24 columns including corporate name, licensee, license dates, closure
   date.
4. Each grid row link (`…GridViewResults$ctlNN$LinkSakDqa`) posted with the
   results-page viewstate 302s to `DqaProviderDetails.aspx?key=NNNNNNNN`.
   The key is read from the **Location header** — no need to follow. The
   results viewstate is reusable across all row clicks.
5. **Detail keys rotate every weekly refresh** — DQA reloads its provider
   table and every facility gets a new key (Our House: 15226164 on
   2026-07-12, 15570764 by October). A stale key 302s to
   `UnexpectedError.aspx`, a 200 page that `raise_for_status()` can't see.
   So keys are harvested fresh on every run (~93 POSTs, under a minute)
   and never reused. `facilities.json` stores the current week's `key`
   only for the widget's "view on state site" link; detail pages work
   without a session given a current key. Lesson paid for in full: an
   earlier version cached keys, broke on the first weekly run, and for 12
   weeks parsed error pages as empty histories — flagging every record
   "no longer shown by the state" on the live site while every run
   reported success.
6. Survey document PDFs are direct URLs
   (`https://www.forwardhealth.wi.gov/kw/dqa/XXXXXXSODS.PDF`). An archived
   file is never overwritten — but the state *can* replace a document at
   its address (The Waterford at Colby, 2026-09-21), so every run checks
   each one (`check_revisions`: a HEAD for its Last-Modified, a download
   only when that changed) and archives a changed file beside the
   original as a revision.

## Data contract

`data/facilities.json` — dict keyed by license number. State roster fields
(export columns) + detail-page fields (`licensure_status`, `ownership_type`,
`owner_name`) + `key`, `first_seen`, `last_seen`, `on_state_roster`,
`closed_seen` (the run that first saw `date_closed` — the state backdates
closures and can post one weeks late, so the tip sheet lists closures by
this; never set on a county's first capture; absent on closures before
2026-11) and `unlisted_on` (the run that found a closed facility gone
from the search; removed if it is listed again). The search includes
closed facilities, so an **open** facility vanishing fails the run
(`unlist_vanished()`): it means the search broke, and its records would
otherwise read as aged off. So does one closed less than a year ago, or
more than `UNLIST_LIMIT` (2) closed ones in one run — a search that
quietly stopped including closed facilities would unlist all 24, and
nothing is marked before it raises. A closed one may leave — first seen 2026-11-02:
0013774, Aurora Residential Alt Inc 053 (Plover), closed Oct. 31, 2024,
dropped about two years after closing with its Aug. 8, 2024 enforcement
record still inside the three-year window (its `unlisted_on` was set
from that run's own `expired_on` on its record, not guessed). The widget
and facility pages show it as a "State listing" fact (`unlistedNote()`);
the tip sheet lists it under roster changes.

`data/surveys.json` — dict keyed by `license|exit_date|survey-type-slug`.
Fields: `license`, `survey_type`, `exit_date`, `documents` (kind → archive
path; kinds: `enforcement`, `sod`, `poc`), `first_seen`, `last_seen`,
`expired_from_state`, `documents_first_seen` (kind → run date the document
was archived; a Notice & Order often posts weeks after its SOD, onto a
row that is no longer new — absent on documents archived before
2026-10), `expired_on` (the run date that flagged it;
absent on the 7 rows that aged off during the 2026-07/10 outage, whose
exact dates are unknowable — never backfill a guess; removed if a record
reappears), and `document_urls` (kind → the address the state published
the document at, `https://www.forwardhealth.wi.gov/kw/dqa/` + the survey's
event ID + `SODS`/`ENFS`/`POCS` + `.PDF`; first seen wins, like the file;
provenance, and what the Internet Archive copies from). The infix follows
the state's grid column, swap included — 0019331's `OBDO11ENFS.PDF` is an
SOD — so a document's kind comes from enrichment, never from its address.
Recorded since
2026-10-07; the 7 rows already aged off by then got theirs from the event
ID each of their documents prints, every one proven by a byte-identical
download from the state that day — derived, not guessed.
`documents_gone` (kind → the run date the state's address first answered
404 or 410 for that document, twice, five seconds apart; removed if it
answers again): the weekly revision check (`fetch.py --revisions`, its
own workflow step after the ledger commit) HEADs every document
(redirects followed, each request retried through network errors, 5xx
and 429). Anything short of a definite "not here" — an outage, a 403, a
non-PDF — is never recorded as gone: it is a `::warning::` on the run's
page and the document is checked again next week; ten documents in a
row with no answer (`OUTAGE_STREAK`) end the check. More than
`GONE_LIMIT` (5) "not found" in one run is a server fault, not removals:
none is recorded and the step fails (opening the issue) after saving
what else it found. The check once ran before the ledger was saved; a
long outage could have cost the week (code review, 2026-11-07). It is the one event that would make "delisted, not deleted"
untrue, so it is recorded, listed in the tip sheet ("Documents the state
stopped serving"), noted in the record and facility page ("no longer on
the state's site since …; kept here"), and counted on the methodology
page. None through 2026-10-26.
`revisions` (kind → list of `{path, first_seen, last_modified}`, oldest
first): versions the state posted over the original at the same address,
archived as `{exit_date}_{slug}_rev2_{kind}.pdf`, `rev3`, …; the original
in `documents` is never touched. `documents_last_modified` (kind → the
state's Last-Modified for the version held) lets a normal week check
each document with one HEAD and download only what changed; a new date
on identical bytes is not a revision. Fines, sanctions and citations
everywhere (widget, facility pages, CSV, tip sheet, alerts) come from
each document's latest version; the original stays linked with what
changed. First found 2026-10-19: The Waterford at Colby (0015955), Feb.
18, 2026 complaint — the state reissued both documents on 2026-09-18
(posted 09-21), 4 deficiencies → 1 and $1,000 → $400, with no notice;
the ledger holds the only copy of the originals (the Internet Archive
step copies only current versions — an original is no longer served).
**Append-only.** A row that vanishes from DQA flips
`expired_from_state: true` and stays forever. That flag is the product —
so it is guarded twice in `fetch.py`: every detail page must prove its
identity (License Number field matches, Survey History section present
as a table or the state's explicit "No survey information available."),
and a record of a facility still on the roster may only age off if its
exit date is older than the three-year window plus 30 days' slack.
Anything newer vanishing fails the run (opening a `fetch-failure` issue)
instead of being published as "no longer shown by the state".
Rows recovered by `pipeline/backfill_wayback.py` (one-time Internet
Archive recovery of history the state already dropped; survey type
reconstructed from the documents' own prose) additionally carry
`source: "wayback:<timestamp>"`, with `last_seen` = the snapshot date. If
a later fetch ever sees the same row live, the fetch's update wins and
`source` survives as provenance.

`archive/{license}/{exit_date}_{survey-type-slug}_{kind}.pdf` — the
permanent document archive.

`data/enrichment.json` — **derived, rebuildable** facts machine-read from
the archived PDFs by `pipeline/enrich.py`, keyed by archive path (the same
path `surveys.json` stores in `documents`, which is the widget's join key).
Enforcement letters yield `sanctions` (line-anchored ALL-CAPS notice
headers; the same phrases appear lowercase in boilerplate; includes
"Admissions ban", "Admissions ban extended" (an extension of an earlier
ban, its header ending "– EXTENDED": 5 of the 17 ban letters, so 12 new
bans) and "Accruing forfeiture" — an accruing letter's `fine`
is the amount so far, not final) and `fine` ("Total Forfeiture Due";
audited 2026-10 against all 36 forfeiture letters: every value matches).
SODs (state 2567 form) yield `census`, `deficiencies`, complaint outcomes
("Two of 8 complaints" = 2; "Both" = 2; only the first statement of
each kind counts — it is the page-one summary, and later text repeats
it or recounts earlier inspections: one Wellington Place report's
history section once made 2 read as 15; corrected 2026-10-25 after a
fact-check, 229 → 188), and `citations` (tag + full rule
code including suffixes like `2.c` or `-(3)` + title; titles wrap in
lowercase, ALL CAPS, and Title Case — see `continues_title()`; repeat
violations brace the tag; the newer layout's first-page index repeats
every tag as `N0283`, so tags normalize to 3+ digits and the fullest
title wins; prefixes N=CBRF, M=AFH, U=RCAC, Y/Z=ch. 50, L=the federal
home and community-based settings rule, 42 CFR 441.301 — one so far,
0016627's July 12, 2024 report, read since 2026-12-13; the state's
deficiency count leaves a federal finding out, so the count check does
too). Each citation
also carries a plain-English `category` (nine: Care and service plans,
Medications, Building, cleanliness and food, Fire safety and evacuation,
Resident rights, Staff training and background checks, Staffing and
supervision, Abuse, neglect and incident reporting, Records and
administration): a few title words decide first, because sections mix
topics (83.38 = medication administration and leisure time), then the
code's section (`CATEGORY_SECTIONS` in enrich.py). Reapplied to every
citation each run, so a mapping change needs no `--rebuild`; an unmapped
section comes out "Other" with a warning — add it. Every ledger
document path must exist on disk in POSIX form and be mined, or
enrich.py fails the run.
A citation also carries `repeat` where the inspector wrote that it is
one — "This is a repeat deficiency." / "… deficient practice x3." / "…
being cited for the third time." (`True`, or the count when the report
gives one) — read by `mark_repeats()` from the citation's own stretch of
the saved narrative and, like categories, reapplied every run. Never
inferred from the same rule appearing twice; a report's summary count
marks nothing. The count is how many times the rule has now been cited:
"the third time" is 3, "x3" is 4 (the third repeat), and a hedged "at
least the third time" is a plain repeat. Only a sentence within
`REPEAT_REACH` (2,000 characters) of the citation's start counts: an
umbrella citation restates the others' findings deep in its own (410107,
March 4, 2025, N 196 — wrongly marked until an independent review,
2026-12-11, which also caught "x3" being read as "third time"). The
state's typo "The is a repeat" marks too. 166 of 795 citations
(0018759's summary says two of 21 were repeats; two are marked). Known
That review also found `narrative()` filing one citation's findings
under another's label where a quoted rule cross-references a rule the
report also cites ("As required under s. DHS 83.42(1)(o)" inside
83.37(2)(d)'s text); a heading is now the code followed by its title,
else a code that doesn't run on into a longer one (three reports
changed, 2026-12-12; no published figure moved). The widget and
facility pages print "Repeat deficiency: Toxic substances (third time)"
under a record's citations (`repeatSummary()`), the record summary
counts them, the surveys CSV has `repeat_deficiencies`, and the
glossary defines the term.
`deficiencies` is the visit's own count ("Twenty one deficiencies were
identified" = 21, "Thirteen (13) new …" = 13, "No deficiencies were
identified" = 0), never the earlier report a follow-up visit recounts
first ("The deficiency identified in statement of deficiency (SOD) …
was corrected"), and None when no count is stated; corrected 2026-11-06,
which filled 110 counts and fixed one (0018759: 1 → 21).
`stated_deficiencies()` reads it from the summary only (the Initial
Comments before the first cited rule): a stated total wins ("Four (4)
deficiencies were identified in total"), parts add up ("one repeat
deficiency … and one new deficiency" is 2; "1 identified deficient
practice … 8 additional" is 9), a plain count beside a repeat count is
already the total, and "violations", "citations", "there was 1",
"resulting in 1" and the state's typos count. Audited 2026-12-12 against
every report's own cited rules: 551 of 569 agree, 16 state no count, two
of the state's summaries count one fewer than they cite (0015957,
2024-05-20 and 2024-08-08). A difference warns at parse, so the audit
repeats itself each Monday. A count the sentence calls corrected, or
one after "the"/"previous", is an earlier report's ("The 4 deficiencies
identified on 03/01/2025 were corrected").
**The 2026 form.** From about August 2026 the state prints statements
in a new layout ("AND PLAN OF CORRECTIONS"): each citation is its title
alone on a line, its rule code alone on the next, the quoted rule, then
"This LICENSURE REQUIREMENT is NOT MET as evidenced by:", with tags
("M0260") in a margin list and the form's header and footer as loose
lines. The old reader found no citations in it — a warning each Monday
that nobody had to act on until two reports (0012520, Aug. 20, 2026;
0015955, Sept. 22, 2026) showed inspections with no cited rules.
`new_layout()` reads it: for each lead-in, the first code-only line since
the last one (a quoted rule's own sub-rules follow it), titled by the
line above, tagged in order from the margin lists ("M0260" → "M 260");
form lines are dropped by pattern, by the form's own phrases (a scanned
copy runs the header's boxes together) and by repetition across pages;
its narrative cuts each quoted rule the same way. A count of citations
that differs from the stated deficiencies warns. Hardened after an
independent review, 2026-12-13 (no report needed any of it yet; both
parse as before): the form is recognised by "LICENSURE REQUIREMENT is
NOT MET" (`NEW_FORM`) since a lone lead-in can straddle a page break; a
title that repeats across a short report is kept when it sits above a
rule code; a wrapped title is taken whole; a rule code that findings
wrap onto its own line ("…under DHS" / "88.05(3)(b)") is no heading
(`RUNS_ON`); and tags, lead-ins and citations must be equal in number or
the report warns — a lead-in a scan garbles would otherwise file the
next citation's findings under the wrong heading. Expect most new reports
in this form: read the Monday warnings.
Kind is detected from document *structure* — the state has served
letters and SODs in swapped grid columns (see license 0019331). A page
one with both or neither structure is recorded `"kind": "unclassified"`,
and a PDF pypdf can't open `"unreadable"`; both warn without failing the
run, and `--rebuild` retries them. Docs are
immutable so each parses once; `--rebuild` reparses all after parser
changes. Deleting the file and rerunning is always safe; never hand-edit.
Per-document parse gaps warn loudly but never fail the weekly run.

`data/narratives.json` — **derived** by enrich.py beside enrichment.json:
each statement of deficiency's findings as one line of prose (archive
path → text), for the widget's report search. The 2567 form's repeated
header and sign-off, "Continued From page N" carry-overs and braced tags
are dropped, and each citation's quoted regulation — everything between
the rule code and "This Rule is not met as evidenced by:" — becomes
"code title:" (`narrative()`; found backward from each lead-in to the
nearest of that report's own codes, never forward, since the newer
layout lists every code on page one). Audited 2026-11-07: all 784
removed spans were rule text, none a finding; without the cut, "choking"
matched 22 reports, 6 of them only through the rule. One line per
document (indent=0), ~3.5 MB; never copied into the published site
(dev-sync skips it). fetch.yml commits it with enrichment.json.

`data/wayback.json` — the Internet Archive's independent copies, written
by `pipeline/seed_wayback.py`: `documents` (archive path → Wayback URL of
a capture of the document's `document_urls` address) and `pages` (license
→ captures of the facility's state detail page, each `{copy,
fingerprint}`; the fingerprint hashes what the page showed — license
status, owner, survey rows and their documents — so a page is captured
again only when that changes, never just because its key rotated). Save
Page Now fetches from the state's own server, which is the point: nobody
has to take WPR's word for what the state published. **Only proven copies
are listed** — `documents` and `pages` are what the widget and facility
pages link. Save Page Now's "success" is not proof: in the first full
run (2026-10-15), 108 of 621 captures it reported done never opened. So
a capture waits in `pending` until a run downloads its raw bytes back
(`id_` replay): a document must equal the ledger's file byte for byte
(the state serves PDFs as static files); a page must open on its own
license and not on the portal's `UnexpectedError` page (a stale key
"succeeds" there, and such a capture is refused even before proof). A
copy that opens as something else is dropped and warned about; one still
missing 48 hours after capture is dropped and captured again. Each run
proves pending captures first, captures, then proves again. The
Wayback CDX index is not used: it lagged hours behind replay and its
prefix queries timed out. Never hand-edit; deleting the file and
rerunning recaptures everything (two runs).

`data/geocodes.json` — **derived** map locations from
`pipeline/geocode.py`, keyed by license: `address` (the one-line roster
address sent, which is also the change detector — only new or moved
facilities are sent again; an unplaced address is not retried until it
changes), `match` (Census `Exact` / `Non_Exact` / `No_Match` / `Tie`, or
`Wrong_County`), and `lat`/`lon` only when placed. One request to the
Census Bureau's batch geocoder (free, no key). Every match must fall
inside the facility's own roster county or within 250 m of it — some
streets *are* the county line (McMillan St in Marshfield divides Wood
from Marathon; County Line Rd at Stanley) and the geocoder lands on the
centerline; farther out is `Wrong_County`, no point: a dot in the wrong
place is worse than a missing one. 2026-10-19: 292 of 305 placed (rural
fire numbers and new subdivisions miss). The widget uses a point only
while its `address` still matches the roster, so a facility that moved
and wasn't geocoded again shows no dot rather than its old one. Delete
and rerun to geocode everything; never hand-edit.

`data/basemap.json` — the map's static base, built once 2026-10-19 (the
recipe is in geocode.py's docstring): `counties`, the nine outlines from
Census TIGERweb generalized to ~30 m (these boundaries are mostly
surveyed straight lines: 19–45 vertices each, 6.5 KB), used by the
widget and by geocode.py's county check; and `places`, the 2025 Census
Gazetteer point for each roster city that is a Census place in the nine
counties (40 of 43; Marathon City, Phlox and Stanley aren't), where the
widget prints town names. geocode.py fails if a county in `COUNTIES` has
no outline — add one when the ledger grows.

## Known migration event — READ THIS WHEN THE SCRAPER DIES

DHS announced the **Wisconsin Provider Finder** (planned spring 2026, not
yet launched as of 2026-07-11) will replace DQA Provider Search, and the
old page "will redirect once it launches." When that happens the fetcher's
structural assertions will fail loudly. That is correct behavior. Rewrite
`run_search`/`harvest_keys`/`fetch_detail` against the new tool; the ledger
and archive carry forward untouched — that's the point. Whatever history
the state drops in the migration, we already have — and so does the
Internet Archive, at the state's own addresses (`data/wayback.json`).
`seed_wayback.py` captures pages by their detail key, so its page half
needs the same rewrite; its document half keeps working as long as new
documents carry a `document_urls` address.

## Editorial angles encoded in the data

- `expired_from_state` records: oversight history invisible to families
  using the state tool.
- Same-address license flips: closed license + new license, same address,
  same capacity, same day (see Acorn Hill, 430 Orbiting Dr, Mosinee —
  Wisteria Assisted Living LLC closed 2025-02-17 after 3 enforcement
  actions; Mosinee Senior LLC licensed same day, clean record).
  A second flip, found by the 2026-10 audit: 226446 Hummingbird Rd,
  Wausau — Azura Wausau LLC (0013419, closed, enforcement 2026-03-18) and
  VOP Wausau LLC (0021269, probationary since 2026-06-08), same name, same
  19 beds.
- Admissions bans ("Order not to admit new residents") — Stone Crest
  2026-02-17 (with an accruing forfeiture), 0010689 2023-10-19
  (extended), 0018760 2025-07-23.
- Corporate operator comparison via `corporate_name` (e.g., Cedar Ridge
  Holdings LLC: 4 facilities, 9 enforcement events).
- Verify before quoting: accruing forfeitures (Stone Crest 2026-02-17
  $500, Pine Meadows 2 2025-09-12 $950) show the amount so far, not the
  final total; Pine Meadows 4's 2026-04-01 letter states $2,900 (its
  reduced amount matches) but its itemized rows add to $2,500 or $3,000 —
  ask DQA.
- Enforcement density: 126 of 305 facilities (about 4 in 10) had an
  enforcement action in the window the ledger holds (as of 2026-10-19;
  Marathon alone in July: 32 of 93).
- Records the state rewrites: `revisions`. The Waterford at Colby's Feb.
  18, 2026 complaint documents were replaced 2026-09-21 (fine $1,000 →
  $400, deficiencies 4 → 1) with nothing on the state's site saying so.
  Ask DQA why (appeal? informal dispute resolution?) before characterizing
  it; the tip sheet's "Documents the state replaced" lists new ones.
- Closed facilities leave the state's search early, history and all:
  0013774 (closed Oct. 31, 2024) dropped out 2026-11-02 with an Aug.
  2024 enforcement record that the three-year window should still show;
  0018217 (Golke AFH, Waupaca, closed Nov. 19, 2024) followed 2026-11-23.
  Two of two left two years after closing (last listed within days of
  the anniversary), and nothing closed longer is still listed — ask DQA
  whether it is a rule before writing that it is. The tip sheet forecasts
  the next ones (`leaving_soon()` in digest.py: closed, still listed,
  two years up within 90 days; shown only once a facility has left) and
  the methodology page states the observation when every case fits.
  Next due: Acorn Hill (0016344, closed Feb. 17, 2025; the license flip
  of the launch story) about Feb. 17, 2027, with four records the state
  still lists, one an enforcement action.
- Aged-off records are delisted, not deleted: on 2026-10-07 all 10 PDFs of
  the 7 held records were still served at their state addresses,
  byte-identical to the archive. "No longer shown by the state" means the
  Provider Search stopped listing them — a family can't find them, but the
  files exist for anyone who knows the address. Never write that the state
  deleted records.

## Widget

`widget/` — React/Vite facility lookup in WPR's **Newspack "Joseph"**
system (the `wpr-brand` skill classifies this repo there): Oswald
uppercase headlines, Merriweather body, black-on-white newspaper frame,
JetBrains Mono for data — all self-hosted via `@fontsource` (no Google
Fonts request; renders offline and in headless screenshots). Teal
`#3A867C` is the brand accent — the typewriter in the WPR seal
(`widget/public/brand/`: seal, committed wordmark copy, favicons).
Enforcement reads newspaper red `#b32d2e`.

Support ask: one quiet line — "The Care Ledger is free, with no paywall,
because readers support Wausau Pilot & Review's reporting. Support this
work" — in the footer, the single-facility embed's foot and every
facility page, linking `SUPPORT_URL` in src/ledger.js (the support page
wausaupilotandreview.com itself links, tagged `utm_source=care-ledger`
so WPR can count it). No tax-deduction claim; never a popup or overlay.
Tip line: every record (list and single embed) and facility page ends
"Know something about this facility? Tell Wausau Pilot & Review's
reporters", linking `TIP_URL` in ledger.js — the newsroom's own tip page
(`/send-a-tip/`, its homepage's "Get in Touch"; a form "used solely as a
basis for future reporting"), tagged `utm_source=care-ledger`. Don't
promise anonymity in the ledger's copy; the page says what it offers.

Visit counting: `widget/public/analytics.js`, loaded by the widget
(index.html) and every static page (`page()`), reports to WPR's own
Google Analytics 4 property with the ID wausaupilotandreview.com uses
(`G-CXWNY53DN1`; Rowan's choice 2026-12-13 — a separate data stream
would keep the ledger's numbers apart, a one-line change of `ID`). Since
then the ledger loads one thing from a third party, Google's tag; it
loaded none before. Set up to see which pages and features get used and
nothing about who used them: consent defaults deny analytics and ad
storage (cookie-free pings, so no consent banner and the same behaviour
inside the WordPress frame), no Google signals or ad personalization,
off entirely for Do Not Track or Global Privacy Control and on local or
`file:` addresses, `*.localhost` and `*.test` included (so dev and the
test suite count nothing). The page address sent is set without its
`#…` part (`page_location`), where the widget keeps search text; Google's
tag already dropped it (live hits checked 2026-12-13 after typing a
made-up word and after opening a `#q=` link: `dl=` carried neither).
`allow_enhanced_conversions: false` matters: WPR's property detects
"user-provided data" automatically, and the first live hit carried an
`em=` field — a hashed copy of the newsroom's own address, found in the
footer; the same scan could take an address a reader typed into a search
box. With the flag off, checked on the live site 2026-12-13 (a made-up
address typed into the search box): no `em=` on any hit, no cookie,
`gcs=G100` (consent denied) on all. The flag is not in Google's
reference docs, so recheck the live hits (DevTools, `g/collect`) if the
property's settings change. The property's enhanced measurement adds
its own `scroll` and similar events. Events say
that something happened, never what was typed: from the widget through
`track()` → `window.careLedgerTrack` — `open_record` (license),
`view_map`, `view_reports`, `search` and `report_search` (once per
visit, no text), `filter_county`, `filter_category`, `compare`,
`csv_download` (a search is counted where the reader types, so a story
link, cross-link or record link that fills the box is not one; `compare`
only when a comparison grows) — and from any page by where a clicked link goes
(`tip_click`, `support_click`, `tour_sheet_open`, `feed_open`,
`follow_open` for the widget's "Follow this facility",
`document_open` with its kind, `archive_copy_open`, `state_site_open`,
`explainer_open`, `operator_page_open`, `facility_page_open`). Every
event carries `embedded` yes/no. The methodology page tells readers all
of this ("What the site counts about visits"); `tests/analytics.spec.js`
holds it to that: denied consent, no cookie, nothing for Do Not Track,
no typed text in any event. To see event details in GA4, register
`license`, `county`, `category`, `kind`, `document_kind` and `embedded`
as custom dimensions there.

House invariants, from the brand skill: the masthead is WPR's flag — seal
(alt="") left, linked wordmark above the tool's name, italic one-line
dek, "Updated <date>" line — closed by the thick-over-thin `.flag-rule`;
WPR's name always sits above the tool's. The footer is the 44px seal +
provenance + a DHS non-affiliation line + `Wausau Pilot & Review ·
715-301-5539`. The 1200×630 share card is generated by
`widget/scripts/og-card.py` (rerun only on a branding change). Each
facility page has its own card instead, drawn every build:
facility-pages.mjs writes `dist/og/cards.json` from `shape()` (name,
type, place, inspections, enforcement actions, fines, held, closed,
archive start) and postbuild runs `scripts/facility-cards.py` (Pillow
12.2.0, pinned in deploy.yml; og-card.py's helpers; Oswald only,
committed in `scripts/fonts/` with its OFL, so the build fetches
nothing) to draw `dist/og/<slug>.png`: compact flag, the facility's name
as large as fits (one line to 84px, two to 68px), type and place, three
figures with enforcement in red, the sepia stamp when records are held.
~22 KB each (64-color palette), ~7 MB, ~13 s. Its page's `og:image`
(with width, height and alt) points there; a smoke test checks it. Pages
show right-sized WebP copies of the seal and wordmark
(`wpr-seal-168.webp`, `wpr-seal-88.webp`, `wpr-wordmark-266.webp`: 2× their
display size, 8.5, 3.5 and 3.6 KB); the PNGs stay for favicons and as
og-card.py's source — the 512px seal PNG (131 KB) in the masthead was
most of Lighthouse's image waste (2026-10-24 audit: main page 89
performance, 100 accessibility, best practices and SEO).

A county filter (default: all nine) scopes everything — the four stats,
the chart, the lenses, the list; `#county=Wood` deep-links to one. The
chart marks quarters only partly covered because county archives start
on different dates (`†`, with a footnote naming each start), and the
methodology's coverage sentence is generated from the data. Record panels
render on first open and stay mounted (300+ hidden timelines on load
would be tens of thousands of DOM nodes on a phone).

Search by facility / city / operator / license, type filter, closed toggle,
sort by name / latest activity / most enforcement / largest fines.
Lenses (buttons with live counts under the current search/type/closed
narrowing): All · Enforcement actions · Held in the ledger · New this week
(the last two appear only when the ledger has any). Four stats (slot 2 =
total forfeitures assessed, red; slot 4 = held count, sepia, once records
age off); the enforcement and held stats are buttons that set showClosed
and the matching lens, because stats count closed facilities too; when a
lens or search hides matching closed facilities, a row offers "N closed
facilities also match — Show them". "New this week" = the record, or a
document added to it later (`documents_first_seen`), was first seen
strictly within 7 days of the latest refresh — last Monday's run excluded,
a mid-week rerun harmless — and never while the ledger is stale. If the
data is over 10 days old, a notice tells readers the ledger is behind
instead of letting stale data pass as current. Document kinds, labels,
enforcement counts, and the chart all come from each PDF's parsed
structure (`enrichment.json` `kind`), the state's column only as fallback
— 0019331's links are swapped at the source. Survey timeline events show
the assessed forfeiture ("(accruing)" when still running), serious
sanctions ("Order not to admit new residents", revocation, suspension,
nonrenewal), "Complaint substantiated", and up to three distinct
cited-rule titles (repeats grouped "Services ×2"); held records show
"Held in the ledger" plus when the state's Provider Search last listed
them (worded "no longer listed", never "no longer on the state site" —
their PDFs are still served, and archive.org copies made after they
aged off prove it); records
the state rewrote show a dashed "Revised by the state" stamp, the date
its new file carries, what changed (`revisionChanges()` in ledger.js:
"forfeiture reduced from $1,000 to $400; deficiencies cited went from 4 to
1"), and links to the originals — the figures shown are the current
version's, and a revision found this week counts toward "New this week"
but is labeled "Revised this week" (row chip "Revised") so it never
reads as a new inspection (`newReason` in ledger.js). A record with no
surveys says "No survey records since <its county's archive start>" —
July 12, 2023 for Marathon, Oct. 7, 2023 for the rest. Search also
matches the printed name ("the waterford"). A
probationary license gets a neutral chip with a tooltip — it is
Wisconsin's standard first-year license, never styled as discipline.
Page order (2026-10-25, search first): masthead, the four stats, then
search, filters, lenses and the facility list or map — a family's task
is finding one facility, which had sat 1.5 screens down on desktop and
2.4 on a phone, below the charts — then "The big picture" (an `h2`
section; the three charts' titles are `h3`), the glossary, the footer.
A county or category picked in a chart filters the list above, so
`backToList()` scrolls to the result count and focuses it (it announces
the new number) — embedded too, the one scroll an embed makes, because
it answers the reader's own click.
"Inspections by quarter": each bar is the
quarter's surveys as a light outlined bar (outline #8a8a8a, 3.4:1, so it
reads as a shape on white) filled from the baseline in red with those
that led to enforcement — a whole and its red part, so the eye lands on
the share the title states (it replaced dark-gray-on-red stacks,
2026-10-20, whose gray dominated). No gridlines (every bar is labeled):
totals above, the red count inside tall red or just above short red;
quarter + year axis, quarter labels shrink on phones rather than hide;
hover tooltips + sr-only table; the window line is drawn under the bars
so it never strikes a label; footnote marks
on bar labels: `*` for quarters ended within ~90 days of the refresh,
still filling in because the state posts surveys weeks after they close,
and `†` when the archive starts partway through the first quarter — no
opacity dimming, which failed contrast). A sepia field marks history older than the state's
three-year window, bounded by a dashed line placed to the day — it
advances every week, so the chart itself shows the archive outliving
the state's public record. Its title carries the finding, computed for
the counties in view: "223 of 547 surveys (41%) led to an enforcement
action." Its tooltip and sr-only table give each quarter's enforcement
rate. Next, "Enforcement by county": the share of each county's
facilities (closed included) with at least one enforcement action,
always all nine, sorted, on a fixed 0-100% scale with a visible track so
a bar's length is its share, labeled count-first ("19 of 36 · 53%", then
fines on wide screens), red because it measures enforcement; each row
sets the county filter (again to clear) and the selected county stays
marked; a footnote names the smallest county ("Taylor has 4
facilities") because small counties swing widely. Then "What inspectors cite": facilities cited at least
once in each citation category (a facility counts once per category)
and their share of the facilities in view, sorted, plain labeled rows
rather than a plot, following the county filter; phones drop the
citation count to give the bar room. Each row is a button: it filters
the list to the facilities cited in that category (`category` state,
`facility.categories` from ledger.js), resetting search, type and lens
and including closed facilities so the list count equals the bar; the
result count reads "50 facilities cited for medications · Show all".
`#cat=<slug>` deep-links the same view (`catSlug()`; `findCategory()`
also accepts the start of a slug, so `#cat=abuse` works); `county`, `cat`
and `q` combine with `&` (`#county=Wood&cat=medications`), and the URL
reflects all three; `view=map` opens on the map and joins them too. Any link without `lic` closes an open record, so the
address never sticks on a record the new view hides. Cross-links, stats
and Clear reset the category.
Expandable ledger rows: license facts + survey timeline
linking to archived PDFs, "View on state site" link built from the current
week's detail key (known gap: it can 404 to the portal error page between
DQA's weekly refresh, which rotates keys, and the next Monday fetch — a
stable deep link to the state's record doesn't exist; beside it, "State
page as archived <date>" links the latest Internet Archive capture from
`wayback.json`, which never breaks), an "archive.org copy" link beside
each PDF that has one (quiet mono; drops under its document on phones),
same-address
cross-links (addresses compare with street suffixes normalized — "RD" vs
"Road" once hid the Azura/VOP Wausau flip; neutral copy, the dates tell
the story; a closed sibling reads "(closed)" even without a closure date),
and operator cross-links when a `corporate_name` runs 2+ facilities. Deep
links for stories: `#lic=<license>` opens one facility (an unknown
license, or one missing its leading zeros, becomes a search),
`#q=<text>` presets the search (`+` decodes as a space; documented in
README); `?facility=<license>` is the single-facility embed — that one
record alone, open, under a compact flag (44px seal, wordmark, "The Care
Ledger · updated"), its header a static `h1` instead of the accordion
button, cross-links and the operator link opening the full ledger in a
new tab, leading zeros optional, an unknown license an honest "not in the
ledger" (README has a snippet whose resize script matches each message to
its frame, so several embeds can share an article); every deep link and cross-link resets the lens and type filters
so it can't hide its own target; the URL reflects the open record or
current search, and malformed `%` escapes are tolerated rather than
crashing the page.

Signature element: the sepia **held in the ledger** treatment on survey
records with `expired_from_state: true`, plus the masthead stat that counts
them once records start aging off (until then the fourth stat shows
documents archived).

Reader-facing copy follows AP style and one vocabulary, edited
2026-10-20 (a copy review of every string): "inspection" in headings,
counts and the chart (the state's own type names stay: "Standard survey",
and the glossary's "Survey" entry explains the word on documents); "fines"
in summaries, "forfeiture" on a record's own line, where it quotes the
letter; "enforcement action(s)", never a bare "enforcement" count (row chips
too: "2 enforcement actions · $400", "1 record held"); numbers
one through nine spelled (`apNum()`), no serial comma (`andList()`),
"miles" not "mi"; addresses keep a lettered county highway in capitals
(`addressCase()`: "County Rd QQ", not "Qq" — 11 facilities sit on
lettered county roads); combined survey types read "Standard survey and
complaint investigation"; the state's VV and VERIFICATION VISIT are both
"Follow-up visit". License status reads "Regular license" /
"Probationary (first-year) license, not a penalty" (`statusLabel()`), so
phones, which never see the chip's tooltip, get the explanation too;
"Licensed" is the first license date — probationary before regular
(`licensedOn()`; 95 facilities have a regular date about six months
later); ownership types are tidied (`ownershipLabel()`). "Since each
county's archive began" is always spelled out with its dates
(`sinceArchive()`: "since July 12, 2023, in Marathon County and Oct. 7,
2023, in the other eight counties"). "State-regulated", not
"state-licensed": residential care apartment complexes are certified or
registered, not licensed. "What inspectors cite" bars are each
category's share of the facilities in view on the same 0-100% track as
the county chart (they were scaled to the largest category, so the top
bar always looked full).

State names arrive ALL CAPS; `smartTitle()` title-cases them for print,
preserving acronyms (LLC, CBRF, HCBS, OSL, …) and never capitalizing after an
apostrophe (Alzheimer's). Rules, not a list, so new facilities print
right: a 2–5-letter word with no vowels is initials (KSMS, NCHC, TSMM,
TC) unless it's a street word (St, Rd, Bldg); letters before a number are
an identifier (WR1); "INC" prints "Inc." (AP); "or" and "to" stay
lowercase mid-name; a name filed under "(THE)", ", THE" or a bare
trailing "THE" reads "The …". digest.py's `smart_title()` mirrors it
exactly — it builds the tip sheet's text and facility links — and the
same cases are pinned on both sides (`widget/tests/names.spec.js`,
`pipeline/tests/test_digest.py`); the two had drifted (digest.py lacked
four capitals) until 2026-10-28.

The list renders 20 rows, then "Show 20 more" / "show all" (focus moves
to the first new row); any new search, filter, sort, lens or county
starts again at 20. All 279 at once made the embedded frame ~30,000px
tall, burying the rest of the article; now ~4,000. Deep links and
cross-links narrow the list to their target, so paging never hides it;
the CSV still exports every row in view.

Embedding in WordPress: articles carry only an `<iframe>` — no inline
JavaScript, which host firewalls (ModSecurity) reject on save ("The
response is not a valid JSON response") and WordPress strips for authors
without unfiltered_html. The resize listener is `widget/public/embed.js`,
installed once site-wide (`<script src=".../embed.js" defer>`): it takes
the ledger's origin from its own src, sizes any iframe whose src is the
ledger (class or not) by matching `e.source`, is idempotent, and on load
posts `wpr-care-ledger:measure` to every ledger frame so ones that
reported before it listened answer again (the widget re-posts its height
on that message). For full-ledger frames (not `?facility=`) it also
forwards the host page's ledger hash (`#lic=`, `#q=`, `#county=`,
`#cat=`, `#view=`, `#text=`; other hashes such as `#comments` are left alone) by
setting the frame's src fragment, on load, on hashchange and on the
frame's first height message (WordPress lazy-load plugins such as WP
Rocket give a frame its src after the script first looked), so
`wausaupilotandreview.com/care-ledger/#lic=0015955` opens the record;
and, after the frame's first height message, posts
`wpr-care-ledger:host` with the page's address, query included (`?p=123`
and preview links address a page by it), which the widget uses
(`hostUrl`) for "Copy link to this record". Without it a frame works at its fallback height with
its own scrollbar. Tested with frames loaded before the script, a
classless frame, and the script included twice (README, Embedding).
The widget posts its height to the parent page measured from
`#root` — never `documentElement.scrollHeight`, which can't drop below
the iframe's own height, so the frame could grow but never shrink. When
embedded it never calls `scrollIntoView` on its own (that would scroll
the reader's article) — only `backToList()`, after a chart click. Numbers format with a fixed `en-US` locale ("$39,640" on a
German browser too); dates are AP style from `fmtDate()` in ledger.js
("Sept. 21, 2026", "March 27, 2026"; the masthead too — there is no
spelled-out form), never the
browser's locale.

Accessibility: masthead, `<main>`, footer landmarks (the single embed
too, its foot a `<footer>`). Each facility's header button sits inside an `h3` (sr-only
`h2` "Facilities" above the list; each panel's "Inspection history" is an
`h4` naming the facility for screen readers; in the single-facility
embed the record is the frame's `h1` and its history an `h2`). Document
links, archive.org links, the CSV buttons and the unplaced-facility
names are padded to 24px-tall tap targets (WCAG 2.5.8). Audited
2026-10-19 with axe-core 4.10 (WCAG 2.2 AA + best practices) at phone
width: list, open record, map with a pinned card, single embed, and the
static facility and index pages — no violations. Since 2026-11-07 it is a
deploy gate, `tests/a11y.spec.js` (@axe-core/playwright 4.14.0, exact):
the list, an open record, report search results, the map, the single
embed, a facility page and the methodology page, desktop and phone; a
violation fails the deploy and names the rule and nodes. Facts are a real `<dl>`;
closing a record (Escape) or following a cross-link returns focus to a
row header, and the operator link focuses the operator brief, so focus
is never stranded in an inert panel. `inert` is set as a DOM property
from an effect, not as `inert=""` — React 19 reads that as false.

UX details: rows expand with an animated grid-rows reveal (caret rotates
+ to ×; closed panels are `inert`; the reduced-motion media query kills
all transitions and animations). Search covers name, city, operator,
licensee, license, and street address; matches highlight in names and
cities (highlighter-yellow `<mark>`), and when the hit is in a field the
row doesn't show, the meta line explains it ("· operator: …"). Expanded
panels lead with a summary band (surveys · enforcement · $ assessed ·
latest survey) and offer "Copy link to this record" (deep-link URL;
aria-live feedback; the WordPress iframe needs `allow="clipboard-write"`,
already in the README snippet). A search that exactly matches a corporate
name — which the operator cross-link produces — renders a boxed operator
brief above the results. Empty results offer a one-click filter reset, or
"Show N closed facilities that match" when the closed toggle is what's
hiding them. Keyboard: "/" focuses search, Escape closes the open record.
Above the footer (and in the single-facility embed), a collapsed "What
these terms mean" glossary: 24 terms in four groups (inspections,
documents, enforcement, facilities and licenses), from `GLOSSARY` in
App.jsx, worded to match the labels the ledger prints. Verify a
definition with DQA before changing its substance.
Beside the result count, "Download as CSV: facilities · survey records"
exports exactly the rows in view (county, search, type, closed toggle,
lens): one row per facility, or per survey record with its fine,
sanctions, citation categories, cited rules, held status and absolute
links to the archived PDFs and their archive.org copies. Built in the
browser (no server): UTF-8 BOM for Excel, and a cell starting `= + - @`
(or tab or carriage return, per OWASP) gets a leading apostrophe so a
spreadsheet can't run it as a formula; the download's object URL is
revoked after 30 seconds, not the next tick, which Safari can cancel.
Filenames carry the county and the ledger's update date.
Beside it, a List · Map toggle (`view` state, `#view=map`). The map
(`FacilityMap`) draws exactly the facilities in view — every narrowing
applies, pagination doesn't — over the county outlines in plain SVG: no
tile service, nothing loaded from a third party. Equirectangular with
longitude scaled by cos(latitude), framed to the county filter (all nine,
or one county with its neighbors faint), not to the dots, so it holds
still while a search narrows it; a single county's height is capped at
560px. Every dot is one facility — a locator, not a density map: red =
an enforcement action on record (drawn on top), gray = none, hollow =
closed; the legend counts each. Pointing at a dot (hover; tap on touch)
shows a card for every facility within a few pixels, nearest first —
Wausau's dots overlap — previewing five; clicking pins it, listing all
in a scroll box with a close button (Escape and clicking empty map close
it too); a name opens that record in the list via `crossLink`. With all
nine shown, clicking empty space in a county zooms to it; zoomed, a
"Show all nine counties" button returns. County names sit at each
county's open spot farthest from any dot (`labelSpot`); zoomed in, towns
with 2+ facilities in view are named, anchored at the Gazetteer point
(never at their facilities — a mailing city's addresses spread miles
out), placed beside it where the name covers fewest dots and skipped
rather than overlapping another name. Facilities without a location are
named under the map, each a link to its record. Dots aren't focusable:
the SVG is `role="img"` with a summary label, and the list is the
accessible equivalent. Cross-links, the operator link and Clear return
to the list. Each record's "Show on the map" (beside "Page for this
facility", when it has a location) resets the narrowing, zooms to its
county and opens its card with focus on its name — the record closes,
so focus can't be stranded, and closing a card that holds focus hands it
to the map figure; the Map toggle closes an open record (it would keep
the address on `#lic=`); cards hang from their first facility's dot,
so they stay attached when the frame resizes. Every record's facts end
with a small locator ("Location": the nine counties, its own shaded, one
dot) from `locatorSvg()` in ledger.js — built when the panel first
opens, and drawn identically on the facility pages. The projection
(`mapFrame()`, `outlinePath()`) lives in ledger.js for both. Above the
locator, "Nearest operating facilities": up to five open facilities
within 15 straight-line miles (`nearbyOf()`, haversine `milesBetween()`
in ledger.js), nearest first, each with its city, distance and
enforcement count, a cross-link to its record; same-address licenses
are left out (they have their own fact). The facility pages list the
same five, linked page to page.
A third view, Reports (List · Map · Reports, `#view=reports`,
`#text=<words>`), searches what inspectors wrote: "Search what
inspectors wrote" over every statement of deficiency (`ReportSearch`).
The index is Pagefind (1.5.2, exact, dev dependency): facility-pages.mjs
adds one custom record per report — the latest version's narrative,
meta for facility, city, inspection label, date and PDF, a `lic` filter,
a `date` sort — and writes `dist/pagefind/` (~4 MB in ~600 files; a
search loads a few slices, loaded on first use, never with the page).
Every narrowing in view scopes it through the `lic` filter, as on the
map ("Waterford" plus "fall" searches that facility's reports); the dek
counts the reports in view with a filter-only search. Hits: facility
(a cross-link to its record), city, inspection and date, a 36-word
excerpt with `<mark>` (anything else tag-like is stripped), the PDF;
ten at a time; best match or newest first; quotes for phrases; English
stemming (eloped, eloping). A `#text=` or `#view=reports` link turns on
"Include closed" (as `#cat=` does): a story's search covers every
facility. Pagefind matches word stems by prefix ("resident" also finds
residence, residential: 249 reports, checked against the text) and,
when nothing starts with a word, falls back to ever-shorter prefixes —
"xyzzyplugh" matched the "X" of "Administrator X" in 20 reports. So the
build writes `pagefind/words.json` (every word in the indexed text, most
widely used first; ~33 KB gzipped, loaded with the index), and the
widget searches only words the reports contain (`knownWord()`: starts a
report word, or is one plus an ending such as -s, -ed, -ing). Anything
else reads "No report uses the word “elopment”. Did you mean elopement
or elopements?" (`nearestWords()`: edit distance ≤ 2, nearest then most
used; each a button). Counts read "N reports match", and the dek says a
word finds its forms. The facility name is meta `facility`, not
`title`, which Pagefind would search. Each record's address in the index is `facility/<slug>/#<exit
date>-<survey type>-<column>` — date alone collided at 410107 and
Pagefind silently kept one — and the build fails if the index's page
count differs from the reports sent. The dek and the methodology page say a
match means the words appear, not that it happened there. Not
available in `npm run dev` (the index is built after the bundle).
Each row carries a history strip under its meta line (`HistoryStrip`;
`historyStrip()` in ledger.js): its inspections as dots on one time
scale shared by every row — the oldest archive's start to the latest
update — gray for an inspection, red and larger for one that led to an
enforcement action, hollow sepia for one the state no longer lists, on a
rail that runs from the county's archive start or the facility's own
license to today or its closing, with faint year ticks. Decorative
(`aria-hidden`; the row's text and chips say the same), explained by a
one-line legend above the list, absent for a facility with no
inspections and in the single embed.
Compare: each open record's link row has "Compare" (pressed: "Remove
from comparison"); up to three (`COMPARE_MAX`) show side by side in
`CompareTable` above the list — type, location, beds, status, licensed,
operator, records since, inspections, enforcement actions and fines
(red when any), complaints substantiated, repeat deficiencies, latest
inspection, categories cited — each name opening its record, with a
note that the figures are not a rating. `#compare=<lic>,<lic>` links
one (embed.js forwards it; the URL carries it once two are picked). The
table is fixed-layout, at least 520px, and scrolls inside its own box on
a phone, never the page.
Cross-links and deep links scroll the opened record into view
(standalone only). A print stylesheet hides interactive chrome and keeps
records intact across page breaks.

Static facility pages, for search and sharing (the widget is one
script-built page a search engine can't see into): `postbuild` runs
`scripts/facility-pages.mjs`, which writes `dist/facility/<name>-<license>/`
for every facility (plain HTML: title and description built from the
record, canonical URL, share tags, facts, the full inspection history
with PDF and archive.org links, a button into the interactive ledger),
`dist/facility/` (every facility by county), `dist/sitemap.xml` (each
facility page's `lastmod` is the last day its record changed — new
inspection or document, revision, aging off, a document gone — not every
Monday, which search engines learn to ignore), and
Atom feeds of enforcement actions — `dist/feed.xml` (the ledger) and
`dist/feed/<county>.xml` — each the 50 newest by the date the ledger
first saw the letter (`documents_first_seen` of the letter's column, so a
Notice and Order that posts weeks after its report leads the feed the
week it appears; a county's first capture carries that date), entries
linking the facility page and the letter, ids `tag:` URIs that never
change; discoverable from every page head, linked from the widget footer
(plus the county in view) and the facility index;
`dist/about/` ("How the Care Ledger works": sources, what "held in the
ledger" means, how far back each county goes, what the figures mean and
don't, revisions, archive.org copies, maps, limits, a data dictionary for
both CSVs, corrections — every count computed from the data; linked from
the widget's "About this data" paragraph and every page's footer);
`dist/operator/<name>/` for each operator the roster gives two or more
facilities (55 on 2026-12-11; `operatorSlug()` in ledger.js, which merges
spelling variants of one corporate name — `shape()` keys
`operatorCounts` and each facility's `operatorKey` by it, so the widget's
operator brief and year-review count what the page counts) — its facilities, totals and
every enforcement action with its letter, plus a note that counts cover
the nine counties only and are not a ranking — with `dist/operator/`
listing them; and `dist/county/<name>/` for each county: totals, the
share of facilities with an enforcement action, what inspectors cite,
the 15 latest enforcement actions, every facility, its operators, its
feed. Facility pages link their county and operator; the widget's
operator brief links "Page for this operator"; all are in the sitemap
(lastmod = the latest change among their facilities) and the smoke and
accessibility tests;
`dist/facility/<slug>/feed.xml` for every facility — "Follow this
facility" (`facilityFeed()`): an Atom feed of everything the ledger has
seen happen to its record, newest first by the day the ledger saw it: a
new inspection (with what came with it), a document posted later, a
document the state replaced (and what changed), a record or the
facility leaving the state's search, a closure (`closed_seen`). Fifty
entries, ids that never change. The facility page's head advertises it,
a "Follow this facility" section gives its address, and each open
record links there. It is a feed, not email: there is no server and no
mailing list; email would need a mail service the newsroom chooses;
`dist/facility/<slug>/tour/` for every operating facility — "Questions
to ask on a tour", a printable sheet (`tourPage()`; Print button, ruled
space under each question, print CSS). `tourQuestions()` in ledger.js
builds `{why, ask}` pairs from the record: enforcement actions and fines
(or none, or no inspection on record), an admissions ban, substantiated
complaints, repeat deficiencies, one question for each of the four most
recently cited categories (`CATEGORY_QUESTIONS`) with the rest sharing
one, a closed license at the same address, a probationary license — then
`TOUR_BASICS`, four questions worth asking anywhere. The ban question
dates the order itself, never a letter extending it ("…and later
extended the order"; where only an extension is held, "the state
extended an order"); the earlier license named is the one that closed
last. `why` states what
the record shows; `ask` asks what has changed; the sheet says a citation
is what the state found at the time and that it is not a rating. A
license newer than its county's archive reads "since it was licensed
…". Linked from the facility page and each open record ("Questions to
ask on a tour"); not in the sitemap. The record's link row now pads
every link to a 24px tap target (the added link made the row wrap);
`dist/social/` — the weekly card, redrawn on every deploy (so after each
Monday update): `week.json` (facility-pages.mjs), `week-square.png`
(1080×1080) and `week-wide.png` (1200×630) drawn by facility-cards.py's
`week_card()`, `week.txt` (caption and alt text), and a noindex page for
the newsroom showing both images with the caption to copy. It leads with
the enforcement actions new that week by the feeds' rule (the ledger
first saw the letter this run; never a county's first capture), naming
up to five (three on the wide card) with city and forfeiture; on a week
with none it leads with the records the state's search stopped listing
(sepia, with the stamp); with neither, "No new enforcement actions this
week". `CARD_WEEK=YYYY-MM-DD node scripts/facility-pages.mjs` redraws an
earlier week for testing. The tip sheet links the page. Nothing posts
automatically: a person reads the letters, then posts. `withClosed`
counts the week's departed records that left with an unlisted closed
facility, whatever their age; when there are any, the card and caption
say the search "stops listing older inspections and closed facilities"
instead of blaming the three-year window;
the weekly reel, from the same `week.json`: `cd widget; npm run build;
npm run reel` writes `reel-out/care-ledger-<week>.mp4` (1080×1920, 20 s,
30 fps, ~1.2 MB) and a texting-size `-small` copy; `npm run reel --
--stills 0,5,12,19` writes review stills instead. `scripts/reel/
reel.src.html` is the composition — four pages (cover, the week's
number rolling up, the facilities one by one or the three-year line
sweeping over a row of dots, an end card where the stamp lands), every
frame a function of time (`seek(t)`; no clocks, transitions or random
calls) — filled in by `scripts/reel/build.mjs` and rendered with the
html-video skill's renderer (`~/.claude/skills/html-video`, or
`HTML_VIDEO_SKILL`; needs Edge or Chrome and ffmpeg). Local only and
gitignored: the deploy renders no video. Silent by design, captions
carry it. The dots in the three-year picture are a diagram, not that
week's records. `URL_TEXT` in build.mjs is the address on the end card;
`dist/explainer/how-a-record-disappears/` — a scroll-told explainer
(`explainerPage()`): one real facility's record (`STORY_LICENSE`, Acorn
Hill) as a sticky SVG timeline with two lanes, the state's search and
the ledger, and six steps — its inspections, the ones that led to
enforcement, the closure and the new license at its address, the
three-year window passing over it, the ledger keeping all of it, and
the two-year pattern for closed facilities (worded as the ledger's
observation, not a state rule). Every date and count is computed, so it
stays true each Monday; the build fails if the facility stops fitting
the story. An IntersectionObserver sets cumulative `at1`…`at6` classes
on the SVG; without JavaScript the finished picture and all steps show.
The active step is marked by a rule, never by dimming the others (that
failed contrast). A standalone page: sticky scrolling does not work
inside the auto-sized embed, so link to it rather than framing it.
Linked from the widget's "About this data" and the methodology page;
it also writes into `dist/index.html` a canonical link and a schema.org
`Dataset` (JSON-LD: description, creator, temporal and spatial coverage,
`dateModified` from the data, the JSON files as downloads) for Google
Dataset Search. It
imports `src/ledger.js` — the vocabulary, formatters, `shape()` and
`facilitySlug()` the widget itself uses — so a page can never disagree
with the ledger; keep that module free of React and browser APIs. The
widget links each record's page ("Page for this facility"; the
facilities CSV has it too), and index.html's root holds a plain link to
`facility/` until the app replaces it. No robots.txt: a GitHub project
site can't serve one at the domain root, where crawlers look. `SITE` in
the script is the published address — change it there if the ledger
moves to a custom domain.

Build plumbing: `predev`/`prebuild` run `scripts/dev-sync.mjs`, which copies
`data/` (overwriting) and `archive/` (new files only — PDFs are immutable)
into `widget/public/` — Vite
then bundles them into `dist/`, so **the Pages artifact is just
`widget/dist`**. Widget fetches `./data/*.json`; PDF links are relative
`archive/...` paths. `public/data` and `public/archive` are gitignored.

## Deploy

- `fetch.yml` — Mondays 09:17 UTC (off the hour: GitHub delays scheduled
  runs under load, worst at the top of the hour — the 09:00 cron started
  about seven hours late on Oct. 19 and 26, 2026): tests → fetch → **commit the ledger
  and archive** → check documents against the state's (`fetch.py
  --revisions`, `continue-on-error`, commits what it found; its failure
  still opens the issue) → enrich → digest → commit `enrichment.json` → alert →
  geocode new or moved facilities and commit `geocodes.json` (5-minute
  step limit; a Census Bureau outage is a `::warning::` inside
  geocode.py that writes nothing, so the facilities wait a week, named
  under the map; any other geocoder error — a county with no outline, a
  dropped or malformed row — fails the run and opens the issue). The archive
  commits before any derived step can fail, so a parser problem never
  costs a week of records. One run at a time (concurrency group), 60-min
  timeout (runs took 15–26 minutes by 2026-11 and grow with the archive), `pull --rebase` before each push. On failure it opens a
  `fetch-failure` issue (one at a time) so a dead scraper is loud —
  expected to fire at the Provider Finder migration. Parse warnings go to
  the run's summary page beside the tip sheet.
- `deploy.yml` — builds the widget, runs the browser smoke tests against
  that build (`widget/tests/smoke.spec.js`, Playwright 1.64.0 pinned,
  Chromium, desktop and Pixel 7: load with no console errors, search and
  open a record, `#lic`/`#cat`/`#county`+`#view=map` links, a map dot's
  card opening its record, a chart pick returning to the list, the
  single embed, a cross-origin WordPress stand-in sized by `embed.js`
  with the story link forwarded, no sideways scroll at 320px, a facility
  page, the feeds and sitemap; `tests/worst-case.spec.js` injects one
  facility built to break the layout — longest name, operator and
  address, a seven-figure fine, every chip, 12 long citations, no map
  location — into the real data by intercepting the JSON, and checks it
  renders whole at 320px with no console errors; it found the "Qq"
  addresses). Story links are tested as fresh page loads (how a reader
  arrives); a separate test changes the hash on an open page, the path
  embed.js uses; and a third reproduces a race that once failed only in
  CI: a link changed the hash, the widget's URL sync rewrote the address
  back to the old view before the hashchange event ran, and the handler,
  reading `location.hash`, lost the link. The handler now reads the
  event's own `newURL`. A failing test keeps a Playwright trace, uploaded as the
  run's `playwright-traces` artifact (`npx playwright show-trace`), and
  only then publishes `widget/dist` to
  GitHub Pages — a failing test leaves the last good build live. The
  publish step retries once after 90 seconds: on Nov. 6–7, 2026, GitHub's
  Pages service stalled in `syncing_files` until the action's 10-minute
  ceiling, across many repositories, three times here with green tests.
  To retry by hand use Run workflow, never "Re-run failed jobs" (it
  uploads a second `github-pages` artifact and the deploy refuses both).
  Triggers: pushes to main, successful completion of the fetch or
  wayback workflow (`workflow_run`), or manual dispatch. The `workflow_run` chain
  exists because commits pushed with the default `GITHUB_TOKEN` (the fetch
  bot) never trigger other workflows — a plain push trigger would leave the
  live widget silently stale.
- `wayback.yml` — after each successful fetch (`workflow_run`), or Run
  workflow: `seed_wayback.py`, then commits `data/wayback.json`, even after
  a partial failure (every recorded copy is real). Its own workflow so the
  deploy never waits on archive.org. Needs repository secrets
  `IA_ACCESS_KEY` / `IA_SECRET_KEY`, an archive.org account's S3 keys —
  Save Page Now stopped taking anonymous captures in 2026-10. A failed run
  is red in Actions and touches neither the ledger nor the deploy.
- Repo settings: Pages source must be set to "GitHub Actions" once.

## Commands

- Tests: `python -m unittest discover -s pipeline/tests` (stdlib only; run
  in CI before every fetch). Pins the guards that make a silent failure
  impossible — real portal error page and wrong-facility pages must raise,
  in-window records vanishing must be caught — plus forfeiture/citation
  parsing against excerpts with the known traps. Fixtures are real portal
  pages in `pipeline/tests/fixtures/`.
- Fetch: `python pipeline/fetch.py` (idempotent; safe to re-run)
- Mine documents: `python pipeline/enrich.py` (new docs only; `--rebuild`
  reparses everything — run after parser changes)
- Weekly tip sheet: `python pipeline/digest.py` (read-only; in Actions it
  also lands on each run's summary page). In the widget's vocabulary and
  AP dates, every facility linked to its page and every document to its
  PDF on the site: new enforcement actions (fine, orders, complaints
  substantiated, cited rules), new documents on earlier inspections,
  other new inspections, documents the state replaced (original and new
  version), roster changes — new licenses, flagged in bold when one opens
  at the address of a closed facility (`address_key()`, the widget's
  suffix-normalized match; the Acorn Hill pattern), and closures in the
  last two weeks — and records no longer listed by the state that run.
  `facility_slug()` / `address_key()` / `ap_date()` mirror ledger.js's
  `facilitySlug()` / `addressKey()` / `fmtDate()` (checked identical for
  all 305 facilities 2026-10-25; tests pin a slug). Alerts use the same
  links and wording.
- Email alerts: `digest.py --alert` (last step of fetch.yml) opens one
  `new-enforcement` issue per run listing enforcement actions new that run
  — new surveys carrying a letter, and letters that arrived later on older
  surveys (structural kind, so swapped columns can't hide one). The issue
  @mentions the `ALERT_MENTIONS` repository variable (space-separated
  GitHub usernames; currently `@RowanFlynnPilot`), and GitHub emails
  whoever it notifies — mentions notify even non-watchers. A hidden marker
  per action means nothing is ever emailed twice, however often the fetch
  reruns. The step is `continue-on-error` so a notification hiccup can't
  block the deploy. `alert-test.yml` (Run workflow) posts a `[TEST]` issue
  to confirm delivery. Alert issues are public, like the repo — public
  records only.
- Story figures: `cd widget; npm run figures` prints every figure the
  launch story cites — totals, fines, complaints, bans and extensions,
  held records, the county and operator tables, largest fine totals,
  citation categories, and every address shared by a closed facility and
  a newer license — from the widget's own `shape()`, so print and tool
  agree. Run it the morning a story publishes, after the latest Monday
  update.
- Year in review: `cd widget; npm run year` (or `npm run year -- 2025`)
  prints one year beside the year before, an inspection counted in the
  year it ended: inspections, enforcement actions, fines, complaints,
  citations and repeats, bans, revocations; by county; largest
  forfeitures; facilities and operators with the most actions; citation
  categories; closures, first licenses (flagging one at a closed
  facility's address), and what the state stopped showing. 2024 onward
  are whole years; the current year is still filling in, and says so.
- Map locations: `python pipeline/geocode.py` (new or moved facilities
  only; idempotent)
- Internet Archive copies: `python pipeline/seed_wayback.py` (needs
  `IA_ACCESS_KEY` / `IA_SECRET_KEY`; idempotent). Paces itself under Save
  Page Now's documented 7 captures a minute, at most six in flight —
  archive.org actually delivered ~2.5 a minute on the first full run —
  and stops submitting after four hours, leaving the rest for the next
  run, so a full copy (or a deleted wayback.json) takes two runs.
- Wayback recovery (rarely; idempotent): `python pipeline/backfill_wayback.py`,
  then rerun enrich.py. Empirical result 2026-07: the Internet Archive
  holds zero Marathon County assisted-living items (attribution verified
  against foreign-county documents), so the ledger's own weekly fetch is
  the only archive this county has. Re-run only if IA coverage grows.
- Widget dev: `cd widget; npm install; npm run dev`
- Widget tests: `cd widget; npm run build; npm test` (serves `dist` on
  port 4319 with `--strictPort` and never reuses a running server — port
  4174 once answered with another project, and the suite tested it; the
  embed test frames localhost from 127.0.0.1, so the config turns off
  Chrome's local-network-access check for the test browser). The suite
  found a real bug on its first run: the longer row chips overflowed a
  320px phone.
- Widget deps: Pagefind 1.5.2 (exact; the report search index, built in
  postbuild; 1.6.0 was six days old when chosen, 2026-11-07).
  Vite 8.3.4 and @vitejs/plugin-react 6.1.2, exact versions
  (2026-10-28: from Vite 5, to clear `npm audit`'s seven advisories, all in
  build tools — none ship to readers; 0 remain). Check `npm audit` when
  upgrading; take versions at least two weeks old.
- Deps are pinned: `python -m pip install -r pipeline/requirements.txt`
  (upgrade deliberately: bump, run fetch + `enrich.py --rebuild`, diff
  data/ before committing)
- Chain with `;` not `&&` in PowerShell 5.1

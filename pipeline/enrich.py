"""Care Ledger document miner.

Extracts structured facts from the PDFs already in archive/:

- Enforcement letters ("NOTICE and ORDER"): which sanctions were noticed,
  and the assessed forfeiture from "Total Forfeiture Due: $X" (falling back
  to "FORFEITURE OF $X IS IMPOSED").
- Statements of deficiency (state 2567 form): census at survey, deficiency
  count, complaint outcomes, and the cited rule tags with their titles
  (e.g. "M 436 / 88.07(2)(a) / Services").

Writes data/enrichment.json keyed by the document's archive path — the same
path surveys.json stores in `documents`, so the widget joins with no new id
scheme. Archived documents are immutable, so each is parsed exactly once;
--rebuild reparses everything (after parser improvements).

Derived data only: this file can be deleted and rebuilt from archive/ at any
time. The ledger itself (facilities.json, surveys.json) is never touched.

Per-document parse gaps are warnings, not failures — a format oddity in one
letter must not kill the weekly fetch commit. Real errors still raise.

Run: python pipeline/enrich.py [--rebuild]
"""

import json
import os
import re
import sys
from pathlib import Path

from pypdf import PdfReader

ROOT = Path(__file__).resolve().parent.parent
ARCHIVE_DIR = ROOT / "archive"
ENRICHMENT_PATH = ROOT / "data" / "enrichment.json"
# Each SOD's findings text, for the widget build's report-text search index
# (scripts/facility-pages.mjs). Never shipped to readers whole.
NARRATIVES_PATH = ROOT / "data" / "narratives.json"

# Fixed vocabulary of notice headers on DQA "NOTICE and ORDER" letters.
# Headers stand alone as ALL-CAPS lines; the same phrases also appear
# lowercase inside boilerplate prose (the POSTING OF NOTICES paragraph
# mentions "notice of revocation" in every letter), so matching is
# case-sensitive and line-anchored. Order is display order.
NOTICE_TYPES = [
    ("Revocation", r"NOTICE OF (?:LICENSE )?REVOCATION"),
    ("Summary suspension", r"NOTICE OF SUMMARY SUSPENSION"),
    ("Nonrenewal", r"NOTICE OF NON-?RENEWAL"),
    ("Admissions ban", r"ORDER NOT TO ADMIT NEW OR ADDITIONAL RESIDENTS"),
    # An extension of an earlier ban, not a new one (five of the 17 ban
    # letters through 2026-10; the state writes the dash as - or –).
    ("Admissions ban extended", r"ORDER NOT TO ADMIT NEW OR ADDITIONAL RESIDENTS\s*[-–—]\s*EXTENDED"),
    ("Accruing forfeiture", r"NOTICE OF ACCRUING FORFEITURE"),
    ("Forfeiture", r"NOTICE OF (?:IMPOSED )?FORFEITURE"),
    ("Special orders", r"NOTICE OF SPECIAL ORDERS"),
    ("Plan of correction ordered", r"ORDER TO SUBMIT A PLAN OF CORRECTION"),
    ("Order to comply", r"ORDER TO COMPLY WITH REQUIRE?MENTS"),  # sic: one letter drops the E
    ("Revisit fee", r"NOTICE OF REVISIT FEE"),
]

WORD_NUM = {
    "no": 0, "zero": 0, "the": 1, "a": 1, "one": 1, "two": 2, "both": 2, "three": 3,
    "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9,
    "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14,
    "fifteen": 15, "sixteen": 16, "seventeen": 17, "eighteen": 18,
    "nineteen": 19, "twenty": 20, "thirty": 30, "forty": 40,
}
_UNITS = "one|two|three|four|five|six|seven|eight|nine"
# A number as the state spells it: a word above, or a compound such as
# "twenty one" / "twenty-one" (longest alternatives first).
def number_words(words):
    return (rf"(?:twenty|thirty|forty)(?:[\s-]+(?:{_UNITS}))?|"
            + "|".join(sorted(words, key=len, reverse=True)))


NUMBER_WORDS = number_words(WORD_NUM)

# A citation's first line: tag, rule code, title. The tag number may be
# glued to the code ("M 43688.07(2)(a) SERVICES"), zero-padded or glued to
# its prefix in the newer layout's index ("N0283"), or braced on a repeat
# violation ("{N 617}"). The code runs to the first space and carries
# suffixes ("89.23(2)(a)2.c", "83.21(1)-(3)", "50.09(1)(a)1."). Prefixes:
# N CBRF (DHS 83), M AFH (88), U RCAC (89), Y/Z statute (ch. 50), and L for
# the federal rule on home and community-based settings, 42 CFR 441.301
# (once so far: 0016627, July 12, 2024, "L 103 441.301(c)(4)(iii)"; unread
# until 2026-12-13, its findings ran on under the citation before it).
FEDERAL = "441."
CITATION_RE = re.compile(
    r"^\s*\{?([A-Z]{1,2})\s?(\d{2,4})\}?\s*((?:8[389]|50|441)\.\d+\S*)\s*(.*)$"
)
CODE_TAIL = re.compile(r"((?:\(\w{1,3}\)|\d{1,2}\.)(?:\s*(?:\(\w{1,3}\)|\d{1,2}\.))*)\s+(?:intro\s+)?(?=[A-Za-z])(.*)", re.S)
# The next column's tag sometimes lands on the title line.
GLUED_TAG_RE = re.compile(r"\s+\{?[A-Z]{1,2}\s?\d{2,4}\}?\s*$")
PAGE_FURNITURE = (
    "This Rule", "If continuation sheet", "A. BUILDING", "B. WING", "PRINTED:",
    "STATEMENT OF DEFICIENCIES", "LABORATORY DIRECTOR", "Continued From",
)
SMALL_WORDS = {"of", "and", "or", "the", "a", "an", "to", "in", "on", "for", "at", "by", "with"}
# Acronyms that must survive sentence-casing an ALL-CAPS title.
ACRONYMS = {"OSHA", "CBRF", "RCAC", "AFH", "RN", "LPN", "PRN", "TB", "CPR", "AED",
            "DHS", "DQA", "ISP", "HIV", "ID", "OTC"}


# Plain-English category for each cited rule, for readers who don't know
# DHS 83.35 from 83.47. A few title words decide first, because some
# sections mix topics (83.38 holds both medication administration and
# leisure activities; 83.32's most-cited resident right is "receive
# medication"); otherwise the code's section decides. A section missing
# here comes out "Other" with a warning -- add it.
CATEGORY_WORDS = [
    (r"medicat|psychotropic|\bprn\b|prescription|pharmac", "Medications"),
    (r"\bfire\b|smoke|evacuat|\bexits?\b|egress|sprinkler", "Fire safety and evacuation"),
    (r"abuse|neglect|misappropriat", "Abuse, neglect and incident reporting"),
    (r"background check|criminal record", "Staff training and background checks"),
    # 83.14(2)(j), "Not permit a condition of substantial risk" to residents'
    # health, safety or welfare: a licensee duty by section (83.14 is
    # otherwise administration), a resident's safe environment by subject.
    (r"substantial risk", "Resident rights"),
]
CATEGORY_SECTIONS = {
    "Medications": ["83.37"],
    "Care and service plans": ["83.28", "83.35", "83.38", "88.06", "88.07",
                               "89.23", "89.26", "89.27", "89.28"],
    "Abuse, neglect and incident reporting": ["83.12"],
    "Resident rights": ["50.09", "83.27", "83.29", "83.31", "83.32", "83.33",
                        "88.10", "89.29", "89.34", "89.35", "441.301"],
    "Staffing and supervision": ["83.15", "83.16", "83.36"],
    "Staff training and background checks": ["50.065", "83.17", "83.19", "83.20",
                                             "83.21", "83.22", "83.25", "83.26", "88.04"],
    "Fire safety and evacuation": ["83.47", "83.48", "83.59", "83.64"],
    "Building, cleanliness and food": ["83.39", "83.41", "83.43", "83.44", "83.45",
                                       "83.46", "83.55", "83.60", "88.05"],
    "Records and administration": ["83.09", "83.14", "83.18", "83.42", "88.03"],
}
SECTION_CATEGORY = {sec: cat for cat, secs in CATEGORY_SECTIONS.items() for sec in secs}


def category(citation):
    """A citation's plain-English category ("Other" if its section is unmapped)."""
    for pattern, cat in CATEGORY_WORDS:
        if re.search(pattern, citation["title"], re.I):
            return cat
    section = re.match(r"\d+\.\d+", citation["code"]).group(0)
    return SECTION_CATEGORY.get(section, "Other")


def sentence_case(title):
    words = title.capitalize().split(" ")
    return " ".join(
        w.upper() if w.strip(".,:;()-").upper() in ACRONYMS else w for w in words
    )


def title_case_fragment(frag):
    return all(w[0].isupper() or not w[0].isalpha() or w.lower() in SMALL_WORDS
               for w in frag.split())


def continues_title(title, frag):
    """Whether the line after a citation's title line is more of the title.

    Titles wrap three ways: lowercase ("…receive" / "medication"), ALL CAPS
    ("FIRE EVACUATION ANNUAL" / "EVALUATION"), and Title Case
    ("Comprehensive Individualized" / "Service Plan"). The rule text that
    follows looks similar, so: no internal sentence period ever; an ALL-CAPS
    continuation may not end in a period ("SUFFICIENT SERVICES." is a rule
    subheading, not title); short lowercase or Title Case lines may.
    """
    if (not frag or len(frag) > 45 or "." in frag[:-1]
            or frag.startswith(PAGE_FURNITURE) or CITATION_RE.match(frag)):
        return False
    if frag[0].islower():
        return True
    if title.isupper():
        return frag.isupper() and not frag.endswith(".")
    return len(frag) <= 30 and title_case_fragment(frag)


def classify(first_page):
    """'sod' or 'enforcement', from page one: the 2567 form header or the DHS
    letterhead; None when page one has both or neither. Never a guess — the
    caller records it unclassified and warns (a parse gap, not a failed
    run, per the data contract)."""
    sod_form = "STATEMENT OF DEFICIENCIES" in first_page
    letterhead = any(m in first_page for m in (
        "NOTICE and ORDER", "NOTICE AND ORDER", "DIVISION OF QUALITY ASSURANCE"))
    if sod_form != letterhead:
        return "sod" if sod_form else "enforcement"
    return None


def recover_font(text):
    # Some PDFs map an ordinary font into the Unicode private-use area
    # (U+F020..U+F0FF); shifting back by 0xF000 recovers the text.
    if sum(0xF020 <= ord(c) <= 0xF0FF for c in text) > 50:
        return "".join(chr(ord(c) - 0xF000) if 0xF020 <= ord(c) <= 0xF0FF else c for c in text)
    return text


def num(word):
    """"four" -> 4, "13" -> 13, "twenty one" / "twenty-one" -> 21."""
    w = word.lower().strip()
    if w.isdigit():
        return int(w)
    parts = re.split(r"[\s-]+", w)
    if len(parts) == 2 and parts[0] in ("twenty", "thirty", "forty") and parts[1] in WORD_NUM:
        return WORD_NUM[parts[0]] + WORD_NUM[parts[1]]
    return WORD_NUM.get(w)


def dollars(s):
    return int(s.replace(",", ""))


def parse_enforcement(text):
    stripped = [ln.strip() for ln in text.splitlines()]
    sanctions = [
        label
        for label, rx in NOTICE_TYPES
        if any(re.fullmatch(rx, ln) for ln in stripped)
    ]

    fine = None
    m = re.search(r"Total\s+Forfeiture\s+Due:\s*\$\s*([\d,]+)", text, re.I)
    if not m:
        m = re.search(r"FORFEITURE\s+OF\s+\$\s*([\d,]+)\s+IS\s+IMPOSED", text, re.I)
    if m:
        fine = dollars(m.group(1))

    sod_ref = None
    m = re.search(r"SOD\s+#([A-Z0-9]+)", text)
    if m:
        sod_ref = m.group(1)

    warn = None
    if {"Forfeiture", "Accruing forfeiture"} & set(sanctions) and fine is None:
        warn = "letter notices a forfeiture but no amount parsed"
    if not sanctions:
        warn = "no notice headers recognized"
    return {"kind": "enforcement", "sanctions": sanctions, "fine": fine,
            "sod_ref": sod_ref}, warn


DEFICIENCY = r"(?:deficient\s+practices?|defic\w+|violations?|citations?)"  # and the state's typos: "deficiences"
COUNT_WORD = number_words(WORD_NUM.keys() - {'the', 'no'})
COUNTED = re.compile(
    rf"(?:\b(?P<total>a\s+total\s+of)\s+)?\b(?P<n>{COUNT_WORD}|\d+)\s*"
    rf"(?:\((?P<d>\d+)\)\s*)?(?:(?:identified|total)\s+)?(?:(?P<q>new|repeat|additional)\s+)?{DEFICIENCY}"
    r"(?:\s+of\s+(?:Chapter\s+)?DHS\s+\d+)?\s*(?:(?:was|were|will\s+be)\s+)?"
    r"(?P<v>identifi?ed|found|issued|cited|noted)?(?P<t>\s+in\s+total)?"
    r"(?!\s+in\s+(?:the\s+)?(?:statement|sod)\b)", re.I)


def stated_deficiencies(text):
    """How many deficiencies the report's own summary says the visit found,
    or None when it doesn't say. Never guessed from the citations.

    Read from the summary (the "Initial Comments" before the first cited
    rule), in every way the state words it: "One repeat deficiency was
    identified", "Twenty one deficiencies…" (a compound once read as 1),
    "Thirteen (13) new deficiencies…" (the figure in parentheses wins), "2
    deficient practices were identified", "Two deficiencies identified",
    "3 violations of Chapter DHS 83 were issued", "there was 1 deficiency",
    "resulting in 1 deficiency",
    "resulted in 2 deficient practices", and the typos "identifed",
    "deficiences". A stated total wins ("A total of 15…", "Four (4)
    deficiencies were identified in total"). Otherwise parts add up: "one
    repeat deficiency … and one new deficiency" is 2, "1 identified
    deficient practice … 8 additional" is 9 — but a plain count beside a
    new or repeat one is already the total ("Three deficiencies were
    identified. Two were repeat"). Zero only when stated: "0 violations…
    were issued", "no deficiencies were identified", "with no
    deficiencies". A follow-up visit first recounts the earlier report —
    "The deficiency identified in statement of deficiency (SOD) KZEG11 was
    corrected", "Four of 4 previous deficiencies were corrected" — which
    is no count of this visit's; nor is any count the sentence goes on to
    call corrected, or one introduced by "the" or "previous" ("for the 2
    deficiencies issued on 05/01/2026")."""
    at = re.search(r"initial\s+comments", text, re.I)
    window = text[at.end() if at else 0:]
    rule = re.search(r"This\s+(?:Rule|LICENSURE\s+REQUIREMENT)\s+is\s+not\s+met", window, re.I)
    window = window[:min(rule.start() if rule else 2500, 2500)]
    # "Two repeat and three new deficiencies": the first count's noun is the second's.
    window = re.sub(rf"\b((?:{COUNT_WORD}|\d+)\s+(?:new|repeat))\s+and\s+"
                    rf"(?=(?:{COUNT_WORD}|\d+)\s+(?:new|repeat|additional)\s+{DEFICIENCY})",
                    r"\1 deficiencies and ", window, flags=re.I)
    parts = {}
    for m in COUNTED.finditer(window):
        lead = window[max(0, m.start() - 14):m.start()].lower()
        # A count needs its verb, or to follow "resulted in" / "there was",
        # or to share the next count's verb ("1 new deficiency and 1 repeat
        # deficiency were identified").
        if not (m.group("v") or m.group("total")
                or re.search(r"(?:result(?:ed|ing)\s+in|there\s+(?:was|were))\s*$", lead)
                or re.match(rf"\s*,?\s*and\s+(?:\w+\s+\(\d+\)|\d+|{COUNT_WORD})\s", window[m.end():], re.I)):
            continue
        # An earlier report's count: "The 4 deficiencies identified on
        # 03/01/2025 were corrected", "the previous 3 deficiencies…".
        if (re.search(r"\b(?:the|previous|prior)\s+$", lead)
                or re.match(r"[^.]{0,120}\bcorrected\b", window[m.end():], re.I)):
            continue
        n = int(m.group("d")) if m.group("d") else num(m.group("n"))
        if n is None:
            continue
        if m.group("total") or m.group("t"):
            return n
        parts.setdefault((m.group("q") or "").lower(), n)
    if parts:
        if "" in parts:  # a plain count is the total, unless the rest are "additional" to it
            return parts[""] + parts.get("additional", 0)
        return sum(parts.values())
    if re.search(rf"\bno\s+(?:(?:new|repeat|additional)\s+)?{DEFICIENCY}", window, re.I):
        return 0
    return None


def parse_sod(text):
    census = None
    m = re.search(r"Census:\s*(\d+)", text)
    if m:
        census = int(m.group(1))

    deficiencies = stated_deficiencies(text)

    # "Two of 8 complaints were substantiated" counts two, not eight. Only
    # the first statement of each kind counts: it is the survey summary on
    # page one, and deficiency text often repeats it ("As a result of the
    # current survey, four of 4 complaints were substantiated"), sometimes
    # with a different number than the summary (0011954, 2024-04-30: three
    # in the summary, four in the repeat). Summing every match overcounted
    # (fact-check, 2026-10-25).
    substantiated = 0
    unsubstantiated = 0
    seen = set()
    for m in re.finditer(
        r"\b(\w+)(?:\s+of\s+(?:the\s+)?\w+)?\s+complaints?\s+(?:was|were)\s+(un)?substantiated",
        text, re.I,
    ):
        n = num(m.group(1))
        kind = "un" if m.group(2) else "sub"
        if n is None or kind in seen:
            continue
        seen.add(kind)
        if kind == "un":
            unsubstantiated = n
        else:
            substantiated = n

    # Keyed by normalized tag + code; when a citation appears twice (the
    # newer layout's first-page index repeats every tag, truncated), keep
    # the fullest title.
    by_key = {}
    lines = text.splitlines()
    for i, line in enumerate(lines):
        if "Continued From" in line:
            continue
        m = CITATION_RE.match(line)
        if not m:
            continue
        prefix, tagnum, code, title = m.groups()
        title = GLUED_TAG_RE.sub("", title.strip())
        j = i + 1
        while (title and not title.endswith(".") and j <= i + 2 and j < len(lines)
               and continues_title(title, lines[j].strip())):
            title += " " + lines[j].strip()
            j += 1
        title = GLUED_TAG_RE.sub("", title)
        # The form sometimes sets the end of the code off with a space:
        # "89.29(2)(b) 2. ADMISSION & RETENTION OF TENANTS", "50.065(4m) (b)
        # intro CAREGIVER HIRING…". It is the code's, not the title's (which
        # once printed "2. admission & retention of tenants").
        if (tail := CODE_TAIL.match(title)):
            code, title = code + re.sub(r"\s+", "", tail.group(1)), tail.group(2)
        if title.isupper():
            title = sentence_case(title)
        key = (prefix, int(tagnum), code)
        tag = f"{prefix} {str(int(tagnum)).zfill(3)}"  # N0283 -> N 283; Z 019 stays
        if key not in by_key or len(title) >= len(by_key[key]["title"]):
            by_key[key] = {"tag": tag, "code": code, "title": title}
    citations = list(by_key.values())

    # The report's own count against the rules read from it: a difference
    # is a missed or doubled citation, or a new wording of the count (an
    # audit of all 569 reports, 2026-12-12: 551 agree, 16 state no count,
    # and two of the state's own summaries count one fewer than they cite).
    # The state's count is of its own rules: a federal finding is cited
    # beside them and not counted ("Four deficiencies were identified",
    # four under DHS 89 and one under 42 CFR 441.301).
    warn = None
    counted = sum(not c["code"].startswith(FEDERAL) for c in citations)
    if deficiencies is not None and deficiencies != counted:
        warn = f"{deficiencies} deficiencies stated but {counted} citations parsed"
    return {"kind": "sod", "census": census, "deficiencies": deficiencies,
            "complaints_substantiated": substantiated,
            "complaints_unsubstantiated": unsubstantiated,
            "citations": citations}, warn


# ---- The 2026 form. From about August 2026 the state prints statements of
# deficiency in a new layout ("AND PLAN OF CORRECTIONS"; first seen on
# 0012520, Aug. 20, 2026, and 0015955, Sept. 22, 2026). Each citation is
#     ACCESS TO HOME AND WITHIN THE HOME        <- its title, alone
#     88.05(2)                                  <- its rule code, alone
#     …the rule, quoted…
#     This LICENSURE REQUIREMENT is NOT MET as evidenced by:
#     …the findings…
# with tags ("M0260") in a margin list rather than on the citation's line,
# and the form's header and footer as loose lines around each page's text.
NEW_LEAD = re.compile(r"This\s+LICENSURE\s+REQUIREMENT\s+is\s+NOT\s+MET\s+as\s+evidenced\s+by:?", re.I)
NEW_TAG_LINE = re.compile(r"^(?:[A-Z]\d{4}\s*)+(?:Continued from page \d+)?$")
NEW_FORM_LINE = re.compile(
    r"^(?:PRINTED:.*|FORM APPROVED|Wisconsin Department of Health Services|STATEMENT OF DEFICIENCIES"
    r"|AND PLAN OF CORRECTIONS?|\(X1\) PROVIDER/SUPPLIER/CLIA|IDENTIFICATION NUMBER:|\d{6,8}"
    r"|\(X2\) MULTIPLE CONSTRUCTION|A\. ?BUILDING|B\. ?WING|\(X3\) DATE SURVEY COMPLETED|\d{2}/\d{2}/\d{4}"
    r"|NAME OF PROVIDER OR SUPPLIER.*|STREET ADDRESS, CITY, STATE, ZIP CODE|\(X4\) ID|ID|PREFIX|TAG"
    r"|SUMMARY STATEMENT OF DEFICIENCIES|\(EACH DEFICIENCY MUST BE PRECEDED BY FULL"
    r"|REGULATORY OR LSC IDENTIFYING INFORMATION\)|PROVIDER'S PLAN OF CORRECTION"
    r"|\(EACH CORRECTIVE ACTION SHOULD BE|CROSS-REFERENCED TO THE|APPROPRIATE DEFICIENCY\)|\(X[5S]\)"
    r"|COMPLETION|DATE|Office of Primary Care.*|LABORATORY DIRECTOR'S.*|.*, Wisconsin, \d{5}|STATE FORM.*"
    r"|Event ID:.*|Facility ID:.*|Continued from page \d+)$", re.I)
# A scanned copy runs the header's boxes together on one line ("(Xl)
# PROVIDER/SUPPLIER/CUA (X2) MULTIPLE CONSTRUCTION …"): any line carrying
# one of the form's own phrases, in its capitals, is the form's.
NEW_FORM_WORDS = (
    "PROVIDER/SUPPLIER", "MULTIPLE CONSTRUCTION", "DATE SURVEY COMPLETED", "IDENTIFICATION NUMBER",
    "STATEMENT OF DEFICIENCIES", "PLAN OF CORRECTION", "EACH CORRECTIVE ACTION", "EACH DEFICIENCY MUST BE",
    "CROSS-REFERENCED TO THE", "REGULATORY OR LSC IDENTIFYING", "APPROPRIATE DEFICIENCY",
    "NAME OF PROVIDER OR SUPPLIER", "STREET ADDRESS, CITY", "If continuation sheet", "LABORATORY DIRECTOR",
)
NEW_CODE_LINE = re.compile(r"(?m)^[ \t]*(\d{2}\.\d{2,3}\(\S*?)[ \t]*$")
# The form's mark where no lead-in survives whole: across a page break the
# margin tags and footer fall between "…NOT MET as" and "evidenced by:".
NEW_FORM = re.compile(r"LICENSURE\s+REQUIREMENT\s+is\s+NOT\s+MET", re.I)
# A rule code alone on a line is a heading unless the line above runs on
# into it: findings wrap too ("…acknowledged the concern under DHS" /
# "88.05(3)(b)" / "and…").
RUNS_ON = re.compile(r"(?:\b(?:DHS|Code|chapter|ch|section|under|per|by|with|of|in|to|and|or|see)|\bss?\.|§|,)$", re.I)


def new_layout(pages):
    """(citations, narrative, problem) for a statement in the 2026 form.

    Citations: for each "is NOT MET as evidenced by" lead-in, the first
    rule code alone on a line since the last one (a quoted rule's own
    sub-rules follow it, so the first is the heading; a code that a
    sentence of findings wraps onto its own line is not one), titled by the
    line above it — and the lines above that while the title wraps: a
    capitals title while they are capitals, a sentence-case one while its
    top line starts in lowercase — tagged in order from the margin's tag
    lists. The narrative is the text without the form's lines, each quoted
    rule cut to "code title:" as in narrative().

    Tags, lead-ins and citations are three counts of the same thing.
    `problem` says so when they differ, or None: a lead-in a scan garbled
    ("UCENSURE") would otherwise file the next citation's findings under
    this one's heading with nothing to show for it."""
    # Form lines by pattern or phrase; and a line on most pages is the
    # header's too (the provider's name, wherever the page prints it) —
    # any line in a long report, an ALL-CAPS one in a short report.
    # A citation's title is never the form's, however often it repeats (a
    # short report citing "SERVICES" twice): the line above a code-only
    # line is kept.
    kept, tags, counts = [], [], {}
    for page in pages:
        for line in {l.strip() for l in page.splitlines()}:
            counts[line] = counts.get(line, 0) + 1
    for page in pages:
        lines = [l.strip() for l in page.splitlines()]
        for i, line in enumerate(lines):
            titles_a_code = i + 1 < len(lines) and NEW_CODE_LINE.fullmatch(lines[i + 1])
            if NEW_TAG_LINE.match(line):
                for tag in re.findall(r"[A-Z]\d{4}", line):
                    if not tag.endswith("0000") and tag not in tags:
                        tags.append(tag)
            elif (line and not NEW_FORM_LINE.match(line)
                  and not any(w in line for w in NEW_FORM_WORDS)
                  and (titles_a_code
                       or not (counts[line] > len(pages) / 2
                               and (len(pages) > 5 or (len(pages) > 2 and line.isupper()))))):
                kept.append(line)
    text = "\n".join(kept)

    citations, out, pos, leads = [], [], 0, 0
    for lead in NEW_LEAD.finditer(text):
        leads += 1
        code = next((m for m in NEW_CODE_LINE.finditer(text, pos, lead.start())
                     if not RUNS_ON.search(text[pos:m.start()].rstrip())), None)
        if not code or len(citations) >= len(tags):
            continue
        before = text[pos:code.start()].rstrip()
        title_at = pos + before.rfind("\n") + 1  # where the title's line starts
        while title_at > pos:  # a wrapped title: take the lines above that belong to it
            above_at = pos + before.rfind("\n", 0, title_at - pos - 1) + 1
            above, top = text[above_at:title_at].strip(), text[title_at:pos + len(before)]
            if not (above.isupper() if top.isupper() else top[:1].islower() and above[:1].isupper()):
                break
            title_at = above_at
        title = " ".join(text[title_at:pos + len(before)].split())
        tag = tags[len(citations)]
        citations.append({
            "tag": f"{tag[0]} {str(int(tag[1:])).zfill(3)}",  # M0260 -> M 260, as the old form's tags
            "code": code.group(1),
            "title": sentence_case(title) if title.isupper() else title,
        })
        out += [text[pos:title_at], f"{code.group(1)} {citations[-1]['title']}: "]
        pos = lead.end()
    problem = (None if len(tags) == leads == len(citations) else
               f"2026 form: {len(tags)} tags, {leads} lead-ins and {len(citations)} citations read; they should be equal")
    return citations, " ".join(("".join(out) + text[pos:]).split()), problem


FORM_HEADER_END = "REGULATORY OR LSC IDENTIFYING INFORMATION)"


RULE_NOT_MET = re.compile(r"This\s+Rule\s+is\s+not\s+met\s+as\s+evidenced\s+by:?", re.I)


def narrative(pages, citations):
    """An SOD's findings as one line of prose, for the ledger's search of
    report text: each page without the 2567 form's header (it ends at the
    column heading above) and sign-off, and without the "{N 499}Continued
    From page 1{N 499}" carry-overs and braced tags that break sentences.

    Each citation quotes its rule in full before "This Rule is not met as
    evidenced by:"; that text is the regulation, not a finding, and would
    make "choking" or "abuse" match every report citing those rules. It
    becomes "83.55(6)(b) Bath and toilet areas: water temperature:". Found
    backward from each lead-in to the nearest of the report's own codes
    (never forward: the newer layout lists every code on page one)."""
    bodies = []
    for page in pages:
        i = page.find(FORM_HEADER_END)
        body = page[i + len(FORM_HEADER_END):] if i >= 0 else page
        if (end := re.search(r"LABORATORY DIRECTOR'S|If continuation sheet", body)):
            body = body[:end.start()]
        body = re.sub(r"\{?[A-Z] ?\d{3,4}\}?\s*Continued From page \d+\s*\{?[A-Z] ?\d{3,4}\}?", " ", body)
        bodies.append(re.sub(r"\{[A-Z] ?\d{3,4}\}", " ", body))
    text = " ".join(" ".join(bodies).split())

    titles = {c["code"]: c["title"] for c in citations}
    if not titles:
        return text
    # (a code's tail may be set off by a space in the text: see CODE_TAIL)
    code = re.compile("|".join(re.escape(c).replace(r"\)", r"\)\s*") for c in sorted(titles, key=len, reverse=True)))
    key = lambda m: re.sub(r"\s+", "", m.group())
    out, pos = [], 0
    for lead in RULE_NOT_MET.finditer(text):
        quoted = [*code.finditer(text, max(pos, lead.start() - 3000), lead.start())]
        # A quoted rule can cite another rule this report also cites ("As
        # required under s. DHS 83.42(1)(o), …" inside 83.37(2)(d)'s text,
        # where 83.42(1) is cited too): that is a cross-reference, not a
        # heading, and it once filed one citation's findings under
        # another's label. A heading is the code followed by its title;
        # failing that, a code that doesn't run on into a longer one.
        heads = [m for m in quoted
                 if text[m.end():m.end() + 40].lstrip().lower().startswith(titles[key(m)][:10].lower())]
        whole = [m for m in quoted if not re.match(r"[(\w]", text[m.end():m.end() + 1])]
        quoted = heads or whole or quoted
        if quoted:
            rule = quoted[-1]
            out += [text[pos:rule.start()], f"{key(rule)} {titles[key(rule)]}: "]
            pos = lead.end()
    return " ".join(("".join(out) + text[pos:]).split())


REPEAT = re.compile(
    r"\bTh(?:is|e) is a repeat(?:,? uncorrected)? (?:deficien(?:cy|t practice)|violation)"  # "The is": the state's typo
    r"(?P<times>[^.]{0,40}?\b(?P<count>x\s?\d|(?:second|third|fourth|fifth|\d+(?:st|nd|rd|th)) time))?", re.I)
TIMES = {"second": 2, "third": 3, "fourth": 4, "fifth": 5}
# A citation says it is a repeat at the top of its findings. Farther in, an
# umbrella citation restates the other deficiencies, repeat sentences and
# all (410107, March 4, 2025: N 196's text quotes another citation's
# "This is a repeat deficient practice" 9,137 characters in; every true
# mark sits within 1,700).
REPEAT_REACH = 2000


def mark_repeats(citations, text):
    """Set `repeat` on each citation whose findings say so, in the state's
    own sentence: "This is a repeat deficiency." / "… deficient practice
    x3." / "… being cited for the third time." `repeat` is True, or how many
    times the rule has now been cited when the report says: "the third
    time" is 3, and "x3" is 4 — the third repeat, so the fourth citation
    (410107's N 358: cited 2/27/2024, "repeat" 3/4/2025, "x2" 10/8/2025,
    "x3" 6/1/2026, listing all three earlier reports). Each citation's
    findings run from its
    "code title:" marker in the narrative to the next citation's; a report's
    summary ("Two of 21 deficiencies were repeat violations") names no
    citation and marks none. Nothing else is inferred: a facility cited for
    the same rule twice is a repeat only if an inspector wrote that it is."""
    marks = []
    for c in citations:
        c.pop("repeat", None)
        marker = f"{c['code']} {c['title']}: "
        start = 0
        while (i := text.find(marker, start)) >= 0:
            marks.append((i, i + len(marker), c))
            start = i + len(marker)
    marks.sort(key=lambda m: m[0])
    for n, (_, begin, c) in enumerate(marks):
        end = min(marks[n + 1][0] if n + 1 < len(marks) else len(text), begin + REPEAT_REACH)
        if (m := REPEAT.search(text, begin, end)):
            times = m.group("times")
            count = None
            if times and "at least" not in times.lower():  # a hedged count is no count
                # From the counting word itself, never a date before it
                # ("…from 2/27/2024 being cited for the third time").
                word = re.search(r"second|third|fourth|fifth|\d+", m.group("count"), re.I).group(0).lower()
                count = TIMES.get(word) or int(word)
                if m.group("count").lower().startswith("x"):
                    count += 1  # "x3" is the third repeat: the fourth time cited
            c["repeat"] = count if count and count > 1 else True


def main():
    rebuild = "--rebuild" in sys.argv
    enrichment, narratives = {}, {}
    if ENRICHMENT_PATH.exists() and not rebuild:
        enrichment = json.loads(ENRICHMENT_PATH.read_text())
    if NARRATIVES_PATH.exists() and not rebuild:
        narratives = json.loads(NARRATIVES_PATH.read_text(encoding="utf-8"))

    parsed = skipped = 0
    warnings = []
    for pdf in sorted(ARCHIVE_DIR.rglob("*.pdf")):
        rel = pdf.relative_to(ROOT).as_posix()
        kind = rel.rsplit("_", 1)[-1].removesuffix(".pdf")
        if kind == "poc":
            continue  # plans of correction: provider prose, nothing to mine
        if rel in enrichment and (enrichment[rel]["kind"] != "sod" or rel in narratives):
            skipped += 1
            continue
        # A PDF pypdf can't open is a parse gap like an unreadable scan: it
        # warns and is recorded, so one bad file can't fail every week (the
        # archive never re-fetches it). --rebuild retries it after a fix.
        try:
            pages = [recover_font(p.extract_text() or "") for p in PdfReader(pdf).pages]
        except Exception as e:  # pypdf raises several unrelated types
            enrichment[rel] = {"kind": "unreadable"}
            parsed += 1
            warnings.append(f"{rel}: PDF could not be read ({type(e).__name__}: {e})")
            continue
        text = "\n".join(pages)
        # Classify by structure, not by the state's grid column (it has
        # served letters and SODs swapped) — and by the FIRST PAGE, not the
        # whole text: SODs can quote or enclose a Notice and Order, and
        # letters cite their SOD. Page one is the 2567 form header for an
        # SOD and the DHS letterhead for a letter, cleanly, across all 767
        # documents tested 2026-10.
        if sum(c.isalpha() for c in text) < 200:
            # Scanned page or broken font mapping — nothing minable.
            entry, warn = {"kind": "unreadable"}, "no readable text extracted"
        elif (structure := classify(pages[0])) is None:
            entry, warn = ({"kind": "unclassified"},
                           "page one has both or neither the 2567 form header and the DHS letterhead")
        elif structure == "sod":
            entry, warn = parse_sod(text)
            if NEW_FORM.search(text):  # the 2026 form: its own reader
                entry["citations"], narratives[rel], problem = new_layout(pages)
                stated, found = entry["deficiencies"], len(entry["citations"])
                warn = "; ".join(filter(None, [
                    problem,
                    f"{stated} deficiencies stated but {found} citations parsed (2026 form)"
                    if stated is not None and stated != found else None])) or None
            else:
                narratives[rel] = narrative(pages, entry["citations"])
        else:
            entry, warn = parse_enforcement(text)
        if entry["kind"] not in (kind, "unreadable", "unclassified"):
            warnings.append(f"{rel}: filed as {kind}, structurally a {entry['kind']}")
        enrichment[rel] = entry
        parsed += 1
        if warn:
            warnings.append(f"{rel}: {warn}")

    # Categories come from a table, not the document, so every run reapplies
    # it to every citation: a mapping change needs no --rebuild.
    for rel, entry in sorted(enrichment.items()):
        for c in entry.get("citations", []):
            c["category"] = category(c)
            if c["category"] == "Other":
                warnings.append(f"{rel}: no category for {c['code']} ({c['title']}) -- add its section to CATEGORY_SECTIONS")
        # Repeats are read from the saved narrative, so they too are
        # reapplied each run and a wording fix needs no --rebuild.
        if entry.get("citations"):
            mark_repeats(entry["citations"], narratives.get(rel, ""))

    ENRICHMENT_PATH.write_text(
        json.dumps(enrichment, indent=2, sort_keys=True) + "\n"
    )
    # One document per line: a week's new reports diff as added lines.
    NARRATIVES_PATH.write_text(
        json.dumps(narratives, indent=0, sort_keys=True, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    # The widget joins surveys to enrichment by exact path string, so every
    # document path in the ledger must be a real file, in POSIX form, and
    # (unless a plan of correction) mined. A Windows run once stored 20
    # backslash paths and the live forfeiture total silently dropped $7,550.
    surveys = json.loads((ROOT / "data" / "surveys.json").read_text())
    held = [
        (sid, kind, path)
        for sid, s in surveys.items()
        for kind, path in [*s["documents"].items(),
                           *((k, r["path"]) for k, revs in s.get("revisions", {}).items() for r in revs)]
    ]
    broken = [
        f"{sid}: {path}"
        for sid, kind, path in held
        if "\\" in path or not (ROOT / path).is_file()
        or (kind != "poc" and path not in enrichment)
    ]
    if broken:
        raise RuntimeError(f"{len(broken)} ledger documents don't join to the archive: {broken}")

    enf = [e for e in enrichment.values() if e["kind"] == "enforcement"]
    sods = [e for e in enrichment.values() if e["kind"] == "sod"]
    fines = [e["fine"] for e in enf if e.get("fine")]
    cited = sum(len(e["citations"]) for e in sods)
    print(
        f"Parsed {parsed} new documents ({skipped} already mined).\n"
        f"{len(enf)} enforcement letters: {len(fines)} with forfeitures, "
        f"${sum(fines):,} total.\n"
        f"{len(sods)} SODs: {cited} citations, "
        f"{sum(1 for e in sods if e['complaints_substantiated'])} with substantiated complaints."
    )
    if warnings:
        print(f"\n{len(warnings)} documents parsed incompletely:")
        for w in warnings:
            print(f"  WARN {w}")
        # A gap in a green run's log is invisible; put it on the run's
        # summary page next to the weekly tip sheet.
        summary = os.environ.get("GITHUB_STEP_SUMMARY")
        if summary:
            with open(summary, "a", encoding="utf-8") as fh:
                fh.write("### Document parse warnings\n\n")
                fh.write("".join(f"- {w}\n" for w in warnings) + "\n")


if __name__ == "__main__":
    sys.exit(main())

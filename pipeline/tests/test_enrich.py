"""Regression tests for enrich.py — published dollar figures and citations.

Excerpts are transcribed from real DQA documents in archive/, keeping the
traps the parser must step around: the $200 revisit fee, the statutory
"$10 to $1,000 per day" range, the 35%-reduced amount, and the lowercase
"notice of revocation" boilerplate in every letter's posting paragraph.

Run: python -m unittest discover -s pipeline/tests
"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import enrich  # noqa: E402

# archive/0013424/2026-03-12_survey-vv_enforcement.pdf
FORFEITURE_LETTER = """\
NOTICE and ORDER
NOTICE OF VIOLATION
ORDER TO COMPLY WITH REQUIREMENTS
NOTICE OF SPECIAL ORDERS
NOTICE OF IMPOSED FORFEITURE
NOTICE OF RIGHT TO APPEAL
NOTICE OF REVISIT FEE
Re:  Our House Wausau Assisted Care, 0013424
department may impose a $200 inspection fee for an on-site inspection to review compliance of
any other person who violates the applicable statutory provisions or administrative rules
governing CBRFs.  If imposed, the forfeiture amount may not be less than $10 or more than
$1,000 per day for each violation.
Stat. 50.03(5g)(c), IT IS HEREBY ORDERED that a total FORFEITURE OF $400 IS
IMPOSED for the following violations described in SOD #8F3914.
TAG DHS Code Forfeiture Amount
 N 396 83.36(1)(a) $400
Total Forfeiture Due:  $400
At this time, the reduced forfeiture amount due to the Department within ten (10) days of receipt
of this NOTICE and ORDER is $260.
fee of $200 is being assessed.
immediately upon receipt post next to its CBRF license, and in a public area that is visually and
physically available, any citation/statement of deficiency, notice of revocation, notice of non-
renewal, and any other notice of enforcement action.
"""

# archive/0018760/2026-06-30_survey-complaint-vv_enforcement.pdf (orders only)
ORDERS_ONLY_LETTER = """\
NOTICE and ORDER
NOTICE OF VIOLATION
ORDER TO COMPLY WITH REQUIREMENTS
NOTICE OF RIGHT TO APPEAL
NOTICE OF REVISIT FEE
department may impose a $200 inspection fee for an on-site inspection to review compliance of
"""

# archive/0015844/2026-03-11_complaint-self-report_sod.pdf
SOD = """\
STATEMENT OF DEFICIENCIES
AND PLAN OF CORRECTION
 M 000INITIAL COMMENTS  M 000
On 03/10/2026, Surveyor conducted a complaint
and self-report (x3) investigation at A New Visions
AF LLC. Data collection continued through
03/11/2026.
The complaint was substantiated.
The self-reports were closed.
One deficiency was identified.
Census: 2

 M 43688.07(2)(a) SERVICES
The licensee shall provide or arrange
 M 436Continued From page 1 M 436
"""

# archive/0013424/2024-11-26_verification-visit_sod.pdf (repeat violation,
# brace-wrapped tag, wrapped title)
REPEAT_SOD = """\
STATEMENT OF DEFICIENCIES
Two complaints were unsubstantiated.
One deficiency was identified. This deficiency is a
repeat violation.

 {N 617} 83.55(6)(b) Bath and toilet areas: water
temperature
This Rule  is not met as evidenced by:
"""


# archive/0016344/2023-12-14_complaint-vv_sod.pdf and
# archive/0016894/2024-01-04_survey-complaint_sod.pdf: code suffixes, ALL-CAPS
# titles that wrap, and an ALL-CAPS rule subheading that must NOT be joined.
CAPS_SOD = """\
STATEMENT OF DEFICIENCIES
Two of 8 complaints were substantiated.
Three deficiencies were identified.
U 118 89.23(2)(a)2.c SERVICES
SUFFICIENT SERVICES.
Minimum required services.
M 235 88.04(2)(h) COMPLY WITH OSHA
The licensee and all service providers
M 346 88.05(4)(d)2.b FIRE EVACUATION ANNUAL
EVALUATION
Each resident shall be evaluated
Z 019 50.065(6)(am) Four Year Caregiver Background
Requirement
Every 4 years an entity shall require its caregivers
"""

# archive/0015628/2025-12-10 and archive/0018302/2026-08-25: Title Case wrap,
# the next column's tag glued to a title, and the newer layout's first-page
# index repeating each tag zero-padded and truncated.
LAYOUT_SOD = """\
STATEMENT OF DEFICIENCIES
Both complaints were substantiated.
One repeat deficiency was identifed.
N0283 83.26(1) Documentation Of Required
Employee Training
N0385 83.35(2) Temporary Service Plan
N 386 83.35(3)(a) Comprehensive Individualized
Service Plan
Comprehensive individual service plan.  Scope.
N 489 83.44(2)(a) Rooms clean and free from odors.  N 489
If continuation sheet  13 of 156899STATE FORM V2PA12
N 283 83.26(1) Documentation of required employee
training
"""

# archive/0009226/2026-02-17 and archive/0010689/2023-10-19 headers,
# including the state's own "REQUIRMENTS" typo.
SANCTIONS_LETTER = """\
NOTICE and ORDER
NOTICE OF VIOLATION
ORDER TO COMPLY WITH REQUIRMENTS
ORDER NOT TO ADMIT NEW OR ADDITIONAL RESIDENTS - EXTENDED
NOTICE OF ACCRUING FORFEITURE
NOTICE OF IMPOSED FORFEITURE
Total Forfeiture Due:  $500
"""


class CitationLayouts(unittest.TestCase):
    def citations(self, text):
        return {c["tag"]: (c["code"], c["title"]) for c in enrich.parse_sod(text)[0]["citations"]}

    def test_code_suffixes_and_caps_wrapping(self):
        c = self.citations(CAPS_SOD)
        self.assertEqual(c["U 118"], ("89.23(2)(a)2.c", "Services"))  # subheading not joined
        self.assertEqual(c["M 235"], ("88.04(2)(h)", "Comply with OSHA"))
        self.assertEqual(c["M 346"], ("88.05(4)(d)2.b", "Fire evacuation annual evaluation"))
        self.assertEqual(c["Z 019"], ("50.065(6)(am)", "Four Year Caregiver Background Requirement"))

    def test_title_case_wrap_glued_tag_and_index_duplicates(self):
        c = self.citations(LAYOUT_SOD)
        self.assertEqual(c["N 386"][1], "Comprehensive Individualized Service Plan")
        self.assertEqual(c["N 489"][1], "Rooms clean and free from odors.")
        self.assertEqual(c["N 385"][1], "Temporary Service Plan")
        self.assertEqual(c["N 283"], ("83.26(1)", "Documentation of required employee training"))
        self.assertEqual(sorted(c), ["N 283", "N 385", "N 386", "N 489"])  # index merged, not doubled

    def test_complaint_and_deficiency_counts(self):
        caps, _ = enrich.parse_sod(CAPS_SOD)
        self.assertEqual(caps["complaints_substantiated"], 2)  # "Two of 8", not 8
        self.assertEqual(caps["deficiencies"], 3)
        layout, _ = enrich.parse_sod(LAYOUT_SOD)
        self.assertEqual(layout["complaints_substantiated"], 2)  # "Both"
        self.assertEqual(layout["deficiencies"], 1)  # "One repeat … identifed"

    def test_summary_counts_once_though_the_body_repeats_it(self):
        # archive/0011954/2024-04-30_complaint-self-report-vv_sod.pdf: the
        # page-one summary says three; a deficiency later repeats the
        # sentence with four. The summary is the count.
        text = (
            "STATEMENT OF DEFICIENCIES\n"
            "Three (3) of 3 complaints were substantiated. Two (2) of 4\n"
            "previous citations were repeat violations.\n"
            "N 214Continued From page 14 N 214\n"
            "As a result of the current survey, four of 4\n"
            "complaints were substantiated, two of 4 citations\n"
        )
        entry, _ = enrich.parse_sod(text)
        self.assertEqual(entry["complaints_substantiated"], 3)


class Sanctions(unittest.TestCase):
    def test_admissions_ban_accruing_forfeiture_and_typo(self):
        entry, warn = enrich.parse_enforcement(SANCTIONS_LETTER)
        self.assertEqual(
            entry["sanctions"],
            ["Admissions ban extended", "Accruing forfeiture", "Forfeiture", "Order to comply"],
        )
        self.assertEqual(entry["fine"], 500)
        self.assertIsNone(warn)

    def test_a_new_ban_is_not_an_extension(self):
        # 0009226 2026-02-17 orders a ban; 0011953 2024-06-10 extends one,
        # with an en dash.
        new, _ = enrich.parse_enforcement("NOTICE and ORDER\nORDER NOT TO ADMIT NEW OR ADDITIONAL RESIDENTS\n")
        ext, _ = enrich.parse_enforcement(
            "NOTICE and ORDER\nORDER NOT TO ADMIT NEW OR ADDITIONAL RESIDENTS – EXTENDED\n"
        )
        self.assertEqual(new["sanctions"], ["Admissions ban"])
        self.assertEqual(ext["sanctions"], ["Admissions ban extended"])


class Classification(unittest.TestCase):
    # Page one decides. archive/0011953/2024-11-04 is an SOD whose later
    # pages quote a Notice and Order; whole-text matching filed it as a letter.
    def test_sod_that_quotes_a_notice_and_order_is_an_sod(self):
        page_one = "A. BUILDING: ____\nSTATEMENT OF DEFICIENCIES\nAND PLAN OF CORRECTION\n"
        self.assertEqual(enrich.classify(page_one), "sod")

    def test_letter_page_one_is_a_letter(self):
        page_one = "Tony Evers\nGovernor\nDIVISION OF QUALITY ASSURANCE\nNOTICE and ORDER\n"
        self.assertEqual(enrich.classify(page_one), "enforcement")

    # Never a guess: ambiguity is None, which the run records as
    # "unclassified" and warns about (a parse gap must not fail the week).
    def test_ambiguous_page_one_is_not_guessed(self):
        self.assertIsNone(enrich.classify("STATEMENT OF DEFICIENCIES\nNOTICE and ORDER\n"))
        self.assertIsNone(enrich.classify("an unfamiliar cover page"))


class Categories(unittest.TestCase):
    def cat(self, code, title):
        return enrich.category({"code": code, "title": title})

    def test_mixed_sections_split_by_title(self):
        # 83.38 holds medication administration and leisure time; 83.32's
        # most-cited resident right is receiving medication.
        self.assertEqual(self.cat("83.38(1)(c)", "Medication administration."), "Medications")
        self.assertEqual(self.cat("83.38(1)(f)", "Leisure time activities."), "Care and service plans")
        self.assertEqual(self.cat("83.32(3)(i)", "Rights of Residents: Receive medication"), "Medications")
        self.assertEqual(self.cat("83.32(3)(m)", "Rights of Residents: Safe environment"), "Resident rights")
        self.assertEqual(self.cat("83.35(1)(c)", "Annual evaluation of evacuation limits"),
                         "Fire safety and evacuation")

    def test_section_decides_otherwise_and_unknown_is_other(self):
        self.assertEqual(self.cat("83.12(3)(a)", "Reporting incidents with serious injury"),
                         "Abuse, neglect and incident reporting")
        self.assertEqual(self.cat("50.065(6)(am)", "Four Year Caregiver Background Requirement"),
                         "Staff training and background checks")
        self.assertEqual(self.cat("83.99(1)", "A section nobody mapped"), "Other")


class Forfeitures(unittest.TestCase):
    def test_total_forfeiture_not_fee_range_or_reduced_amount(self):
        entry, warn = enrich.parse_enforcement(FORFEITURE_LETTER)
        self.assertEqual(entry["fine"], 400)
        self.assertIsNone(warn)

    def test_orders_only_letter_has_no_fine(self):
        entry, warn = enrich.parse_enforcement(ORDERS_ONLY_LETTER)
        self.assertIsNone(entry["fine"])
        self.assertNotIn("Forfeiture", entry["sanctions"])

    def test_boilerplate_revocation_is_not_a_sanction(self):
        entry, _ = enrich.parse_enforcement(FORFEITURE_LETTER)
        self.assertNotIn("Revocation", entry["sanctions"])
        self.assertNotIn("Nonrenewal", entry["sanctions"])
        self.assertEqual(
            entry["sanctions"],
            ["Forfeiture", "Special orders", "Order to comply", "Revisit fee"],
        )


class StatementsOfDeficiency(unittest.TestCase):
    def test_summary_block_and_citation(self):
        entry, warn = enrich.parse_sod(SOD)
        self.assertEqual(entry["census"], 2)
        self.assertEqual(entry["deficiencies"], 1)
        self.assertEqual(entry["complaints_substantiated"], 1)
        self.assertEqual(
            entry["citations"], [{"tag": "M 436", "code": "88.07(2)(a)", "title": "Services"}]
        )
        self.assertIsNone(warn)

    def test_repeat_violation_with_wrapped_title(self):
        entry, warn = enrich.parse_sod(REPEAT_SOD)
        self.assertEqual(entry["complaints_unsubstantiated"], 2)
        self.assertEqual(
            entry["citations"],
            [{"tag": "N 617", "code": "83.55(6)(b)",
              "title": "Bath and toilet areas: water temperature"}],
        )

    # The phrasings inspectors use for the count, each seen in the archive.
    def test_deficiency_count_phrasings(self):
        cases = {
            "Three deficiencies were identified.": 3,
            "One repeat deficiency was identifed.": 1,
            "Twenty-one deficiencies were identified.": 21,
            "twenty one deficiencies were found": 21,
            "Five (5) deficiencies were identified.": 5,
            "13 deficiencies were identified.": 13,
            "Two new deficient practices were identified.": 2,
            "No deficiencies were identified.": 0,
            # A follow-up visit recounts the earlier report first: that
            # sentence is not this visit's count (0012110, 0014663).
            "The deficiency identified in statement of deficiency (SOD) KZEG11 was "
            "corrected. No deficiencies were identified.": 0,
            "The deficiencies identified in statement of deficiency (SOD) M9WS12 were "
            "corrected. One of 3 complaints was substantiated. One deficiency was identified.": 1,
            "Thirteen (13) new deficiencies were identified.": 13,
            "No citations were issued.": 0,
        }
        for text, want in cases.items():
            with self.subTest(text=text):
                self.assertEqual(enrich.parse_sod(text)[0]["deficiencies"], want)

    # Every wording found in an audit of all 569 reports against their own
    # cited rules (2026-12-12): parts add up, a stated total wins, a plain
    # count beside a repeat count is already the total.
    def test_counts_as_the_summary_words_them(self):
        cases = {
            "two (2) of the three (3) previous deficiencies were corrected, one (1) repeat deficiency "
            "was identified and one (1) new deficiency was identified.": 2,
            "Two (2) of 4 deficiencies from Statement of Deficiency (SOD) #EXDO11 were corrected. Two (2) new "
            "deficiencies were identified. Four (4) deficiencies were identified in total.": 4,
            "As a result of the survey, 1 new deficiency and 1 repeat deficiency were identified.": 2,
            "Three deficiencies were identified. Two deficiencies were repeat deficiencies.": 3,
            "Eight deficiencies were identified. Two of 8 deficincies were repeat violations (see SOD FMFT12).": 8,
            "One complaint was substantiated and resulted in 1 identified deficient practice. As a result of "
            "the verification visit, 8 additional deficient practices were identified.": 9,
            "As a result of the investigation, 0 violations of Chapter DHS 83 were issued.": 0,
            "As a result of the investigation, 0 violations of DHS 83 were issued.": 0,
            "As a result of the survey, 3 violations of Chapter DHS 83 were issued.": 3,
            "there was 1 deficiency of Chapter DHS 88": 1,
            "1 complaint was substantiated resulting in 1 deficiency, 3 complaints were unsubstantiated.": 1,
            "The complaint was substantiated and resulted in 2 deficient practices.": 2,
            "one (1) new deficiency was issued.": 1,
            "No deficiences identified.": 0,
            "the complaint was unsubstantiated, with no deficiencies.": 0,
            "No additional violations were identified.": 0,
            "A total of 15 deficiencies were identified.": 15,
            "verify correction of 8 previous deficiencies and review 1 self-report. Thirteen (13) new "
            "deficiencies were identified.": 13,
            # Nothing said about this visit's own findings: unknown, not zero.
            "As a result all previous citations were corrected.": None,
            "Four of 4 previous deficiencies were corrected.": None,
            "The complaint was unsubstantiated. Census: 9": None,
            # Found by an independent review, 2026-12-13; none is in a report yet.
            "One repeat deficiency and six new deficiencies were identified.": 7,
            "Two repeat and three new deficiencies were identified.": 5,
            "Zero deficiencies were identified.": 0,
            "The 4 deficiencies identified on 03/01/2025 were corrected. No new deficiencies were identified.": 0,
            "The previous 3 deficiencies were found corrected. No deficiencies were identified.": 0,
            "to verify correction for the 2 deficiencies issued on 05/01/2026. One deficiency was identified.": 1,
        }
        for text, want in cases.items():
            with self.subTest(text=text):
                self.assertEqual(enrich.stated_deficiencies(text), want)

    def test_no_count_stated_is_none_not_zero(self):
        self.assertIsNone(enrich.parse_sod(
            "The deficiency identified in Statement of Deficiency (SOD) 5G1Y11, dated "
            "01/13/2022 was corrected.")[0]["deficiencies"])

    def test_a_federal_finding_is_cited_but_not_in_the_states_count(self):
        # 0016627, July 12, 2024: four under DHS 89, one under 42 CFR 441.301.
        entry, warn = enrich.parse_sod(
            "U 000 INITIAL COMMENTS\nFour deficiencies were identified.\n"
            " U 118 89.23(2)(a)2.c Services\n U 129 89.23(4)(a)2. Services\n U 134 89.23(4)(d)1. Services\n"
            " U 225 89.29(2)(b) 2. ADMISSION & RETENTION OF TENANTS\n"
            " L 103 441.301(c)(4)(iii) Ensures Right to Privacy, \nRespect, Freedom\nEnsures an individual's rights\n")
        self.assertIsNone(warn)
        self.assertEqual(entry["deficiencies"], 4)
        last = entry["citations"][-1]
        self.assertEqual((last["tag"], last["code"]), ("L 103", "441.301(c)(4)(iii)"))
        # …and the end of a code set off by a space is the code's.
        self.assertEqual((entry["citations"][3]["code"], entry["citations"][3]["title"]),
                         ("89.29(2)(b)2.", "Admission & retention of tenants"))
        self.assertEqual(enrich.category(last), "Resident rights")


class The2026Form(unittest.TestCase):
    """The state's new statement layout (first seen Aug. 2026): title, then
    the rule code alone on a line, tags in a margin list. Excerpted from
    0012520's Aug. 20, 2026 report, page breaks and all."""
    HEADER = ("PRINTED: 11/11/2026\nFORM APPROVED\nWisconsin Department of Health Services\n"
              "STATEMENT OF DEFICIENCIES \nAND PLAN OF CORRECTIONS\n(X1) PROVIDER/SUPPLIER/CLIA \n"
              "IDENTIFICATION NUMBER:\n0012520\n(X3) DATE SURVEY COMPLETED\n08/20/2026\n(X4) ID \nPREFIX \nTAG\n"
              "SUMMARY STATEMENT OF DEFICIENCIES \n(X5) \nCOMPLETION \nDATE\n")
    FOOTER = ("M0260\nRIVER CITY ESTATES IV 541 GARFIELD STREET , WISCONSIN RAPIDS, Wisconsin, 54495\n"
              "STATE FORM Event ID: 0RGP11 Facility ID: AFH4098 If continuation sheet Page 1 of 2")
    PAGES = [
        HEADER + "M0000 \nM0000 M0000\nM0260 \nM0260\nINITIAL COMMENTS \nTwo deficiencies identified. \nCensus: 3 \n"
        "ACCESS TO HOME AND WITHIN THE HOME \n88.05(2) \nRESIDENT ACCESS TO THE HOME. An adult family home shall \n"
        "be physically accessible. Staff shall prevent choking.\nThis LICENSURE REQUIREMENT is NOT MET as\n" + FOOTER,
        HEADER + "M0260 \nM0260 M0260\nM0262 \nM0262\nContinued from page 1 \nevidenced by: \n"
        "Based on observation, the home was not accessible. \nDIFFICULTY WALKING \n88.05(2)(a) \n"
        "If a resident is not able to walk: \n1. The exits shall be ramped.\n"
        "This LICENSURE REQUIREMENT is NOT MET as \nevidenced by: \nBased on observation, exits were not ramped.\n" + FOOTER,
    ]

    def test_citations_take_their_title_code_and_margin_tag(self):
        cites, _, problem = enrich.new_layout(self.PAGES)
        self.assertIsNone(problem)
        self.assertEqual(cites, [
            {"tag": "M 260", "code": "88.05(2)", "title": "Access to home and within the home"},
            {"tag": "M 262", "code": "88.05(2)(a)", "title": "Difficulty walking"},
        ])

    def test_the_narrative_drops_the_form_and_the_quoted_rules(self):
        _, text, _ = enrich.new_layout(self.PAGES)
        self.assertEqual(text, "INITIAL COMMENTS Two deficiencies identified. Census: 3 "
                               "88.05(2) Access to home and within the home: Based on observation, the home was "
                               "not accessible. 88.05(2)(a) Difficulty walking: Based on observation, exits were "
                               "not ramped.")

    def page(self, body):
        return self.HEADER + body + "\n" + self.FOOTER

    def test_a_title_cited_on_most_pages_is_not_the_forms_line(self):
        # Three pages, "SERVICES" on two of them: a capitals line on most
        # pages of a short report is the header's, except above a rule code.
        pages = [
            self.page("M0000 \nM0260 \nM0262\nINITIAL COMMENTS \nTwo deficiencies identified. \nCensus: 3 \n"
                      "SERVICES \n88.06(3)(c) \nThe licensee shall provide services.\n"
                      "This LICENSURE REQUIREMENT is NOT MET as evidenced by: \nResident 1 was not helped."),
            self.page("SERVICES \n88.06(3)(d) \nServices shall be documented.\n"
                      "This LICENSURE REQUIREMENT is NOT MET as evidenced by: \nNothing was written down."),
            self.page("Manager A agreed."),
        ]
        cites, _, problem = enrich.new_layout(pages)
        self.assertEqual([c["title"] for c in cites], ["Services", "Services"])
        self.assertIsNone(problem)

    def test_a_garbled_lead_in_is_reported(self):
        # A scan reads "LICENSURE" as "UCENSURE": the second citation's
        # findings would be filed under the first's heading, silently.
        pages = [self.PAGES[0].replace("This LICENSURE", "This UCENSURE"), self.PAGES[1]]
        cites, _, problem = enrich.new_layout(pages)
        self.assertEqual(len(cites), 1)
        self.assertIn("2 tags, 1 lead-ins and 1 citations", problem)

    def test_the_form_is_known_when_its_only_lead_in_crosses_a_page(self):
        # The margin tag and footer fall between "NOT MET as" and
        # "evidenced by:" in the raw text; the old reader found nothing.
        pages = [p.replace("M0262", "") for p in
                 (self.PAGES[0], self.PAGES[1].split("DIFFICULTY WALKING")[0] + self.FOOTER)]
        raw = "\n".join(pages)
        self.assertIsNone(enrich.NEW_LEAD.search(raw))
        self.assertTrue(enrich.NEW_FORM.search(raw))
        cites, _, problem = enrich.new_layout(pages)
        self.assertEqual([c["code"] for c in cites], ["88.05(2)"])
        self.assertIsNone(problem)

    def test_a_wrapped_title_is_whole(self):
        caps = [self.PAGES[0], self.PAGES[1].replace("DIFFICULTY WALKING \n", "DIFFICULTY WALKING OR UNABLE TO \nNEGOTIATE STAIRS \n")]
        cites, text, _ = enrich.new_layout(caps)
        self.assertEqual(cites[1]["title"], "Difficulty walking or unable to negotiate stairs")
        self.assertIn("not accessible. 88.05(2)(a) Difficulty walking or unable to negotiate stairs: Based", text)
        mixed = [self.page("M0000 \nN0260\nINITIAL COMMENTS \nOne deficiency was identified. \nCensus:40 \n"
                           "Not permit a condition of \nsubstantial risk. \n83.14(2)(j) \nThe licensee may not.\n"
                           "This LICENSURE REQUIREMENT is NOT MET as evidenced by: \nA door was unlocked.")]
        self.assertEqual(enrich.new_layout(mixed)[0][0]["title"], "Not permit a condition of substantial risk.")

    def test_a_code_that_findings_wrap_onto_its_own_line_is_no_heading(self):
        pages = [self.PAGES[0], self.PAGES[1].replace(
            "the home was not accessible. \n",
            "the home was not accessible. Manager A acknowledged the concern under DHS \n88.05(3)(b) \nand agreed. \n")]
        cites, _, problem = enrich.new_layout(pages)
        self.assertEqual([(c["code"], c["title"]) for c in cites],
                         [("88.05(2)", "Access to home and within the home"), ("88.05(2)(a)", "Difficulty walking")])
        self.assertIsNone(problem)


class Narratives(unittest.TestCase):
    """The findings text behind the widget's report search."""
    HEADER = ("A. BUILDING: ____\nSTATEMENT OF DEFICIENCIES\nAND PLAN OF CORRECTION\n"
              "SUMMARY STATEMENT OF DEFICIENCIES\n(EACH DEFICIENCY MUST BE PRECEDED BY FULL \n"
              "REGULATORY OR LSC IDENTIFYING INFORMATION)\n")
    FOOTER = ("LABORATORY DIRECTOR'S OR PROVIDER/SUPPLIER REPRESENTATIVE'S SIGNATURE\n"
              "If continuation sheet  1 of 46899STATE FORM BBM812")
    PAGES = [
        HEADER + "{N 000} Initial Comments {N 000}\nTwo deficiencies were identified.\n"
        "{N 617} 83.55(6)(b) Bath and toilet areas: water \ntemperature\nThe CBRF shall set "
        "the temperature of all water heaters at 140F. Staff shall prevent choking.\n" + FOOTER,
        HEADER + "{N 617}Continued From page 1{N 617}\nThis Rule  is not met as evidenced by:\n"
        "Based on interview, Resident 1 was scalded.\n" + FOOTER,
    ]
    CITES = [{"code": "83.55(6)(b)", "title": "Bath and toilet areas: water temperature"}]

    def test_form_header_footer_and_carryovers_are_dropped(self):
        text = enrich.narrative(self.PAGES, self.CITES)
        for gone in ("STATEMENT OF DEFICIENCIES", "LABORATORY", "Continued From", "{N", "STATE FORM"):
            self.assertNotIn(gone, text)
        self.assertIn("Based on interview, Resident 1 was scalded.", text)

    # A search for "choking" must find what inspectors saw, not the rule.
    def test_quoted_rule_text_becomes_its_code_and_title(self):
        text = enrich.narrative(self.PAGES, self.CITES)
        self.assertIn("83.55(6)(b) Bath and toilet areas: water temperature: Based on interview", text)
        self.assertNotIn("choking", text)
        self.assertNotIn("This Rule", text)

    # A quoted rule that cites another rule this report also cites is a
    # cross-reference, not that citation's heading (0017158, July 1, 2024).
    def test_a_cross_reference_in_a_quoted_rule_is_not_a_heading(self):
        page = (self.HEADER + "N 415 83.37(2)(d) Documentation of medication administration.\n"
                "As required under s. DHS 83.42(1)(o), the person shall document it.\n"
                "This Rule  is not met as evidenced by:\nBased on record review, doses were not documented.\n" + self.FOOTER)
        cites = [{"code": "83.37(2)(d)", "title": "Documentation of medication administration."},
                 {"code": "83.42(1)", "title": "Resident record maintained."}]
        text = enrich.narrative([page], cites)
        self.assertIn("83.37(2)(d) Documentation of medication administration.: Based on record review", text)
        self.assertNotIn("Resident record maintained", text)

    def test_without_citations_nothing_is_cut(self):
        self.assertIn("choking", enrich.narrative(self.PAGES, []))


class Repeats(unittest.TestCase):
    """A repeat is one only where the inspector wrote that it is."""
    TEXT = ("Initial Comments Two of 3 deficiencies were repeat violations. "
            "83.45(3) Toxic substances.: Based on observation, chemicals were unlocked. "
            "This is a repeat deficiency. See SOD # BBM811. "
            "83.55(6)(b) Water temperature: Water was 124 F. This is a repeat deficient practice x3. "
            "83.38(1)(b) Supervision.: Staff did not repeat the protocol.")
    CITES = [{"code": "83.45(3)", "title": "Toxic substances."},
             {"code": "83.55(6)(b)", "title": "Water temperature"},
             {"code": "83.38(1)(b)", "title": "Supervision."}]

    def test_each_citation_is_marked_from_its_own_findings(self):
        cites = [dict(c) for c in self.CITES]
        enrich.mark_repeats(cites, self.TEXT)
        self.assertEqual([c.get("repeat") for c in cites], [True, 4, None])  # "x3": the fourth time cited

    # An umbrella citation restates the others' findings far into its own.
    def test_a_repeat_sentence_deep_in_the_findings_is_not_this_citations(self):
        cites = [{"code": "1", "title": "A"}]
        enrich.mark_repeats(cites, "1 A: " + "Restated findings. " * 200 + "This is a repeat deficient practice.")
        self.assertIsNone(cites[0].get("repeat"))

    def test_the_states_typo_still_marks(self):
        cites = [{"code": "1", "title": "A"}]
        enrich.mark_repeats(cites, "1 A: Based on interview. The is a repeat deficiency.")
        self.assertTrue(cites[0]["repeat"])

    def test_cited_for_the_third_time_and_a_stale_mark_is_cleared(self):
        cites = [{"code": "1", "title": "A", "repeat": True}, {"code": "2", "title": "B"}]
        enrich.mark_repeats(cites, "1 A: Fine now. 2 B: This is a repeat deficiency being cited for the third time.")
        self.assertEqual([c.get("repeat") for c in cites], [None, 3])

    def test_the_count_is_the_counting_word_not_a_date_before_it(self):
        cites = [{"code": "1", "title": "A"}, {"code": "2", "title": "B"}]
        enrich.mark_repeats(cites, "1 A: This is a repeat deficiency from 2/27/2024 being cited for the third time. "
                                   "2 B: This is a repeat deficient practice, cited 03/04/2025 x2.")
        self.assertEqual([c.get("repeat") for c in cites], [3, 3])


if __name__ == "__main__":
    unittest.main()

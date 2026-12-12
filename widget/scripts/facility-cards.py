# Draws each facility's 1200x630 share card, dist/og/<slug>.png, from
# dist/og/cards.json (written by facility-pages.mjs from the widget's own
# shape(), so a card never disagrees with its page). Runs in postbuild:
#   python scripts/facility-cards.py
# A link to a facility page, shared on Facebook or in a text, then shows
# that facility — its name, place and record — not the ledger's general card.
# Same Newspack "Joseph" look as og-card.py, whose helpers it uses; Oswald
# only (committed in scripts/fonts/, OFL), so the build fetches nothing.
import importlib.util
import json
from pathlib import Path

from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("og_card", HERE / "og-card.py")
og = importlib.util.module_from_spec(spec)
spec.loader.exec_module(og)

DIST = HERE.parent / "dist"
OUT = DIST / "og"
OSWALD = (HERE / "fonts" / "Oswald[wght].ttf").read_bytes()
RED = (179, 45, 46)  # #b32d2e, the widget's --red: enforcement
W, H, M = og.W, og.H, 64


def wrap(d, text, f, width):
    lines, line = [], ""
    for word in text.split():
        trial = f"{line} {word}".strip()
        if line and d.textlength(trial, font=f) > width:
            lines.append(line)
            line = word
        else:
            line = trial
    return lines + [line]


def card(c, seal, mark):
    img = Image.new("RGB", (W, H), (255, 255, 255))
    d = ImageDraw.Draw(img)

    # The flag, compact: seal, wordmark over the tool's name, the double rule.
    img.paste(seal, (M, 44))
    col = M + seal.width + 22
    img.paste(mark, (col, 56))
    d.text((col - 2, 82), "THE CARE LEDGER", font=og.font(OSWALD, 46, 700), fill=og.BLACK)
    d.rectangle([M, 160, W - M, 164], fill=og.BLACK)
    d.rectangle([M, 168, W - M, 168], fill=og.BLACK)
    if c["held"]:
        og.stamp(img, "HELD IN THE LEDGER", og.font(OSWALD, 28, 600), (W - M - 150, 98), angle=-5)

    # The facility: as large as fits — one line up to 84px, two up to 68px,
    # so a two-line name leaves room for its place line.
    name = c["name"].upper()
    for size in range(84, 34, -4):
        f = og.font(OSWALD, size, 700)
        lines = wrap(d, name, f, W - 2 * M)
        if len(lines) == 1 or (len(lines) == 2 and size <= 68):
            break
    y = 196
    for line in lines[:2]:
        d.text((M - 2, y), line, font=f, fill=og.BLACK)
        y += round(size * 1.08)
    place = f"{c['kind']} · {c['place']}" + (" · Closed" if c["closed"] else "")
    d.text((M, y + 10), place, font=og.font(OSWALD, 30, 400), fill=og.INK)

    # The record, in three figures; enforcement in red when there is any.
    figures = [
        (f"{c['inspections']:,}", "INSPECTION" if c["inspections"] == 1 else "INSPECTIONS", og.BLACK),
        (f"{c['enforcement']:,}", "ENFORCEMENT ACTION" if c["enforcement"] == 1 else "ENFORCEMENT ACTIONS",
         RED if c["enforcement"] else og.BLACK),
        (f"${c['fines']:,}", "IN FINES ASSESSED", RED if c["fines"] else og.BLACK),
    ]
    big, small = og.font(OSWALD, 76, 700), og.font(OSWALD, 19, 500)
    x = M
    for value, label, color in figures:
        d.text((x, 428), value, font=big, fill=color)
        og.tracked(d, (x + 2, 528), label, small, og.SOFT, 2.4)
        x += (W - 2 * M) // 3
    d.text((M, 574), f"Wisconsin Division of Quality Assurance inspection records since {c['since']}",
           font=og.font(OSWALD, 20, 400), fill=og.SOFT)
    # A small palette keeps 300-odd cards light; text stays crisp.
    return img.convert("P", palette=Image.Palette.ADAPTIVE, colors=64)


def week_card(m, w, h, seal, mark):
    """The weekly social card (dist/social/week.json): what the latest
    Monday update added. Square for Facebook and Instagram, wide for link
    previews; the wide one lists three actions, the square one five."""
    img = Image.new("RGB", (w, h), (255, 255, 255))
    d = ImageDraw.Draw(img)
    square = h > 800
    img.paste(seal, (M, 44))
    col = M + seal.width + 22
    img.paste(mark, (col, 56))
    d.text((col - 2, 82), "THE CARE LEDGER", font=og.font(OSWALD, 46, 700), fill=og.BLACK)
    d.rectangle([M, 160, w - M, 164], fill=og.BLACK)
    d.rectangle([M, 168, w - M, 168], fill=og.BLACK)

    y = 196
    og.tracked(d, (M, y), f"NEW THIS WEEK · WEEK OF {m['label'].upper()}", og.font(OSWALD, 24, 600), og.SOFT, 3)
    y += 44
    n = len(m["actions"])
    if n:
        big = og.font(OSWALD, 190 if square else 150, 700)
        d.text((M - 6, y - 26), str(n), font=big, fill=RED)
        nx = M + d.textlength(str(n), font=big) + 26
        label = og.font(OSWALD, 54 if square else 46, 700)
        d.text((nx, y + (38 if square else 18)), "NEW ENFORCEMENT", font=label, fill=og.BLACK)
        d.text((nx, y + (98 if square else 70)), "ACTION" if n == 1 else "ACTIONS", font=label, fill=og.BLACK)
        if m["fines"]:
            d.text((nx, y + (166 if square else 128)), f"${m['fines']:,} in fines assessed",
                   font=og.font(OSWALD, 30, 400), fill=RED)
        # The list: under the count on the square card, beside it on the wide.
        left = M if square else 640
        y = y + 250 if square else 190
        shown = m["actions"][: 5 if square else 3]
        name_f, sub_f = og.font(OSWALD, 36 if square else 30, 600), og.font(OSWALD, 26 if square else 22, 400)
        for a in shown:
            d.rectangle([left, y, w - M, y], fill=(224, 224, 224))
            name = a["name"]
            while d.textlength(name, font=name_f) > w - M - left and len(name) > 8:
                name = name[:-2].rstrip() + "…"
            d.text((left, y + 10), name, font=name_f, fill=og.BLACK)
            detail = a["city"]
            if a["fine"]:
                detail += f" · ${a['fine']:,} forfeiture" + (" (accruing)" if a["accruing"] else "")
            if a["orders"] and square:
                detail += " · " + a["orders"][0]
            d.text((left, y + (56 if square else 48)), detail, font=sub_f, fill=og.INK)
            y += 104 if square else 88
        if n > len(shown):
            d.text((left, y + 6), f"+ {n - len(shown)} more", font=sub_f, fill=og.SOFT)
    elif m["stopped"]:
        # A quiet week for enforcement still has the ledger's own news:
        # records the state's search stopped listing.
        k = m["stopped"]
        big = og.font(OSWALD, 190 if square else 150, 700)
        d.text((M - 6, y - 26), str(k), font=big, fill=og.SEPIA)
        nx = M + d.textlength(str(k), font=big) + 26
        label = og.font(OSWALD, 54 if square else 46, 700)
        d.text((nx, y + (38 if square else 18)), "RECORD" if k == 1 else "RECORDS", font=label, fill=og.BLACK)
        d.text((nx, y + (98 if square else 70)), "LEFT THE STATE'S SEARCH", font=label, fill=og.BLACK)
        d.text((nx, y + (166 if square else 128)), "All kept in the Care Ledger", font=og.font(OSWALD, 30, 400), fill=og.SEPIA)
        y += 290 if square else 196
        sub = og.font(OSWALD, 32 if square else 26, 400)
        # Not every record leaves by age: a closed facility dropping out of
        # the search takes newer ones with it.
        lines = (("Wisconsin's public search stops listing older inspections",
                  "and closed facilities. No new enforcement actions this week.") if m.get("withClosed") else
                 ("Wisconsin's public search shows three years of inspections,",
                  "then stops listing them. No new enforcement actions this week."))
        d.text((M, y), lines[0], font=sub, fill=og.INK)
        d.text((M, y + (44 if square else 36)), lines[1], font=sub, fill=og.INK)
        if square:
            og.stamp(img, "HELD IN THE LEDGER", og.font(OSWALD, 44, 600), (w - M - 250, h - 290), angle=-5)
    else:
        f = og.font(OSWALD, 76 if square else 64, 700)
        for line in ("NO NEW ENFORCEMENT", "ACTIONS THIS WEEK"):
            d.text((M - 2, y), line, font=f, fill=og.BLACK)
            y += 84 if square else 72
        d.text((M, y + 16), f"The ledger keeps {m['total']:,} of them for {m['facilities']} facilities,",
               font=og.font(OSWALD, 32, 400), fill=og.INK)
        d.text((M, y + 58), "including records the state no longer lists.", font=og.font(OSWALD, 32, 400), fill=og.INK)

    foot = f"{m['inspections']} new inspection report{'' if m['inspections'] == 1 else 's'}"
    if m["stopped"]:
        foot += f" · {m['stopped']} record{'' if m['stopped'] == 1 else 's'} the state stopped listing, kept here"
    d.text((M, h - 96), foot, font=og.font(OSWALD, 24, 400), fill=og.SOFT)
    d.text((M, h - 58), "Assisted living in nine central Wisconsin counties · Wisconsin Division of Quality Assurance records",
           font=og.font(OSWALD, 20, 400), fill=og.SOFT)
    return img.convert("P", palette=Image.Palette.ADAPTIVE, colors=64)


def main():
    cards = json.loads((OUT / "cards.json").read_text(encoding="utf-8"))
    seal = Image.open(og.BRAND / "wpr-typewriter.png").convert("RGB").resize((96, 96), Image.LANCZOS)
    mark = Image.open(og.BRAND / "wpr-wordmark.png").convert("RGB")
    mark = mark.resize((230, round(mark.height * 230 / mark.width)), Image.LANCZOS)
    for c in cards:
        card(c, seal, mark).save(OUT / f"{c['slug']}.png", optimize=True)
    total = sum((OUT / f"{c['slug']}.png").stat().st_size for c in cards)
    print(f"drew {len(cards)} facility share cards ({total // 1024} KB)")
    social = DIST / "social"
    week = json.loads((social / "week.json").read_text(encoding="utf-8"))
    week_card(week, 1080, 1080, seal, mark).save(social / "week-square.png", optimize=True)
    week_card(week, 1200, 630, seal, mark).save(social / "week-wide.png", optimize=True)
    print(f"drew the weekly card for {week['label']}: {len(week['actions'])} new enforcement actions")


if __name__ == "__main__":
    main()

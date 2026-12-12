// The weekly reel: a 20-second, phone-format video of the latest Monday
// update, from the same dist/social/week.json that draws the weekly card.
//   cd widget; npm run build; npm run reel            this week
//   CARD_WEEK=2026-11-23 npm run build; npm run reel   an earlier week
//   npm run reel -- --stills 0,5,8,12,14,19            review stills only
// Writes reel-out/reel.html (the composition, every frame a function of
// time) and renders reel-out/care-ledger-<week>.mp4 plus a texting-size
// copy with the html-video skill's renderer (Edge or Chrome, ffmpeg).
// Local only: the deploy doesn't render video. Silent by design — phones
// autoplay muted, and the captions carry it.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const widget = dirname(dirname(here));
const out = join(widget, "reel-out");
const weekPath = join(widget, "dist", "social", "week.json");
if (!existsSync(weekPath)) throw new Error("no dist/social/week.json: run `npm run build` first");
const week = JSON.parse(readFileSync(weekPath, "utf8"));

// Where the tool lives, as the end card prints it. Change it when the
// ledger has a page on wausaupilotandreview.com.
const URL_TEXT = "rowanflynnpilot.github.io/wpr-care-ledger";

mkdirSync(out, { recursive: true });
const page = join(out, "reel.html");
writeFileSync(
  page,
  readFileSync(join(here, "reel.src.html"), "utf8")
    .replace("/*WEEK*/null", JSON.stringify(week))
    .replace('/*URL*/""', JSON.stringify(URL_TEXT))
);

const render = join(process.env.HTML_VIDEO_SKILL || join(homedir(), ".claude", "skills", "html-video"), "scripts", "render.mjs");
if (!existsSync(render)) throw new Error(`html-video renderer not found at ${render} (set HTML_VIDEO_SKILL)`);
const extra = process.argv.slice(2);
const args = extra.includes("--stills")
  ? [render, page, ...extra]
  : [render, page, "--out", join(out, `care-ledger-${week.week}.mp4`), "--small", ...extra];
const r = spawnSync(process.execPath, args, { stdio: "inherit" });
process.exit(r.status ?? 1);

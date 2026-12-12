// What a reader does, checked on every deploy: load, look a facility up,
// follow a story link, use the map, embed it. Runs against the real data,
// so assertions name records that are permanent (the Waterford at Colby's
// revised record) and use "at least" for counts that grow weekly.
import { expect, test } from "@playwright/test";

const WATERFORD = "0015955";

test("loads with no errors", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("./");
  await expect(page.getByRole("heading", { level: 1, name: "The Care Ledger" })).toBeVisible();
  await expect(page.locator(".rows .row")).toHaveCount(20); // first page of the list
  await expect(page.locator(".stats")).toContainText("in fines assessed");
  await expect(page.getByRole("heading", { name: "The big picture" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("search finds a facility and opens its record", async ({ page }) => {
  await page.goto("./");
  await page.getByLabel("Search facilities").fill("waterford at colby");
  const head = page.locator(`#head-${WATERFORD}`);
  // Its history strip: one dot per inspection, red for enforcement actions.
  const strip = head.locator(".history-strip");
  expect(await strip.locator(".hs-dot").count()).toBeGreaterThan(6);
  expect(await strip.locator(".hs-dot.is-enf").count()).toBeGreaterThan(2);
  await head.click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
  const panel = page.locator(`#panel-${WATERFORD}`);
  await expect(panel).toContainText("Inspection history");
  await expect(panel).toContainText("Revised by the state");
  await expect(panel.locator(".fact-map svg")).toBeVisible();
  await expect(panel.locator(".nearby li").first()).toBeVisible();
});

// Each link as a reader meets it: a fresh page load from a story. (The
// ?from= query only forces the new document; the ledger ignores it.)
test("story links: #lic, #cat, #county + #view=map", async ({ page }) => {
  await page.goto(`./?from=lic#lic=${WATERFORD}`);
  await expect(page.locator(`#head-${WATERFORD}`)).toHaveAttribute("aria-expanded", "true");

  await page.goto("./?from=cat#cat=medications");
  await expect(page.locator(".result-count")).toContainText("cited for medications");

  await page.goto("./?from=county#county=Wood&view=map");
  await expect(page.getByLabel("County", { exact: true })).toHaveValue("WOOD");
  await expect.poll(() => page.locator(".map-dot").count()).toBeGreaterThan(30);
});

// A second link on a page already open (embed.js forwards a story link
// this way): the hash changes in place and the view must follow it.
test("a new link on an open page replaces the view", async ({ page }) => {
  await page.goto(`./#lic=${WATERFORD}`);
  await expect(page.locator(`#head-${WATERFORD}`)).toHaveAttribute("aria-expanded", "true");
  await page.evaluate(() => (location.hash = "cat=medications"));
  await expect(page.locator(".result-count")).toContainText("cited for medications");
  await expect(page).toHaveURL(/#cat=medications$/);
});

// The race behind a CI-only failure: a link changes the hash, and before
// the hashchange event runs, the widget's own URL sync rewrites the address
// back to the old view. The event must apply the link it was fired for.
test("a link survives the URL being rewritten before its event fires", async ({ page }) => {
  await page.goto(`./#lic=${WATERFORD}`);
  await expect(page.locator(`#head-${WATERFORD}`)).toHaveAttribute("aria-expanded", "true");
  await page.evaluate((lic) => {
    location.hash = "cat=medications";
    history.replaceState(null, "", `#lic=${lic}`); // what a pending sync effect does
  }, WATERFORD);
  await expect(page.locator(".result-count")).toContainText("cited for medications");
});

test("map: a dot opens its card, the card opens the record", async ({ page }) => {
  await page.goto("./#view=map");
  // Polled: a bare count() doesn't wait for the data to load (CI is fast).
  await expect.poll(() => page.locator(".map-dot").count()).toBeGreaterThan(200);
  // Dots don't take pointer events; the map finds what's under the click.
  // The map sits below the fold, and the mouse only reaches the viewport.
  await page.locator(".facility-map svg").scrollIntoViewIfNeeded();
  const box = await page.locator(".map-dot").first().boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const card = page.locator(".map-card.is-pinned");
  await expect(card).toBeVisible();
  await card.locator(".map-card-name").first().click();
  await expect(page).toHaveURL(/#lic=/);
  await expect(page.locator(".row.is-open")).toHaveCount(1);
});

// The text of every inspection report, searched in the browser (Pagefind):
// a story link lands on results, the county narrows them, a hit opens its
// record. Polled: the index loads on first use.
test("report search: a story link finds reports and a hit opens its record", async ({ page }) => {
  await page.goto("./?from=text#text=%22medication%20error%22");
  const count = page.locator(".report-count");
  await expect(count).toContainText(/\d+ reports? match(es)? "medication error"/);
  const all = parseInt(await count.textContent(), 10);
  expect(all).toBeGreaterThan(5);
  // A story link searches every facility, closed ones included.
  await expect(page.getByLabel("Include closed")).toBeChecked();
  await expect(page.locator(".report-dek")).not.toContainText("for the facilities in view");
  await expect(page.locator(".report-excerpt mark").first()).toBeVisible();

  await page.getByLabel("County", { exact: true }).selectOption("WOOD");
  await expect.poll(async () => parseInt(await count.textContent(), 10)).toBeLessThan(all);
  await expect(page).toHaveURL(/county=Wood&text=/);

  await page.locator(".report-facility").first().click();
  await expect(page).toHaveURL(/#lic=/);
  await expect(page.locator(".row.is-open")).toHaveCount(1);
});

// Pagefind falls back to shorter prefixes for a word it lacks ("xyzzyplugh"
// once matched 20 reports through "Administrator X"): a word the reports
// don't contain is never searched, and a near miss gets suggestions.
test("report search: no false matches, and a misspelling gets suggestions", async ({ page }) => {
  await page.goto("./?from=typo#text=xyzzyplugh");
  const count = page.locator(".report-count");
  await expect(count).toContainText("No report uses the word “xyzzyplugh”");
  await expect(page.locator(".report-hit")).toHaveCount(0);

  await page.goto("./?from=typo2#text=elopment");
  await count.getByRole("button", { name: "elopement", exact: true }).click();
  await expect(count).toContainText(/\d+ reports? match(es)? elopement/);
  await expect(page.locator(".report-hit").first()).toBeVisible();
});

// Side by side, for a family choosing: picked from two records, shareable
// as a link, and the table never widens the page on a phone.
test("compare: two records side by side, by click and by link", async ({ page }) => {
  await page.goto(`./?from=cmp#lic=${WATERFORD}`);
  await page.locator(`#panel-${WATERFORD}`).getByRole("button", { name: "Compare" }).click();
  await expect(page.locator(".compare")).toContainText("Open another facility");

  await page.goto(`./?from=cmp2#compare=${WATERFORD},0018302`);
  const table = page.locator(".compare table");
  await expect(table.locator("thead th")).toHaveCount(2);
  await expect(table).toContainText("The Waterford at Colby");
  await expect(table).toContainText("Wellington Place at Rib Mountain");
  await expect(table.locator("tbody tr", { hasText: "Enforcement actions" }).locator("td")).toHaveCount(2);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(over).toBeLessThanOrEqual(0);

  await table.getByRole("button", { name: /Remove The Waterford/ }).click();
  await expect(table.locator("thead th")).toHaveCount(1);
});

// "How a record disappears": the picture follows the step on screen, and
// the page never scrolls sideways.
test("the explainer's picture follows its steps", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("./explainer/how-a-record-disappears/");
  const svg = page.locator("#story-svg");
  await expect(svg).toHaveClass("at1");
  await page.locator(".story-steps li").nth(3).scrollIntoViewIfNeeded();
  await page.locator(".story-steps li").nth(3).evaluate((li) => li.scrollIntoView({ block: "center" }));
  await expect(svg).toHaveClass("at1 at2 at3 at4");
  await page.locator(".story-steps li").last().evaluate((li) => li.scrollIntoView({ block: "center" }));
  await expect(svg).toHaveClass(/at6$/);
  await expect(page.locator(".story-steps li").last()).toContainText("the record stays here");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test("a chart pick filters the list and returns to it", async ({ page }) => {
  await page.goto("./");
  await page.locator(".county-chart .cites-row").first().click();
  await expect(page.getByLabel("County", { exact: true })).not.toHaveValue("ALL");
  await expect(page.locator(".result-count")).toBeFocused();
});

// "N closed facilities also match" must count only what "Show them" adds:
// with a citation category picked, closed facilities outside it don't.
test("the closed-facilities hint counts what Show them adds", async ({ page }) => {
  await page.goto("./?from=hint#cat=medications");
  const count = page.locator(".result-count");
  await expect(count).toContainText("cited for medications");
  await page.getByLabel("Include closed").uncheck();
  const hint = page.locator(".closed-hint");
  const before = parseInt(await count.textContent(), 10);
  const promised = parseInt(await hint.textContent(), 10);
  await hint.getByRole("button").click();
  await expect(count).toContainText(`${before + promised} facilities`);
});

test("single-facility embed", async ({ page }) => {
  await page.goto("./?facility=15955"); // leading zeros optional
  await expect(page.getByRole("heading", { level: 1 })).toContainText("The Waterford at Colby");
  await expect(page.locator(".row-caret")).toHaveCount(0);
});

test("WordPress embed: sized by embed.js, story link forwarded", async ({ page }) => {
  // A stand-in article page on another origin, as wausaupilotandreview.com
  // would serve it: an iframe and the site-wide script, nothing else.
  // 127.0.0.1 is a different origin from localhost, as the site is from
  // github.io.
  await page.route("http://127.0.0.1:4319/article/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>Article</title><p>Story text.</p>
        <iframe class="care-ledger" src="http://localhost:4319/" style="width:100%;border:0" height="1200"></iframe>
        <script src="http://localhost:4319/embed.js" defer></script>`,
    })
  );
  await page.goto(`http://127.0.0.1:4319/article/care-ledger/#lic=${WATERFORD}`);
  const frame = page.frameLocator("iframe");
  await expect(frame.locator(`#head-${WATERFORD}`)).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("iframe")).toHaveAttribute("scrolling", "no"); // embed.js sized it
  const height = await page.locator("iframe").evaluate((f) => parseInt(f.style.height, 10));
  expect(height).toBeGreaterThan(1200);
});

// WordPress lazy-load plugins (WP Rocket's iframe lazyload) render the frame
// blank and swap its src in later, after embed.js first looked: the story
// link must still reach it.
test("WordPress embed: a lazy-loaded frame still gets the story link", async ({ page }) => {
  await page.route("http://127.0.0.1:4319/article/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>Article</title><p>Story text.</p>
        <iframe class="care-ledger" src="about:blank" data-lazy-src="http://localhost:4319/" style="width:100%;border:0" height="1200"></iframe>
        <script src="http://localhost:4319/embed.js"></script>
        <script>setTimeout(() => { const f = document.querySelector("iframe"); f.src = f.dataset.lazySrc; }, 300);</script>`,
    })
  );
  await page.goto(`http://127.0.0.1:4319/article/care-ledger/#lic=${WATERFORD}`);
  await expect(page.frameLocator("iframe").locator(`#head-${WATERFORD}`)).toHaveAttribute("aria-expanded", "true");
});

test("no sideways scroll on a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  for (const hash of ["", "#view=map", `#lic=${WATERFORD}`]) {
    await page.goto(`./${hash}`);
    await expect(page.locator(".rows, .facility-map").first()).toBeVisible();
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(over, `overflow at ${hash || "list"}`).toBeLessThanOrEqual(0);
  }
});

test("static facility page, index, feeds and sitemap", async ({ page, request }) => {
  await page.goto(`./facility/the-waterford-at-colby-${WATERFORD}/`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("The Waterford at Colby");
  // Its own share card, drawn at build time, not the ledger's general one.
  const card = await page.locator('meta[property="og:image"]').getAttribute("content");
  expect(card).toMatch(new RegExp(`/og/the-waterford-at-colby-${WATERFORD}\\.png$`));
  const png = await request.get(`./og/the-waterford-at-colby-${WATERFORD}.png`);
  expect(png.headers()["content-type"]).toBe("image/png");
  await expect(page.getByRole("link", { name: /Tell Wausau Pilot & Review/ })).toHaveAttribute(
    "href",
    /wausaupilotandreview\.com\/send-a-tip\//
  );
  await expect(page.locator(".locator svg")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Nearest operating facilities" })).toBeVisible();

  await page.goto("./about/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("How the Care Ledger works");
  await expect(page.getByRole("heading", { name: "Facilities CSV" })).toBeVisible();

  // Follow one facility: its own feed, linked from its page and its head.
  await page.goto(`./facility/the-waterford-at-colby-${WATERFORD}/`);
  await expect(page.getByRole("heading", { name: "Follow this facility" })).toBeVisible();
  expect(await page.locator('link[type="application/atom+xml"]').getAttribute("href")).toMatch(
    new RegExp(`/facility/the-waterford-at-colby-${WATERFORD}/feed\\.xml$`)
  );
  const own = await (await request.get(`./facility/the-waterford-at-colby-${WATERFORD}/feed.xml`)).text();
  expect(own).toContain("the state replaced documents for the complaint investigation that ended Feb. 18, 2026");
  expect(own.match(/<entry>/g).length).toBeGreaterThan(7);

  // Its printable tour sheet: questions from its own record, then the basics.
  await page.goto(`./facility/the-waterford-at-colby-${WATERFORD}/`);
  await page.getByRole("link", { name: /Questions to ask on a tour/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Questions to ask on a tour");
  await expect(page.locator("ol.tour").first()).toContainText("has taken three enforcement actions here since July 12, 2023");
  await expect(page.locator("ol.tour").first()).toContainText("medications");
  await expect(page.locator("ol.tour").last().locator("li")).toHaveCount(4);
  await expect(page.locator("header img.seal")).toHaveJSProperty("complete", true); // deeper page, same assets
  expect(await page.locator("header img.seal").evaluate((i) => i.naturalWidth)).toBeGreaterThan(0);

  // The same records by operator and by county, linked from the facility.
  await page.goto("./operator/care-partners-assisted-living-llc/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Care Partners Assisted Living LLC");
  await expect(page.getByRole("heading", { name: "Enforcement actions" })).toBeVisible();
  await page.locator("ul.near a").first().click();
  await expect(page).toHaveURL(/\/facility\/care-partners-/);
  await page.locator('dl.facts a[href*="/county/"]').click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("County assisted living");

  // The weekly card: both sizes drawn, with a caption page for the newsroom.
  await page.goto("./social/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This week's card");
  for (const img of ["social/week-square.png", "social/week-wide.png"]) {
    expect((await request.get(`./${img}`)).headers()["content-type"], img).toBe("image/png");
  }
  const week = await (await request.get("./social/week.json")).json();
  expect(week.week).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await expect(page.locator("pre").first()).toContainText("rowanflynnpilot.github.io/wpr-care-ledger");

  for (const path of ["facility/", "about/", "operator/", "county/wood/", "feed.xml", "feed/marathon.xml", "sitemap.xml"]) {
    const res = await request.get(`./${path}`);
    expect(res.status(), path).toBe(200);
  }
  expect(await (await request.get("./feed.xml")).text()).toContain("<entry>");
});

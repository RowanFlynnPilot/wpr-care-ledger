// Visit counting (public/analytics.js) must keep its promises: the
// methodology page tells readers it uses no cookies, no advertising
// features, never records what was typed, and stays off for Do Not Track.
// Google's script is never really fetched here: the request is intercepted.
import { expect, test } from "@playwright/test";

const GTM = "https://www.googletagmanager.com/**";
// A stand-in for the published site: any host that isn't a local address.
const LIVE = "http://ledger.example/";

async function open(page, { dnt = false } = {}) {
  const asked = [];
  await page.route(GTM, (route) => {
    asked.push(route.request().url());
    route.fulfill({ contentType: "text/javascript", body: "" });
  });
  await page.route(`${LIVE}**`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>Stand-in</title>
        <a id="tip" href="https://wausaupilotandreview.com/send-a-tip/?utm_source=care-ledger">tip</a>
        <a id="pdf" href="${LIVE}archive/1/2026-01-01_complaint_enforcement.pdf">letter</a>
        <script src="http://localhost:4319/analytics.js"></script>`,
    })
  );
  if (dnt) await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "doNotTrack", { get: () => "1" }));
  await page.goto(LIVE);
  // Stop the stand-in links from leaving the page; the click is still counted.
  await page.evaluate(() => document.addEventListener("click", (e) => e.preventDefault()));
  const pushed = () => page.evaluate(() => (window.dataLayer || []).map((a) => Array.from(a)));
  return { asked, pushed };
}

test("counts visits without cookies or advertising features", async ({ page }) => {
  const { asked, pushed } = await open(page);
  expect(asked).toEqual(["https://www.googletagmanager.com/gtag/js?id=G-CXWNY53DN1"]);
  const calls = await pushed();
  expect(calls[0]).toEqual(["consent", "default", {
    ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied", analytics_storage: "denied",
  }]);
  const config = calls.find((c) => c[0] === "config");
  expect(config[1]).toBe("G-CXWNY53DN1");
  expect(config[2]).toMatchObject({
    allow_google_signals: false, allow_ad_personalization_signals: false, allow_enhanced_conversions: false, embedded: "no",
  });
  expect(await page.evaluate(() => document.cookie)).toBe("");
});

test("counts a link by where it goes", async ({ page }) => {
  const { pushed } = await open(page);
  await page.click("#tip");
  await page.click("#pdf");
  const events = (await pushed()).filter((c) => c[0] === "event").map((c) => [c[1], c[2]]);
  expect(events).toEqual([["tip_click", {}], ["document_open", { document_kind: "enforcement" }]]);
});

test("stays off for Do Not Track", async ({ page }) => {
  const { asked, pushed } = await open(page, { dnt: true });
  await page.evaluate(() => window.careLedgerTrack("search"));
  await page.click("#tip");
  expect(asked).toEqual([]);
  expect(await pushed()).toEqual([]);
});

// The widget's own events: that a feature was used, never the words typed.
test("the ledger reports features, not what was typed", async ({ page }) => {
  await page.route(GTM, (route) => route.fulfill({ contentType: "text/javascript", body: "" }));
  await page.goto("./");
  // Local addresses are never counted; stand in for the live script's hook.
  await page.evaluate(() => {
    window.seen = [];
    window.careLedgerTrack = (name, params) => window.seen.push([name, params || {}]);
  });
  await page.getByLabel("Search facilities").fill("waterford at colby");
  await page.locator("#head-0015955").click();
  await page.getByRole("button", { name: "Map", exact: true }).click();
  const seen = await page.evaluate(() => window.seen);
  expect(seen).toEqual([["search", {}], ["open_record", { license: "0015955" }], ["view_map", {}]]);
  expect(JSON.stringify(seen)).not.toContain("waterford");
  // And on this local address the real script asked Google for nothing.
  expect(await page.evaluate(() => (window.dataLayer || []).length)).toBe(0);
});

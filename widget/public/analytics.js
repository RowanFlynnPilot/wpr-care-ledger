/* The Care Ledger: visit counting, into Wausau Pilot & Review's Google
 * Analytics property (the ID wausaupilotandreview.com itself uses), so the
 * newsroom sees the ledger's readers where it sees its own.
 *
 * Set up to learn which pages and features get used, and nothing about who
 * used them:
 *  - no cookies and no stored visitor ID: analytics storage is denied, so
 *    Google gets cookieless pings (and nothing depends on a consent banner,
 *    inside the WordPress frame or out of it);
 *  - no advertising features, signals or personalization;
 *  - events say that something happened ("search", "open_record"), never
 *    what a reader typed;
 *  - nothing at all for a browser that sends Do Not Track or Global Privacy
 *    Control, or on a local or test address.
 *
 * One file for every page: the widget (index.html) and the static pages
 * (facility-pages.mjs's page()) both load it. The widget reports its own
 * actions through window.careLedgerTrack(name, params); links are counted
 * here by where they go, so no page needs code of its own.
 */
(function () {
  var ID = "G-CXWNY53DN1";
  var off =
    /^(localhost|127\.0\.0\.1|\[::1\])$|\.(localhost|test)$/.test(location.hostname) ||
    location.protocol === "file:" ||
    navigator.doNotTrack === "1" ||
    navigator.globalPrivacyControl === true;

  window.dataLayer = window.dataLayer || [];
  function gtag() {
    window.dataLayer.push(arguments);
  }
  window.careLedgerTrack = function (name, params) {
    if (!off) gtag("event", name, params || {});
  };
  if (off) return;

  gtag("consent", "default", {
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
    analytics_storage: "denied",
  });
  gtag("js", new Date());
  gtag("config", ID, {
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    // WPR's property detects "user-provided data" automatically: on the
    // first live hit it found the newsroom's own address in the footer and
    // sent a hashed copy (an em= field). The same scan could pick up an
    // address a reader typed into a search box. Not here.
    allow_enhanced_conversions: false,
    // The page's address without its "#…" part, where the widget keeps the
    // search text (#q=, #text=). Google's tag drops it already (checked on
    // the live hits, 2026-12-13); this makes that the ledger's own doing.
    page_location: location.origin + location.pathname + location.search,
    // Whether the page is framed in an article (the WordPress embed) or
    // opened on its own.
    embedded: window.self !== window.top ? "yes" : "no",
  });
  var s = document.createElement("script");
  s.async = true;
  s.src = "https://www.googletagmanager.com/gtag/js?id=" + ID;
  document.head.appendChild(s);

  // Links, counted by destination. The first match names the event.
  var LINKS = [
    [/\/send-a-tip\//, "tip_click"],
    [/\/support-our-publication\//, "support_click"],
    [/\/tour\/$/, "tour_sheet_open"],
    [/feed(\/[a-z-]+)?\.xml$/, "feed_open"],
    [/web\.archive\.org\//, "archive_copy_open"],
    [/forwardhealth\.wi\.gov\//, "state_site_open"],
    [/_enforcement\.pdf$/, "document_open", "enforcement"],
    [/_sod\.pdf$/, "document_open", "sod"],
    [/_poc\.pdf$/, "document_open", "poc"],
    [/\/explainer\//, "explainer_open"],
    [/\/operator\/[^/]+\/$/, "operator_page_open"],
    [/\/facility\/[^/]+\/$/, "facility_page_open"],
  ];
  document.addEventListener(
    "click",
    function (e) {
      var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
      if (!a) return;
      var href = a.href.split("?")[0].split("#")[0];
      if (/#follow$/.test(a.href)) {
        gtag("event", "follow_open", {});
        return;
      }
      for (var i = 0; i < LINKS.length; i++) {
        if (LINKS[i][0].test(href)) {
          gtag("event", LINKS[i][1], LINKS[i][2] ? { document_kind: LINKS[i][2] } : {});
          return;
        }
      }
    },
    true
  );
})();

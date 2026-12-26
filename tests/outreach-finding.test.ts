import assert from "node:assert/strict";
import { test } from "node:test";
import { activePoints, distanceKm, KM_PER_MI, zoomFor } from "../tools/geogrid/grid";
import type { GridSpec, Scan } from "../tools/geogrid/types";
import { emailHtml } from "../tools/outreach/email";
import { findGap } from "../tools/outreach/finding";
import { parseAsk } from "../tools/outreach/parse";

const C = { lat: 34.05, lng: -117.17 };
const grid = (size: number, spacing: number): GridSpec => ({ shape: "square", size, spacing, unit: "mi", center: C, disabled: [] });

test("the business is inside a phone's map from every pin", () => {
  for (const [size, spacing] of [[5, 0.5], [7, 0.5], [7, 1], [9, 1], [7, 2], [9, 2]]) {
    const g = grid(size, spacing);
    const z = zoomFor(g);
    const halfWidthMi = (180 * 156.543 * Math.cos((C.lat * Math.PI) / 180)) / 2 ** z / KM_PER_MI;
    const worst = Math.max(...activePoints(g).map((p) => distanceKm(p, { lat: p.lat, lng: C.lng }) / KM_PER_MI));
    assert.ok(halfWidthMi >= worst, `${size}x${size} at ${spacing} mi: zoom ${z} reaches ${halfWidthMi.toFixed(1)} mi, needs ${worst.toFixed(1)}`);
  }
  assert.equal(zoomFor(grid(7, 1)), 12, "the old fixed 14 reached one mile of the three this needs");
  assert.ok(zoomFor(grid(7, 1), { lat: C.lat, lng: C.lng - 0.1 }) < 12, "a business off-centre needs a wider map");
});

function scan(rankAt: (row: number, col: number) => number | null, listed = 20): Scan {
  const g = grid(7, 1);
  return {
    id: "s1", runId: "r", createdAt: "2026-12-15T00:00:00Z", keyword: "ac repair", grid: g, depth: 20, zoom: 12, provider: "dataforseo", targetIdx: 0, openAtScan: null, status: "complete", total: 49, cost: 0, schedule: "once",
    business: { id: "b", name: "Cal-Air", address: "", ...C },
    places: Array.from({ length: 25 }, (_, i) => ({ key: `k${i}`, name: i ? `Rival ${i}` : "Cal-Air" })),
    points: activePoints(g).map((p) => {
      const r = rankAt(p.row, p.col);
      const ranked = Array.from({ length: listed }, (_, i) => i + 1);
      if (r !== null) ranked.splice(r - 1, 0, 0);
      return { i: p.i, lat: p.lat, lng: p.lng, ranked: ranked.slice(0, listed) };
    }),
  };
}

test("the finding names a real, checkable drop-off", () => {
  const f = findGap([scan((_r, c) => (c >= 3 ? 1 : c === 2 ? 6 : 8))])!;
  assert.equal(f.shop.rank, 1);
  assert.equal(f.weak.direction, "west");
  assert.match(f.sentence, /^At your shop, you're #1 for "ac repair"\. (One mile|Two miles) west, you drop out of the top three\.$/);
  const u = new URL(f.checkUrl);
  assert.deepEqual([u.pathname, u.searchParams.get("q"), u.searchParams.get("udm")], ["/search", "ac repair", "1"]);
  assert.ok(f.checkUrl.includes("uule=a+"));
  assert.ok(atob(u.searchParams.get("uule")!.slice(2)).includes(`latitude_e7:${Math.round(f.weak.lat * 1e7)}`));
});

test("nothing to sell, or nothing provable, gives no finding", () => {
  assert.equal(findGap([scan(() => 2)]), null, "green everywhere");
  assert.equal(findGap([scan((r, c) => (r === 0 && c === 0 ? 15 : 1))]), null, "one odd pin");
  assert.equal(findGap([scan((_r, c) => (c === 3 ? 1 : null), 7)]), null, "missing from a short list proves nothing");
  assert.equal(findGap([scan((_r, c) => (c >= 3 ? 5 : 9))]), null, "never in the top three, so never dropped out");
});

test("missing from a long list claims only the top three", () => {
  const f = findGap([scan((_r, c) => (c >= 3 ? 1 : null), 14)])!;
  assert.match(f.sentence, /you drop out of the top three\.$/);
});

test("plain requests are read", () => {
  assert.deepEqual(parseAsk("Scan Cal-Air in Redlands for ac repair."), { query: "Cal-Air Redlands", keyword: "ac repair" });
  assert.deepEqual(parseAsk("Plumbing for Less in Yucaipa for Drain Cleaning"), { query: "Plumbing for Less Yucaipa", keyword: "drain cleaning" });
  assert.equal(parseAsk("Cal-Air Redlands"), null);
});

test("the email escapes what goes into it", () => {
  const h = emailHtml({ firstName: "<b>x", sentence: 'a "b" <script>', keyword: "k", imageUrl: "https://m/i.png", reportUrl: "https://m/r", bookingUrl: null, senderName: "Ron", company: "LLM", address: "1 Main", color: "red;}" });
  assert.ok(!h.includes("<script>") && !h.includes("<b>x") && !h.includes("red;}"));
  assert.ok(h.includes("1 Main") && h.includes("no thanks"));
});

/**
 * The one thing worth telling an owner about their map: where they're strong, and the clearest
 * place they drop out of the top three. It never quotes an exact rank far out: those move between checks.
 */
import { distanceKm, KM_PER_MI } from "../geogrid/grid";
import type { LatLng, PointResult, Scan } from "../geogrid/types";

/** A pin where Google listed fewer businesses than this says nothing about being missing. */
export const MIN_LISTED = 10;
const GOOD = 3;

export interface Spot extends LatLng {
  /** Null: not among the `listed` businesses Google showed there. */
  rank: number | null;
  listed: number;
  miles: number;
  /** "west", "north east"… Empty at the shop. */
  direction: string;
  /** Who is first there. */
  leader: string | null;
}

export interface Finding {
  keyword: string;
  scanId: string;
  shop: Spot;
  weak: Spot;
  sentence: string;
  /** Opens the same Google search as if from the weak spot, to check it by hand. */
  checkUrl: string;
}

const COMPASS = ["east", "northeast", "north", "northwest", "west", "southwest", "south", "southeast"];
const NUMBERS = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

function spot(scan: Scan, p: PointResult): Spot {
  const b = scan.business;
  const km = distanceKm(b, p);
  const at = p.ranked.indexOf(scan.targetIdx);
  const angle = Math.atan2(p.lat - b.lat, (p.lng - b.lng) * Math.cos((b.lat * Math.PI) / 180));
  return {
    lat: p.lat,
    lng: p.lng,
    rank: at === -1 ? null : at + 1,
    listed: p.ranked.length,
    miles: km / KM_PER_MI,
    direction: km < 0.2 ? "" : COMPASS[(Math.round(angle / (Math.PI / 4)) + 8) % 8],
    leader: p.ranked.length && p.ranked[0] !== scan.targetIdx ? (scan.places[p.ranked[0]]?.name ?? null) : null,
  };
}

export function milesText(miles: number) {
  const r = Math.round(miles * 2) / 2;
  if (r <= 0.5) return "Half a mile";
  const whole = Math.floor(r);
  const word = NUMBERS[whole] ?? String(whole);
  const text = r % 1 ? (whole === 1 ? "a mile and a half" : `${word} and a half miles`) : whole === 1 ? "one mile" : `${word} miles`;
  return text[0].toUpperCase() + text.slice(1);
}

/** Google Search's places list for a keyword, with the searcher's location set to a point (the `uule` parameter). */
export function checkUrlAt(keyword: string, p: LatLng, at: string) {
  const e7 = (n: number) => Math.round(n * 1e7);
  const where = `role:1\nproducer:12\nprovenance:6\ntimestamp:${(Date.parse(at) || 0) * 1000}\nlatlng{\nlatitude_e7:${e7(p.lat)}\nlongitude_e7:${e7(p.lng)}\n}\nradius:-1`;
  return `https://www.google.com/search?${new URLSearchParams({ q: keyword, udm: "1", hl: "en", gl: "us", uule: `a ${btoa(where)}` })}`;
}

/** The clearest drop-off across these scans, or null when there isn't an honest one to point at. */
export function findGap(scans: Scan[]): Finding | null {
  let best: { f: Finding; score: number } | null = null;
  for (const scan of scans) {
    if (scan.status === "running") continue;
    const ok = scan.points.filter((p) => !p.error && p.ranked.length);
    if (!ok.length) continue;
    const spots = ok.map((p) => spot(scan, p));
    const shop = spots.reduce((a, b) => (b.miles < a.miles ? b : a));
    const eff = (s: Spot) => s.rank ?? s.listed + 1;
    const usable = (s: Spot) => s.rank !== null || s.listed >= MIN_LISTED;
    // "Drop out" is only true of someone who was in.
    if (!usable(shop) || eff(shop) > GOOD) continue;
    const step = scan.grid.spacing * (scan.grid.unit === "mi" ? 1 : 1 / KM_PER_MI);
    for (const s of spots) {
      if (s === shop || !usable(s) || eff(s) <= GOOD) continue;
      // One odd pin isn't a pattern: its neighbours have to be weak too.
      const near = spots.filter((o) => o !== s && o !== shop && usable(o) && distanceKm(o, s) / KM_PER_MI <= step * 1.5);
      if (!near.length || near.filter((o) => eff(o) > GOOD).length * 2 < near.length) continue;
      const around = near.reduce((a, o) => a + eff(o), 0) / near.length;
      // Closer drop-offs are the stronger story: those are customers they should already have.
      const score = eff(s) + around - eff(shop) - s.miles * 1.5;
      if (best && best.score >= score) continue;
      const sentence = `At your shop, you're #${shop.rank} for "${scan.keyword}". ${milesText(s.miles)} ${s.direction}, you drop out of the top three.`;
      best = { score, f: { keyword: scan.keyword, scanId: scan.id, shop, weak: s, sentence, checkUrl: checkUrlAt(scan.keyword, s, scan.createdAt) } };
    }
  }
  return best?.f ?? null;
}

import assert from "node:assert/strict";
import { test } from "node:test";
import { discover, Ghl, type GhlConfig, readGhl, saveGhl } from "../lib/server/ghl";
import { cleanDraft, type Job, readOutreach, saveToGhl, sendBlock, sendEmail } from "../lib/server/outreach";
import { activePoints } from "../tools/geogrid/grid";
import type { GridSpec, Scan } from "../tools/geogrid/types";
import { memoryDb } from "./d1.mjs";

const SECRET = "k3yk3yk3yk3yk3yk3yk3yk3yk3yk3yk3yk3yk3yk3y=";
const C = { lat: 34.05, lng: -117.17 };
const grid: GridSpec = { shape: "square", size: 7, spacing: 1, unit: "mi", center: C, disabled: [] };
const scan: Scan = {
  id: "s1", runId: "r", createdAt: "2026-12-15T00:00:00Z", keyword: "ac repair", grid, depth: 10, zoom: 12, source: "pack", provider: "dataforseo", targetIdx: 0, openAtScan: null, status: "complete", total: 49, cost: 0, schedule: "once",
  business: { id: "b", name: "Cal-Air", address: "", ...C }, places: Array.from({ length: 12 }, (_, i) => ({ key: `k${i}`, name: `P${i}` })),
  points: activePoints(grid).map((p) => ({ i: p.i, lat: p.lat, lng: p.lng, ranked: p.col >= 3 ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] : [1, 2, 3, 4, 5, 6, 0, 7, 8, 9] })),
};
const config: GhlConfig = { locationId: "loc12345", locationName: "LLM", address: "1 Main St", senderName: "Ron", bookingUrl: "https://b/x", pipelineId: "p", pipelineName: "AI Prospecting", stageNew: "s0", stageSent: "s2", fields: { heatmap_keyword: "f1", heatmap_rank_at_shop: "f2" } };
const draft = { firstName: "Cal", email: "o@cal.com", phone: "", subject: "Map", sentence: "You're #7 west." };

function setup(reply: (method: string, path: string) => Response | Promise<Response> | null = () => null) {
  const calls: { method: string; path: string; body: Record<string, unknown> }[] = [];
  const http = async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    calls.push({ method: init.method!, path, body: init.body ? JSON.parse(String(init.body)) : {} });
    const r = await reply(init.method!, path);
    if (r) return r;
    if (path === "/contacts/upsert") return Response.json({ contact: { id: "c1" } });
    if (path === "/opportunities/") return Response.json({ opportunity: { id: "o1" } });
    if (path.startsWith("/contacts/")) return Response.json({ contact: { id: "c1", dnd: false } });
    return Response.json({ ok: true });
  };
  const db = memoryDb();
  const job: Job = { db, orgId: "a", prospectId: "pr", business: scan.business, scans: [scan], api: new Ghl("tok", http), config, links: { report: "https://m/share/R", image: "https://m/share/S/heatmap.png" }, brand: { name: "Local Launch Media", color: "#1f3a5f" } };
  const mails = () => calls.filter((c) => c.path === "/conversations/messages");
  return { db, job, calls, mails };
}

test("saving never sends, never touches tags, and makes one opportunity", async () => {
  const { job, calls, mails, db } = setup();
  await saveToGhl(job, draft);
  await saveToGhl(job, draft);
  assert.equal(mails().length, 0);
  assert.equal(calls.filter((c) => c.path === "/opportunities/").length, 1);
  assert.ok(calls.every((c) => !("tags" in c.body)));
  assert.deepEqual(calls[0].body.customFields, [{ id: "f1", fieldValue: "ac repair" }, { id: "f2", fieldValue: "#1" }]);
  assert.equal((await readOutreach(db, "a", "pr")).status, "saved");
  assert.equal((await readOutreach(db, "b", "pr")).status, "draft", "another workspace sees nothing");
});

test("sending carries the map picture, moves the stage, and happens once even when pressed twice", async () => {
  const { job, calls, mails, db } = setup();
  const both = await Promise.allSettled([sendEmail(job, draft), sendEmail(job, draft)]);
  await assert.rejects(sendEmail(job, draft), /already been sent/);
  assert.equal(both.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(mails().length, 1);
  assert.ok(String(mails()[0].body.html).includes('<img src="https://m/share/S/heatmap.png"'));
  assert.equal(calls.at(-1)!.method, "PUT");
  assert.equal((await readOutreach(db, "a", "pr")).status, "sent");
});

test("no answer on the send is never retried blindly; a clear refusal can be", async () => {
  const lost = setup((_m, p) => { if (p === "/conversations/messages") throw new Error("timeout"); return null; });
  await assert.rejects(sendEmail(lost.job, draft), /may have gone out/);
  await assert.rejects(sendEmail(lost.job, draft), /Check the contact/);
  await saveToGhl(lost.job, draft);
  await assert.rejects(sendEmail(lost.job, draft), /Check the contact/, "saving again doesn't clear the doubt");
  assert.equal(lost.mails().length, 1);
  const refused = setup((_m, p) => (p === "/conversations/messages" ? Response.json({ message: "bad sender" }, { status: 400 }) : null));
  await assert.rejects(sendEmail(refused.job, draft), /bad sender/);
  assert.equal((await readOutreach(refused.db, "a", "pr")).status, "saved");
});

test("do-not-disturb, demo data, old maps and a missing address all stop a send", async () => {
  for (const key of ["Email", "email"]) {
    const dnd = setup((m, p) => (m === "GET" && p === "/contacts/c1" ? Response.json({ contact: { dndSettings: { [key]: { status: "active" } } } }) : null));
    await assert.rejects(sendEmail(dnd.job, draft), /Do Not Disturb/);
    assert.equal(dnd.mails().length, 0);
  }
  const { job, mails } = setup();
  await assert.rejects(sendEmail({ ...job, scans: [{ ...scan, provider: "mock" }] }, draft), /demo data/);
  await assert.rejects(sendEmail({ ...job, scans: [{ ...scan, source: "maps" }] }, draft), /Google Maps list/);
  await assert.rejects(sendEmail({ ...job, scans: [{ ...scan, source: undefined }] }, draft), /Google Maps list/);
  await assert.rejects(sendEmail({ ...job, scans: [{ ...scan, zoom: 14 }] }, draft), /accuracy fix/);
  await assert.rejects(sendEmail({ ...job, config: { ...config, address: "" } }, draft), /no address/);
  assert.equal(mails().length, 0);
  assert.equal(sendBlock([scan]), null);
});

test("an existing opportunity is left alone, with a note", async () => {
  const { job } = setup((_m, p) => (p === "/opportunities/" ? Response.json({ message: "Can not create duplicate opportunity for the contact." }, { status: 400 }) : null));
  assert.match((await saveToGhl(job, draft)).note!, /already has an opportunity/);
});

test("drafts need a real address", () => {
  assert.throws(() => cleanDraft({ ...draft, email: "nope" }), /email/);
  assert.equal(cleanDraft({ ...draft, subject: "a\r\nBcc: x@y.z" }).subject, "a Bcc: x@y.z");
});

test("connecting finds the pipeline and stages, and the token is stored sealed", async () => {
  const { job, db } = setup((_m, p) => {
    if (p === "/locations/loc12345") return Response.json({ location: { name: "LLM", address: "1 Main", city: "Yucaipa", state: "CA", postalCode: "92399" } });
    if (p === "/opportunities/pipelines") return Response.json({ pipelines: [{ id: "x", name: "Sales", stages: [] }, { id: "p", name: "AI Prospecting", stages: [{ id: "s0", name: "Awaiting Approval" }, { id: "s2", name: "Contacted" }] }] });
    if (p.endsWith("/customFields")) return Response.json({ customFields: [{ id: "f1", fieldKey: "contact.heatmap_keyword" }, { id: "z", fieldKey: "contact.other" }] });
    return null;
  });
  const c = await discover(job.api, "loc12345", { senderName: "Ron", bookingUrl: null });
  assert.deepEqual([c.pipelineId, c.stageNew, c.stageSent, c.address, c.fields], ["p", "s0", "s2", "1 Main, Yucaipa, CA 92399", { heatmap_keyword: "f1" }]);
  await saveGhl(db, "a", SECRET, "pit-secret-token", c);
  const row = db.raw.prepare("SELECT value FROM settings").all()[0] as { value: string };
  assert.ok(!row.value.includes("pit-secret"));
  assert.equal((await readGhl(db, "a", SECRET))!.token, "pit-secret-token");
  assert.equal(await readGhl(db, "b", SECRET), null);
});

/**
 * Emailing a prospect their map. Saving puts the contact and opportunity in GoHighLevel; sending is
 * a separate, deliberate call that can succeed once per report.
 * No Next.js imports, so the route and the tests share it.
 */
import { zoomFor } from "../../tools/geogrid/grid";
import { sourceOf } from "../../tools/geogrid/scan";
import type { Scan } from "../../tools/geogrid/types";
import { emailHtml } from "../../tools/outreach/email";
import { findGap, type Finding } from "../../tools/outreach/finding";
import type { Draft, OutreachState } from "../../tools/outreach/types";
import type { D1 } from "./d1";
import { type Ghl, type GhlConfig, GhlError } from "./ghl";

export class OutreachError extends Error {}

const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]{2,}$/;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\r\n]+/g, " ").trim().slice(0, max) : "");

export function cleanDraft(v: unknown): Draft {
  const d = (v ?? {}) as Record<string, unknown>;
  const out: Draft = { firstName: str(d.firstName, 60), email: str(d.email, 200).toLowerCase(), phone: str(d.phone, 40), subject: str(d.subject, 150), sentence: str(d.sentence, 400) };
  if (!EMAIL.test(out.email)) throw new OutreachError("Enter the owner's email address.");
  if (!out.subject || !out.sentence) throw new OutreachError("The email needs a subject and the sentence about their map.");
  return out;
}

/** Why these maps shouldn't go to anyone, or null when they're fine. */
export function sendBlock(scans: Scan[]): string | null {
  if (!scans.length) return "This report has no map.";
  if (scans.some((s) => s.status === "running")) return "The map is still coming in.";
  if (scans.some((s) => s.provider === "mock")) return "This is demo data. Scan the real business before you send anything.";
  if (scans.some((s) => sourceOf(s) !== "pack")) return "This map was read from the Google Maps list, which doesn't match what people see in Google Search. Scan it again.";
  if (scans.some((s) => s.zoom > zoomFor(s.grid, s.business))) return "This map was made before the accuracy fix and shows “not found” where the business may well rank. Scan it again.";
  if (scans.some((s) => s.points.filter((p) => !p.error).length < s.total * 0.9)) return "Too many points on this map failed. Scan it again.";
  return null;
}

interface Row {
  status: OutreachState["status"];
  data: string;
  sent_at: string | null;
}

export async function readOutreach(db: D1, orgId: string, id: string): Promise<OutreachState> {
  const row = await db.prepare("SELECT status, data, sent_at FROM outreach WHERE org_id = ?1 AND prospect_id = ?2").bind(orgId, id).first<Row>();
  return row ? { ...(JSON.parse(row.data) as OutreachState), status: row.status, sentAt: row.sent_at } : { status: "draft", draft: null, contactId: null, opportunityId: null, sentAt: null };
}

async function write(db: D1, orgId: string, id: string, s: OutreachState, now: string) {
  const { status, sentAt, ...data } = s;
  await db
    .prepare("INSERT INTO outreach (org_id, prospect_id, status, data, sent_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(org_id, prospect_id) DO UPDATE SET status = ?3, data = ?4, sent_at = ?5, updated_at = ?6")
    .bind(orgId, id, status, JSON.stringify(data), sentAt, now)
    .run();
}

export interface Job {
  db: D1;
  orgId: string;
  prospectId: string;
  business: { name: string; address: string };
  scans: Scan[];
  api: Ghl;
  config: GhlConfig;
  links: { report: string; image: string };
  brand: { name: string | null; color: string | null };
}

const spotText = (s: Finding["weak"]) => `${s.miles.toFixed(1)} mi ${s.direction}`.trim();
/** Far-out ranks move by a place or two between checks, so only the top three is claimed. */
const rankText = (s: Finding["weak"]) => (s.rank !== null && s.rank <= 3 ? `#${s.rank}` : "outside the top three");

/** Contact and opportunity in GoHighLevel. Safe to repeat: the contact is matched, the opportunity is made once. */
export async function saveToGhl(job: Job, draft: Draft, now = new Date().toISOString()): Promise<{ state: OutreachState; note: string | null }> {
  const { db, orgId, prospectId, config, api } = job;
  const before = await readOutreach(db, orgId, prospectId);
  if (before.status === "sent" || before.status === "sending") throw new OutreachError("This one has already been sent.");
  const gap = findGap(job.scans);
  const values: Record<string, string | undefined> = {
    heatmap_report_link: job.links.report,
    heatmap_keyword: gap?.keyword ?? job.scans[0]?.keyword,
    heatmap_rank_at_shop: gap ? rankText(gap.shop) : undefined,
    heatmap_weak_spot_rank: gap ? rankText(gap.weak) : undefined,
    heatmap_weak_spot_location: gap ? spotText(gap.weak) : undefined,
  };
  const customFields = Object.entries(values).flatMap(([key, v]) => (v && config.fields[key] ? [{ id: config.fields[key], fieldValue: v }] : []));
  // No `tags` here: upsert replaces a contact's existing tags.
  const { contact } = await api.call<{ contact?: { id?: string } }>("POST", "/contacts/upsert", {
    locationId: config.locationId,
    email: draft.email,
    companyName: job.business.name,
    ...(draft.firstName ? { firstName: draft.firstName } : {}),
    ...(draft.phone ? { phone: draft.phone } : {}),
    ...(customFields.length ? { customFields } : {}),
  });
  if (!contact?.id) throw new GhlError("GoHighLevel didn't return the contact.");
  const state: OutreachState = { ...before, status: before.status === "unknown" ? "unknown" : "saved", draft, contactId: contact.id };
  if (before.contactId && before.contactId !== contact.id) state.opportunityId = null;
  await write(db, orgId, prospectId, state, now);

  let note: string | null = null;
  if (!state.opportunityId && config.pipelineId && config.stageNew) {
    try {
      const { opportunity } = await api.call<{ opportunity?: { id?: string } }>("POST", "/opportunities/", { pipelineId: config.pipelineId, pipelineStageId: config.stageNew, locationId: config.locationId, contactId: contact.id, name: `${job.business.name} · Google rankings`, status: "open" });
      state.opportunityId = opportunity?.id ?? null;
      await write(db, orgId, prospectId, state, now);
    } catch (e) {
      note = e instanceof GhlError && /duplicate/i.test(e.message) ? "This contact already has an opportunity in GoHighLevel, so I left it where it is." : `The contact is saved, but the opportunity isn't. ${e instanceof Error ? e.message : ""}`.trim();
    }
  }
  return { state, note };
}

/** Send the email, once. `force` is only for a send that got no answer, after someone has checked GoHighLevel. */
export async function sendEmail(job: Job, draft: Draft, force = false, now = new Date().toISOString()): Promise<{ state: OutreachState; note: string | null }> {
  const { db, orgId, prospectId, config, api } = job;
  const blocked = sendBlock(job.scans);
  if (blocked) throw new OutreachError(blocked);
  if (!config.address) throw new OutreachError("Your GoHighLevel business profile has no address. The law requires one in a sales email: add it there, then reconnect in Settings.");
  const current = await readOutreach(db, orgId, prospectId);
  if (current.status === "unknown" && !force) throw new OutreachError("The last try got no answer, so it may have gone out. Check the contact's conversation in GoHighLevel first.");

  const { state, note } = await saveToGhl(job, draft, now);
  const { contact } = await api.call<{ contact?: { dnd?: boolean; dndSettings?: Record<string, { status?: string } | undefined> } }>("GET", `/contacts/${encodeURIComponent(state.contactId!)}`);
  // Fail closed: no contact, no send. GoHighLevel spells the channel both "Email" and "email".
  if (!contact) throw new OutreachError("The contact couldn't be read back from GoHighLevel, so nothing was sent.");
  const mail = Object.entries(contact.dndSettings ?? {}).find(([k]) => k.toLowerCase() === "email")?.[1]?.status;
  if (contact.dnd || mail === "active" || mail === "permanent") throw new OutreachError("This contact is marked Do Not Disturb in GoHighLevel, so nothing was sent.");

  // Whoever flips the row to "sending" is the only one who sends, however often the button is pressed.
  const claim = await db.prepare("UPDATE outreach SET status = 'sending', updated_at = ?3 WHERE org_id = ?1 AND prospect_id = ?2 AND status IN ('saved', 'unknown') RETURNING prospect_id").bind(orgId, prospectId, now).first();
  if (!claim) throw new OutreachError("This one has already been sent.");
  const gap = findGap(job.scans);
  const html = emailHtml({ firstName: draft.firstName, sentence: draft.sentence, keyword: gap?.keyword ?? job.scans[0].keyword, imageUrl: job.links.image, reportUrl: job.links.report, bookingUrl: config.bookingUrl, senderName: config.senderName, company: job.brand.name ?? config.locationName, address: config.address, color: job.brand.color });
  try {
    await api.call("POST", "/conversations/messages", { type: "Email", contactId: state.contactId, subject: draft.subject, html, emailTo: draft.email }, "2021-04-15");
  } catch (e) {
    const unsure = !(e instanceof GhlError) || e.maybeSent;
    await write(db, orgId, prospectId, { ...state, status: unsure ? "unknown" : "saved" }, now);
    if (unsure) throw new OutreachError("GoHighLevel didn't confirm the send, so it may have gone out. Check the contact's conversation there before trying again.");
    throw e;
  }
  const sent: OutreachState = { ...state, status: "sent", sentAt: now };
  await write(db, orgId, prospectId, sent, now);
  if (state.opportunityId && config.stageSent) {
    try {
      await api.call("PUT", `/opportunities/${encodeURIComponent(state.opportunityId)}`, { pipelineId: config.pipelineId, pipelineStageId: config.stageSent });
    } catch {
      return { state: sent, note: "Sent. The opportunity didn't move, so move it to Contacted yourself." };
    }
  }
  return { state: sent, note };
}

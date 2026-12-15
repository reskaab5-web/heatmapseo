import { crossSite, heatmapseoSecret } from "@/lib/server/app-settings";
import { readBranding } from "@/lib/server/branding";
import { json, newShareToken } from "@/lib/server/db";
import { Ghl, GhlError, readGhl } from "@/lib/server/ghl";
import { cleanDraft, OutreachError, readOutreach, saveToGhl, sendBlock, sendEmail } from "@/lib/server/outreach";
import { getProspect, prospectBundle, shareProspect } from "@/lib/server/prospects";
import { getProspectDb, NO_PROSPECTS_DB } from "@/lib/server/prospects-db";
import { apiWorkspace, MANAGERS } from "@/lib/server/workspace";
import { envOnly } from "@/tools/geogrid/providers";
import { findGap } from "@/tools/outreach/finding";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/prospects/[id]/outreach">;

async function setup(ctx: Ctx) {
  const ws = await apiWorkspace(MANAGERS);
  if (ws instanceof Response) return ws;
  const db = await getProspectDb();
  if (!db) return json({ error: NO_PROSPECTS_DB }, 501);
  const prospect = await getProspect(db, ws.id, (await ctx.params).id);
  if (!prospect) return json({ error: "Not found" }, 404);
  const { scans } = await prospectBundle(db, ws.id, prospect);
  return { ws, db, prospect, scans };
}

/** Everything the review screen shows. Free, and changes nothing. */
export async function GET(_req: Request, ctx: Ctx) {
  const s = await setup(ctx);
  if (s instanceof Response) return s;
  const ghl = await readGhl(s.db, s.ws.id, heatmapseoSecret());
  return json({ state: await readOutreach(s.db, s.ws.id, s.prospect.id), finding: findGap(s.scans), blocked: sendBlock(s.scans), ghl: ghl && { locationId: ghl.config.locationId, locationName: ghl.config.locationName, address: ghl.config.address, senderName: ghl.config.senderName, bookingUrl: ghl.config.bookingUrl, pipelineName: ghl.config.pipelineName } });
}

/** `{ action: "save" | "send", draft }`. Both turn the report's and its map's links on, since the contact and email point at them. */
export async function POST(request: Request, ctx: Ctx) {
  if (crossSite(request)) return json({ error: "Cross-site request refused" }, 403);
  const s = await setup(ctx);
  if (s instanceof Response) return s;
  const { ws, db, prospect, scans } = s;
  const body = ((await request.json().catch(() => null)) ?? {}) as { action?: unknown; draft?: unknown; force?: unknown };
  if (body.action !== "save" && body.action !== "send") return json({ error: "Unknown action" }, 400);
  try {
    const draft = cleanDraft(body.draft);
    const blocked = sendBlock(scans);
    if (blocked) throw new OutreachError(blocked);
    const ghl = await readGhl(db, ws.id, heatmapseoSecret());
    if (!ghl) throw new OutreachError("Connect GoHighLevel in Settings first.");
    const scan = scans.find((x) => x.id === findGap(scans)?.scanId) ?? scans[0];
    const report = await shareProspect(db, ws.id, prospect.id, newShareToken());
    await db.prepare("UPDATE scans SET share_token = ?1 WHERE id = ?2 AND org_id = ?3 AND share_token IS NULL").bind(newShareToken(), scan.id, ws.id).run();
    const row = await db.prepare("SELECT share_token FROM scans WHERE id = ?1 AND org_id = ?2").bind(scan.id, ws.id).first<{ share_token: string | null }>();
    if (!report || !row?.share_token) throw new OutreachError("The report's link couldn't be turned on.");
    const origin = new URL(request.url).origin;
    const brand = await readBranding(db, ws.id);
    const job = { db, orgId: ws.id, prospectId: prospect.id, business: prospect.business, scans, api: new Ghl(ghl.token, undefined, envOnly("GHL_API_BASE")), config: ghl.config, links: { report: `${origin}/share/${report}`, image: `${origin}/share/${row.share_token}/heatmap.png` }, brand };
    return json(body.action === "save" ? await saveToGhl(job, draft) : await sendEmail(job, draft, body.force === true));
  } catch (e) {
    if (e instanceof OutreachError) return json({ error: e.message }, 422);
    if (e instanceof GhlError) return json({ error: e.message }, 502);
    throw e;
  }
}
